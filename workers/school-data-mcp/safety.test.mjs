import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { afterEach, beforeEach, test } from 'node:test'
import worker, { resetCacheForTests } from './index.mjs'
import { findDeviationLeak, findDeviationText } from '../../web/scripts/verify-static-output.mjs'

// 合成データだけ。
const ORIGIN = 'https://data.example.test'
const KEY_A = 'school-00000000-0000-4000-8000-00000000000a'
const KEY_B = 'school-00000000-0000-4000-8000-00000000000b'
const SOURCE = { fact_kind_code: 'admission_statistics', official_url: 'https://example.test/doc.pdf', doc_title: '合成', published_at: '2026-01-01' }
const mk = (key, kana, extra = {}) => ({
  record_key: key, name: `合成${kana}高校`, name_kana: kana, ownership: 'prefectural', gender_type: 'coed',
  prefecture: '合成県', city: '合成市', official_url: 'https://example.test/' + kana, course_times: ['fulltime'],
  is_integrated: false, departments: [{ name: '普通' }], provenance: { official_url: 'https://example.test/p' }, ...extra,
})
const DATASET = {
  version: '9.9.9', api_version: 'v1', generated_at: '2026-02-01T00:00:00Z', prefectures: { testland: 2 },
  license: 'CC BY-SA 4.0', license_url: 'https://example.test/license', attribution: '合成の出典表記',
}
let schools
const realFetch = globalThis.fetch
beforeEach(() => {
  resetCacheForTests()
  schools = [
    mk(KEY_A, 'あるふぁ', {
      total_students: 300,
      admission_recruitment_units: [{ unit_key: 'u', unit_kind_code: 'course', label: '普通', course_time: 'fulltime', statistics: [{ year: 2025, scope_key: 'k', capacity: 80, applicants: 90, sources: [SOURCE] }] }],
    }),
    mk(KEY_B, 'べーた'),
  ]
  globalThis.fetch = async (url) => {
    const u = String(url)
    if (u === `${ORIGIN}/api/v1/dataset.json`) return new Response(JSON.stringify(DATASET))
    if (u === `${ORIGIN}/api/v1/schools/testland.json`) return new Response(JSON.stringify({ schools }))
    return new Response('no', { status: 404 })
  }
})
afterEach(() => {
  globalThis.fetch = realFetch
})

const env = { DATA_ORIGIN: ORIGIN }
const post = (body, e = env, init = {}) => worker.fetch(new Request('https://mcp.example.test/mcp', { method: 'POST', body: typeof body === 'string' ? body : JSON.stringify(body), ...init }), e)
const callTool = async (name, args, e = env) => (await (await post({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }, e)).json()).result

const ALL_CALLS = [
  ['search_schools', { prefecture: 'testland' }],
  ['get_school', { prefecture: 'testland', record_key: KEY_A }],
  ['get_admission_stats', { prefecture: 'testland', record_key: KEY_A }],
  ['compare_schools', { schools: [{ prefecture: 'testland', record_key: KEY_A }, { prefecture: 'testland', record_key: KEY_B }] }],
]

test('全ツールの応答に、公開 API 検査（findDeviationLeak / findDeviationText）を掛けても引っかからない', async () => {
  for (const [name, args] of ALL_CALLS) {
    const r = await callTool(name, args)
    assert.equal(r.isError, undefined, name)
    assert.equal(findDeviationLeak(r.structuredContent), null, name)
    assert.equal(findDeviationText(r.structuredContent), null, name)
    assert.equal(findDeviationLeak(JSON.parse(r.content[0].text)), null, name)
  }
  const list = await (await post({ jsonrpc: '2.0', id: 2, method: 'tools/list' })).json()
  assert.equal(findDeviationLeak(list), null)
  assert.equal(findDeviationText(list), null)
})

test('検査の食い違いが無い: 汚染データは公開 API 検査が見つけるものを、Worker も必ず止める', async () => {
  const dirt = [
    { deviation_value: 50 }, // キー名
    { name_extra: '偏差値 55' }, // 文字列
    { departments: [{ name: 'Deviation科' }] }, // 入れ子の文字列
  ]
  for (const extra of dirt) {
    resetCacheForTests()
    schools = [mk(KEY_A, 'あるふぁ', extra), mk(KEY_B, 'べーた')]
    const upstream = { schools }
    assert.ok(findDeviationLeak(upstream) || findDeviationText(upstream), '公開側の検査が見つける汚染')
    const r = await callTool('get_school', { prefecture: 'testland', record_key: KEY_A })
    assert.equal(r.isError, true)
    assert.equal(r.structuredContent.error.code, 'internal_policy_violation')
  }
})

