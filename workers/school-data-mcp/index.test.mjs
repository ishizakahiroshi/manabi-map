import assert from 'node:assert/strict'
import { afterEach, beforeEach, test } from 'node:test'
import worker, { findDeviation, resetCacheForTests } from './index.mjs'

// 合成データだけ（実在の学校名・URL を使わない）。
const ORIGIN = 'https://data.example.test'
const KEY_A = 'school-00000000-0000-4000-8000-00000000000a'
const KEY_B = 'school-00000000-0000-4000-8000-00000000000b'
const KEY_C = 'school-00000000-0000-4000-8000-00000000000c'
const SOURCE = {
  fact_kind_code: 'admission_statistics',
  official_url: 'https://example.test/doc/a.pdf',
  doc_title: '合成の資料',
  published_at: '2026-01-01',
  source_page_or_table: 'p1',
  last_verified_at: '2026-02-01',
}

function school(key, kana, extra = {}) {
  return {
    id: '11111111-1111-4111-8111-111111111111',
    record_key: key,
    name: `合成${kana}高校`,
    name_kana: kana,
    type: 'high',
    ownership: 'prefectural',
    gender_type: 'coed',
    prefecture: '合成県',
    city: '合成市',
    official_url: 'https://example.test/' + kana,
    course_times: ['fulltime'],
    is_integrated: false,
    departments: [{ name: '普通' }],
    provenance: { official_url: 'https://example.test/p', last_built_at: '2026-02-01', field_sources: [] },
    ...extra,
  }
}

const DATASET = {
  version: '9.9.9',
  api_version: 'v1',
  generated_at: '2026-02-01T00:00:00Z',
  school_count: 3,
  prefectures: { testland: 3 },
  license: 'CC BY-SA 4.0',
  license_url: 'https://example.test/license',
  attribution: '合成データの出典表記',
}
const SCHOOLS = [
  school(KEY_B, 'べーた', { city: '別市', departments: [{ name: '商業' }] }),
  school(KEY_A, 'あるふぁ', {
    total_students: 300,
    lifecycle: { lifecycle_status_code: 'active', recruitment_status_code: 'recruiting' },
    admission_recruitment_units: [
      {
        unit_key: 'u1',
        unit_kind_code: 'course',
        label: '普通',
        course_time: 'fulltime',
        statistics: [
          { year: 2025, selection_stage_code: 's1', selection_track_code: 't1', scope_key: 'k', capacity: 80, applicants: 90, sources: [SOURCE] },
          { year: 2024, selection_stage_code: 's1', selection_track_code: 't1', scope_key: 'k', capacity: 80, applicants: 85, sources: [SOURCE] },
        ],
      },
    ],
  }),
  school(KEY_C, 'ガンマ', { lifecycle: { lifecycle_status_code: 'closed', recruitment_status_code: 'stopped' } }),
]

const realFetch = globalThis.fetch
let hits
function installFetch(overrides = {}) {
  hits = []
  globalThis.fetch = async (url) => {
    hits.push(String(url))
    const body = overrides[String(url)] ?? {
      [`${ORIGIN}/api/v1/dataset.json`]: DATASET,
      [`${ORIGIN}/api/v1/schools/testland.json`]: { api_version: 'v1', prefecture: '合成県', count: 3, schools: SCHOOLS },
    }[String(url)]
    return body === undefined ? new Response('no', { status: 404 }) : new Response(JSON.stringify(body), { status: 200 })
  }
}
beforeEach(() => {
  resetCacheForTests()
  installFetch()
})
afterEach(() => {
  globalThis.fetch = realFetch
})

const env = { DATA_ORIGIN: ORIGIN }
async function rpc(method, params, id = 1, e = env) {
  const res = await worker.fetch(
    new Request('https://mcp.example.test/mcp', { method: 'POST', body: JSON.stringify({ jsonrpc: '2.0', id, method, params }) }),
    e,
  )
  return { res, body: res.status === 202 ? null : await res.json() }
}
const call = async (name, args, e = env) => (await rpc('tools/call', { name, arguments: args }, 1, e)).body.result

test('tools/list は 5 ツールを返し、すべて readOnlyHint', async () => {
  const { body } = await rpc('tools/list')
  assert.deepEqual(body.result.tools.map((t) => t.name), ['search_schools', 'get_school', 'get_admission_stats', 'compare_schools', 'get_reach'])
  for (const tool of body.result.tools) {
    assert.equal(tool.annotations.readOnlyHint, true)
    assert.equal(tool.inputSchema.additionalProperties, false)
  }
})

