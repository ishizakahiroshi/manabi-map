// school-data-mcp: 読み取り専用・状態なし・認証なしのリモート MCP（Streamable HTTP の JSON 応答だけ）。
// 設計の正本は adr-mcp.md（作者環境）。公開の /api/v1 の静的 JSON を fetch して絞り込むだけで、DB には触れない。
// 依存なし: MCP の仕様どおりの最小の JSON-RPC（initialize / ping / tools/list / tools/call）を自前で持つ。
// 問い合わせの内容・IP・User-Agent は保存もログ出力もしない（console を使わない）。

export const PROTOCOL_VERSIONS = ['2025-06-18', '2025-03-26', '2024-11-05']
const SERVER_INFO = { name: 'school-data-mcp', version: '0.1.0' }
const CACHE_TTL_MS = 5 * 60 * 1000
const MAX_BODY_BYTES = 16 * 1024
const MAX_RESPONSE_BYTES = 256 * 1024
const ORDER_KANA = 'name_kana ascending, then record_key'
const ADMISSION_NOTE =
  '公表された数字をそのまま並べたものです。学校の優劣や合否の見込みを示すものではありません。'

const SLUG = '^[a-z]{3,16}$'
const RECORD_KEY = '^school-[0-9a-f-]{36}$'
const ENUMS = {
  course_time: ['fulltime', 'parttime', 'correspondence'],
  ownership: ['prefectural', 'municipal', 'national', 'private', 'union'],
  gender_type: ['coed', 'boys', 'girls'],
  lifecycle_status: ['planned', 'active', 'closing', 'closed'],
  recruitment_status: ['unknown', 'not_started', 'recruiting', 'no_external_high_school_intake', 'stopped'],
}
const schoolRef = {
  type: 'object',
  additionalProperties: false,
  required: ['prefecture', 'record_key'],
  properties: {
    prefecture: { type: 'string', pattern: SLUG, description: '都道府県の slug（例: gunma）。search_schools の結果の prefecture_slug を渡す。' },
    record_key: { type: 'string', pattern: RECORD_KEY },
  },
}

export const TOOLS = [
  {
    name: 'search_schools',
    description: '公開済みの学校基本情報を、県（slug 必須）と学校の属性で絞って一覧する。並びは固定（かな順）で、順位やおすすめは返さない。',
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['prefecture'],
      properties: {
        prefecture: { type: 'string', pattern: SLUG, description: '都道府県の slug（例: gunma）。dataset.json の prefectures のキー。' },
        city: { type: 'string', minLength: 1, maxLength: 40, description: '市区町村名の完全一致。' },
        department_keyword: { type: 'string', minLength: 1, maxLength: 30, description: '学科名に含まれる語（部分一致）。' },
        course_time: { type: 'string', enum: ENUMS.course_time },
        ownership: { type: 'string', enum: ENUMS.ownership },
        gender_type: { type: 'string', enum: ENUMS.gender_type },
        lifecycle_status: { type: 'string', enum: ENUMS.lifecycle_status, description: '未指定なら active と closing だけ。' },
        recruitment_status: { type: 'string', enum: ENUMS.recruitment_status },
        limit: { type: 'integer', minimum: 1, maximum: 50, default: 20 },
        offset: { type: 'integer', minimum: 0, maximum: 1000, default: 0 },
      },
    },
  },
  {
    name: 'get_school',
    description: '学校 1 校の公開済み基本情報を出典つきで返す。入試統計は get_admission_stats で引く。',
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    inputSchema: schoolRef,
  },
  {
    name: 'get_admission_stats',
    description: '学校 1 校の公表済みの入試の数字（定員・志願・受検・合格）を出典 URL つきでそのまま並べる。倍率や評価は付けない。',
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    inputSchema: {
      ...schoolRef,
      properties: { ...schoolRef.properties, year: { type: 'integer', minimum: 2000, maximum: 2100, description: '指定した年度だけ。未指定なら公開されている全年度。' } },
    },
  },
  {
    name: 'compare_schools',
    description: '2〜4 校の事実の項目を入力順に並べる。点数・差の大小・どちらが良いかは返さない。',
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['schools'],
      properties: { schools: { type: 'array', minItems: 2, maxItems: 4, items: schoolRef } },
    },
  },
]

