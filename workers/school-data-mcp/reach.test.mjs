import assert from 'node:assert/strict'
import { afterEach, beforeEach, test } from 'node:test'
import worker, { resetCacheForTests } from './index.mjs'

// 合成データだけ。外部へ通信しない（fetch は差し替える）。
const ORIGIN = 'https://data.example.test'
const DATASET = {
  version: '9.9.9',
  api_version: 'v1',
  generated_at: '2026-02-01T00:00:00Z',
  prefectures: { testland: 3 },
  license: 'CC BY-SA 4.0',
  license_url: 'https://example.test/license',
  attribution: '合成データの出典表記',
}
const GENERATION = 20261201

// reach-grid-1 を手で組む（spec-reach-format.md 3 節）。codes は行優先の 0〜3。
function varint(n) {
  const out = []
  let v = n
  while (v >= 0x80) {
    out.push((v % 0x80) | 0x80)
    v = Math.floor(v / 0x80)
  }
  out.push(v)
  return out
}
function makeBin({ generation = GENERATION, i0, j0, h, w, codes, magic = [0x52, 0x47], version = 1, extra = [] }) {
  const head = new Uint8Array(20)
  const view = new DataView(head.buffer)
  head[0] = magic[0]
  head[1] = magic[1]
  head[2] = version
  view.setUint32(4, generation, true)
  view.setUint32(8, i0, true)
  view.setUint32(12, j0, true)
  view.setUint16(16, h, true)
  view.setUint16(18, w, true)
  const runs = []
  for (let k = 0; k < codes.length; ) {
    let e = k
    while (e < codes.length && codes[e] === codes[k]) e++
    runs.push(...varint((e - k) * 4 + codes[k]))
    k = e
  }
  return new Uint8Array([...head, ...runs, ...extra])
}

// 3 行 × 4 列。行 0: 1 1 2 0 / 行 1: 1 1 2 3 / 行 2: 0 0 0 3
const I0 = 16000
const J0 = 50000
const CODES = [1, 1, 2, 0, 1, 1, 2, 3, 0, 0, 0, 3]
const BIN = makeBin({ i0: I0, j0: J0, h: 3, w: 4, codes: CODES })
const SOURCE = { id: 's1', name: '合成バス', attribution: '合成の出典表記', license: 'CC BY 4.0', url: 'https://example.test/gtfs' }
function indexDoc(over = {}) {
  return {
    format: 'reach-index-1',
    specVersion: 'reach-spec-1',
    generation: GENERATION,
    dataVersion: '2026-12-01',
    prefecture: 'testland',
    modes: ['bus'],
    representativeDay: { date: '2026-12-01' },
    validFrom: '2026-11-01',
    validTo: '2027-03-31',
    sources: [SOURCE],
    schools: [{ id: 'sch1', file: 'sch1.bin', lat: 36.4, lng: 139.0, i0: I0, j0: J0, h: 3, w: 4, cells: 8, bytes: BIN.length, bytesGzip: 30 }],
    ...over,
  }
}

const realFetch = globalThis.fetch
let hits
function installFetch(files) {
  hits = []
  globalThis.fetch = async (url) => {
    hits.push(String(url))
    const body = files[String(url)]
    if (body === undefined) return new Response('no', { status: 404 })
    return new Response(body instanceof Uint8Array ? body : JSON.stringify(body), { status: 200 })
  }
}
function standard(over = {}) {
  return {
    [`${ORIGIN}/api/v1/dataset.json`]: DATASET,
    [`${ORIGIN}/transit/reach/testland/reach-index.json`]: indexDoc(),
    [`${ORIGIN}/transit/reach/testland/sch1.bin`]: BIN,
    ...over,
  }
}
beforeEach(() => {
  resetCacheForTests()
  installFetch(standard())
})
afterEach(() => {
  globalThis.fetch = realFetch
})

const env = { DATA_ORIGIN: ORIGIN }
async function call(args, e = env) {
  const res = await worker.fetch(
    new Request('https://mcp.example.test/mcp', {
      method: 'POST',
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'get_reach', arguments: args } }),
    }),
    e,
  )
  return (await res.json()).result
}
const ok = { prefecture: 'testland', school_id: 'sch1' }