test('initialize / ping / 通知 / 未知メソッド', async () => {
  const init = await rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'x', version: '1' } })
  assert.equal(init.body.result.protocolVersion, '2025-06-18')
  assert.ok(init.body.result.capabilities.tools)
  assert.deepEqual((await rpc('ping')).body.result, {})
  const note = await worker.fetch(new Request('https://x.test/mcp', { method: 'POST', body: JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) }), env)
  assert.equal(note.status, 202)
  assert.equal((await rpc('nope')).body.error.code, -32601)
  assert.equal((await worker.fetch(new Request('https://x.test/mcp'), env)).status, 405)
  assert.equal((await worker.fetch(new Request('https://x.test/other'), env)).status, 404)
  assert.equal((await worker.fetch(new Request('https://x.test/mcp', { method: 'POST', body: '{' }), env)).status, 400)
})

test('search_schools: 出典とデータ版が入り、閉校は既定で除き、かな順に並ぶ', async () => {
  const r = await call('search_schools', { prefecture: 'testland' })
  assert.equal(r.isError, undefined)
  const p = r.structuredContent
  assert.equal(p.data_version.dataset_version, '9.9.9')
  assert.equal(p.data_version.generated_at, DATASET.generated_at)
  assert.equal(p.sources.attribution, DATASET.attribution)
  assert.equal(p.sources.dataset_url, `${ORIGIN}/api/v1/dataset.json`)
  assert.deepEqual(p.sources.api_urls, [`${ORIGIN}/api/v1/schools/testland.json`])
  assert.equal(p.order, 'name_kana ascending, then record_key')
  assert.deepEqual(p.result.schools.map((s) => s.record_key), [KEY_A, KEY_B])
  assert.equal(p.result.schools[0].prefecture_slug, 'testland')
  assert.equal(p.result.total_matched, 2)
  assert.equal(JSON.parse(r.content[0].text).data_version.dataset_version, '9.9.9')
})

test('search_schools: 絞り込み・limit・truncated', async () => {
  const closed = (await call('search_schools', { prefecture: 'testland', lifecycle_status: 'closed' })).structuredContent.result
  assert.deepEqual(closed.schools.map((s) => s.record_key), [KEY_C])
  const biz = (await call('search_schools', { prefecture: 'testland', department_keyword: '商業' })).structuredContent.result
  assert.deepEqual(biz.schools.map((s) => s.record_key), [KEY_B])
  const city = (await call('search_schools', { prefecture: 'testland', city: '別市' })).structuredContent.result
  assert.equal(city.total_matched, 1)
  const page = (await call('search_schools', { prefecture: 'testland', limit: 1 })).structuredContent.result
  assert.equal(page.truncated, true)
  assert.equal(page.total_matched, 2)
})

test('get_school: 詳細に出典があり、入試統計は含めず has_admission_stats だけ', async () => {
  const p = (await call('get_school', { prefecture: 'testland', record_key: KEY_A })).structuredContent
  assert.equal(p.result.school.record_key, KEY_A)
  assert.equal(p.result.school.has_admission_stats, true)
  assert.equal(p.result.school.admission_recruitment_units, undefined)
  assert.ok(p.result.school.provenance.official_url)
  assert.equal(p.sources.attribution, DATASET.attribution)
  const missing = await call('get_school', { prefecture: 'testland', record_key: 'school-00000000-0000-4000-8000-0000000000ff' })
  assert.equal(missing.isError, true)
  assert.equal(missing.structuredContent.error.code, 'not_found')
})

test('get_admission_stats: 出典 URL を残し、年度で絞り、評価語を付けない', async () => {
  const all = (await call('get_admission_stats', { prefecture: 'testland', record_key: KEY_A })).structuredContent
  assert.equal(all.result.units[0].statistics.length, 2)
  assert.equal(all.result.units[0].statistics[0].sources[0].official_url, SOURCE.official_url)
  assert.equal(all.result.note.includes('優劣'), true)
  assert.equal(JSON.stringify(all).includes('ratio'), false)
  const y = (await call('get_admission_stats', { prefecture: 'testland', record_key: KEY_A, year: 2024 })).structuredContent
  assert.deepEqual(y.result.units[0].statistics.map((s) => s.year), [2024])
  const none = (await call('get_admission_stats', { prefecture: 'testland', record_key: KEY_B })).structuredContent
  assert.deepEqual(none.result.units, [])
})

test('compare_schools: 入力順・事実の行だけ', async () => {
  const p = (await call('compare_schools', { schools: [{ prefecture: 'testland', record_key: KEY_B }, { prefecture: 'testland', record_key: KEY_A }] })).structuredContent
  assert.equal(p.order, 'input order')
  assert.deepEqual(p.result.schools.map((s) => s.record_key), [KEY_B, KEY_A])
  const students = p.result.rows.find((r) => r.field === 'total_students')
  assert.deepEqual(students.values, [null, 300])
  assert.equal(p.sources.dataset_url.length > 0, true)
})

