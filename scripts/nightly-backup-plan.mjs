// Decisions for .github/workflows/nightly-backup.yml, kept here so they can be tested.
//
//   upload-key: which R2 key this run writes to.
//     schedule          -> nightly/YYYY-MM-DD.dump.gz.age (UTC date)
//     schedule, exists  -> nightly-extra/<UTC stamp>-<run id>-<attempt>.dump.gz.age
//     workflow_dispatch -> manual/<UTC stamp>-<run id>-<attempt>.dump.gz.age
//   The nightly/ key form must stay exactly nightly/YYYY-MM-DD.dump.gz.age:
//   scripts/local-data/backup_r2_live.py rejects the whole nightly/ listing
//   when any other key appears there. manual/ and nightly-extra/ are not
//   under nightly/ and are never rotated.
//
//   rotate: which nightly/ keys may be deleted after a successful upload.
//     The newest KEEP generations (by key name) are never deleted, so a pause
//     longer than the retention window cannot wipe every old generation on the
//     first run after resuming. Outside those, only keys whose LastModified is
//     at or before the cutoff (UTC midnight, DAYS days ago) are deleted. Keys
//     that are not in the nightly date form are never deleted. Rotation is
//     refused when the just-uploaded key is missing from the listing, when its
//     listed size differs from the uploaded file, or when it is smaller than
//     MIN_RATIO of the previous generation.
//
// Output is keys only. No credentials or bucket names are printed.

import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { pathToFileURL } from 'node:url'

const NIGHTLY_RE = /^nightly\/(\d{4}-\d\d-\d\d)\.dump\.gz\.age$/
const EVENTS = new Set(['schedule', 'workflow_dispatch'])
const DAY_MS = 24 * 60 * 60 * 1000

function parseNow(now) {
  const ms = typeof now === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?Z$/.test(now) ? Date.parse(now) : NaN
  if (!Number.isFinite(ms)) throw new Error('now must be an ISO 8601 UTC time')
  return new Date(ms)
}

function stamp(date) {
  return date.toISOString().slice(0, 19).replace(/[-:]/g, '').replace(/^(\d{4})(\d\d)(\d\d)/, '$1-$2-$3') + 'Z'
}

export function uploadKey({ event, now, runId, attempt, exists = false }) {
  if (!EVENTS.has(event)) throw new Error('event must be schedule or workflow_dispatch')
  if (!/^\d{1,20}$/.test(String(runId))) throw new Error('run id must be digits')
  if (!/^\d{1,6}$/.test(String(attempt))) throw new Error('attempt must be digits')
  const date = parseNow(now)
  const suffix = `${stamp(date)}-${runId}-${attempt}.dump.gz.age`
  if (event === 'workflow_dispatch') return `manual/${suffix}`
  if (exists) return `nightly-extra/${suffix}`
  return `nightly/${date.toISOString().slice(0, 10)}.dump.gz.age`
}

export function planRotation({ listing, now, currentKey, currentSize, keep = 30, days = 30, minRatio = 0.5 }) {
  if (!Number.isInteger(keep) || keep < 1) throw new Error('keep must be an integer of at least 1')
  if (!Number.isInteger(days) || days < 1) throw new Error('days must be an integer of at least 1')
  if (!(minRatio > 0 && minRatio <= 1)) throw new Error('minRatio must be in (0, 1]')
  if (!NIGHTLY_RE.test(String(currentKey))) throw new Error('current key must be a nightly date key')
  if (!Number.isInteger(currentSize) || currentSize <= 0) throw new Error('current size must be a positive integer')
  const nowDate = parseNow(now)
  const day = new Date(Date.UTC(nowDate.getUTCFullYear(), nowDate.getUTCMonth(), nowDate.getUTCDate()))
  const cutoff = day.getTime() - days * DAY_MS

  const contents = listing && Array.isArray(listing.Contents) ? listing.Contents : []
  const nightly = []
  for (const item of contents) {
    if (!item || typeof item.Key !== 'string' || !NIGHTLY_RE.test(item.Key)) continue
    const modified = typeof item.LastModified === 'string' ? Date.parse(item.LastModified) : NaN
    if (!Number.isFinite(modified)) throw new Error('listing has an invalid LastModified')
    if (!Number.isInteger(item.Size) || item.Size < 0) throw new Error('listing has an invalid Size')
    nightly.push({ key: item.Key, modified, size: item.Size })
  }
  nightly.sort((a, b) => (a.key < b.key ? 1 : a.key > b.key ? -1 : 0))

  const current = nightly.find((item) => item.key === currentKey)
  if (!current) throw new Error('current upload is not in the listing; refusing to rotate')
  if (current.size !== currentSize) throw new Error('listed size of the current upload differs from the uploaded file')
  const previous = nightly.find((item) => item.key < currentKey)
  if (previous && current.size < previous.size * minRatio) {
    throw new Error('current upload is much smaller than the previous generation; refusing to rotate')
  }

  return nightly
    .slice(keep)
    .filter((item) => item.key !== currentKey && item.modified <= cutoff)
    .map((item) => item.key)
}

function main(argv) {
  const [command, ...rest] = argv
  if (command === 'upload-key') {
    const { values } = parseArgs({
      args: rest,
      options: {
        event: { type: 'string' }, now: { type: 'string' }, 'run-id': { type: 'string' },
        attempt: { type: 'string' }, exists: { type: 'boolean', default: false },
      },
    })
    console.log(uploadKey({ event: values.event, now: values.now, runId: values['run-id'], attempt: values.attempt, exists: values.exists }))
    return
  }
  if (command === 'rotate') {
    const { values } = parseArgs({
      args: rest,
      options: {
        listing: { type: 'string' }, now: { type: 'string' }, 'current-key': { type: 'string' },
        'current-size': { type: 'string' }, keep: { type: 'string', default: '30' },
        days: { type: 'string', default: '30' }, 'min-ratio': { type: 'string', default: '0.5' },
      },
    })
    if (!values.listing) throw new Error('--listing is required')
    const raw = readFileSync(values.listing, 'utf8').trim()
    const listing = raw === '' ? {} : JSON.parse(raw)
    const keys = planRotation({
      listing,
      now: values.now,
      currentKey: values['current-key'],
      currentSize: Number(values['current-size']),
      keep: Number(values.keep),
      days: Number(values.days),
      minRatio: Number(values['min-ratio']),
    })
    if (keys.length) console.log(keys.join('\n'))
    return
  }
  throw new Error('usage: nightly-backup-plan.mjs <upload-key|rotate> [options]')
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    main(process.argv.slice(2))
  } catch (err) {
    console.error(`nightly-backup-plan: ${err instanceof SyntaxError ? 'listing is not valid JSON' : err.message}`)
    process.exitCode = 1
  }
}
