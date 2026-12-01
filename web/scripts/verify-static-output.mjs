// 静的出力（dist/）の検証ゲート。`pnpm build` の末尾で必ず実行される。
//
// 全プリレンダー HTML（学校ページ全件 + トップ / 全域ハブ / 県ハブ / press / legal / 404）を
// ループ検査する。代表 1 校だけの検査では「一部のページだけ壊れる」事故
// （例: /search の canonical がトップを指したままリリースされた件）を検出できない。
// 検査は数千ファイルでも数秒で終わる。
//
// 禁止語検査は「ランキングサイト化しない」線をビルドで固定するためのもの
// （docs/local/plan_seo-growth-strategy.md §やらないこと）。文書ページ（/legal/* /press）は
// 方針説明のために「偏差値」等の語を正当に含むので対象外。

import { lstat, readFile, readdir } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { gunzipSync } from 'node:zlib'
import {
  buildCityCounts,
  cityPagePath,
  loadCivicData,
  resolveCityGroup,
} from './lib/municipalities.mjs'
import {
  DATASET_CLAIM,
  DATASET_LICENSE_URL,
  formatDatasetCoverage,
  isPublicSchoolRecord,
} from './lib/public-api.mjs'
import { DEPT_GROUP_BY_CODE, hasReliableDeptData } from './lib/dept-groups-shared.mjs'
import { SITE_ORIGIN } from './lib/site.mjs'

const DEFAULT_MAX_FILE_MIB = 25
/**
 * 市区町村ページの meta description の上限。日本語の検索結果は概ね 120 字前後で切られる。
 * 実データ 1,265 ページの実測最大は 109 字（2026-08-25）。ここを超えたら、数字ではなく
 * 締めの文を短くして直す（内訳のほうが切られるため）。
 */
const CITY_DESCRIPTION_MAX_CHARS = 120

// --- Pages Functions を通すパス（_routes.json・plan_free-tier-headroom.md C1） ---
//
// functions/_middleware.ts があるので、_routes.json が無いと静的ファイルまで全リクエストで
// Functions が動き、無料枠（アカウント全体で 1 日 10 万回）を 1 PV あたり 11 回ずつ使う。
// exclude に載せたパスは Functions を通らずに配信される代わりに、middleware の処理
// （保守モードの 503・SPA ルートの index.html・位置つき URL の noindex）も受けない。
// そこで checkRoutesJson() で次の両方を検査する:
// - 画面の HTML（dist の *.html 全件）・SPA ルート・Functions の API は Functions を通る
// - 1 PV ごとに読む JS/CSS・学校データ・公開 API は Functions を通らない（外し忘れ）
// 上限は公式 https://developers.cloudflare.com/pages/functions/routing/ の
// 「include/exclude 合わせて 100 個まで」「1 規則 100 文字まで」。
const FUNCTIONS_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'functions')
const ROUTES_MAX_RULES = 100
const ROUTES_MAX_RULE_CHARS = 100

/**
 * _routes.json の 1 規則を正規表現にする。公式の説明は「ワイルドカードは任意個のパス区切りに
 * 一致する」まで。`/foo/*` が `/foo` にも一致する・末尾スラッシュの有無を区別しない、という細部は
 * wrangler のローカル実行系（workers-sdk の templates/pages-dev-util.ts）に合わせた。
 */
export function routeRuleToRegExp(rule) {
  let body
  if (rule === '/' || rule === '/*') body = rule
  else if (rule.endsWith('/*')) body = `${rule.slice(0, -2)}(/*)?`
  else if (rule.endsWith('/')) body = `${rule.slice(0, -1)}(/)?`
  else if (rule.endsWith('*')) body = rule
  else body = `${rule}(/)?`
  return new RegExp(`^${body.replaceAll('.', '\\.').replaceAll('*', '.*')}$`)
}

/**
 * SPA ルートの正典は functions/_middleware.ts の SPA_ROUTES。TS を import せず本文から読むのは、
 * この検査が Cloudflare Pages のビルドでも走り、そこの Node の版をリポジトリで固定していないため。
 * 読み取りが本文とずれていないことは verify-static-output.test.mjs が isSpaRoute で突き合わせる。
 */
export async function readSpaRoutes(functionsDir = FUNCTIONS_DIR) {
  const source = await readFile(join(functionsDir, '_middleware.ts'), 'utf8')
  const body = source.match(/const SPA_ROUTES = new Set\(\[([\s\S]*?)\]\)/)?.[1]
  const routes = body ? [...body.matchAll(/["']([^"']+)["']/g)].map((match) => match[1]) : []
  if (routes.length === 0) throw new Error('SPA_ROUTES could not be read from functions/_middleware.ts')
  return routes
}

/** functions/ のファイル配置（Pages のファイル名ルーティング）から、Function が応答する URL を作る。
 * _middleware は全パスに掛かるので個別の URL にしない（画面の HTML と SPA ルートの側で見る）。 */
export async function listFunctionRoutes(dir = FUNCTIONS_DIR, prefix = '') {
  const routes = []
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      routes.push(...await listFunctionRoutes(join(dir, entry.name), `${prefix}/${entry.name}`))
    } else if (/\.(?:ts|js)$/.test(entry.name) && !/\.test\.(?:ts|js)$/.test(entry.name)) {
      const name = entry.name.replace(/\.(?:ts|js)$/, '')
      if (name !== '_middleware') routes.push(`${prefix}/${name}`)
    }
  }
  return routes
}

/** dist の HTML 1 枚に届く URL（x/index.html は /x/ と /x、x.html は /x.html と /x）。 */
function htmlRequestPaths(relativePath) {
  if (relativePath === 'index.html') return ['/']
  const path = `/${encodeURI(relativePath)}`
  if (relativePath.endsWith('/index.html')) {
    const dir = path.slice(0, -'index.html'.length)
    return [dir, dir.slice(0, -1)]
  }
  return [path, path.slice(0, -'.html'.length)]
}

async function checkRoutesJson({ absoluteDist, files, manifest }) {
  let spec
  try {
    spec = JSON.parse(await readFile(join(absoluteDist, '_routes.json'), 'utf8'))
  } catch (error) {
    if (error?.code === 'ENOENT') {
      throw new Error('_routes.json is missing in static output (every request would invoke Pages Functions)')
    }
    throw error
  }
  const { include, exclude } = spec ?? {}
  if (spec?.version !== 1 || !Array.isArray(include) || include.length === 0 || !Array.isArray(exclude)) {
    throw new Error('_routes.json must have version 1, at least one include rule and an exclude array')
  }
  const rules = [...include, ...exclude]
  if (rules.length > ROUTES_MAX_RULES) {
    throw new Error(`_routes.json has ${rules.length} rules (max ${ROUTES_MAX_RULES} include/exclude combined)`)
  }
  for (const rule of rules) {
    // 検査側の正規表現へ安全に移せる文字だけを許す（それ以外は本番との一致を保証できない）。
    if (typeof rule !== 'string' || rule.length > ROUTES_MAX_RULE_CHARS || !/^\/[A-Za-z0-9._*/-]*$/.test(rule)) {
      throw new Error(`_routes.json rule is invalid or unsupported by this check: ${rule}`)
    }
  }
  const includeRules = include.map(routeRuleToRegExp)
  const excludeRules = exclude.map((rule) => ({ rule, regExp: routeRuleToRegExp(rule) }))
  const excludedBy = (path) => excludeRules.find(({ regExp }) => regExp.test(path))?.rule ?? null
  const invokesFunctions = (path) => includeRules.some((regExp) => regExp.test(path)) && excludedBy(path) == null

  // 画面の HTML・SPA ルート・Functions の API。外すと保守モード中も 503 にならず、
  // SPA ルートの直リンクと位置つき URL の noindex も壊れる。
  const mustInvoke = [
    ...files
      .filter((file) => file.relativePath.endsWith('.html'))
      .flatMap((file) => htmlRequestPaths(file.relativePath)),
    ...(await readSpaRoutes()).flatMap((route) => [route, `${route}/`]),
    ...await listFunctionRoutes(),
  ]
  for (const path of mustInvoke) {
    if (!invokesFunctions(path)) {
      const rule = excludedBy(path)
      throw new Error(
        `_routes.json keeps ${path} away from Pages Functions ` +
        (rule ? `(exclude rule ${rule})` : '(no include rule)'),
      )
    }
  }

  // 1 PV ごとに読む静的ファイル。ここが Functions を通ると C1 の効果が消える。
  const mustSkip = [
    '/schools-manifest.json',
    manifest.url,
    manifest.mapUrl,
    manifest.cityIndexUrl,
    manifest.nameIndexUrl,
    ...files
      .filter((file) => /^(?:assets|school-data|api\/v1)\//.test(file.relativePath))
      .map((file) => `/${file.relativePath}`),
  ]
  for (const path of mustSkip) {
    if (invokesFunctions(path)) {
      throw new Error(`_routes.json does not exclude static file ${path} from Pages Functions`)
    }
  }
  return exclude.length
}

export function isDetailSchool(school) {
  return school?.latitude != null && school?.longitude != null
}

function escapeHtml(value) {
  return String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
}

async function collectFiles(dir, root = dir) {
  const files = []
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name)
    if (entry.isSymbolicLink()) {
      throw new Error(`static output must not contain symbolic links: ${path}`)
    }
    if (entry.isDirectory()) files.push(...await collectFiles(path, root))
    else if (entry.isFile()) {
      const stat = await lstat(path)
      files.push({ path, relativePath: path.slice(root.length + 1).replaceAll('\\', '/'), bytes: stat.size })
    }
  }
  return files
}