test('入力検証: 不正な入力は invalid_input で、値をメッセージに返さない', async () => {
  const bad = [
    ['search_schools', {}],
    ['search_schools', { prefecture: 'Bad_Slug' }],
    ['search_schools', { prefecture: 'testland', limit: 51 }],
    ['search_schools', { prefecture: 'testland', offset: -1 }],
    ['search_schools', { prefecture: 'testland', ownership: 'secret-value-xyz' }],
    ['search_schools', { prefecture: 'testland', sort: 'rank' }],
    ['search_schools', { prefecture: 'testland', city: 'あ'.repeat(41) }],
    ['search_schools', { prefecture: 'testland', home_address: 'x' }],
    ['get_school', { prefecture: 'testland' }],
    ['get_school', { prefecture: 'testland', record_key: '11111111-1111-4111-8111-111111111111' }],
    ['get_admission_stats', { prefecture: 'testland', record_key: KEY_A, year: 1999 }],
    ['compare_schools', { schools: [{ prefecture: 'testland', record_key: KEY_A }] }],
    ['compare_schools', { schools: Array(5).fill({ prefecture: 'testland', record_key: KEY_A }) }],
  ]
  for (const [name, args] of bad) {
    const r = await call(name, args)
    assert.equal(r.isError, true, `${name} ${JSON.stringify(args)}`)
    assert.equal(r.structuredContent.error.code, 'invalid_input')
    assert.equal(r.content[0].text.includes('secret-value-xyz'), false)
  }
  assert.equal((await rpc('tools/call', { name: 'nope', arguments: {} })).body.error.code, -32602)
})

test('県が未収録なら prefecture_not_covered、取得元が落ちたら upstream_unavailable', async () => {
  assert.equal((await call('search_schools', { prefecture: 'nowhere' })).structuredContent.error.code, 'prefecture_not_covered')
  resetCacheForTests()
  installFetch({ [`${ORIGIN}/api/v1/dataset.json`]: undefined })
  globalThis.fetch = async () => new Response('x', { status: 500 })
  assert.equal((await call('search_schools', { prefecture: 'testland' })).structuredContent.error.code, 'upstream_unavailable')
  resetCacheForTests()
  assert.equal((await call('search_schools', { prefecture: 'testland' }, {})).structuredContent.error.code, 'upstream_unavailable')
})

test('同じ URL は短時間キャッシュされる', async () => {
  await call('search_schools', { prefecture: 'testland' })
  await call('get_school', { prefecture: 'testland', record_key: KEY_A })
  assert.equal(hits.filter((u) => u.endsWith('/schools/testland.json')).length, 1)
  assert.equal(hits.filter((u) => u.endsWith('/dataset.json')).length, 1)
})

test('偏差値相当の項目は応答に出ない（正常データ・汚染データの両方）', async () => {
  const outputs = [
    await call('search_schools', { prefecture: 'testland' }),
    await call('get_school', { prefecture: 'testland', record_key: KEY_A }),
    await call('get_admission_stats', { prefecture: 'testland', record_key: KEY_A }),
    await call('compare_schools', { schools: [{ prefecture: 'testland', record_key: KEY_A }, { prefecture: 'testland', record_key: KEY_B }] }),
  ]
  for (const out of outputs) assert.equal(findDeviation(out), false)
  assert.equal(findDeviation(JSON.stringify(outputs)), false)

  // 上流の合成データに禁止語が混ざったら、応答を返さず固定エラーにする。
  resetCacheForTests()
  const dirty = SCHOOLS.map((s) => (s.record_key === KEY_A ? { ...s, deviation_value: 50 } : s))
  installFetch({ [`${ORIGIN}/api/v1/schools/testland.json`]: { schools: dirty } })
  const r = await call('get_school', { prefecture: 'testland', record_key: KEY_A })
  assert.equal(r.isError, true)
  assert.equal(r.structuredContent.error.code, 'internal_policy_violation')
  assert.equal(r.content[0].text.includes('50'), false)
  assert.equal(findDeviation({ a: '偏差値' }), true)
  assert.equal(findDeviation({ deviation_x: 1 }), true)
})

test('ツール定義に偏差値・順位・個人データの引数が無い', () => {
  return rpc('tools/list').then(({ body }) => {
    const names = JSON.stringify(body.result.tools)
    assert.equal(findDeviation(body.result.tools), false)
    for (const word of ['rank', 'sort', 'score', 'address', 'latitude', 'favorite', 'memo']) {
      assert.equal(names.includes(`"${word}`), false, word)
    }
  })
})
