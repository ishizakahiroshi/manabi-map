import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { planRotation, uploadKey } from './nightly-backup-plan.mjs'

const here = dirname(fileURLToPath(import.meta.url))
const NOW = '2026-12-10T21:30:00Z'
const DAY = 24 * 60 * 60 * 1000

function day(offset) {
  return new Date(Date.parse('2026-12-10T00:00:00Z') - offset * DAY)
}

function nightly(offset, size = 1000) {
  const d = day(offset)
  return {
    Key: `nightly/${d.toISOString().slice(0, 10)}.dump.gz.age`,
    LastModified: new Date(d.getTime() + 20 * 60 * 60 * 1000).toISOString(),
    Size: size,
  }
}

function planFor(contents, extra = {}) {
  const current = contents.find((item) => item.Key === 'nightly/2026-12-10.dump.gz.age')
  return planRotation({
    listing: { Contents: contents },
    now: NOW,
    currentKey: 'nightly/2026-12-10.dump.gz.age',
    currentSize: current ? current.Size : 1000,
    ...extra,
  })
}

test('resuming after a long pause keeps the newest generations instead of deleting all of them', () => {
  // Last upload 45 days ago, 40 daily generations before that, then today's upload.
  const old = Array.from({ length: 40 }, (_, i) => nightly(45 + i))
  const contents = [nightly(0), ...old]
  const toDelete = planFor(contents)
  assert.equal(toDelete.length, 11)
  const kept = contents.map((item) => item.Key).filter((key) => !toDelete.includes(key))
  assert.equal(kept.length, 30)
  assert.ok(kept.includes('nightly/2026-12-10.dump.gz.age'))
  // The deleted ones are the oldest by name.
  const sorted = contents.map((item) => item.Key).sort()
  assert.deepEqual([...toDelete].sort(), sorted.slice(0, 11))
})

test('daily operation deletes only generations beyond the newest 30 and older than the cutoff', () => {
  const contents = Array.from({ length: 33 }, (_, i) => nightly(i))
  const toDelete = planFor(contents)
  assert.deepEqual([...toDelete].sort(), [nightly(32).Key, nightly(31).Key].sort())
})

test('generations outside the newest 30 but newer than the cutoff are kept', () => {
  const contents = Array.from({ length: 33 }, (_, i) => nightly(i))
  // Re-uploaded recently: LastModified is within the 30-day window.
  contents[32] = { ...contents[32], LastModified: day(2).toISOString() }
  const toDelete = planFor(contents)
  assert.deepEqual([...toDelete].sort(), [nightly(31).Key])
})

test('keys outside the nightly date form are never deleted', () => {
  const contents = [
    ...Array.from({ length: 31 }, (_, i) => nightly(i)),
    { Key: 'nightly/README.txt', LastModified: day(400).toISOString(), Size: 5 },
    { Key: 'nightly/2020-01-01.dump.gz.age.bak', LastModified: day(400).toISOString(), Size: 5 },
  ]
  for (let i = 0; i < 40; i++) contents.push(nightly(100 + i))
  const toDelete = planFor(contents)
  assert.ok(!toDelete.includes('nightly/README.txt'))
  assert.ok(!toDelete.includes('nightly/2020-01-01.dump.gz.age.bak'))
  assert.ok(toDelete.every((key) => /^nightly\/\d{4}-\d\d-\d\d\.dump\.gz\.age$/.test(key)))
})

test('an empty listing or a listing without the just-uploaded key refuses to rotate', () => {
  assert.throws(() => planRotation({ listing: {}, now: NOW, currentKey: 'nightly/2026-12-10.dump.gz.age', currentSize: 1000 }), /current/)
  const contents = Array.from({ length: 40 }, (_, i) => nightly(i + 1))
  assert.throws(() => planFor(contents), /current/)
})

test('a dump much smaller than the previous generation refuses to rotate', () => {
  const contents = [nightly(0, 400), ...Array.from({ length: 40 }, (_, i) => nightly(i + 1, 1000))]
  assert.throws(() => planFor(contents), /smaller/)
  // Exactly at the ratio is allowed.
  const ok = [nightly(0, 500), ...Array.from({ length: 40 }, (_, i) => nightly(i + 1, 1000))]
  assert.equal(planFor(ok).length, 10)
})