class ToolError extends Error {
  constructor(code, message) {
    super(message)
    this.code = code
  }
}

// ---- 入力検証（スキーマの pattern / enum / 範囲を実装でも強制する。入力値はメッセージに返さない） ----

function checkObject(args, schema) {
  if (args === null || typeof args !== 'object' || Array.isArray(args)) throw new ToolError('invalid_input', '引数はオブジェクトで渡してください。')
  for (const key of Object.keys(args)) {
    if (!(key in schema.properties)) throw new ToolError('invalid_input', `未知の引数があります: ${key.slice(0, 30)}`)
  }
  for (const key of schema.required ?? []) {
    if (args[key] === undefined) throw new ToolError('invalid_input', `必須の引数がありません: ${key}`)
  }
  for (const [key, spec] of Object.entries(schema.properties)) {
    if (args[key] !== undefined) checkValue(args[key], spec, key)
  }
}

function checkValue(value, spec, key) {
  const bad = (why) => new ToolError('invalid_input', `引数 ${key} が不正です（${why}）。`)
  if (spec.type === 'string') {
    if (typeof value !== 'string') throw bad('文字列')
    if (spec.minLength !== undefined && value.length < spec.minLength) throw bad('短すぎる')
    if (spec.maxLength !== undefined && value.length > spec.maxLength) throw bad('長すぎる')
    if (spec.pattern && !new RegExp(spec.pattern).test(value)) throw bad('形式')
    if (spec.enum && !spec.enum.includes(value)) throw bad('選択肢外')
  } else if (spec.type === 'integer') {
    if (!Number.isInteger(value)) throw bad('整数')
    if (value < spec.minimum || value > spec.maximum) throw bad('範囲外')
  } else if (spec.type === 'array') {
    if (!Array.isArray(value)) throw bad('配列')
    if (value.length < spec.minItems || value.length > spec.maxItems) throw bad('件数')
    for (const item of value) checkObject(item, spec.items)
  }
}

// ---- データ取得（公開 /api/v1 の静的 JSON。isolate 内に短時間だけ持つ。利用者ごとのキーは使わない） ----

const cache = new Map()
export function resetCacheForTests() {
  cache.clear()
}

function originOf(env) {
  const raw = typeof env?.DATA_ORIGIN === 'string' ? env.DATA_ORIGIN : ''
  let url
  try {
    url = new URL(raw)
  } catch {
    throw new ToolError('upstream_unavailable', 'データの取得元が設定されていません。')
  }
  if (url.protocol !== 'https:' && url.hostname !== 'localhost' && url.hostname !== '127.0.0.1') {
    throw new ToolError('upstream_unavailable', 'データの取得元が設定されていません。')
  }
  return url.origin
}

async function loadJson(url, now) {
  const hit = cache.get(url)
  if (hit && now - hit.at < CACHE_TTL_MS) return hit.value
  try {
    const res = await fetch(url, { headers: { accept: 'application/json' } })
    if (!res.ok) throw new Error('status')
    const value = await res.json()
    cache.set(url, { at: now, value })
    return value
  } catch {
    // 上流が落ちたときは古い写しを返す。古さは data_version.generated_at で分かる。
    if (hit) return hit.value
    throw new ToolError('upstream_unavailable', '公開データを取得できませんでした。')
  }
}

async function loadDataset(env, now) {
  const origin = originOf(env)
  const url = `${origin}/api/v1/dataset.json`
  const dataset = await loadJson(url, now)
  if (!dataset || typeof dataset.version !== 'string' || typeof dataset.attribution !== 'string' || !dataset.prefectures) {
    throw new ToolError('upstream_unavailable', '公開データの版・出典を確認できませんでした。')
  }
  return { origin, dataset, datasetUrl: url }
}

async function loadPrefecture(ctx, slug, now) {
  if (!Object.prototype.hasOwnProperty.call(ctx.dataset.prefectures, slug)) {
    throw new ToolError('prefecture_not_covered', 'この県の公開データはありません。')
  }
  const url = `${ctx.origin}/api/v1/schools/${slug}.json`
  const doc = await loadJson(url, now)
  if (!doc || !Array.isArray(doc.schools)) throw new ToolError('upstream_unavailable', '公開データを取得できませんでした。')
  ctx.apiUrls.add(url)
  return doc.schools
}

