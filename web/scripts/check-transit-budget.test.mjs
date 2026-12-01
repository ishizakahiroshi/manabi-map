import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomBytes } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { checkTransitBudget, InputError, TRANSIT_BUDGET } from './check-transit-budget.mjs'

// 合成データだけ。外部へ通信しない。ランダムなバイト列は gzip でほぼ縮まない（大きさの制御に使う）。
const SCRIPT = fileURLToPath(new URL('./check-transit-budget.mjs', import.meta.url))
const smallBin = () => Buffer.alloc(300, 1)

function makeOut(bins, indexExtra = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'transit-budget-'))
  mkdirSync(join(dir, 'reach'))
  const schools = []
  for (const [name, buf] of Object.entries(bins)) {
    writeFileSync(join(dir, 'reach', name), buf)
    schools.push({ id: name.replace('.bin', ''), file: name })
  }
  writeFileSync(join(dir, 'reach-index.json'), JSON.stringify({ format: 'reach-index-1', schools, ...indexExtra }))
  return dir
}
const withOut = (bins, fn, extra) => {
  const dir = makeOut(bins, extra)
  try {
    return fn(dir)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

test('within budget passes and reports the largest school', () => {
  withOut({ 'a.bin': smallBin(), 'b.bin': randomBytes(500) }, (dir) => {
    const r = checkTransitBudget(dir)
    assert.deepEqual(r.failures, [])
    assert.equal(r.schools, 2)
    assert.equal(r.largest.file, 'b.bin')
  })
})

test('a school file over the hard limit fails', () => {
  withOut({ 'a.bin': smallBin(), 'big.bin': randomBytes(TRANSIT_BUDGET.schoolFileFail + 2000) }, (dir) => {
    const r = checkTransitBudget(dir)
    assert.equal(r.failures.length, 1)
    assert.match(r.failures[0], /big\.bin が上限を超えました/)
  })
})

test('between target and hard limit only warns', () => {
  withOut({ 'mid.bin': randomBytes(TRANSIT_BUDGET.schoolFileTarget + 1500) }, (dir) => {
    const r = checkTransitBudget(dir)
    assert.deepEqual(r.failures, [])
    assert.equal(r.warnings.length, 1)
  })
})

test('an oversized index fails even when every school file is small', () => {
  withOut({ 'a.bin': smallBin() }, (dir) => {
    // 索引に学校を水増しはせず、incompressible な余白で索引だけ大きくする
    writeFileSync(
      join(dir, 'reach-index.json'),
      JSON.stringify({ schools: [{ id: 'a', file: 'a.bin' }], pad: randomBytes(TRANSIT_BUDGET.indexFail).toString('base64') }),
    )
    const r = checkTransitBudget(dir)
    assert.ok(r.failures.some((f) => /reach-index\.json が上限を超えました/.test(f)))
  })
})

test('index limit scales with the number of schools', () => {
  withOut({ 'a.bin': smallBin() }, (dir) => {
    const r = checkTransitBudget(dir)
    assert.equal(r.indexLimit, TRANSIT_BUDGET.indexFixed + TRANSIT_BUDGET.indexPerSchool)
  })
})

test('index entries without a file, and bins missing from the index, fail', () => {
  withOut({ 'a.bin': smallBin(), 'orphan.bin': smallBin() }, (dir) => {
    writeFileSync(
      join(dir, 'reach-index.json'),
      JSON.stringify({ schools: [{ id: 'a', file: 'a.bin' }, { id: 'gone', file: 'gone.bin' }] }),
    )
    const r = checkTransitBudget(dir)
    assert.ok(r.failures.some((f) => /gone\.bin が reach\/ にありません/.test(f)))
    assert.ok(r.failures.some((f) => /orphan\.bin が索引にありません/.test(f)))
  })
})

test('a zero-byte bin and a path-like file name fail', () => {
  withOut({ 'zero.bin': Buffer.alloc(0) }, (dir) => {
    writeFileSync(
      join(dir, 'reach-index.json'),
      JSON.stringify({ schools: [{ id: 'z', file: 'zero.bin' }, { id: 'x', file: '../x.bin' }] }),
    )
    const r = checkTransitBudget(dir)
    assert.ok(r.failures.some((f) => /0 バイト/.test(f)))
    assert.ok(r.failures.some((f) => /file が不正/.test(f)))
  })
})

test('missing directory, missing or broken index, and empty output are input errors', () => {
  assert.throws(() => checkTransitBudget(join(tmpdir(), 'no-such-transit-dir-xyz')), InputError)
  const empty = mkdtempSync(join(tmpdir(), 'transit-budget-'))
  try {
    assert.throws(() => checkTransitBudget(empty), /reach-index\.json がありません/)
    mkdirSync(join(empty, 'reach'))
    writeFileSync(join(empty, 'reach-index.json'), '{ broken')
    assert.throws(() => checkTransitBudget(empty), /JSON として読めません/)
    writeFileSync(join(empty, 'reach-index.json'), JSON.stringify({ schools: [] }))
    assert.throws(() => checkTransitBudget(empty), /0 校/)
    writeFileSync(join(empty, 'reach-index.json'), JSON.stringify({ nope: 1 }))
    assert.throws(() => checkTransitBudget(empty), /schools の配列/)
  } finally {
    rmSync(empty, { recursive: true, force: true })
  }
})

test('CLI exit codes: 0 within budget, 1 over, 2 bad input', () => {
  const run = (...args) => spawnSync(process.execPath, [SCRIPT, ...args], { encoding: 'utf8' })
  withOut({ 'a.bin': smallBin() }, (dir) => assert.equal(run('--dir', dir).status, 0))
  withOut({ 'big.bin': randomBytes(TRANSIT_BUDGET.schoolFileFail + 2000) }, (dir) => assert.equal(run('--dir', dir).status, 1))
  assert.equal(run('--dir', join(tmpdir(), 'no-such-transit-dir-xyz')).status, 2)
  assert.equal(run().status, 2)
})