test('a listed size that differs from the uploaded file refuses to rotate', () => {
  const contents = Array.from({ length: 40 }, (_, i) => nightly(i))
  assert.throws(() => planFor(contents, { currentSize: 999 }), /size/)
})

test('rejects keep below 1 and malformed inputs', () => {
  const contents = Array.from({ length: 40 }, (_, i) => nightly(i))
  assert.throws(() => planFor(contents, { keep: 0 }), /keep/)
  assert.throws(() => planFor(contents, { now: 'yesterday' }), /now/)
  assert.throws(() => planFor([{ Key: 'nightly/2026-12-10.dump.gz.age', LastModified: 'x', Size: 1000 }]), /LastModified/)
})

test('scheduled runs write the nightly date key; manual runs and collisions go elsewhere', () => {
  assert.equal(uploadKey({ event: 'schedule', now: NOW, runId: '123', attempt: '1' }), 'nightly/2026-12-10.dump.gz.age')
  assert.equal(
    uploadKey({ event: 'workflow_dispatch', now: NOW, runId: '123', attempt: '2' }),
    'manual/2026-12-10T213000Z-123-2.dump.gz.age',
  )
  assert.equal(
    uploadKey({ event: 'schedule', now: NOW, runId: '123', attempt: '1', exists: true }),
    'nightly-extra/2026-12-10T213000Z-123-1.dump.gz.age',
  )
  assert.throws(() => uploadKey({ event: 'push', now: NOW, runId: '1', attempt: '1' }), /event/)
  assert.throws(() => uploadKey({ event: 'schedule', now: NOW, runId: '1;rm', attempt: '1' }), /run/)
})

test('CLI prints the keys to delete, one per line, and fails closed on refusal', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'nightly-plan-'))
  try {
    const listingPath = join(dir, 'listing.json')
    const contents = Array.from({ length: 33 }, (_, i) => nightly(i))
    await writeFile(listingPath, JSON.stringify({ Contents: contents }))
    const script = join(here, 'nightly-backup-plan.mjs')
    const ok = spawnSync(process.execPath, [script, 'rotate', '--listing', listingPath, '--now', NOW,
      '--current-key', 'nightly/2026-12-10.dump.gz.age', '--current-size', '1000'], { encoding: 'utf8' })
    assert.equal(ok.status, 0, ok.stderr)
    assert.deepEqual(ok.stdout.trim().split('\n').sort(), [nightly(32).Key, nightly(31).Key].sort())

    const bad = spawnSync(process.execPath, [script, 'rotate', '--listing', listingPath, '--now', NOW,
      '--current-key', 'nightly/2026-12-11.dump.gz.age', '--current-size', '1000'], { encoding: 'utf8' })
    assert.notEqual(bad.status, 0)
    assert.equal(bad.stdout, '')

    const key = spawnSync(process.execPath, [script, 'upload-key', '--event', 'schedule', '--now', NOW,
      '--run-id', '5', '--attempt', '1', '--exists'], { encoding: 'utf8' })
    assert.equal(key.status, 0, key.stderr)
    assert.equal(key.stdout.trim(), 'nightly-extra/2026-12-10T213000Z-5-1.dump.gz.age')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('the workflow uses the planner, checks the dump and never overwrites a nightly key', () => {
  const yml = readFileSync(join(here, '..', '.github', 'workflows', 'nightly-backup.yml'), 'utf8')
  // assert.ok keeps a failure message short instead of printing the whole workflow.
  assert.ok(!/LastModified<=/.test(yml), 'rotate must not select by LastModified alone')
  assert.ok(/node scripts\/nightly-backup-plan\.mjs rotate/.test(yml), 'rotate must use the planner')
  assert.ok(/node scripts\/nightly-backup-plan\.mjs upload-key/.test(yml), 'upload must use the planner for the key')
  assert.ok(/pg_restore --list/.test(yml), 'dump contents must be checked')
  assert.ok(/s3api head-object/.test(yml), 'scheduled upload must check for an existing key')
  assert.ok(/^concurrency:/m.test(yml), 'runs must not overlap')
})