function decodeSchoolsPayload(buffer) {
  const isGzip = buffer.length >= 2 && buffer[0] === 0x1f && buffer[1] === 0x8b
  const text = (isGzip ? gunzipSync(buffer) : buffer).toString('utf8')
  const payload = JSON.parse(text)
  const schools = Array.isArray(payload) ? payload : payload?.schools
  if (!Array.isArray(schools)) throw new Error('schools payload has an unsupported format')
  return { payload, schools, isGzip }
}

function sitemapLocations(xml) {
  return [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((match) => match[1])
}

function extractCanonical(html) {
  return html.match(/<link rel="canonical" href="([^"]*)"/)?.[1] ?? null
}

function extractOgUrl(html) {
  return html.match(/<meta property="og:url" content="([^"]*)"/)?.[1] ?? null
}

function extractTitle(html) {
  return html.match(/<title>([\s\S]*?)<\/title>/)?.[1] ?? null
}

function extractMetaDescription(html) {
  return html.match(/<meta name="description" content="([^"]*)"/)?.[1] ?? null
}

function extractMain(html) {
  return html.match(/<main[\s\S]*?<\/main>/)?.[0] ?? null
}

function extractJsonLdBlocks(html) {
  return [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].map(
    (match) => JSON.parse(match[1]),
  )
}

// 一覧・ハブ・学校ページの本文（<main>）に出てはいけない語。
// ランキングサイト化の禁止線をビルドで固定する。「通学時間」は実乗換データを
// 持たないためプリレンダーに書かない（c4 C1。距離は「直線距離」と明記する）。
//
// 「偏差値」は 2026-08-07 に本リストから外した（plan_ssr-hydration.md）。
// プリレンダーが「手書きの別 HTML」から「React の実出力」に変わり、画面に出している値が
// そのまま HTML に載るようになったため、HTML 側で数値を伏せることは原理的にできない
// （伏せると hydration が食い違い、初期表示のちらつきが戻る）。
//
// 「偏差値を出さない」線は公開 API 側で守る。findDeviationLeak() が /api/v1/ の
// 全 JSON を走査し、deviation を含むキーが 1 つでもあればビルドを落とす（本ファイル 526-530 行）。
const FORBIDDEN_WORDS = ['ランキング', 'TOP', '狙い目', 'おすすめ', '通学時間']
// ガイドは「通学時間」を説明する一次目的のページなので、その語だけは対象外。
// 序列化を助長する語は、本文にも引き続き出さない。
const GUIDE_FORBIDDEN_WORDS = ['ランキング', 'TOP', '狙い目', 'おすすめ']
// /data/ と llms.txt は「偏差値を API に含めない」という除外方針を説明するため、
// 「おすすめ」等の緩い語も許可する。序列化を促す語は引き続き禁止する。
const DATASET_FORBIDDEN_WORDS = ['ランキング', 'TOP', '狙い目']
// 「◯◯市から通える」型の断定は学区データを保有するまで禁止（/pref/ 配下と全域ハブ）。
// トップ・学校ページの定型文「住所を入れると通える高校が…」はサービス説明なので対象外。
const FORBIDDEN_COMMUTE_PHRASE = 'から通える'

function checkForbiddenWords(main, pageLabel, { includeCommutePhrase, words = FORBIDDEN_WORDS }) {
  for (const word of words) {
    if (main.includes(word)) {
      throw new Error(`forbidden word "${word}" found in <main> of ${pageLabel}`)
    }
  }
  if (includeCommutePhrase && main.includes(FORBIDDEN_COMMUTE_PHRASE)) {
    throw new Error(`forbidden phrase "${FORBIDDEN_COMMUTE_PHRASE}" found in <main> of ${pageLabel}`)
  }
}

/** canonical / og:url / <main> の存在という全ページ共通の骨格を検査する。 */
function checkPageSkeleton(html, pageLabel, expectedCanonical) {
  const canonical = extractCanonical(html)
  if (canonical !== expectedCanonical) {
    throw new Error(`canonical mismatch on ${pageLabel}: expected=${expectedCanonical} actual=${canonical}`)
  }
  const ogUrl = extractOgUrl(html)
  if (ogUrl !== expectedCanonical) {
    throw new Error(`og:url mismatch on ${pageLabel}: expected=${expectedCanonical} actual=${ogUrl}`)
  }
  const main = extractMain(html)
  if (!main) throw new Error(`missing <main> content on ${pageLabel}`)
  return main
}

/**
 * BreadcrumbList の「最後の項目以外は item 必須」を検査する。
 *
 * Google のパンくず要件は position / name / item が必須で、**最後の項目だけ item を
 * 省略できる**（省略時は現在ページの URL が使われる）。schema.org の語彙としては
 * name だけの ListItem も有効なため、段数しか見ていなかった旧検査はこれをすり抜け、
 * 2026-08-08 に GSC が「項目「item」がありません」を全学校ページで検出した
 * （docs/local/plan_seo-growth-strategy_c5_static-routes.md C6）。
 */
function checkBreadcrumbItems(breadcrumb, pageLabel) {
  const entries = breadcrumb.itemListElement
  for (const [index, entry] of entries.entries()) {
    if (entry?.position !== index + 1) {
      throw new Error(`BreadcrumbList position must be 1-based and in order on ${pageLabel}`)
    }
    if (typeof entry?.name !== 'string' || entry.name.length === 0) {
      throw new Error(`BreadcrumbList entry ${index + 1} has no name on ${pageLabel}`)
    }
    const isLast = index === entries.length - 1
    if (isLast) continue
    if (typeof entry.item !== 'string' || !entry.item.startsWith(`${SITE_ORIGIN}/`)) {
      throw new Error(
        `BreadcrumbList entry ${index + 1} ("${entry.name}") has no item on ${pageLabel} ` +
        '(only the last entry may omit it)',
      )
    }
  }
}

function checkSafeHrefAttributes(html, pageLabel) {
  for (const [, href] of html.matchAll(/\bhref="([^"]*)"/gi)) {
    if (!/^(?:https?:\/\/|\/|#|mailto:|tel:)/i.test(href)) {
      throw new Error(`unsafe href scheme on ${pageLabel}: ${href}`)
    }
  }
}

/** gen-seo-pages.mjs (SSR) が走ったことの印を検査する。
 * 手書き HTML の残骸・SSR 失敗・空の #root は、そのページ種別が出すべき class 属性を
 * 持たないので検出できる（plan_ssr-hydration.md C5）。空の #root を素通りさせないための線。 */
function assertSsrMarker(html, pageLabel, expectedClass) {
  if (!html.includes(`class="${expectedClass}"`)) {
    throw new Error(
      `SSR marker class="${expectedClass}" is missing on ${pageLabel} ` +
      `(gen-seo-pages.mjs failure or stale hand-written template)`,
    )
  }
}

/** C3 の成果物・初期データがブラウザでJSONとして読めることを検査する。
 * トップは初期データが不要なため対象外。県ページ・学校詳細は必須。 */
function assertInitialDataScript(html, pageLabel) {
  const openings = [...html.matchAll(/<script type="application\/json" id="__MM_INITIAL__">/g)]
  if (openings.length === 0) {
    throw new Error(`${pageLabel} is missing #__MM_INITIAL__ initial data script (SSR hydration source)`)
  }
  const scripts = [...html.matchAll(/<script type="application\/json" id="__MM_INITIAL__">([\s\S]*?)<\/script\s*>/g)]
  try {
    if (openings.length !== 1 || scripts.length !== 1) throw new Error('expected one complete script')
    const data = JSON.parse(scripts[0][1])
    if (data === null || typeof data !== 'object' || Array.isArray(data)) {
      throw new Error('expected an initial data object')
    }
  } catch {
    // Do not include payload text or JSON.parse diagnostics in build logs.
    throw new Error(`${pageLabel} has invalid #__MM_INITIAL__ initial data JSON (SSR hydration source)`)
  }
}

function urlHost(value, label) {
  try {
    const parsed = new URL(value)
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') throw new Error('unsupported protocol')
    return parsed.hostname.toLowerCase()
  } catch {
    throw new Error(`invalid source URL in ${label}: ${value}`)
  }
}

const FORBIDDEN_SOURCE_HOSTS = [
  /(^|\.)wikipedia\.org$/,
  /(^|\.)minkou\.jp$/,
  /(^|\.)shingakunet\.com$/,
  /(^|\.)zyuken\.net$/,
]

// URL ではなく本文に出典名が書かれていても、公開データの出典方針に反する。
// ホスト名の検査（FORBIDDEN_SOURCE_HOSTS）とは別に、すべての文字列値を走査する。
const FORBIDDEN_SOURCE_TEXT_PATTERNS = [
  { label: 'Wikipedia', pattern: /wikipedia(?:\.org)?/iu },
  { label: 'ウィキペディア', pattern: /ウィキペディア/iu },
  { label: 'みんこう', pattern: /(?:みんこう|minkou\.jp)/iu },
  { label: 'みんなの高校情報', pattern: /みんなの高校情報/iu },
  { label: 'スタディサプリ', pattern: /(?:スタディサプリ|shingakunet\.com)/iu },
  { label: '高校受験ナビ', pattern: /(?:高校受験ナビ|zyuken\.net)/iu },
]

