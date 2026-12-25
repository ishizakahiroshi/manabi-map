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
const SCHOOL_ID = '^[A-Za-z0-9_-]{1,64}$'

// 到達圏（get_reach）の上限。応答全体の上限（MAX_RESPONSE_BYTES）の内側に収まる値にしてある。
const FETCH_TIMEOUT_MS = 8000
const MAX_INDEX_BYTES = 64 * 1024
const MAX_BIN_BYTES = 64 * 1024
const MAX_GRID_CELLS = 1_000_000
const MAX_RECTS_TOTAL = 1500
const LAT_STEP_MICRO = 2250
const LNG_STEP_MICRO = 2750
const BAND_BY_CODE = { 1: 30, 2: 45, 3: 60 }
const REACH_ARRIVE_BY = '08:30'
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
  {
    name: 'get_reach',
    description:
      '学校 1 校ぶんの、公共交通（バスの時刻表データのある範囲だけ）で朝 8:30 までに着ける範囲を、30・45・60 分の区分ごとの緯度経度の矩形の並びで返す。地点は受け取らない（出発地を送らせない）。条件・データ版・出典・「実地確認前で未確認」の注意をつける。順位や優劣は返さない。',
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['prefecture', 'school_id'],
      properties: {
        prefecture: { type: 'string', pattern: SLUG, description: '都道府県の slug（例: gunma）。' },
        school_id: { type: 'string', pattern: SCHOOL_ID, description: '学校 ID。search_schools の結果の record_key を渡す（学校の id でも引ける）。' },
      },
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

// 到達圏の読み込み先。既定は公開 API と同じオリジンの /transit/reach（adr-transit-delivery.md の推奨）。
// 配り先が G5 で変わったら env.REACH_BASE（https の URL。末尾に /<県の slug>/ が付く）で差し替える。
function reachBaseOf(env, origin) {
  if (typeof env?.REACH_BASE !== 'string' || env.REACH_BASE === '') return `${origin}/transit/reach`
  let url
  try {
    url = new URL(env.REACH_BASE)
  } catch {
    throw new ToolError('reach_unavailable', '到達圏データの取得元が設定されていません。')
  }
  if (url.protocol !== 'https:' && url.hostname !== 'localhost' && url.hostname !== '127.0.0.1') {
    throw new ToolError('reach_unavailable', '到達圏データの取得元が設定されていません。')
  }
  return `${url.origin}${url.pathname.replace(/\/+$/, '')}`
}

async function loadReachResource(url, now, kind) {
  const hit = cache.get(url)
  if (hit && now - hit.at < CACHE_TTL_MS) return hit.value
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) })
    if (!res.ok) throw new Error('status')
    const declared = Number(res.headers.get('content-length'))
    const limit = kind === 'json' ? MAX_INDEX_BYTES : MAX_BIN_BYTES
    if (Number.isFinite(declared) && declared > limit) throw new Error('size')
    const buf = new Uint8Array(await res.arrayBuffer())
    if (buf.length > limit) throw new Error('size')
    const value = kind === 'json' ? JSON.parse(new TextDecoder().decode(buf)) : buf
    cache.set(url, { at: now, value })
    return value
  } catch {
    if (hit) return hit.value
    throw new ToolError('reach_unavailable', 'この学校の到達圏データを取得できませんでした。')
  }
}

const corrupt = () => new ToolError('reach_data_invalid', '到達圏データの形式を確認できませんでした。')

const nonEmpty = (v) => typeof v === 'string' && v.trim() !== ''

// 索引の検査。出典（attribution・license）が空なら提供しない（G1 の条件）。
function checkReachIndex(index, slug) {
  if (!index || typeof index !== 'object' || index.format !== 'reach-index-1' || index.prefecture !== slug) throw corrupt()
  if (!Number.isInteger(index.generation) || !Array.isArray(index.schools) || !Array.isArray(index.sources)) throw corrupt()
  if (!nonEmpty(index.dataVersion)) throw corrupt()
  if (index.sources.length === 0 || !index.sources.every((s) => s && nonEmpty(s.attribution) && nonEmpty(s.license))) {
    throw new ToolError('reach_source_missing', '出典が未確定のため、到達圏は提供できません。')
  }
}

// reach-grid-1（spec-reach-format.md 3 節）の読み取り。壊れていたら corrupt を投げる。
function decodeReachGrid(bytes) {
  if (bytes.length < 20 || bytes[0] !== 0x52 || bytes[1] !== 0x47 || bytes[2] !== 1 || bytes[3] !== 0) throw corrupt()
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const generation = view.getUint32(4, true)
  const i0 = view.getUint32(8, true)
  const j0 = view.getUint32(12, true)
  const h = view.getUint16(16, true)
  const w = view.getUint16(18, true)
  const total = h * w
  if (total > MAX_GRID_CELLS) throw corrupt()
  const codes = new Uint8Array(total)
  let pos = 20
  let filled = 0
  while (filled < total) {
    let value = 0
    let shift = 0
    for (;;) {
      if (pos >= bytes.length) throw corrupt()
      const b = bytes[pos++]
      value += (b & 0x7f) * 2 ** shift
      if ((b & 0x80) === 0) break
      shift += 7
      if (shift > 35) throw corrupt()
    }
    const code = value % 4
    const len = (value - code) / 4
    if (len < 1 || filled + len > total) throw corrupt()
    if (code !== 0) codes.fill(code, filled, filled + len)
    filled += len
  }
  if (pos !== bytes.length) throw corrupt()
  return { generation, i0, j0, h, w, codes }
}