test('入力の上限: 文字数・件数・ID・メソッド名・バッチ', async () => {
  const long = await callTool('search_schools', { prefecture: 'testland', department_keyword: 'あ'.repeat(31) })
  assert.equal(long.structuredContent.error.code, 'invalid_input')
  const many = await callTool('compare_schools', { schools: Array(5).fill({ prefecture: 'testland', record_key: KEY_A }) })
  assert.equal(many.structuredContent.error.code, 'invalid_input')
  const badId = await (await post({ jsonrpc: '2.0', id: { a: 1 }, method: 'ping' })).json()
  assert.equal(badId.error.code, -32600)
  const longMethod = await (await post({ jsonrpc: '2.0', id: 1, method: 'x'.repeat(65) })).json()
  assert.equal(longMethod.error.code, -32601)
  const batch = await post(Array.from({ length: 9 }, (_, i) => ({ jsonrpc: '2.0', id: i + 1, method: 'ping' })))
  assert.equal(batch.status, 400)
  const bigBody = await post('x'.repeat(16 * 1024 + 1))
  assert.equal(bigBody.status, 413)
  const declared = await post('{}', env, { headers: { 'content-length': String(1024 * 1024) } })
  assert.equal(declared.status, 413)
})

test('応答サイズの上限: 大きすぎる応答は response_too_large で、中身を返さない', async () => {
  schools = [mk(KEY_A, 'あるふぁ', { padding: 'あ'.repeat(300 * 1024) }), mk(KEY_B, 'べーた')]
  const r = await callTool('get_school', { prefecture: 'testland', record_key: KEY_A })
  assert.equal(r.isError, true)
  assert.equal(r.structuredContent.error.code, 'response_too_large')
  assert.equal(r.content[0].text.length < 1000, true)
})

test('レート制限: 利用者ごと（IP と日付の hash）と全体の非常止めの 2 段。拒否で 429、無い・壊れていれば素通し、IP・UA をそのまま渡さない', async () => {
  const perKeys = []
  const globalKeys = []
  const per = (ok) => ({ limit: async (o) => (perKeys.push(o), { success: ok }) })
  const glob = (ok) => ({ limit: async (o) => (globalKeys.push(o), { success: ok }) })
  const from = (ip) => ({ headers: { 'cf-connecting-ip': ip, 'user-agent': 'synthetic-agent' } })
  const ping = { jsonrpc: '2.0', id: 1, method: 'ping' }
  const denied = await post(ping, { ...env, RATE_LIMITER: per(false), RATE_LIMITER_GLOBAL: glob(true) }, from('203.0.113.9'))
  assert.equal(denied.status, 429)
  assert.equal(denied.headers.get('retry-after'), '60')
  assert.equal((await post(ping, { ...env, RATE_LIMITER: per(true), RATE_LIMITER_GLOBAL: glob(false) }, from('203.0.113.9'))).status, 429)
  assert.equal((await post(ping, { ...env, RATE_LIMITER: per(true), RATE_LIMITER_GLOBAL: glob(true) }, from('203.0.113.10'))).status, 200)
  assert.equal((await post(ping)).status, 200)
  const broken = { limit: async () => { throw new Error('down') } }
  assert.equal((await post(ping, { ...env, RATE_LIMITER: broken, RATE_LIMITER_GLOBAL: broken }, from('203.0.113.9'))).status, 200)
  assert.equal(perKeys.length, 3)
  assert.equal(globalKeys.length, 2)
  // 同じ IP・同じ日は同じ鍵、別の IP は別の鍵（1 人の大量アクセスで他の人まで止めない）。
  assert.equal(perKeys[0].key, perKeys[1].key)
  assert.notEqual(perKeys[0].key, perKeys[2].key)
  for (const k of [...perKeys, ...globalKeys]) {
    assert.deepEqual(Object.keys(k), ['key'])
    assert.equal(/203\.0\.113|synthetic-agent/.test(JSON.stringify(k)), false)
  }
  assert.equal(new Set(globalKeys.map((k) => k.key)).size, 1)
})

test('ログ: 問い合わせの内容を一切出力しない（console を捕まえる）', async () => {
  const lines = []
  const names = ['log', 'info', 'warn', 'error', 'debug']
  const saved = names.map((n) => console[n])
  for (const n of names) console[n] = (...a) => lines.push(a.map(String).join(' '))
  try {
    await callTool('search_schools', { prefecture: 'testland', city: 'ひみつの市名' })
    await callTool('search_schools', { prefecture: 'testland', ownership: 'ひみつの値' })
    await callTool('get_school', { prefecture: 'testland', record_key: KEY_A })
    await post('{ひみつの壊れた本文')
  } finally {
    names.forEach((n, i) => { console[n] = saved[i] })
  }
  assert.equal(lines.join('\n').includes('ひみつ'), false)
  assert.equal(lines.length, 0)
  const src = await readFile(new URL('./index.mjs', import.meta.url), 'utf8')
  assert.equal(/\bconsole\s*\./.test(src), false)
})