// 私学協会・教育情報ポータル等は一次資料の発行主体でも、自治体向けの
// ed/ac/lg/go.jp suffix を持たない。任意の .or.jp / .gr.jp を広く許可せず、
// 収集時に確認した公式カタログの host だけを明示する。
const TRUSTED_OFFICIAL_SOURCE_HOSTS = new Set([
  'iwakisogo-hs.note.jp',
  'k-shigaku.com',
  'kagoshima-shigaku.com',
  'kumamoto-pref-hs.jp',
  'www.aichi-shigaku.gr.jp',
  'www.f-sigaku.com',
  'www.hyogo-shigaku.or.jp',
  'www.kagawa-shigaku.jp',
  'www.kyotoshigaku.gr.jp',
  'www.miyazaki-shigaku.jp',
  'www.nagasaki-shigaku.jp',
  'www.oitachuko.info',
  'www.osaka-shigaku.gr.jp',
  'www.saga-ed.jp',
  'www.shizuoka-shigaku.net',
])

function isInstitutionalHost(host) {
  return (
    /\.(?:ed|ac|lg|go)\.jp$/.test(host) ||
    /(^|\.)pref\.[a-z0-9-]+\.jp$/.test(host) ||
    /(^|\.)city(?:[.-])[a-z0-9-]+(?:\.[a-z0-9-]+)*\.jp$/.test(host) ||
    TRUSTED_OFFICIAL_SOURCE_HOSTS.has(host)
  )
}

function collectOfficialUrls(value, urls = []) {
  if (Array.isArray(value)) {
    for (const item of value) collectOfficialUrls(item, urls)
  } else if (value && typeof value === 'object') {
    for (const [key, item] of Object.entries(value)) {
      if (key === 'official_url' || key === 'status_official_url') urls.push(item)
      collectOfficialUrls(item, urls)
    }
  }
  return urls
}

export function findDeviationLeak(value, path = '$') {
  if (Array.isArray(value)) {
    for (let index = 0; index < value.length; index += 1) {
      const leak = findDeviationLeak(value[index], `${path}[${index}]`)
      if (leak) return leak
    }
    return null
  }
  if (!value || typeof value !== 'object') return null
  for (const [key, item] of Object.entries(value)) {
    if (/deviation/i.test(key)) return `${path}.${key}`
    const leak = findDeviationLeak(item, `${path}.${key}`)
    if (leak) return leak
  }
  return null
}

const DEVIATION_TEXT = /(偏差値|deviation)/iu
const DEVIATION_TEXT_ALLOWLIST = new Map([
  ['api/v1/dataset.json', new Set(['$.provenance_policy', '$.exclusion_policy'])],
  ['api/v1/openapi.json', new Set(['$.info.description'])],
])

/** 公開 API の自由記述にも偏差値の値・説明を混ぜない。許可はファイル全体ではなくパス単位。 */
export function findDeviationText(value, path = '$', allowedPaths = new Set()) {
  if (typeof value === 'string') {
    return !allowedPaths.has(path) && DEVIATION_TEXT.test(value) ? path : null
  }
  if (Array.isArray(value)) {
    for (let index = 0; index < value.length; index += 1) {
      const leak = findDeviationText(value[index], `${path}[${index}]`, allowedPaths)
      if (leak) return leak
    }
    return null
  }
  if (!value || typeof value !== 'object') return null
  for (const [key, item] of Object.entries(value)) {
    const leak = findDeviationText(item, `${path}.${key}`, allowedPaths)
    if (leak) return leak
  }
  return null
}

const INTERNAL_SCHOOL_FIELDS = new Set(['status_note'])

function findForbiddenKey(value, forbiddenKeys, path = '$') {
  if (Array.isArray(value)) {
    for (let index = 0; index < value.length; index += 1) {
      const leak = findForbiddenKey(value[index], forbiddenKeys, `${path}[${index}]`)
      if (leak) return leak
    }
    return null
  }
  if (!value || typeof value !== 'object') return null
  for (const [key, item] of Object.entries(value)) {
    if (forbiddenKeys.has(key)) return `${path}.${key}`
    const leak = findForbiddenKey(item, forbiddenKeys, `${path}.${key}`)
    if (leak) return leak
  }
  return null
}

export function assertNoInternalSchoolFields(value, relativePath) {
  const leakPath = findForbiddenKey(value, INTERNAL_SCHOOL_FIELDS)
  if (leakPath) {
    throw new Error(`internal school field found in ${relativePath} at ${leakPath}`)
  }
}

function findForbiddenSourceMention(value, path = '$') {
  if (typeof value === 'string') {
    const match = FORBIDDEN_SOURCE_TEXT_PATTERNS.find(({ pattern }) => pattern.test(value))
    return match ? { label: match.label, path } : null
  }
  if (Array.isArray(value)) {
    for (let index = 0; index < value.length; index += 1) {
      const leak = findForbiddenSourceMention(value[index], `${path}[${index}]`)
      if (leak) return leak
    }
    return null
  }
  if (!value || typeof value !== 'object') return null
  for (const [key, item] of Object.entries(value)) {
    const leak = findForbiddenSourceMention(item, `${path}.${key}`)
    if (leak) return leak
  }
  return null
}

async function readPage(absoluteDist, relativePath, label) {
  const path = join(absoluteDist, relativePath)
  let stat
  try {
    stat = await lstat(path)
  } catch (error) {
    if (error?.code === 'ENOENT') throw new Error(`prerendered page is missing: ${label} (${relativePath})`)
    throw error
  }
  if (!stat.isFile()) throw new Error(`prerendered page is not a regular file: ${label}`)
  const html = await readFile(path, 'utf8')
  if (/"status_note"\s*:/.test(html)) {
    throw new Error(`internal school field found in ${relativePath} at HTML initial data`)
  }
  return html
}