// 区分ごとのセルを、行ごとの連続を縦にまとめた矩形の並びにする（i 昇順、次に j 昇順）。
function gridToRects(grid, code) {
  const done = []
  let open = new Map()
  for (let r = 0; r < grid.h; r++) {
    const cur = new Map()
    let c = 0
    while (c < grid.w) {
      if (grid.codes[r * grid.w + c] !== code) {
        c++
        continue
      }
      const start = c
      while (c < grid.w && grid.codes[r * grid.w + c] === code) c++
      const key = `${start}:${c - 1}`
      const rect = open.get(key) ?? { r0: r, r1: r, c0: start, c1: c - 1 }
      rect.r1 = r
      cur.set(key, rect)
    }
    for (const [key, rect] of open) if (!cur.has(key)) done.push(rect)
    open = cur
  }
  for (const rect of open.values()) done.push(rect)
  done.sort((a, b) => a.r0 - b.r0 || a.c0 - b.c0)
  const deg = (micro) => Number((micro / 1e6).toFixed(6))
  return done.map((rect) => ({
    south: deg((grid.i0 + rect.r0) * LAT_STEP_MICRO),
    west: deg((grid.j0 + rect.c0) * LNG_STEP_MICRO),
    north: deg((grid.i0 + rect.r1 + 1) * LAT_STEP_MICRO),
    east: deg((grid.j0 + rect.c1 + 1) * LNG_STEP_MICRO),
  }))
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
  async get_reach(args, ctx, now) {
    if (!Object.prototype.hasOwnProperty.call(ctx.dataset.prefectures, args.prefecture)) {
      throw new ToolError('prefecture_not_covered', 'この県の公開データはありません。')
    }
    const base = `${reachBaseOf(ctx.env, ctx.origin)}/${args.prefecture}`
    const indexUrl = `${base}/reach-index.json`
    const index = await loadReachResource(indexUrl, now, 'json')
    checkReachIndex(index, args.prefecture)
    // 到達圏の索引は学校の id で並ぶ。record_key の uuid は id と違う学校があるので、公開データで引き直す。
    const id = new RegExp(RECORD_KEY).test(args.school_id)
      ? findSchool(await loadPrefecture(ctx, args.prefecture, now), args.school_id).id
      : args.school_id
    const entry = index.schools.find((s) => typeof id === 'string' && s?.id === id)
    if (!entry) throw new ToolError('not_found', '該当する学校の到達圏がありません。')
    if (typeof entry.file !== 'string' || !/^[A-Za-z0-9_-]{1,64}\.bin$/.test(entry.file)) throw corrupt()
    const binUrl = `${base}/${entry.file}`
    let grid
    try {
      grid = decodeReachGrid(await loadReachResource(binUrl, now, 'bin'))
    } catch (err) {
      if (err instanceof ToolError) throw err
      throw corrupt()
    }
    if (grid.generation !== index.generation) throw corrupt()
    if (grid.i0 !== entry.i0 || grid.j0 !== entry.j0 || grid.h !== entry.h || grid.w !== entry.w) throw corrupt()
    const bands = []
    let total = 0
    for (const code of [1, 2, 3]) {
      const rectangles = gridToRects(grid, code)
      total += rectangles.length
      bands.push({
        within_minutes: BAND_BY_CODE[code],
        label: code === 1 ? '30 分以内' : `${BAND_BY_CODE[code - 1]} 分より長く ${BAND_BY_CODE[code]} 分以内`,
        rectangles,
      })
    }
    if (total > MAX_RECTS_TOTAL) throw new ToolError('response_too_large', '範囲が複雑すぎて返せません。')
    ctx.reachUrls.add(indexUrl)
    ctx.reachUrls.add(binUrl)
    return {
      order: 'bands ascending (30, 45, 60); rectangles by south then west',
      extraSources: {
        reach_urls: [...ctx.reachUrls],
        reach_sources: index.sources.map((s) => ({ name: s.name ?? null, attribution: s.attribution, license: s.license, url: s.url ?? null })),
      },
      result: {
        school_id: entry.id,
        prefecture_slug: args.prefecture,
        location: { lat: entry.lat ?? null, lng: entry.lng ?? null },
        conditions: {
          arrive_by: REACH_ARRIVE_BY,
          day: '平日（代表日）',
          representative_day: index.representativeDay ?? null,
          modes: index.modes ?? null,
          valid_from: index.validFrom ?? null,
          valid_to: index.validTo ?? null,
          data_version: index.dataVersion,
          generation: index.generation,
        },
        rectangle_format: '緯度経度の矩形 {south, west, north, east}（度）。各区分は互いに重ならない（30 分以内のセルは 45・60 の区分に含めない）。',
        bands,
        rectangle_count: total,
        cell_count: entry.cells ?? null,
        status: 'unverified',
        notes: [
          'バスの時刻表データのある範囲だけで計算しています。データの無い路線・事業者は含まれず、実際より狭くなることがあります。',
          '到達時間は本人（運営者）の実地確認の前で、未確認です。目安として扱い、通学の可否を断定しないでください。',
          '代表日の時刻表による見積りで、遅延・乗り継ぎの待ち・天候は反映していません。',
        ],
      },
    }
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
    const ctx = { ...(await loadDataset(env, now)), env, apiUrls: new Set(), reachUrls: new Set() }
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
        ...(out.extraSources ?? {}),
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
