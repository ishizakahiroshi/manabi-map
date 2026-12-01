import { supabase } from './supabase'

/**
 * C9: KPI イベントログ（クライアント計装）。
 *
 * 設計方針（plan_v0.2.0-release_c10_app-features.md §C9 / migration
 * 202607070302_v0.2.0_kpi_events.sql）:
 *
 * - **PII 絶対禁止を型で強制する**。イベントごとに「載せてよい props キー」を
 *   下の EventPropsMap で固定 union にしており、住所文字列・氏名・LINE 表示名・
 *   自宅座標のような PII キーは *そもそも型に存在しない* ため代入できない
 *   （リテラル呼び出しでは余剰プロパティチェックでコンパイルエラーになる）。
 * - session_id は localStorage に置く「その日（JST）だけの」匿名の ID（cookie 不使用）。
 *   形は `YYYYMMDD-<UUID>` で、日付が変わったら作り直すので、日をまたいで同じ端末を
 *   追えない。**サインアウトでも破棄する**（contexts/AppContext.tsx の SIGNED_OUT_CLEARED_KEYS）。
 *   1 台を家族で共有する前提の製品なので、破棄しないと次に使う人の記録へ前の利用者と同じ ID が付く。
 *   集計は日次の `count(distinct session_id)` だけ。流量制限も session_id を数え方に使わない
 *   （202611300201_events_no_cross_day_tracking.sql）。よって発行し直しても集計は壊れない。
 * - INSERT は fire-and-forget。失敗（オフライン / RLS 拒否 / migration 未適用中の
 *   404・403）はすべて握りつぶし、UX には一切影響させない。
 * - user_id は送らない。ログイン前後の記録がアカウントに結び付かないようにするため。
 *   DB の trigger も user_id を常に空にする（202611300201）。
 * - school_id は events テーブルのトップレベル列へ、その他は props(jsonb) へ入れる。
 */

/**
 * localStorage の session_id キー（cookie は使わない）。
 * サインアウトで消す対象なので、キーの持ち主であるこのモジュールから export し、
 * contexts/AppContext.tsx の SIGNED_OUT_CLEARED_KEYS がこれを取り込む（文字列を二重に持たない）。
 */
export const ANALYTICS_SESSION_STORAGE_KEY = 'mm_session_id'

/**
 * 計測対象イベントと、そのイベントで載せてよい props のホワイトリスト。
 * ここに無いキー（住所・氏名・displayName・lat/lng 等の PII）は型レベルで載らない。
 */
interface EventPropsMap {
  /** 住所・現在地・郵便番号・デモから地図へ遷移した「検索実行」 */
  search: { prefecture?: string; result_count?: number; source?: string }
  /** お気に入り追加（削除は記録しない） */
  favorite_add: { school_id?: string; prefecture?: string }
  /** 学校メモの保存 */
  memo_save: { school_id?: string; prefecture?: string }
  /** 学校詳細シートの開封 */
  detail_open: { school_id?: string; prefecture?: string }
  /** 比較表の表示（2 校以上そろった時） */
  compare_view: { count?: number }
  /** 広告カードのクリック */
  ad_click: { ad_slot?: string; placement?: string; prefecture?: string; school_id?: string }
}

export type AnalyticsEventType = keyof EventPropsMap

/** イベントが school_id をトップレベル列へ持てるか（共通抽出用） */
type WithSchoolId = { school_id?: string }

/**
 * C1（plan_ads-trial-google-search.md）: Google 検索広告の少額試験用、来訪元の記録。
 *
 * 来訪元は「広告経由かどうか」の 1 ビットだけを持つ。着地 URL の UTM が下記 3 条件を
 * すべて満たすときだけ、このタブの間 `sessionStorage` に立てる。Cookie は使わず、
 * `gclid`・UTM の値そのもの・リファラーは一切保存しない（読むだけで捨てる）。
 * タブを閉じれば消えるので、日をまたいで同一人物を追う経路にはならない。
 */
const AD_VIA_SESSION_STORAGE_KEY = 'mm_via'

/** captureAdLanding が書き込み、sendEvent が読む値。この文字列以外は使わない。 */
const AD_VIA_VALUE = 'google-ads'