function findSchool(schools, recordKey) {
  const school = schools.find((s) => s?.record_key === recordKey)
  if (!school) throw new ToolError('not_found', '該当する学校がありません。')
  return school
}

// ---- 整形 ----

function byKana(a, b) {
  const ka = a.name_kana ?? '￿'
  const kb = b.name_kana ?? '￿'
  if (ka !== kb) return ka < kb ? -1 : 1
  return a.record_key < b.record_key ? -1 : a.record_key > b.record_key ? 1 : 0
}

function deptNames(school) {
  return (school.departments ?? []).map((d) => d?.name).filter((n) => typeof n === 'string')
}

function summary(school, slug) {
  return {
    record_key: school.record_key,
    name: school.name,
    name_kana: school.name_kana ?? null,
    prefecture: school.prefecture,
    prefecture_slug: slug,
    city: school.city ?? null,
    ownership: school.ownership,
    gender_type: school.gender_type,
    course_times: school.course_times ?? null,
    departments: deptNames(school),
    lifecycle_status_code: school.lifecycle?.lifecycle_status_code ?? null,
    recruitment_status_code: school.lifecycle?.recruitment_status_code ?? null,
    official_url: school.official_url,
  }
}

function schoolDetail(school, slug) {
  const { admission_recruitment_units: units, ...rest } = school
  return { ...rest, prefecture_slug: slug, has_admission_stats: Array.isArray(units) && units.length > 0 }
}

function matches(school, a) {
  if (a.city !== undefined && school.city !== a.city) return false
  if (a.ownership !== undefined && school.ownership !== a.ownership) return false
  if (a.gender_type !== undefined && school.gender_type !== a.gender_type) return false
  if (a.course_time !== undefined && !(school.course_times ?? []).includes(a.course_time)) return false
  if (a.department_keyword !== undefined && !deptNames(school).some((n) => n.includes(a.department_keyword))) return false
  const life = school.lifecycle?.lifecycle_status_code
  if (a.lifecycle_status !== undefined) {
    if (life !== a.lifecycle_status) return false
  } else if (life !== undefined && life !== null && life !== 'active' && life !== 'closing') {
    return false
  }
  if (a.recruitment_status !== undefined && school.lifecycle?.recruitment_status_code !== a.recruitment_status) return false
  return true
}

const COMPARE_ROWS = [
  ['ownership', '設置区分'],
  ['gender_type', '男女区分'],
  ['course_times', '課程'],
  ['departments', '学科'],
  ['total_students', '生徒数'],
  ['city', '市区町村'],
  ['is_integrated', '中高一貫'],
]

// ---- ツール ----

const HANDLERS = {
  async search_schools(args, ctx, now) {
    const all = await loadPrefecture(ctx, args.prefecture, now)
    const hits = all.filter((s) => matches(s, args)).sort(byKana)
    const limit = args.limit ?? 20
    const offset = args.offset ?? 0
    const page = hits.slice(offset, offset + limit)
    return {
      result: {
        total_matched: hits.length,
        truncated: offset + page.length < hits.length,
        schools: page.map((s) => summary(s, args.prefecture)),
      },
    }
  },
  async get_school(args, ctx, now) {
    const school = findSchool(await loadPrefecture(ctx, args.prefecture, now), args.record_key)
    return { result: { school: schoolDetail(school, args.prefecture) } }
  },
  async get_admission_stats(args, ctx, now) {
    const school = findSchool(await loadPrefecture(ctx, args.prefecture, now), args.record_key)
    const units = []
    for (const unit of school.admission_recruitment_units ?? []) {
      const stats = (unit.statistics ?? []).filter((st) => args.year === undefined || st.year === args.year)
      if (stats.length === 0) continue
      units.push({
        unit_key: unit.unit_key,
        unit_kind_code: unit.unit_kind_code,
        label: unit.label,
        course_time: unit.course_time,
        statistics: stats.map((st) => ({
          year: st.year,
          selection_stage_code: st.selection_stage_code,
          selection_track_code: st.selection_track_code,
          stage_label_raw: st.stage_label_raw,
          track_label_raw: st.track_label_raw,
          scope_key: st.scope_key,
          capacity: st.capacity,
          applicants: st.applicants,
          examinees: st.examinees,
          admitted: st.admitted,
          sources: st.sources ?? [],
        })),
      })
    }
    return { result: { record_key: school.record_key, name: school.name, units, note: ADMISSION_NOTE } }
  },
  async compare_schools(args, ctx, now) {
    const schools = []
    for (const ref of args.schools) {
      const school = findSchool(await loadPrefecture(ctx, ref.prefecture, now), ref.record_key)
      schools.push(summary(school, ref.prefecture))
      schools[schools.length - 1].total_students = school.total_students ?? null
      schools[schools.length - 1].is_integrated = school.is_integrated ?? null
    }
    const rows = COMPARE_ROWS.map(([field, label]) => ({ field, label, values: schools.map((s) => s[field] ?? null) }))
    return { order: 'input order', result: { schools, rows } }
  },
}

