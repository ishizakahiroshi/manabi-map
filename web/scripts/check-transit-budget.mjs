#!/usr/bin/env node
/**
 * 到達圏データの容量バジェット検査（next-services T05-02）
 *
 * 目的は「増えたら気づく」こと。中高生のモバイル回線の残量を守る製品の原則
 * （docs/reference_manabi-map-operating-rules.md「通信量（ギガ）」）のうち、
 * 到達圏のバッチ出力（scripts/transit/run-batch.ts）が配信物として作る
 * `reach/<学校 ID>.bin` と `reach-index.json` の大きさを機械で止める。
 * check-payload-budget.mjs と同じく、比較には gzip level 9 のサイズを使う
 * （配信は Cloudflare が圧縮する前提。.bin 自体は gzip しない）。
 *
 * 上限の決め方（叩き台は spec-reach-format.md 5 節、実測は T05-01 の群馬 83 校）:
 *   1 校の .bin     : 失敗 8,192 B / 目標 4,096 B（超えたら警告だけ）。群馬の最大は 359 B。
 *   県の索引 json   : 失敗 30,000 B、かつ 2,048 B + 200 B × 校数。群馬は 4,952 B（83 校）。
 * 実測の 10 倍以上の余裕を持たせてある。理由は、今は事業者が 4 件で、
 * 路線が増えると 60 分圏が広がり 1 校の大きさが一気に増えるため。
 * 余裕が大きいので「少し増えた」ではなく「形が変わった（飛び地・穴だらけ）」を捕まえる網。
 *
 * 使い方: node scripts/check-transit-budget.mjs --dir <バッチの出力先> [--json]
 * 終了コード: 0 上限内 / 1 上限超え・整合の不備 / 2 入力の不備（置き場・索引が無い・壊れている）
 */
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { gzipSync } from 'node:zlib'
import { pathToFileURL } from 'node:url'

export const TRANSIT_BUDGET = Object.freeze({
  schoolFileFail: 8_192,
  schoolFileTarget: 4_096,
  indexFail: 30_000,
  indexFixed: 2_048,
  indexPerSchool: 200,
})

/** 入力の不備（置き場が無い・索引が壊れている）。上限超えとは終了コードを分ける。 */
export class InputError extends Error {}

const gz = (buf) => gzipSync(buf, { level: 9 }).length

/** 出力先 dir を読んで検査結果を返す。投げるのは InputError だけ。 */
export function checkTransitBudget(dir, budget = TRANSIT_BUDGET) {
  const root = resolve(dir)
  if (!existsSync(root) || !statSync(root).isDirectory()) throw new InputError(`出力先がありません: ${root}`)
  const indexPath = join(root, 'reach-index.json')
  if (!existsSync(indexPath)) throw new InputError(`reach-index.json がありません: ${root}`)
  const indexBuf = readFileSync(indexPath)
  let index
  try {
    index = JSON.parse(indexBuf.toString('utf8'))
  } catch {
    throw new InputError('reach-index.json が JSON として読めません')
  }
  if (!index || !Array.isArray(index.schools)) throw new InputError('reach-index.json に schools の配列がありません')
  const reachDir = join(root, 'reach')
  if (!existsSync(reachDir) || !statSync(reachDir).isDirectory()) throw new InputError(`reach/ がありません: ${root}`)
  const onDisk = readdirSync(reachDir).filter((n) => n.endsWith('.bin'))
  if (onDisk.length === 0 && index.schools.length === 0) throw new InputError('学校が 0 校です（空の出力）')

  const failures = []
  const warnings = []
  const files = []
  const listed = new Set()
  for (const s of index.schools) {
    const name = typeof s?.file === 'string' ? s.file : null
    if (!name || name.includes('/') || name.includes('\\') || !name.endsWith('.bin')) {
      failures.push(`索引の file が不正です: ${JSON.stringify(s?.file)}`)
      continue
    }
    listed.add(name)
    const p = join(reachDir, name)
    if (!existsSync(p)) {
      failures.push(`索引にある ${name} が reach/ にありません`)
      continue
    }
    const buf = readFileSync(p)
    if (buf.length === 0) {
      failures.push(`${name} が 0 バイトです（壊れています）`)
      continue
    }
    const size = gz(buf)
    files.push({ file: name, raw: buf.length, gzip: size })
    if (size > budget.schoolFileFail) {
      failures.push(`${name} が上限を超えました: ${size} B > ${budget.schoolFileFail} B（gzip）`)
    } else if (size > budget.schoolFileTarget) {
      warnings.push(`${name} が目標を超えています: ${size} B > ${budget.schoolFileTarget} B（上限内）`)
    }
  }
  for (const n of onDisk) if (!listed.has(n)) failures.push(`reach/${n} が索引にありません（配信されない残骸）`)

  const n = index.schools.length
  const indexGzip = gz(indexBuf)
  const indexLimit = Math.min(budget.indexFail, budget.indexFixed + budget.indexPerSchool * n)
  if (indexGzip > indexLimit) {
    failures.push(
      `reach-index.json が上限を超えました: ${indexGzip} B > ${indexLimit} B（gzip。絶対上限 ${budget.indexFail} B、` +
        `${budget.indexFixed} B + ${budget.indexPerSchool} B × ${n} 校）`,
    )
  }
  const largest = files.reduce((a, f) => (a && a.gzip >= f.gzip ? a : f), null)
  return { schools: n, files, largest, indexGzip, indexLimit, failures, warnings, budget }
}

function main() {
  const argv = process.argv.slice(2)
  const i = argv.indexOf('--dir')
  if (i < 0 || !argv[i + 1]) {
    console.error('[transit-budget] --dir <バッチの出力先> が必要です')
    process.exit(2)
  }
  let r
  try {
    r = checkTransitBudget(argv[i + 1])
  } catch (e) {
    if (!(e instanceof InputError)) throw e
    console.error(`[transit-budget] ${e.message}`)
    process.exit(2)
  }
  if (argv.includes('--json')) {
    console.log(JSON.stringify({ ...r, files: undefined, fileCount: r.files.length }, null, 2))
  } else {
    const L = r.largest
    console.log('transit budget (gzip level 9):')
    if (L) console.log(`  1 校の最大 ${L.gzip} B / ${r.budget.schoolFileFail} B (${Math.round((L.gzip / r.budget.schoolFileFail) * 100)}%)  ${L.file}`)
    console.log(`  索引       ${r.indexGzip} B / ${r.indexLimit} B (${Math.round((r.indexGzip / r.indexLimit) * 100)}%)  ${r.schools} 校`)
  }
  for (const w of r.warnings) console.warn(`[transit-budget] 警告: ${w}`)
  if (r.failures.length) {
    for (const f of r.failures) console.error(`[transit-budget] ${f}`)
    console.error('[transit-budget] 上限は「増えたら気づく」ための網です。上げる前に、利用者の通信量への影響を判断してください。')
    process.exit(1)
  }
  console.log('[transit-budget] OK: すべて上限内。')
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main()
