// 総合入口（manabi-map.app）の Worker を一時フォルダへ生成し、workers/apex-portal/verify.mjs の検査を通す。
// 検査は fetch を差し替えるので、外への通信はしない。
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { test } from 'node:test'

const portal = resolve(import.meta.dirname, '../../workers/apex-portal')
const verify = (worker) => spawnSync(process.execPath, [join(portal, 'verify.mjs'), worker], { encoding: 'utf8', timeout: 60_000 })

test('総合入口の Worker を生成して、経路・行き先・CSP・公開データの中継の検査に通る', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'apex-portal-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const worker = join(dir, 'worker.mjs')
  execFileSync(process.execPath, [join(portal, 'build.mjs'), worker], { encoding: 'utf8', timeout: 60_000 })
  const ok = verify(worker)
  assert.equal(ok.status, 0, ok.stderr)

  // 検査が素通りしていないこと: 共有のリンクの行き先を変えた Worker は落ちる
  const broken = join(dir, 'broken.mjs')
  writeFileSync(broken, readFileSync(worker, 'utf8').replace('https://line.me/R/share', 'https://example.com/share'))
  assert.notEqual(verify(broken).status, 0)
})