// ---- 偏差値の検査（verify-static-output.mjs の findDeviationLeak / findDeviationText と同じ判定を応答にも掛ける） ----

export function findDeviation(value) {
  const stack = [value]
  while (stack.length > 0) {
    const cur = stack.pop()
    if (typeof cur === 'string') {
      if (/偏差値|deviation/i.test(cur)) return true
    } else if (Array.isArray(cur)) {
      for (const item of cur) stack.push(item)
    } else if (cur && typeof cur === 'object') {
      for (const [key, item] of Object.entries(cur)) {
        if (/deviation/i.test(key)) return true
        stack.push(item)
      }
    }
  }
  return false
}

function toolError(code, message) {
  const payload = { error: { code, message } }
  return { content: [{ type: 'text', text: JSON.stringify(payload) }], structuredContent: payload, isError: true }
}

async function callTool(name, args, env, now) {
  const tool = TOOLS.find((t) => t.name === name)
  if (!tool) return null
  try {
    checkObject(args ?? {}, tool.inputSchema)
    const ctx = { ...(await loadDataset(env, now)), apiUrls: new Set() }
    const out = await HANDLERS[name](args ?? {}, ctx, now)
    const payload = {
      data_version: {
        dataset_version: ctx.dataset.version,
        api_version: ctx.dataset.api_version ?? 'v1',
        generated_at: ctx.dataset.generated_at ?? null,
      },
      sources: {
        dataset_url: ctx.datasetUrl,
        api_urls: [...ctx.apiUrls],
        license: ctx.dataset.license ?? null,
        license_url: ctx.dataset.license_url ?? null,
        attribution: ctx.dataset.attribution,
      },
      order: out.order ?? ORDER_KANA,
      result: out.result,
    }
    if (findDeviation(payload)) return toolError('internal_policy_violation', '応答を返せません。')
    const text = JSON.stringify(payload)
    if (new TextEncoder().encode(text).length > MAX_RESPONSE_BYTES) {
      return toolError('response_too_large', '応答が大きすぎます。条件を絞ってください。')
    }
    return { content: [{ type: 'text', text }], structuredContent: payload }
  } catch (err) {
    if (err instanceof ToolError) return toolError(err.code, err.message)
    return toolError('upstream_unavailable', '処理できませんでした。')
  }
}

// ---- JSON-RPC / HTTP ----

const rpcError = (id, code, message) => ({ jsonrpc: '2.0', id: id ?? null, error: { code, message } })

async function handleMessage(msg, env, now) {
  if (!msg || typeof msg !== 'object' || msg.jsonrpc !== '2.0' || typeof msg.method !== 'string') {
    return rpcError(msg?.id, -32600, 'Invalid Request')
  }
  const isNotification = msg.id === undefined
  if (isNotification) return null
  if (!(typeof msg.id === 'string' && msg.id.length <= 128) && !Number.isSafeInteger(msg.id)) return rpcError(null, -32600, 'Invalid Request')
  if (msg.method.length > 64) return rpcError(msg.id, -32601, 'Method not found')
  switch (msg.method) {
    case 'initialize': {
      const asked = msg.params?.protocolVersion
      const version = PROTOCOL_VERSIONS.includes(asked) ? asked : PROTOCOL_VERSIONS[0]
      return {
        jsonrpc: '2.0',
        id: msg.id,
        result: {
          protocolVersion: version,
          capabilities: { tools: { listChanged: false } },
          serverInfo: SERVER_INFO,
          instructions: '公開済みの学校基本情報を出典つきで返す読み取り専用のサーバーです。学校を指すには県の slug が要ります。順位・おすすめ・合否の見込みは返しません。',
        },
      }
    }
    case 'ping':
      return { jsonrpc: '2.0', id: msg.id, result: {} }
    case 'tools/list':
      return { jsonrpc: '2.0', id: msg.id, result: { tools: TOOLS } }
    case 'tools/call': {
      const name = msg.params?.name
      if (typeof name !== 'string') return rpcError(msg.id, -32602, 'Invalid params')
      const result = await callTool(name, msg.params?.arguments, env, now)
      if (!result) return rpcError(msg.id, -32602, 'Unknown tool')
      return { jsonrpc: '2.0', id: msg.id, result }
    }
    default:
      return rpcError(msg.id, -32601, 'Method not found')
  }
}