/**
 * 着地時に 1 回だけ呼ぶ（web/src/main.tsx・クライアントのみ）。
 * `utm_source=google` かつ `utm_medium=cpc` かつ `utm_campaign` が `mm-trial-` で
 * 始まるときだけ `sessionStorage` へ印を立てる。条件に合わないとき（UTM なし・別の
 * UTM）は何も書かず、**既存の値も消さない**（同じタブで複数回呼ばれても、一度立った
 * 印を後続のページ遷移で消してしまわないため）。
 *
 * SSR（`location` が無い）・`sessionStorage` 不可・URL 解析失敗はすべて握りつぶし、
 * 例外を投げない。`search` は主にテスト用の差し替え口で、省略時は `location.search` を読む。
 */
export function captureAdLanding(search?: string): void {
  try {
    const params = new URLSearchParams(search ?? location.search)
    const isTrialAdLanding =
      params.get('utm_source') === 'google' &&
      params.get('utm_medium') === 'cpc' &&
      (params.get('utm_campaign') ?? '').startsWith('mm-trial-')
    if (!isTrialAdLanding) return
    sessionStorage.setItem(AD_VIA_SESSION_STORAGE_KEY, AD_VIA_VALUE)
  } catch {
    // 何が起きても無視する（計測は UX より常に劣後する）
  }
}

/** 現在のタブが captureAdLanding で広告経由と印を付けられていれば `via` を返す（無ければ空）。 */
function getAdViaProp(): { via?: typeof AD_VIA_VALUE } {
  try {
    if (sessionStorage.getItem(AD_VIA_SESSION_STORAGE_KEY) === AD_VIA_VALUE) {
      return { via: AD_VIA_VALUE }
    }
  } catch {
    // SSR・sessionStorage 不可では付けない
  }
  return {}
}

/**
 * KPI イベントを 1 件記録する（fire-and-forget）。
 *
 * 呼び出し側は await しない。ネットワーク・RLS・migration 未適用に関わらず
 * 例外を投げず・UI を止めない。
 */
export function trackEvent<T extends AnalyticsEventType>(
  type: T,
  props: EventPropsMap[T] = {} as EventPropsMap[T],
): void {
  // 意図的に await しない。失敗は sendEvent 内で握りつぶす。
  void sendEvent(type, props)
}

async function sendEvent<T extends AnalyticsEventType>(type: T, props: EventPropsMap[T]): Promise<void> {
  try {
    // オフライン時は捨てる（キューに積んで後送りはしない）
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return

    // school_id はトップレベル列へ、それ以外を props(jsonb) へ振り分ける
    const { school_id, ...rest } = props as WithSchoolId & Record<string, unknown>

    // 広告経由の印（sessionStorage）があれば props へ足す。呼び出し側（trackEvent の各所）は関与しない。
    // 返り値の error は敢えて見ない（migration 未適用中は 404/403 になるが UX 非影響）
    await supabase.from('events').insert({
      event_type: type,
      school_id: school_id ?? null,
      props: { ...rest, ...getAdViaProp() },
      session_id: getAnalyticsSessionId(),
    })
  } catch {
    // 何が起きても握りつぶす（計測は UX より常に劣後する）
  }
}

/** JST の日付を YYYYMMDD で返す（端末の時刻帯に依らない） */
function jstDayKey(now: Date): string {
  return new Date(now.getTime() + 9 * 60 * 60 * 1000).toISOString().slice(0, 10).replace(/-/g, '')
}

/**
 * その日（JST）だけの匿名 session_id を取得（無ければ・日付が違えば発行）。cookie は使わない。
 * 日付の無い以前の形式の ID は使い続けない。サインアウトでもキーが消え、次の記録で作り直す。
 * `now` はテスト用の差し替え口。
 */
export function getAnalyticsSessionId(now: Date = new Date()): string {
  try {
    const prefix = `${jstDayKey(now)}-`
    let id = localStorage.getItem(ANALYTICS_SESSION_STORAGE_KEY)
    if (!id || !id.startsWith(prefix)) {
      id = prefix + createId()
      localStorage.setItem(ANALYTICS_SESSION_STORAGE_KEY, id)
    }
    return id
  } catch {
    // localStorage 不可（プライベートブラウズ等）ではセッション横断を諦める
    return 'no-storage'
  }
}

/** UUID（36 文字。日付の 9 文字を前に付けても events.session_id の 64 文字制約に収まる） */
function createId(): string {
  try {
    if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) return crypto.randomUUID()
  } catch {
    // fall through
  }
  return `s-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`
}