test('get_reach: 区分ごとの矩形・条件・出典・未確認の注意を返し、地点の引数は無い', async () => {
  const r = await call(ok)
  assert.equal(r.isError, undefined)
  const p = r.structuredContent
  const [b30, b45, b60] = p.result.bands
  assert.deepEqual(p.result.bands.map((b) => b.within_minutes), [30, 45, 60])
  // 30: 行 0〜1 の列 0〜1 が 1 つの矩形にまとまる
  assert.equal(b30.rectangles.length, 1)
  assert.deepEqual(b30.rectangles[0], {
    south: (I0 * 2250) / 1e6,
    west: (J0 * 2750) / 1e6,
    north: ((I0 + 2) * 2250) / 1e6,
    east: ((J0 + 2) * 2750) / 1e6,
  })
  assert.equal(b45.rectangles.length, 1) // 列 2 の行 0〜1
  assert.equal(b45.rectangles[0].west, ((J0 + 2) * 2750) / 1e6)
  assert.equal(b60.rectangles.length, 1) // 列 3 の行 1〜2
  assert.equal(b60.rectangles[0].south, ((I0 + 1) * 2250) / 1e6)
  assert.equal(b60.rectangles[0].north, ((I0 + 3) * 2250) / 1e6)
  assert.equal(p.result.rectangle_count, 3)
  assert.equal(p.result.conditions.arrive_by, '08:30')
  assert.equal(p.result.conditions.data_version, '2026-12-01')
  assert.equal(p.result.conditions.representative_day.date, '2026-12-01')
  assert.equal(p.result.status, 'unverified')
  assert.match(p.result.notes.join(''), /バスの時刻表データのある範囲だけ/)
  assert.match(p.result.notes.join(''), /未確認/)
  assert.equal(p.sources.reach_sources[0].attribution, '合成の出典表記')
  assert.equal(p.sources.reach_sources[0].license, 'CC BY 4.0')
  assert.equal(p.sources.attribution, DATASET.attribution)
  assert.ok(p.sources.reach_urls.some((u) => u.endsWith('/reach-index.json')))
  const tools = (await (await worker.fetch(new Request('https://x.test/mcp', { method: 'POST', body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list' }) }), env)).json()).result.tools
  const t = tools.find((x) => x.name === 'get_reach')
  assert.deepEqual(Object.keys(t.inputSchema.properties), ['prefecture', 'school_id'])
  assert.equal(t.annotations.readOnlyHint, true)
})

test('get_reach: 読み込み先は REACH_BASE で差し替えられ、キャッシュする', async () => {
  const base = 'https://reach.example.test/t'
  installFetch(standard({
    [`${base}/testland/reach-index.json`]: indexDoc(),
    [`${base}/testland/sch1.bin`]: BIN,
  }))
  const e = { ...env, REACH_BASE: `${base}/` }
  assert.equal((await call(ok, e)).isError, undefined)
  const before = hits.length
  assert.equal((await call(ok, e)).isError, undefined)
  assert.ok(hits.slice(before).every((u) => !u.includes('reach')), '2 回目は読み込み先を再取得しない')
  assert.ok(hits.some((u) => u.startsWith(base)))
  assert.equal((await call(ok, { ...env, REACH_BASE: 'http://insecure.example.test/x' })).structuredContent.error.code, 'reach_unavailable')
})

test('get_reach: 範囲外・未知の引数（地点など）・県の slug 欠落は入力エラー', async () => {
  for (const args of [
    { prefecture: 'testland' },
    { school_id: 'sch1' },
    { prefecture: 'TEST', school_id: 'sch1' },
    { prefecture: 'testland', school_id: '../x' },
    { prefecture: 'testland', school_id: 'a'.repeat(65) },
    { prefecture: 'testland', school_id: 'sch1', lat: 36.4, lng: 139.0 },
    { prefecture: 'testland', school_id: 'sch1', origin: '前橋駅' },
  ]) {
    const r = await call(args)
    assert.equal(r.isError, true, JSON.stringify(args))
    assert.equal(r.structuredContent.error.code, 'invalid_input')
  }
  assert.equal(hits.filter((u) => u.includes('reach')).length, 0)
})

test('get_reach: 対象外の県・存在しない学校', async () => {
  assert.equal((await call({ prefecture: 'otherland', school_id: 'sch1' })).structuredContent.error.code, 'prefecture_not_covered')
  assert.equal((await call({ prefecture: 'testland', school_id: 'nope' })).structuredContent.error.code, 'not_found')
})

test('get_reach: search_schools の record_key でも、到達圏の索引の id でも引ける（2 つの uuid が違う学校も）', async () => {
  const same = '00000000-0000-4000-8000-000000000001'
  const id = '00000000-0000-4000-8000-000000000002'
  const otherKey = 'school-00000000-0000-4000-8000-00000000000a'
  const idx = indexDoc()
  idx.schools = [same, id].map((uuid) => ({ ...idx.schools[0], id: uuid, file: `${uuid}.bin` }))
  installFetch(standard({
    [`${ORIGIN}/api/v1/schools/testland.json`]: {
      schools: [
        { id: same, record_key: `school-${same}`, name: '合成第一高等学校' },
        { id, record_key: otherKey, name: '合成第二高等学校' },
      ],
    },
    [`${ORIGIN}/transit/reach/testland/reach-index.json`]: idx,
    [`${ORIGIN}/transit/reach/testland/${same}.bin`]: BIN,
    [`${ORIGIN}/transit/reach/testland/${id}.bin`]: BIN,
  }))
  for (const [school_id, expected] of [[`school-${same}`, same], [same, same], [otherKey, id], [id, id]]) {
    const r = await call({ prefecture: 'testland', school_id })
    assert.equal(r.isError, undefined, school_id)
    assert.equal(r.structuredContent.result.school_id, expected)
  }
  const missing = await call({ prefecture: 'testland', school_id: 'school-00000000-0000-4000-8000-0000000000ff' })
  assert.equal(missing.structuredContent.error.code, 'not_found')
})

test('get_reach: 索引や .bin が配られていない・通信失敗は reach_unavailable', async () => {
  installFetch({ [`${ORIGIN}/api/v1/dataset.json`]: DATASET })
  assert.equal((await call(ok)).structuredContent.error.code, 'reach_unavailable')
  resetCacheForTests()
  installFetch(standard({ [`${ORIGIN}/transit/reach/testland/sch1.bin`]: undefined }))
  assert.equal((await call(ok)).structuredContent.error.code, 'reach_unavailable')
})

test('get_reach: 壊れた .bin（短い・マジック違い・版違い・途中切れ・余り・世代違い・索引と不一致）は返さない', async () => {
  const bad = {
    short: BIN.slice(0, 10),
    magic: makeBin({ i0: I0, j0: J0, h: 3, w: 4, codes: CODES, magic: [0x00, 0x00] }),
    version: makeBin({ i0: I0, j0: J0, h: 3, w: 4, codes: CODES, version: 2 }),
    truncated: BIN.slice(0, BIN.length - 1),
    trailing: makeBin({ i0: I0, j0: J0, h: 3, w: 4, codes: CODES, extra: [0x04] }),
    generation: makeBin({ generation: GENERATION + 1, i0: I0, j0: J0, h: 3, w: 4, codes: CODES }),
    mismatch: makeBin({ i0: I0 + 1, j0: J0, h: 3, w: 4, codes: CODES }),
  }
  for (const [name, bin] of Object.entries(bad)) {
    resetCacheForTests()
    installFetch(standard({ [`${ORIGIN}/transit/reach/testland/sch1.bin`]: bin }))
    const r = await call(ok)
    assert.equal(r.structuredContent?.error?.code, 'reach_data_invalid', name)
  }
  // 壊れた索引・不正なファイル名
  resetCacheForTests()
  installFetch(standard({ [`${ORIGIN}/transit/reach/testland/reach-index.json`]: indexDoc({ format: 'x' }) }))
  assert.equal((await call(ok)).structuredContent.error.code, 'reach_data_invalid')
  resetCacheForTests()
  const evil = indexDoc()
  evil.schools[0].file = '../../secret.bin'
  installFetch(standard({ [`${ORIGIN}/transit/reach/testland/reach-index.json`]: evil }))
  assert.equal((await call(ok)).structuredContent.error.code, 'reach_data_invalid')
  assert.ok(!hits.some((u) => u.includes('secret')))
})

test('get_reach: 出典が無い・空のデータは到達圏を返さず「出典が未確定」', async () => {
  for (const sources of [[], [{ id: 's1', attribution: '', license: 'CC BY 4.0' }], [{ id: 's1', attribution: '表記', license: ' ' }]]) {
    resetCacheForTests()
    installFetch(standard({ [`${ORIGIN}/transit/reach/testland/reach-index.json`]: indexDoc({ sources }) }))
    const r = await call(ok)
    assert.equal(r.isError, true)
    assert.equal(r.structuredContent.error.code, 'reach_source_missing')
    assert.match(r.structuredContent.error.message, /出典が未確定/)
    assert.equal(r.structuredContent.result, undefined)
  }
})

test('get_reach: 大きすぎる .bin は読まず、矩形が多すぎる範囲は返さない', async () => {
  resetCacheForTests()
  installFetch(standard({ [`${ORIGIN}/transit/reach/testland/sch1.bin`]: new Uint8Array(70 * 1024) }))
  assert.equal((await call(ok)).structuredContent.error.code, 'reach_unavailable')
  // 市松模様 80 × 80（30 区分の矩形が 3,200 個）→ 上限 1,500 超え
  const h = 80
  const w = 80
  const codes = []
  for (let r = 0; r < h; r++) for (let c = 0; c < w; c++) codes.push((r + c) % 2 === 0 ? 1 : 0)
  const big = makeBin({ i0: I0, j0: J0, h, w, codes })
  resetCacheForTests()
  const idx = indexDoc()
  idx.schools[0] = { ...idx.schools[0], h, w }
  installFetch(standard({ [`${ORIGIN}/transit/reach/testland/reach-index.json`]: idx, [`${ORIGIN}/transit/reach/testland/sch1.bin`]: big }))
  const r = await call(ok)
  assert.equal(r.structuredContent.error.code, 'response_too_large')
})

test('get_reach: 到達圏が空（h=0, w=0）なら矩形なしで返す', async () => {
  const empty = makeBin({ i0: 0, j0: 0, h: 0, w: 0, codes: [] })
  const idx = indexDoc()
  idx.schools[0] = { ...idx.schools[0], i0: 0, j0: 0, h: 0, w: 0, cells: 0 }
  installFetch(standard({ [`${ORIGIN}/transit/reach/testland/reach-index.json`]: idx, [`${ORIGIN}/transit/reach/testland/sch1.bin`]: empty }))
  const r = await call(ok)
  assert.equal(r.isError, undefined)
  assert.equal(r.structuredContent.result.rectangle_count, 0)
  assert.ok(r.structuredContent.result.bands.every((b) => b.rectangles.length === 0))
})