export async function verifyStaticOutput({
  distDir,
  maxFileBytes = DEFAULT_MAX_FILE_MIB * 1024 * 1024,
} = {}) {
  if (!distDir) throw new Error('distDir is required')
  if (!Number.isSafeInteger(maxFileBytes) || maxFileBytes <= 0) {
    throw new Error('maxFileBytes must be a positive safe integer')
  }

  const absoluteDist = resolve(distDir)
  const files = await collectFiles(absoluteDist)
  if (files.length === 0) throw new Error(`static output is empty: ${absoluteDist}`)
  const largest = files.reduce((current, file) => file.bytes > current.bytes ? file : current)
  const oversized = files.filter((file) => file.bytes >= maxFileBytes)
  if (oversized.length > 0) {
    throw new Error(
      `static file must be smaller than ${maxFileBytes} bytes: ` +
      oversized.map((file) => `${file.relativePath}=${file.bytes}`).join(', '),
    )
  }

  const manifest = JSON.parse(await readFile(join(absoluteDist, 'schools-manifest.json'), 'utf8'))
  if (!Number.isInteger(manifest.count) || manifest.count < 0) {
    throw new Error('schools-manifest.json count is invalid')
  }
  if (typeof manifest.url !== 'string' || !/^\/schools(?:-[0-9a-f]+)?\.json(?:\.gz)?$/i.test(manifest.url)) {
    throw new Error('schools-manifest.json url is invalid')
  }
  // 統合検索の軽量索引（市区町村・校名）。manifest から実体まで辿れることを保証する。
  if (typeof manifest.cityIndexUrl !== 'string' || !/^\/city-index-[0-9a-f]+\.json$/i.test(manifest.cityIndexUrl)) {
    throw new Error('schools-manifest.json cityIndexUrl is invalid')
  }
  if (typeof manifest.nameIndexUrl !== 'string' || !/^\/school-name-index-[0-9a-f]+\.json$/i.test(manifest.nameIndexUrl)) {
    throw new Error('schools-manifest.json nameIndexUrl is invalid')
  }
  // 学校単体 JSON / 県別分割 JSON（c7 C1）。固定パス + `?v=` バストの前提となる
  // schoolDataVersion と、単体 JSON の枚数・県別台帳を manifest で保証する。
  if (typeof manifest.schoolDataVersion !== 'string' || !/^[0-9a-f]{6,64}$/i.test(manifest.schoolDataVersion)) {
    throw new Error('schools-manifest.json schoolDataVersion is invalid')
  }
  if (!Number.isInteger(manifest.schoolDataCount) || manifest.schoolDataCount < 0) {
    throw new Error('schools-manifest.json schoolDataCount is invalid')
  }
  if (manifest.prefDataUrls == null || typeof manifest.prefDataUrls !== 'object') {
    throw new Error('schools-manifest.json prefDataUrls is invalid')
  }
  const cityIndex = JSON.parse(await readFile(join(absoluteDist, manifest.cityIndexUrl.slice(1)), 'utf8'))
  if (!Array.isArray(cityIndex)) throw new Error('city index payload is not an array')
  const nameIndex = JSON.parse(await readFile(join(absoluteDist, manifest.nameIndexUrl.slice(1)), 'utf8'))
  if (!Array.isArray(nameIndex)) {
    throw new Error('name index payload is not an array')
  }

  const schoolsPath = join(absoluteDist, manifest.url.slice(1))
  const { schools, isGzip } = decodeSchoolsPayload(await readFile(schoolsPath))
  assertNoInternalSchoolFields({ schools }, manifest.url)
  if (schools.length !== manifest.count) {
    throw new Error(`manifest count mismatch: manifest=${manifest.count} payload=${schools.length}`)
  }
  if (manifest.compression === 'gzip' && !isGzip) {
    throw new Error('manifest declares gzip but payload does not have gzip magic bytes')
  }

  // 地図・一覧用の全国データ（plan_data-usage-audit.md C2）。ブラウザが毎回読むのはこちら
  // なので、**全件 JSON より確実に軽いこと**と、地図が使う列がそろっていることを保証する。
  if (typeof manifest.mapUrl !== 'string' || !/^\/schools-map-[0-9a-f]+\.json(?:\.gz)?$/i.test(manifest.mapUrl)) {
    throw new Error('schools-manifest.json mapUrl is invalid')
  }
  const mapBuffer = await readFile(join(absoluteDist, manifest.mapUrl.slice(1)))
  const mapPayload = decodeSchoolsPayload(mapBuffer)
  assertNoInternalSchoolFields({ schools: mapPayload.schools }, manifest.mapUrl)
  if (!mapPayload.isGzip) {
    throw new Error('map payload does not have gzip magic bytes')
  }
  if (mapPayload.schools.length !== manifest.count) {
    throw new Error(
      `map payload count mismatch: manifest=${manifest.count} payload=${mapPayload.schools.length}`,
    )
  }
  if (!Number.isInteger(manifest.mapCount) || manifest.mapCount !== manifest.count) {
    throw new Error('schools-manifest.json mapCount is invalid')
  }
  // 入試履歴の本体・沿革は詳細シートが単体 JSON で補う。ここに残っていたら軽量化が効いていない
  // （バイト数そのものの上限は C5 のバジェットで別に見る。ここは「何を載せないか」の検査）。
  const mapOnlyForbidden = new Set([
    'admission_recruitment_units',
    'school_admission_stats',
    'predecessor_relationships',
    'school_name_history',
  ])
  const mapLeak = findForbiddenKey({ schools: mapPayload.schools }, mapOnlyForbidden)
  if (mapLeak) {
    throw new Error(`map payload still carries detail-only data at ${mapLeak}`)
  }
  // 地図のピン・フィルタ・一覧が読む列。1 つでも欠けるとピンが描けない / 絞り込みが壊れる。
  const MAP_REQUIRED_FIELDS = [
    'id', 'name', 'prefecture', 'address', 'latitude', 'longitude',
    'ownership', 'gender_type', 'type', 'course_times',
    'school_departments', 'school_deviation_values',
  ]
  for (const school of mapPayload.schools) {
    for (const field of MAP_REQUIRED_FIELDS) {
      if (school[field] === undefined) {
        throw new Error(`map payload is missing ${field} for ${school.id ?? '(unknown school)'}`)
      }
    }
  }

  // gen-seo-pages.mjs が og:description の収録範囲を差し替え損ねると、
  // 本番の OGP カードにプレースホルダがそのまま出る。dist 全体で 0 件であることを保証する。
  const topHtml = await readFile(join(absoluteDist, 'index.html'), 'utf8')
  if (topHtml.includes('__COVERAGE__')) {
    throw new Error('dist/index.html に未置換の __COVERAGE__ が残っている（gen-seo-pages が走っていない可能性）')
  }

  const targets = schools.filter(isDetailSchool)
  if (nameIndex.length !== targets.length) {
    throw new Error(`name index count mismatch: targets=${targets.length} payload=${nameIndex.length}`)
  }

  // 県ハブは prefectures.json（総務省コード表由来）とデータの突き合わせで決まる。
  const { prefectures, muniByPref } = await loadCivicData(join(dirname(fileURLToPath(import.meta.url)), '..'))
  const activePrefectures = prefectures.filter((p) => targets.some((s) => s.prefecture === p.name))

  const prefSlugByName = new Map(prefectures.map((p) => [p.name, p.slug]))

  const LEGAL_DOCS = ['terms', 'privacy', 'third-party', 'deviation-methodology']
  const GUIDE_SLUGS = ['commute-time', 'school-visit', 'deviation-with-care']
  const staticRoutes = [
    '/schools/',
    ...activePrefectures.map((p) => `/pref/${p.slug}/`),
    '/data/',
    '/about/',
    '/press/',
    ...LEGAL_DOCS.map((doc) => `/legal/${doc}/`),
    ...GUIDE_SLUGS.map((slug) => `/guide/${slug}/`),
  ]

  // 県別軽量インデックスは県ページ・市区町村ページ・sitemap 期待値の共通の正典なので
  // 先に全県ぶん読む（この後の検査もこの Map を参照し、同じファイルを二度読まない）。
  const prefIndexBySlug = new Map()
  for (const pref of activePrefectures) {
    const prefIndex = JSON.parse(
      await readFile(join(absoluteDist, 'school-data', `pref-index-${pref.slug}.json`), 'utf8'),
    )
    assertNoInternalSchoolFields(prefIndex, `school-data/pref-index-${pref.slug}.json`)
    prefIndexBySlug.set(pref.slug, prefIndex)
  }
  // 市区町村ページ（c5 C6）。対象は pref-index の cities に載っている市区町村＝総務省
  // コードへ解決できたものだけ（「その他」にはページを作らない・gen-seo-pages と同条件）。
  const cityPageEntries = []
  for (const pref of activePrefectures) {
    const prefIndex = prefIndexBySlug.get(pref.slug)
    if (!Array.isArray(prefIndex?.cities) || !Array.isArray(prefIndex?.schools)) {
      throw new Error(`pref-index is malformed on ${pref.slug}`)
    }
    for (const { c: city, n } of buildCityCounts(prefIndex)) {
      cityPageEntries.push({ pref, city, count: n })
    }
  }

  const expectedLocations = new Set([
    `${SITE_ORIGIN}/`,
    ...staticRoutes.map((path) => `${SITE_ORIGIN}${path}`),
    ...cityPageEntries.map(({ pref, city }) => `${SITE_ORIGIN}${cityPagePath(pref.slug, city)}`),
    ...targets.map((school) => `${SITE_ORIGIN}/school/${school.id}/`),
  ])
  const locations = sitemapLocations(await readFile(join(absoluteDist, 'sitemap.xml'), 'utf8'))
  const actualLocations = new Set(locations)
  if (actualLocations.size !== locations.length) {
    throw new Error(`sitemap contains duplicate URLs: entries=${locations.length} unique=${actualLocations.size}`)
  }
  if (
    actualLocations.size !== expectedLocations.size ||
    [...actualLocations].some((url) => !expectedLocations.has(url)) ||
    [...expectedLocations].some((url) => !actualLocations.has(url))
  ) {
    throw new Error(`sitemap mismatch: expected=${expectedLocations.size} actual=${actualLocations.size}`)
  }

  const schoolRoot = join(absoluteDist, 'school')
  const generatedIds = new Set(await readdir(schoolRoot))
  if (generatedIds.size !== targets.length || targets.some((school) => !generatedIds.has(String(school.id)))) {
    throw new Error(`SEO school page count mismatch: expected=${targets.length} actual=${generatedIds.size}`)
  }

  // 近隣校リストの最低リンク数。過疎地フォールバック（c4 C1）で最低 3 校出るが、
  // 収録校数がそれ未満のとき（テスト fixture 等）は「他の全校」が下限。
  const minNeighborLinks = Math.min(3, targets.length - 1)

  // --- 学校単体 JSON / 県別分割 JSON（c7 C1） ---
  // 学校詳細ページの初期描画が依存する単体 JSON が、個別ページと同じ集合で
  // 1 枚残らず存在し、自校 + 近隣校 + 出典 catalog を持つことを保証する。
  const schoolDataRoot = join(absoluteDist, 'school-data')
  let schoolDataNames
  try {
    schoolDataNames = await readdir(schoolDataRoot)
  } catch (error) {
    if (error?.code === 'ENOENT') throw new Error('school-data directory is missing in static output')
    throw error
  }
  const perSchoolFiles = schoolDataNames.filter((name) => !name.startsWith('pref-'))
  if (perSchoolFiles.length !== targets.length || manifest.schoolDataCount !== targets.length) {
    throw new Error(
      `school-data count mismatch: files=${perSchoolFiles.length} ` +
      `manifest=${manifest.schoolDataCount} expected=${targets.length}`,
    )
  }
  for (const target of targets) {
    let singleText
    try {
      singleText = await readFile(join(schoolDataRoot, `${target.id}.json`), 'utf8')
    } catch (error) {
      if (error?.code === 'ENOENT') {
        throw new Error(`school-data JSON is missing: /school-data/${target.id}.json`)
      }
      throw error
    }
    const single = JSON.parse(singleText)
    assertNoInternalSchoolFields(single, `school-data/${target.id}.json`)
    if (!Array.isArray(single?.schools) || single.schools.length !== 1 || single.schools[0]?.id !== target.id) {
      throw new Error(`school-data JSON does not contain the school itself: /school-data/${target.id}.json`)
    }
    if (!Array.isArray(single.sourceCatalog)) {
      throw new Error(`school-data JSON has no sourceCatalog: /school-data/${target.id}.json`)
    }
    if (!Array.isArray(single.neighbors) || single.neighbors.length < minNeighborLinks) {
      throw new Error(`school-data JSON has too few neighbors: /school-data/${target.id}.json`)
    }
  }
  // 県別分割: 全県ぶん存在し、合計が全件 JSON と一致する（分割の取りこぼし検出）。
  let prefRowTotal = 0
  for (const pref of activePrefectures) {
    const prefUrl = manifest.prefDataUrls[pref.slug]
    if (prefUrl !== `/school-data/pref-${pref.slug}.json`) {
      throw new Error(`schools-manifest.json prefDataUrls is wrong for ${pref.slug}: ${prefUrl}`)
    }
    const prefPayload = JSON.parse(
      await readFile(join(schoolDataRoot, `pref-${pref.slug}.json`), 'utf8'),
    )
    assertNoInternalSchoolFields(prefPayload, `school-data/pref-${pref.slug}.json`)
    const expectedPrefCount = schools.filter((school) => school.prefecture === pref.name).length
    if (!Array.isArray(prefPayload?.schools) || prefPayload.schools.length !== expectedPrefCount) {
      throw new Error(
        `pref split count mismatch on ${pref.slug}: ` +
        `expected=${expectedPrefCount} actual=${prefPayload?.schools?.length}`,
      )
    }
    prefRowTotal += prefPayload.schools.length
  }
  if (prefRowTotal !== schools.length) {
    throw new Error(`pref split total mismatch: prefTotal=${prefRowTotal} schools=${schools.length}`)
  }

  // 県ページ用軽量インデックス（SSR 埋め込み用・短縮キー）。
  // 件数は lat/lng ありの校（地図・詳細ページと同じ集合）と一致させる。
  if (!manifest.prefIndexUrls || typeof manifest.prefIndexUrls !== 'object') {
    throw new Error('schools-manifest.json is missing prefIndexUrls')
  }
  for (const pref of activePrefectures) {
    const prefIndexUrl = manifest.prefIndexUrls[pref.slug]
    if (prefIndexUrl !== `/school-data/pref-index-${pref.slug}.json`) {
      throw new Error(`schools-manifest.json prefIndexUrls is wrong for ${pref.slug}: ${prefIndexUrl}`)
    }
    const prefIndex = prefIndexBySlug.get(pref.slug)
    const expectedTargets = schools.filter(
      (school) =>
        school.prefecture === pref.name && isDetailSchool(school),
    ).length
    if (
      prefIndex?.slug !== pref.slug ||
      !Array.isArray(prefIndex.cities) ||
      !Array.isArray(prefIndex.schools) ||
      prefIndex.schools.length !== expectedTargets
    ) {
      throw new Error(
        `pref-index mismatch on ${pref.slug}: ` +
        `expected=${expectedTargets} actual=${prefIndex?.schools?.length}`,
      )
    }
    // 短縮キーが崩れて HTML が肥大しないよう、少なくとも 1 校は i/n 形であること
    if (prefIndex.schools.length > 0) {
      const sample = prefIndex.schools[0]
      if (typeof sample?.i !== 'string' || typeof sample?.n !== 'string') {
        throw new Error(`pref-index ${pref.slug} is not using compact keys (expected i/n)`)
      }
    }
  }

  // NULL 自体は段階的な収集を妨げないが、公開 API の対象外になるため見逃さない。
  const officialUrlGaps = schools.filter((school) => school.is_active !== false && !school.official_url)
  if (officialUrlGaps.length > 0) {
    const byPrefecture = Object.entries(Object.groupBy(officialUrlGaps, (school) => school.prefecture))
      .map(([prefecture, rows]) => `${prefecture}:${rows.length}`)
      .join('、')
    console.warn(
      `[official_url] static output に未登録の現行校が ${officialUrlGaps.length}/${schools.length} 校あります` +
      `（${byPrefecture}）。公開 API からは除外されます。`,
    )
  }

  // --- 出典追跡可能な公開 API（plan_public-api-readiness C3/C4） ---
  const apiRoot = join(absoluteDist, 'api', 'v1')
  const datasetMetadata = JSON.parse(await readFile(join(apiRoot, 'dataset.json'), 'utf8'))
  const publicPayload = JSON.parse(await readFile(join(apiRoot, 'schools.json'), 'utf8'))
  if (!Array.isArray(publicPayload?.schools) || publicPayload.count !== publicPayload.schools.length) {
    throw new Error('/api/v1/schools.json count is invalid')
  }
  if (
    datasetMetadata.school_count !== publicPayload.schools.length ||
    datasetMetadata.provenance_policy !== DATASET_CLAIM ||
    datasetMetadata.license_url !== DATASET_LICENSE_URL
  ) {
    throw new Error('/api/v1/dataset.json metadata does not match the public payload contract')
  }

  const publicIds = new Set()
  const registeredOfficialHosts = new Set()
  for (const record of publicPayload.schools) {
    if (!record?.id || publicIds.has(record.id)) throw new Error(`duplicate or missing public school id: ${record?.id}`)
    publicIds.add(record.id)
    if (!record.official_url || record.provenance?.official_url !== record.official_url) {
      throw new Error(`public API record is missing official_url or provenance: ${record.id}`)
    }
    registeredOfficialHosts.add(urlHost(record.official_url, `school:${record.id}`))
    if (record.provenance?.last_built_at !== publicPayload.generated_at) {
      throw new Error(`public API record has inconsistent build provenance: ${record.id}`)
    }
    for (const unit of record.admission_recruitment_units ?? []) {
      for (const stat of unit.statistics ?? []) {
        if (!Array.isArray(stat.sources) || stat.sources.length === 0) {
          throw new Error(`public admission statistic is missing sources: ${record.id}`)
        }
        for (const metric of ['capacity', 'applicants', 'examinees', 'admitted']) {
          if (
            stat[metric] != null &&
            !stat.sources.some((source) => source?.fact_kind_code === metric && source?.official_url)
          ) {
            throw new Error(`public admission metric is missing its source: ${record.id}/${metric}`)
          }
        }
      }
    }
  }

  // 生成側と同じ唯一のゲートを再利用し、対象校の欠落・余分な混入の両方を防ぐ。
  // public payload だけの自己整合では、全件 JSON と県別 JSON から同じ学校を
  // 丸ごと落とした場合に検知できないため、アプリ用の元 payload と突き合わせる。
  const expectedPublicIds = new Set(schools.filter(isPublicSchoolRecord).map((school) => school.id))
  if (
    expectedPublicIds.size !== publicIds.size ||
    [...expectedPublicIds].some((id) => !publicIds.has(id)) ||
    [...publicIds].some((id) => !expectedPublicIds.has(id))
  ) {
    throw new Error(
      `public API inclusion gate mismatch: expected=${expectedPublicIds.size} actual=${publicIds.size}`,
    )
  }

  const apiJsonFiles = files.filter(
    (file) => file.relativePath.startsWith('api/v1/') && file.relativePath.endsWith('.json'),
  )
  const expectedPrefApiSlugs = new Set(
    prefectures
      .filter((prefecture) =>
        schools.some(
          (school) => school.is_active !== false && school.prefecture === prefecture.name,
        ),
      )
      .map((prefecture) => prefecture.slug),
  )
  const actualPrefApiSlugs = new Set(
    apiJsonFiles
      .map((file) => file.relativePath.match(/^api\/v1\/schools\/([^/]+)\.json$/)?.[1])
      .filter(Boolean),
  )
  const missingPrefApiSlugs = [...expectedPrefApiSlugs].filter(
    (slug) => !actualPrefApiSlugs.has(slug),
  )
  if (missingPrefApiSlugs.length > 0) {
    throw new Error(
      `public prefecture API is missing source prefectures: ${missingPrefApiSlugs.join(', ')}`,
    )
  }
  if (apiJsonFiles.length < 3) throw new Error('/api/v1/ static JSON files are missing')
  for (const file of apiJsonFiles) {
    const value = JSON.parse(await readFile(file.path, 'utf8'))
    assertNoInternalSchoolFields(value, file.relativePath)
    const leakPath = findDeviationLeak(value)
    if (leakPath) throw new Error(`deviation data found in ${file.relativePath} at ${leakPath}`)
    const textLeakPath = findDeviationText(
      value,
      '$',
      DEVIATION_TEXT_ALLOWLIST.get(file.relativePath) ?? new Set(),
    )
    if (textLeakPath) {
      throw new Error(`deviation text found in ${file.relativePath} at ${textLeakPath}`)
    }
    // openapi.json はデータではなくスキーマ。official_url は「出典 URL の値」ではなく
    // プロパティ定義なので、以降の出典ホスト・出典名の検査は当てない
    // （偏差値ガードは上で当て済み。ここで抜けるのはガードの緩和ではない）。
    if (file.relativePath === 'api/v1/openapi.json') continue
    for (const sourceUrl of collectOfficialUrls(value)) {
      const host = urlHost(sourceUrl, file.relativePath)
      if (FORBIDDEN_SOURCE_HOSTS.some((pattern) => pattern.test(host))) {
        throw new Error(`forbidden source domain in ${file.relativePath}: ${host}`)
      }
      if (!isInstitutionalHost(host) && !registeredOfficialHosts.has(host)) {
        throw new Error(`unregistered source domain in ${file.relativePath}: ${host}`)
      }
    }
    const sourceMention = findForbiddenSourceMention(value)
    if (sourceMention) {
      throw new Error(
        `forbidden source mention "${sourceMention.label}" in ${file.relativePath} at ${sourceMention.path}`,
      )
    }
  }

  const prefApiFiles = apiJsonFiles.filter((file) => /^api\/v1\/schools\/[^/]+\.json$/.test(file.relativePath))
  let publicPrefTotal = 0
  const publicPrefIds = new Set()
  const actualPrefCounts = {}
  for (const file of prefApiFiles) {
    const value = JSON.parse(await readFile(file.path, 'utf8'))
    if (!Array.isArray(value?.schools) || value.count !== value.schools.length) {
      throw new Error(`public prefecture API count is invalid: ${file.relativePath}`)
    }
    if (value.api_version !== publicPayload.api_version || value.generated_at !== publicPayload.generated_at) {
      throw new Error(`public prefecture API version or generated_at mismatch: ${file.relativePath}`)
    }
    const slug = file.relativePath.match(/^api\/v1\/schools\/([^/]+)\.json$/)?.[1]
    actualPrefCounts[slug] = value.count
    if (value.schools.some((record) => record.prefecture !== value.prefecture)) {
      throw new Error(`public prefecture API contains another prefecture: ${file.relativePath}`)
    }
    publicPrefTotal += value.schools.length
    for (const record of value.schools) {
      if (publicPrefIds.has(record.id)) throw new Error(`duplicate school across prefecture APIs: ${record.id}`)
      publicPrefIds.add(record.id)
    }
  }
  if (
    publicPrefTotal !== publicPayload.schools.length ||
    publicPrefIds.size !== publicIds.size ||
    [...publicIds].some((id) => !publicPrefIds.has(id))
  ) {
    throw new Error(`public prefecture API total mismatch: pref=${publicPrefTotal} all=${publicPayload.schools.length}`)
  }
  if (
    datasetMetadata.api_version !== publicPayload.api_version ||
    datasetMetadata.generated_at !== publicPayload.generated_at ||
    datasetMetadata.prefecture_count !== prefApiFiles.length ||
    !datasetMetadata.prefectures ||
    Object.keys(datasetMetadata.prefectures).length !== Object.keys(actualPrefCounts).length ||
    Object.entries(actualPrefCounts).some(
      ([slug, count]) => datasetMetadata.prefectures[slug] !== count,
    )
  ) {
    throw new Error('/api/v1/dataset.json prefecture metadata does not match the public API files')
  }

  // --- 呼び方の契約（OpenAPI）---
  // dataset.json が「何が入っているか」、openapi.json が「どう呼ぶか」を持つ。
  // 記述と実体が食い違っても静的配信は 200 を返し続けるため、外部クライアントは
  // 黙って壊れる。パス・県 slug・必須フィールドを実出力と突き合わせて落とす。
  const openapi = JSON.parse(await readFile(join(apiRoot, 'openapi.json'), 'utf8'))
  if (openapi.info?.version !== datasetMetadata.version) {
    throw new Error(
      `/api/v1/openapi.json version mismatch: openapi=${openapi.info?.version} dataset=${datasetMetadata.version}`,
    )
  }
  if (openapi.info?.license?.url !== DATASET_LICENSE_URL) {
    throw new Error('/api/v1/openapi.json is missing the dataset license')
  }
  if (openapi.servers?.[0]?.url !== SITE_ORIGIN) {
    throw new Error(`/api/v1/openapi.json server must be ${SITE_ORIGIN}`)
  }
  const documentedApiPaths = Object.keys(openapi.paths ?? {})
  const expectedApiPaths = [
    '/api/v1/dataset.json',
    '/api/v1/schools.json',
    '/api/v1/schools/{prefecture}.json',
  ]
  if (
    documentedApiPaths.length !== expectedApiPaths.length ||
    expectedApiPaths.some((path) => !documentedApiPaths.includes(path))
  ) {
    throw new Error(
      `/api/v1/openapi.json paths do not match the published endpoints: ${documentedApiPaths.join(', ')}`,
    )
  }
  const documentedPrefSlugs = new Set(
    openapi.paths['/api/v1/schools/{prefecture}.json'].get?.parameters
      ?.find((parameter) => parameter?.name === 'prefecture')?.schema?.enum ?? [],
  )
  if (
    documentedPrefSlugs.size !== actualPrefApiSlugs.size ||
    [...actualPrefApiSlugs].some((slug) => !documentedPrefSlugs.has(slug))
  ) {
    throw new Error(
      '/api/v1/openapi.json prefecture enum does not match the published files: ' +
      `documented=${documentedPrefSlugs.size} actual=${actualPrefApiSlugs.size}`,
    )
  }
  // 「必ずある」と宣言した項目が実データで欠けていたら、契約の方が嘘になる。
  const requiredSchoolFields = openapi.components?.schemas?.School?.required ?? []
  if (requiredSchoolFields.length === 0) {
    throw new Error('/api/v1/openapi.json School schema declares no required fields')
  }
  for (const record of publicPayload.schools) {
    for (const field of requiredSchoolFields) {
      if (record[field] == null) {
        throw new Error(
          `/api/v1/openapi.json declares "${field}" as required but ${record.id} does not have it`,
        )
      }
    }
  }

  // 公開 API の CORS。落ちるとブラウザ内で動くクライアント（他サイトの JS・
  // ブラウザ内 AI エージェント）から読めなくなるが、curl では 200 が返るので気づけない。
  const headersText = await readFile(join(absoluteDist, '_headers'), 'utf8')
  const apiHeaderBlock = headersText.split(/\n(?=\S)/).find((block) => block.startsWith('/api/v1/*'))
  if (!apiHeaderBlock || !/^\s*Access-Control-Allow-Origin:\s*\*\s*$/mi.test(apiHeaderBlock)) {
    throw new Error('_headers must serve /api/v1/* with Access-Control-Allow-Origin: *')
  }

  const routesExcludeCount = await checkRoutesJson({ absoluteDist, files, manifest })

  // --- 学校ページ全件検査 ---
  let neighborLinkTotal = 0
  for (const target of targets) {
    const html = await readPage(absoluteDist, join('school', String(target.id), 'index.html'), `school:${target.id}`)
    const pageLabel = `/school/${target.id}/`
    const main = checkPageSkeleton(html, pageLabel, `${SITE_ORIGIN}/school/${target.id}/`)
    checkSafeHrefAttributes(main, pageLabel)
    const escapedName = escapeHtml(target.name)
    const title = extractTitle(html)
    if (!title || !title.includes(escapedName)) {
      throw new Error(`title is missing school name on ${pageLabel}: ${title}`)
    }
    // h1 は React の実出力（<h1 class="detail-title">校名（県共：58〜62）</h1>）なので、
    // タグの完全一致ではなく「h1 があり、その中に校名が入っている」で判定する
    // （plan_ssr-hydration.md でプリレンダーを手書き HTML から React 出力へ切り替えた）。
    const h1 = main.match(/<h1[^>]*>([\s\S]*?)<\/h1>/)
    if (!h1 || !h1[1].includes(escapedName)) {
      throw new Error(`missing <h1> school heading on ${pageLabel}`)
    }
    const jsonLdBlocks = extractJsonLdBlocks(html)
    const schoolJsonLd = jsonLdBlocks.find((block) => block?.name === target.name)
    if (!schoolJsonLd) {
      throw new Error(`JSON-LD with school name is missing or unparsable on ${pageLabel}`)
    }
    if (schoolJsonLd.license !== DATASET_LICENSE_URL || typeof schoolJsonLd.creditText !== 'string') {
      throw new Error(`school JSON-LD is missing license or creditText on ${pageLabel}`)
    }
    // BreadcrumbList（UUID URL の検索結果表示の救済・c7 C4）: ホーム › 県 ›（市区町村）› 校名。
    // item を与えられない中間段は段ごと落とすので、県 slug が引けなければ「ホーム › 校名」の 2 段。
    const breadcrumb = jsonLdBlocks.find((block) => block?.['@type'] === 'BreadcrumbList')
    const cityGroup = resolveCityGroup(target, muniByPref)
    const prefSlug = prefSlugByName.get(target.prefecture) ?? null
    const expectedBreadcrumbLength = prefSlug ? (cityGroup ? 4 : 3) : 2
    if (
      !breadcrumb ||
      !Array.isArray(breadcrumb.itemListElement) ||
      breadcrumb.itemListElement.length !== expectedBreadcrumbLength
    ) {
      throw new Error(
        `BreadcrumbList JSON-LD is missing or too short (expected ${expectedBreadcrumbLength} items) on ${pageLabel}`,
      )
    }
    const breadcrumbLast = breadcrumb.itemListElement[breadcrumb.itemListElement.length - 1]
    if (breadcrumbLast?.name !== target.name) {
      throw new Error(`BreadcrumbList last item must be the school name on ${pageLabel}`)
    }
    checkBreadcrumbItems(breadcrumb, pageLabel)
    // 3 段目は市区町村ページの実 URL を指すこと（アンカーや県 URL の使い回しではない）。
    if (prefSlug && cityGroup) {
      const expectedCityItem = `${SITE_ORIGIN}${cityPagePath(prefSlug, cityGroup.label)}`
      const cityEntry = breadcrumb.itemListElement[2]
      if (cityEntry?.item !== expectedCityItem) {
        throw new Error(
          `BreadcrumbList city item is wrong on ${pageLabel}: ` +
          `expected=${expectedCityItem} actual=${cityEntry?.item}`,
        )
      }
    }
    checkForbiddenWords(main, pageLabel, { includeCommutePhrase: false })
    // 近隣校節（内部リンク網の本体・c4 C1）: 見出しと「直線距離」の明記、
    // 自分以外の学校ページへの最低リンク数を全件で保証する。
    // 見出しは React の実出力（<h4>📍 近くにある高校</h4>）。旧手書き HTML は
    // 「<校名>の近くにある高校」だったが、シート内では校名が直上にあるため繰り返さない。
    if (!main.includes('近くにある高校')) {
      throw new Error(`missing neighbor section heading on ${pageLabel}`)
    }
    if (!main.includes('直線距離')) {
      throw new Error(`neighbor section must state 直線距離 on ${pageLabel}`)
    }
    const schoolLinks = new Set(
      [...main.matchAll(/href="\/school\/([^"]+)\/"/g)]
        .map((match) => match[1])
        .filter((id) => id !== String(target.id)),
    )
    if (schoolLinks.size < minNeighborLinks) {
      throw new Error(
        `too few school links on ${pageLabel}: expected>=${minNeighborLinks} actual=${schoolLinks.size}`,
      )
    }
    neighborLinkTotal += schoolLinks.size
    // 選抜実績の年度表を出すページには公式出典が必須（c4 C3 完了条件）。
    if (main.includes('年度別志願状況')) {
      // React の実出力は <div class="admission-sources"> の中に出典リストを持つ
      // （SchoolDetailSheet.tsx の admission-sources ブロック）。
      // 旧手書き HTML の <p>出典: …</p> 形式ではない。
      const sourceBlock = main.match(/<div class="admission-sources">[\s\S]*?<\/div>/i)?.[0] ?? ''
      if (!/<a\b[^>]*\bhref="https?:\/\/[^" ]+/i.test(sourceBlock)) {
        throw new Error(`admission table without 出典 URL on ${pageLabel}`)
      }
    }
    // SSR 成果物の検査（plan_ssr-hydration.md C5）。学校詳細は SchoolDetailSheet が
    // <h1 class="detail-title">校名（…）</h1> を出す。これが無ければ SSR が走っていない。
    assertSsrMarker(html, pageLabel, 'detail-title')
    // 初期データ script（ #__MM_INITIAL__ ）は学校単体 payload を埋め込むため必須。
    assertInitialDataScript(html, pageLabel)
  }

  // --- トップ ---
  {
    const main = checkPageSkeleton(topHtml, '/', `${SITE_ORIGIN}/`)
    if (!/<h1[\s>]/.test(main)) throw new Error('missing <h1> on /')
    checkForbiddenWords(main, '/', { includeCommutePhrase: false })
    // SSR 成果物の検査（plan_ssr-hydration.md C5）。HomePage は <main id="main-content" class="content home-content">
    // を出す。これが無ければ SSR が走っていないか古い手書き HTML が残っている。トップは
    // 初期データ script が不要（plan_ssr-hydration_c3 C3 の設計・収録件数のみ埋め込む予定だったが
    // トップは schools-manifest を待たずに表示できるため現状 #__MM_INITIAL__ は無い）。
    assertSsrMarker(topHtml, '/', 'content home-content')
    for (const pref of activePrefectures) {
      if (!main.includes(`href="/pref/${pref.slug}/"`)) {
        throw new Error(`top page is missing crawl link to /pref/${pref.slug}/`)
      }
    }
    // WebSite（テンプレート由来）+ Organization（gen-seo-pages 注入・/press と @id で同一実体）。
    const topJsonLd = extractJsonLdBlocks(topHtml)
    if (!topJsonLd.some((block) => block?.['@type'] === 'WebSite')) {
      throw new Error('top page is missing WebSite JSON-LD')
    }
    if (!topJsonLd.some((block) => block?.['@type'] === 'Organization')) {
      throw new Error('top page is missing Organization JSON-LD')
    }
  }

  // --- 全域ハブ / 県ハブ ---
  {
    const html = await readPage(absoluteDist, join('schools', 'index.html'), '/schools/')
    const main = checkPageSkeleton(html, '/schools/', `${SITE_ORIGIN}/schools/`)
    if (!/<h1[\s>]/.test(main)) throw new Error('missing <h1> on /schools/')
    checkForbiddenWords(main, '/schools/', { includeCommutePhrase: true })
    for (const pref of activePrefectures) {
      if (!main.includes(`href="/pref/${pref.slug}/"`)) {
        throw new Error(`/schools/ is missing link to /pref/${pref.slug}/`)
      }
    }
  }
  for (const pref of activePrefectures) {
    const html = await readPage(absoluteDist, join('pref', pref.slug, 'index.html'), `/pref/${pref.slug}/`)
    const pageLabel = `/pref/${pref.slug}/`
    const main = checkPageSkeleton(html, pageLabel, `${SITE_ORIGIN}/pref/${pref.slug}/`)
    // SSR 後は class 付き h1 になるため、完全一致ではなく「h1 があり県名が入る」で見る
    // （plan_ssr-hydration_c3_initial-data.md 手順 6）。
    if (!/<h1[\s>]/.test(main) || !main.includes(escapeHtml(pref.name))) {
      throw new Error(`missing <h1> with prefecture name on ${pageLabel}`)
    }
    checkForbiddenWords(main, pageLabel, { includeCommutePhrase: true })
    // 県内全校へのリンクが 1 校残らず載っていること（内部リンク経路の本体）。
    for (const school of targets) {
      if (school.prefecture !== pref.name) continue
      if (!main.includes(`href="/school/${school.id}/"`)) {
        throw new Error(`${pageLabel} is missing link to /school/${school.id}/`)
      }
    }
    // ジャンプリンク（#市区町村）の先に対応する id があること。
    for (const anchorMatch of main.matchAll(/href="#([^"]+)"/g)) {
      const id = decodeURIComponent(anchorMatch[1])
      if (!main.includes(`id="${escapeHtml(id)}"`)) {
        throw new Error(`${pageLabel} has jump link to missing section: #${id}`)
      }
    }
    // 県内の全市区町村ページへ 1 ホップで辿れること（c5 C6 のクロール経路の本体）。
    // 逆に、実在しない市区町村ページへリンクしていないこと（「その他」にはページが無い）。
    for (const { pref: linkedPref, city } of cityPageEntries) {
      if (linkedPref.slug !== pref.slug) continue
      if (!main.includes(`href="${cityPagePath(pref.slug, city)}"`)) {
        throw new Error(`${pageLabel} is missing link to ${cityPagePath(pref.slug, city)}`)
      }
    }
    for (const [, href] of main.matchAll(/href="(\/pref\/[^"]+\/[^"]+\/)"/g)) {
      if (!expectedLocations.has(`${SITE_ORIGIN}${href}`)) {
        throw new Error(`${pageLabel} links to a municipality page that does not exist: ${href}`)
      }
    }
    // SSR 成果物の検査（plan_ssr-hydration.md C5）。PrefecturePage は
    // <main id="main-content" class="content hub-content"> を出す。県ページは
    // 軽量インデックス（pref-index-<slug>.json）を初期データとして埋め込むので
    // #__MM_INITIAL__ も必須。
    assertSsrMarker(html, pageLabel, 'content hub-content')
    assertInitialDataScript(html, pageLabel)
  }

  // --- 市区町村ページ全件検査（c5 C6） ---
  // 学校ページの BreadcrumbList 3 段目がこのページを指すので、1 枚でも欠けると
  // 構造化データがリンク切れになる。全件を検査する。
  //
  // description は 1,265 枚が同一テンプレートに戻る事故を止めるため、全件を集めて
  // 最後に重複を見る（plan_city-page-local-context.md C4）。
  const cityDescriptions = new Map()
  for (const { pref, city, count } of cityPageEntries) {
    const path = cityPagePath(pref.slug, city)
    const html = await readPage(absoluteDist, join('pref', pref.slug, city, 'index.html'), path)
    const main = checkPageSkeleton(html, path, `${SITE_ORIGIN}${path}`)
    checkSafeHrefAttributes(main, path)
    const escapedCity = escapeHtml(city)
    const title = extractTitle(html)
    if (!title || !title.includes(escapedCity)) {
      throw new Error(`title is missing the municipality name on ${path}: ${title}`)
    }
    const h1 = main.match(/<h1[^>]*>([\s\S]*?)<\/h1>/)
    if (!h1 || !h1[1].includes(escapedCity)) {
      throw new Error(`missing <h1> with the municipality name on ${path}`)
    }
    // 所在地の列挙であって通学圏ではない（学区データを保有するまでの不変原則）。
    checkForbiddenWords(main, path, { includeCommutePhrase: true })
    // その市区町村の全校が漏れなくリンクされていること（内部リンク経路の本体）。
    const prefIndex = prefIndexBySlug.get(pref.slug)
    const cityTargets = prefIndex.schools.filter((entry) => entry.c === city)
    if (cityTargets.length !== count) {
      throw new Error(`city page count mismatch on ${path}: index=${cityTargets.length} expected=${count}`)
    }
    for (const entry of cityTargets) {
      if (!main.includes(`href="/school/${entry.i}/"`)) {
        throw new Error(`${path} is missing link to /school/${entry.i}/`)
      }
    }
    // パンくずは ホーム › 県 › 市区町村 の 3 段。最終段（市区町村）だけ item を省く。
    const breadcrumb = extractJsonLdBlocks(html).find((block) => block?.['@type'] === 'BreadcrumbList')
    if (!breadcrumb || !Array.isArray(breadcrumb.itemListElement) || breadcrumb.itemListElement.length !== 3) {
      throw new Error(`BreadcrumbList JSON-LD is missing or malformed on ${path}`)
    }
    checkBreadcrumbItems(breadcrumb, path)
    if (breadcrumb.itemListElement[2]?.name !== city) {
      throw new Error(`BreadcrumbList last item must be the municipality name on ${path}`)
    }
    // 近隣導線のリンク先が実在する市区町村ページであること（袋小路と 404 の両方を防ぐ）。
    for (const [, href] of main.matchAll(/href="(\/pref\/[^"]+\/[^"]+\/)"/g)) {
      if (!expectedLocations.has(`${SITE_ORIGIN}${href}`)) {
        throw new Error(`${path} links to a municipality page that does not exist: ${href}`)
      }
    }
    // description は地域固有の数字を持つこと（同一テンプレートへの逆戻りを止める）。
    // 学科の節は「チップと同じガード」を通っている必要がある。生成側だけ条件を緩めると、
    // 検索結果には学科があるのに画面には出ない状態になる。
    const description = extractMetaDescription(html)
    if (!description) {
      throw new Error(`missing meta description on ${path}`)
    }
    if (!description.includes(escapeHtml(`${pref.name}${city}にある高校 ${count} 校`))) {
      throw new Error(`city description lost its municipality-specific counts on ${path}: ${description}`)
    }
    if (description.length > CITY_DESCRIPTION_MAX_CHARS) {
      throw new Error(
        `city description is too long on ${path}: ${description.length} chars ` +
        `(max ${CITY_DESCRIPTION_MAX_CHARS}). 数字ではなく締めの文を短くして直すこと`,
      )
    }
    const expectsDept = hasReliableDeptData(cityTargets)
    const showsDept = description.includes('学科は')
    if (expectsDept !== showsDept) {
      throw new Error(
        `city description dept guard mismatch on ${path}: ` +
        `expected=${expectsDept} actual=${showsDept}`,
      )
    }
    const previous = cityDescriptions.get(description)
    if (previous) {
      throw new Error(`city description is duplicated: ${previous} and ${path}`)
    }
    cityDescriptions.set(description, path)
    assertSsrMarker(html, path, 'content hub-content')
    assertInitialDataScript(html, path)
  }

  // pref-index の学科コードが DeptUiGroup の 10 値に対応していること。
  // 片側だけ足すと、チップが空ラベルで出るか静かに消える。
  for (const [slug, prefIndex] of prefIndexBySlug) {
    for (const entry of prefIndex.schools) {
      if (entry.dg == null) continue
      if (!Array.isArray(entry.dg) || entry.dg.length === 0) {
        throw new Error(`pref-index-${slug}.json: dg must be a non-empty array (${entry.i})`)
      }
      for (const code of entry.dg) {
        if (!(code in DEPT_GROUP_BY_CODE)) {
          throw new Error(`pref-index-${slug}.json: unknown department code "${code}" (${entry.i})`)
        }
      }
    }
  }

  // --- /data/・/about・/press・/legal/* ---
  {
    const html = await readPage(absoluteDist, join('data', 'index.html'), '/data/')
    const main = checkPageSkeleton(html, '/data/', `${SITE_ORIGIN}/data/`)
    if (!/<h1[\s>]/.test(main)) throw new Error('missing <h1> on /data/')
    checkSafeHrefAttributes(main, '/data/')
    checkForbiddenWords(main, '/data/', { includeCommutePhrase: false, words: DATASET_FORBIDDEN_WORDS })
    if (!main.includes(DATASET_CLAIM)) throw new Error('/data/ is missing the approved dataset claim')
    const expectedCoverage = formatDatasetCoverage(
      datasetMetadata.prefecture_count,
      datasetMetadata.school_count,
      prefectures.length,
    )
    if (datasetMetadata.prefecture_count !== prefectures.length && main.includes('全国')) {
      throw new Error('/data/ must not claim nationwide coverage for a partial-prefecture dataset')
    }
    if (!main.includes(expectedCoverage)) {
      throw new Error(`/data/ is missing dataset coverage: ${expectedCoverage}`)
    }
    const datasetLd = extractJsonLdBlocks(html).find((block) => block?.['@type'] === 'Dataset')
    if (
      !datasetLd ||
      datasetLd.license !== DATASET_LICENSE_URL ||
      !Array.isArray(datasetLd.distribution) ||
      !datasetLd.distribution.some(
        (item) => item?.['@type'] === 'DataDownload' && item.contentUrl === `${SITE_ORIGIN}/api/v1/schools.json`,
      )
    ) {
      throw new Error('/data/ is missing required Dataset JSON-LD')
    }
  }
  {
    const html = await readPage(absoluteDist, join('about', 'index.html'), '/about/')
    const main = checkPageSkeleton(html, '/about/', `${SITE_ORIGIN}/about/`)
    if (!/<h1[\s>]/.test(main)) throw new Error('missing <h1> on /about/')
    checkSafeHrefAttributes(main, '/about/')
    if (!main.includes(DATASET_CLAIM)) throw new Error('/about/ is missing the approved dataset claim')
    if (!extractJsonLdBlocks(html).some((block) => block?.['@type'] === 'Organization')) {
      throw new Error('/about/ is missing Organization JSON-LD')
    }
  }
  {
    const html = await readPage(absoluteDist, join('press', 'index.html'), '/press/')
    const main = checkPageSkeleton(html, '/press/', `${SITE_ORIGIN}/press/`)
    if (!/<h1[\s>]/.test(main)) throw new Error('missing <h1> on /press/')
    if (!main.includes(DATASET_CLAIM)) throw new Error('/press/ is missing the approved dataset claim')
    const jsonLdBlocks = extractJsonLdBlocks(html)
    if (!jsonLdBlocks.some((block) => block?.['@type'] === 'Organization')) {
      throw new Error('/press/ is missing Organization JSON-LD')
    }
  }
  for (const doc of LEGAL_DOCS) {
    const html = await readPage(absoluteDist, join('legal', doc, 'index.html'), `/legal/${doc}/`)
    const main = checkPageSkeleton(html, `/legal/${doc}/`, `${SITE_ORIGIN}/legal/${doc}/`)
    if (!/<h1[\s>]/.test(main)) throw new Error(`missing <h1> on /legal/${doc}/`)
  }
  for (const slug of GUIDE_SLUGS) {
    const html = await readPage(absoluteDist, join('guide', slug, 'index.html'), `/guide/${slug}/`)
    const pageLabel = `/guide/${slug}/`
    const main = checkPageSkeleton(html, pageLabel, `${SITE_ORIGIN}${pageLabel}`)
    if (!/<h1[\s>]/.test(main)) throw new Error(`missing <h1> on ${pageLabel}`)
    checkForbiddenWords(main, pageLabel, { includeCommutePhrase: false, words: GUIDE_FORBIDDEN_WORDS })
  }

  // llms.txt は AI 向けの入口。必須のライセンス・公式 URL を持ち、序列化語を含まない。
  const llms = await readFile(join(absoluteDist, 'llms.txt'), 'utf8')
  if (!llms.includes('CC BY-SA') || !llms.includes('manabi-map.app')) {
    throw new Error('llms.txt is missing required license or official URL')
  }
  if (
    !llms.includes(DATASET_CLAIM) ||
    !llms.includes(`${SITE_ORIGIN}/data/`) ||
    !llms.includes(`${SITE_ORIGIN}/api/v1/schools.json`) ||
    // 呼び方の契約への入口。ここが無いと、エージェントは llms.txt から
    // 「データがある」ことしか分からず、呼び出し方を推測することになる。
    !llms.includes(`${SITE_ORIGIN}/api/v1/openapi.json`)
  ) {
    throw new Error('llms.txt is missing dataset claim or public API URLs')
  }
  for (const word of DATASET_FORBIDDEN_WORDS) {
    if (llms.includes(word)) throw new Error(`forbidden word "${word}" found in llms.txt`)
  }

  // --- 404.html（ソフト 404 対策の実体） ---
  {
    const html = await readPage(absoluteDist, '404.html', '/404.html')
    if (extractCanonical(html) != null) {
      throw new Error('404.html must not declare a canonical URL')
    }
    if (!html.includes('<meta name="robots" content="noindex"')) {
      throw new Error('404.html must declare noindex')
    }
    if (!extractMain(html)) throw new Error('missing <main> content on 404.html')
  }

  return {
    fileCount: files.length,
    largestFile: largest.relativePath,
    largestFileBytes: largest.bytes,
    schoolCount: schools.length,
    seoSchoolCount: targets.length,
    prefPageCount: activePrefectures.length,
    cityPageCount: cityPageEntries.length,
    staticRouteCount: staticRoutes.length + 1,
    sitemapUrlCount: locations.length,
    sitemapUniqueUrlCount: actualLocations.size,
    schoolsPayloadGzip: isGzip,
    neighborLinkTotal,
    schoolDataCount: perSchoolFiles.length,
    prefDataCount: activePrefectures.length,
    publicApiSchoolCount: publicPayload.schools.length,
    publicApiPrefCount: prefApiFiles.length,
    routesExcludeCount,
  }
}