const JSON_HEADERS = { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }
const json = (body, status = 200, extra = {}) => new Response(JSON.stringify(body), { status, headers: { ...JSON_HEADERS, ...extra } })

// レート制限は Cloudflare の Rate Limiting binding に任せる。2 段にする（2026-12-01、全体 1 本の鍵だと
// 1 人の大量アクセスで全員が止まる、という自動のセキュリティ点検の指摘で利用者ごとの段を足した）。
// - RATE_LIMITER: 利用者ごと。鍵は送信元 IP と UTC の日付を SHA-256 にかけた先頭 16 桁。IP そのものは渡さず、
//   保存も記録もしない。日付で鍵が変わるので、日をまたいで同じ人を追える形にならない。
// - RATE_LIMITER_GLOBAL: 全体の非常止め（上限は高め）。鍵は固定。
// User-Agent・問い合わせ内容は読まない。binding が無い環境（テスト・手元）や失敗したときは素通しにする。
const GLOBAL_RATE_LIMIT_KEY = 'school-data-mcp'
async function clientRateKey(request, now) {
  const ip = request.headers.get('cf-connecting-ip') || 'unknown'
  const day = new Date(now).toISOString().slice(0, 10)
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${ip}|${day}`))
  return Array.from(new Uint8Array(digest).slice(0, 8), (b) => b.toString(16).padStart(2, '0')).join('')
}
async function limitOnce(limiter, key) {
  try {
    const { success } = await limiter.limit({ key })
    return success === false
  } catch {
    return false
  }
}
const usable = (limiter) => Boolean(limiter) && typeof limiter.limit === 'function'
async function isRateLimited(request, env, now) {
  if (usable(env?.RATE_LIMITER) && (await limitOnce(env.RATE_LIMITER, await clientRateKey(request, now)))) return true
  return usable(env?.RATE_LIMITER_GLOBAL) && limitOnce(env.RATE_LIMITER_GLOBAL, GLOBAL_RATE_LIMIT_KEY)
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url)
    if (url.pathname !== '/mcp') return new Response('Not Found', { status: 404, headers: { 'cache-control': 'no-store' } })
    if (request.method !== 'POST') {
      return new Response('Method Not Allowed', { status: 405, headers: { allow: 'POST', 'cache-control': 'no-store' } })
    }
    // 宣言された長さが上限を超えるなら、本文を読まずに断る。
    const declared = Number(request.headers.get('content-length'))
    if (Number.isFinite(declared) && declared > MAX_BODY_BYTES) return json(rpcError(null, -32600, 'Request too large'), 413)
    if (await isRateLimited(request, env, Date.now())) return json(rpcError(null, -32000, 'Too many requests'), 429, { 'retry-after': '60' })
    const raw = await request.text()
    if (new TextEncoder().encode(raw).length > MAX_BODY_BYTES) return json(rpcError(null, -32600, 'Request too large'), 413)
    let body
    try {
      body = JSON.parse(raw)
    } catch {
      return json(rpcError(null, -32700, 'Parse error'), 400)
    }
    const now = Date.now()
    if (Array.isArray(body)) {
      if (body.length === 0 || body.length > 8) return json(rpcError(null, -32600, 'Invalid Request'), 400)
      const out = (await Promise.all(body.map((m) => handleMessage(m, env, now)))).filter(Boolean)
      return out.length === 0 ? new Response(null, { status: 202 }) : json(out)
    }
    const out = await handleMessage(body, env, now)
    return out === null ? new Response(null, { status: 202 }) : json(out)
  },
}