function parseArgs(argv) {
  const here = dirname(fileURLToPath(import.meta.url))
  const args = { distDir: join(here, '..', 'dist'), maxFileBytes: DEFAULT_MAX_FILE_MIB * 1024 * 1024 }
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--dist') args.distDir = argv[++i]
    else if (argv[i] === '--max-file-mib') {
      const mib = Number(argv[++i])
      if (!Number.isFinite(mib) || mib <= 0) throw new Error('--max-file-mib must be positive')
      args.maxFileBytes = Math.floor(mib * 1024 * 1024)
    } else throw new Error(`unknown argument: ${argv[i]}`)
  }
  return args
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  const result = await verifyStaticOutput(parseArgs(process.argv.slice(2)))
  console.log(
    `static output verified: files=${result.fileCount} schools=${result.schoolCount} ` +
    `seo=${result.seoSchoolCount} prefHubs=${result.prefPageCount} static=${result.staticRouteCount} ` +
      `sitemap=${result.sitemapUrlCount} neighborLinks=${result.neighborLinkTotal} ` +
      `schoolData=${result.schoolDataCount} prefData=${result.prefDataCount} ` +
      `publicApi=${result.publicApiSchoolCount}/${result.publicApiPrefCount} ` +
      `routesExclude=${result.routesExcludeCount} ` +
      `largest=${result.largestFile} (${result.largestFileBytes} bytes) ` +
    `gzip=${result.schoolsPayloadGzip}`,
  )
}
