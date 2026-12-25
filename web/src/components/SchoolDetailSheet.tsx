import { useEffect, useMemo, useRef, useState, type MouseEvent, type TouchEvent } from 'react'
import { useNavigate } from 'react-router-dom'
import type { AdmissionSelection, AdmissionQualityReason, School } from '../types/school'
import {
  haversine,
  estimateWalkMinutes,
  estimateBikeMinutes,
  estimateCarMinutes,
  estimateTransitMinutes,
  googleMapsRoute,
} from '../lib/geo'
import { primaryAdmissionTrend } from '../lib/admission'
import { neighborPlaceLabel, selectNeighbors } from '../lib/neighbors'
import { successorsByPredecessorId, type SuccessorRef } from '../lib/successors'
import { cityPagePath } from '../lib/prefIndex'
import { prefectureByName } from '../lib/prefecture'
import { useSchoolsCache } from '../hooks/useSchools'
import { useSchoolDetail } from '../hooks/useSchoolDetail'
import { useApp } from '../contexts/AppContext'
import { useAuth } from '../contexts/AuthContext'
import { useI18n } from '../contexts/I18nContext'
import { useFormat } from '../hooks/useFormat'
import { useFocusTrap } from '../hooks/useFocusTrap'
import { useEscapeKey } from '../hooks/useEscapeKey'
import type { useUserData } from '../hooks/useUserData'
import { trackEvent } from '../lib/analytics'
import { dirtyAfterNoteSave, type NoteTexts } from '../lib/noteDirty'
import { supabase } from '../lib/supabase'
import { useMaintenanceMode } from '../hooks/useMaintenanceMode'
import { SchoolBookAd } from './SchoolBookAd'
import { DataReportForm } from './DataReportForm'
import { scaleBand } from '../lib/format'
import { deviationIntake, intakeReceipt, schoolSubmissions, type SchoolRequestReceipt, type SchoolRequestState, type SchoolSubmission } from '../lib/schoolAdminIntake'

/** 近隣校リストの 1 項目（school は表示に必要な最小形。School 全体でもよい）。 */
interface NeighborEntry {
  school: { id: string; name: string; prefecture: string; city: string | null }
  distanceKm: number
}

/**
 * 学校単体 JSON（/school-data/<id>.json）に同梱された事前計算値。
 * /school/:id 直リンク着地時は全件データが無いため、近隣校・後継校・前身校リンク可否を
 * ビルド時計算（gen-schools-json.mjs・選定ロジックは lib/neighbors.ts を共有）で受け取る。
 * 未指定時は全件キャッシュ（useSchoolsCache）から同じ共有ロジックで算出する。
 */
export interface SchoolDetailExtras {
  /** Full public payload hash carried by this detail response, not a later manifest fetch. */
  publicGeneration?: string | null
  neighbors: NeighborEntry[]
  successors: SuccessorRef[]
  linkableSchoolIds: ReadonlySet<string>
  /**
   * 解決済みの市区町村ラベル（県ページ見出しと同一）。市区町村ページ
   * （/pref/<slug>/<市区町村>/・c5 C6）への導線に使う。解決不能校は null。
   * 全件キャッシュ経路（地図から開いたシート）では extras 自体が無いのでリンクは出ない。
   */
  cityGroup: string | null
}

interface Props {
  school: School | null
  onClose: () => void
  userData: ReturnType<typeof useUserData>
  extras?: SchoolDetailExtras | null
  /** 単独ページ（/school/:id）として表示中。「地図で見る」導線を出す。 */
  standalone?: boolean
  /**
   * 校名だけが見える低いシート（ピーク）で開く。「地図で見る」（/map?school=<id>）の
   * 着地はこれ。全画面で開くと地図が完全に隠れ、詳細ページに戻ったように見えてしまう。
   * ハンドル（または上スワイプ）で全画面へ展開できる。
   */
  initialPeek?: boolean
}

/**
 * 近隣校リストの初期表示件数。距離順で上位ほど価値が高いため先頭のみ見せる。
 * index.css の .neighbor-block.collapsed 側の nth-child(n + 6) と対（変えるときは両方）。
 */
const NEIGHBOR_PREVIEW_COUNT = 5
const ADMIN_STATE_KEYS = {
  received: 'detail.adminStateReceived', claimed: 'detail.adminStateClaimed', adopted: 'detail.adminStateAdopted',
  generated: 'detail.adminStateGenerated', publication_confirmed: 'detail.adminStatePublicationConfirmed',
  blocked: 'detail.adminStateBlocked', rejected: 'detail.adminStateRejected',
} as const satisfies Record<SchoolRequestState, string>

/**
 * 全国データ（`/schools-map-<hash>.json.gz`）は入試履歴の本体・沿革・前身校を持たない
 * （docs/local/plan_data-usage-audit.md C2・lib/mapPayload.ts）。
 * そのため **extras を渡されない経路（地図・お気に入り・比較のシート）は、
 * 開いた時に学校単体 JSON（`/school-data/<id>.json`・gzip 数 KB）で中身を補う。**
 *
 * /school/:id（SchoolDetailPage）は既に単体 JSON で描いていて extras を渡すので、
 * ここでは何もしない（二重 fetch しない）。
 *
 * 補完が届くまでは全国データぶん（校名・設置者・偏差値・所在地・学科）で描き、
 * 届いた時点で入試履歴・沿革・近隣校が入る。校名や偏差値が出るまで待たせない。
 */
export function SchoolDetailSheet(props: Props) {
  const { school, extras } = props
  const needsHydration = extras == null && school != null
  const hydrated = useSchoolDetail(needsHydration ? school.id : null)
  if (!needsHydration) return <SchoolDetailSheetView {...props} />
  return (
    <SchoolDetailSheetView
      {...props}
      school={hydrated.school ?? school}
      extras={hydrated.extras}
    />
  )
}

function SchoolDetailSheetView({ school, onClose, userData, extras, standalone, initialPeek }: Props) {
  const navigate = useNavigate()
  const { home, toast, setLoginOpen } = useApp()
  const { session } = useAuth()
  const { t } = useI18n()
  const { isOn: maintenanceMode } = useMaintenanceMode()
  const fmt = useFormat()
  const sheetRef = useRef<HTMLDivElement>(null)
  const touchStartY = useRef<number | null>(null)
  const touchCurrentY = useRef<number | null>(null)
  const {
    favorites, notes, mine, dataUserId, loading: userDataLoading, loadError: userDataLoadError,
    toggleFavoriteWithResult, setPriority, saveNote, saveMineValue, saveMineNote, saveMineConsent,
  } = userData

  const [memo, setMemo] = useState('')
  const [commuteNote, setCommuteNote] = useState('')
  const [mineNote, setMineNote] = useState('')
  const [mineDeptDraft, setMineDeptDraft] = useState<Record<string, string>>({})
  /** 認証切替の最初の render から、前ユーザーの入力 state を表示しないための owner。 */
  const [personalDataUserId, setPersonalDataUserId] = useState<string | null>(null)
  /** ユーザーが手編集したフィールドはサーバ再hydrateで上書きしない（保存によるデータ消失防止） */
  const dirtyRef = useRef({ memo: false, commute: false, mineNote: false, depts: false })
  /** 手入力の最新値。保存の往復の間に書き足された欄を、保存成功時に見分けるために使う。 */
  const typedRef = useRef<NoteTexts>({ memo: '', commute: '', mineNote: '' })
  const [saving, setSaving] = useState(false)
  /** メモを保存できなかった学校と利用者。保存できるか閉じるまで、保存ボタンの上に知らせを残す。 */
  const [noteSaveFailedFor, setNoteSaveFailedFor] = useState<string | null>(null)
  const [adminUserId, setAdminUserId] = useState<string | null>(null)
  const [adminDraft, setAdminDraft] = useState<Record<string, string>>({})
  const [adminReceipt, setAdminReceipt] = useState<SchoolRequestReceipt | null>(null)
  const [requestStatusFailed, setRequestStatusFailed] = useState(false)
  const [reviewFailed, setReviewFailed] = useState(false)
  const [adminReason, setAdminReason] = useState('')
  const [adminPin, setAdminPin] = useState('')
  const [adminSavingDept, setAdminSavingDept] = useState<string | null>(null)
  const [adminRebuilding, setAdminRebuilding] = useState(false)
  const [reviewRows, setReviewRows] = useState<SchoolSubmission[]>([])
  const adminBusy = useRef(false)
  const requestAttempt = useRef<{ key: string; id: string } | null>(null)

  const schoolId = school?.id ?? null
  const open = school != null
  const sessionUserId = session?.user.id ?? null
  const isAdmin = !!sessionUserId && adminUserId === sessionUserId
  const generation = extras?.publicGeneration ?? null
  const adminContext = `${sessionUserId}:${schoolId}:${generation}`
  const [adminStateContext, setAdminStateContext] = useState(adminContext)
  const adminStateReady = adminStateContext === adminContext
  const activeRequestId = adminStateReady ? adminReceipt?.request_id : null
  const currentAdminContext = useRef(adminContext)
  currentAdminContext.current = adminContext
  const personalDataReady = dataUserId === sessionUserId && personalDataUserId === sessionUserId

  useEffect(() => {
    if (dataUserId === sessionUserId && personalDataUserId === sessionUserId) return
    dirtyRef.current = { memo: false, commute: false, mineNote: false, depts: false }
    setPersonalDataUserId(sessionUserId)
    setMemo('')
    setCommuteNote('')
    setMineNote('')
    setMineDeptDraft({})
    setSaving(false)
    setNoteSaveFailedFor(null)
  }, [dataUserId, personalDataUserId, sessionUserId])

  /** ピーク（校名だけ）↔ 全画面。ピークで開いた時だけ、展開するまで地図が見える */
  const [expanded, setExpanded] = useState(!initialPeek)
  // 別の学校へ切り替わったとき（地図のピン → 別のピン等）は開き方をやり直す
  useEffect(() => {
    setExpanded(!initialPeek)
  }, [schoolId, initialPeek])

  // 近隣校・後継校の算出用。受動購読（キャッシュがあれば使う・無くても全件 fetch を
  // 起動しない）。/school/:id 直リンク着地時は extras（単体 JSON 同梱の事前計算値）が
  // 渡され、地図・お気に入り等の全件ロード済み画面では下の共有ロジック計算が使われる。
  const { schools } = useSchoolsCache()
  // 選定ロジックは静的生成（gen-seo-pages.mjs）・単体 JSON 生成（gen-schools-json.mjs）と
  // 共有（lib/neighbors.ts）。距離順のみ。偏差値順・倍率順のソートは実装しない
  // （ランキングサイト化の禁止線）。
  const computedNeighbors = useMemo(
    () => (school ? selectNeighbors(school, schools) : []),
    [school, schools],
  )
  const neighbors: NeighborEntry[] = extras?.neighbors ?? computedNeighbors
  const [neighborsExpanded, setNeighborsExpanded] = useState(false)
  const schoolIdSet = useMemo(() => new Set(schools.map((s) => s.id)), [schools])
  /** 前身校リンクを張ってよいか（= 個別ページが存在するか）。 */
  const isLinkableSchool = (id: string): boolean =>
    extras ? extras.linkableSchoolIds.has(id) : schoolIdSet.has(id)
  // この学校を前身校とする後継校（沿革の逆方向リンク）。逆引きは lib/successors.ts を
  // ビルドスクリプトと共有する。
  const successorsById = useMemo(() => successorsByPredecessorId(schools), [schools])
  const successors: SuccessorRef[] =
    extras?.successors ?? (school ? (successorsById.get(school.id) ?? []) : [])

  // ピーク中は地図を触らせたいので、フォーカスを閉じ込めない（背景は隠れていない）
  useFocusTrap(sheetRef, open && expanded)
  useEscapeKey(onClose, open)

  useEffect(() => {
    if (!schoolId) return
    // 詳細シート開封（school 切替時に 1 回）。PII は載せない（school_id / prefecture のみ）
    trackEvent('detail_open', { school_id: schoolId, prefecture: school?.prefecture })
    // 近隣校リンク等でシート内から別の学校へ切り替わったとき、本文を先頭へ戻す
    sheetRef.current?.querySelector('.body')?.scrollTo({ top: 0 })
    dirtyRef.current = { memo: false, commute: false, mineNote: false, depts: false }
    setNoteSaveFailedFor(null)
    setNeighborsExpanded(false)
    const n = notes[schoolId]
    setMemo(n?.note ?? '')
    setCommuteNote(n?.commute_note ?? '')
    setMineNote(mine[schoolId]?.note ?? '')
    // 学科別ドラフトは mineRec から string へ再同期（school 切替時）
    const src = mine[schoolId]?.depts ?? {}
    const next: Record<string, string> = {}
    for (const [k, v] of Object.entries(src)) next[k] = v == null ? '' : String(v)
    setMineDeptDraft(next)
    const adminNext: Record<string, string> = {}
    for (const d of school?.departments ?? []) adminNext[d.id] = d.deviation == null ? '' : String(d.deviation)
    setAdminDraft(adminNext)
    setAdminReason('')
    setAdminPin('')
    // school 切替時のみ初期同期（以降の notes/mine 到着は下の rehydrate effect へ）
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [schoolId])

  useEffect(() => {
    setAdminStateContext(adminContext)
    setAdminReceipt(null)
    setAdminReason('')
    setAdminPin('')
    setRequestStatusFailed(false)
    setAdminSavingDept(null)
    setAdminRebuilding(false)
    requestAttempt.current = null
  }, [adminContext])

  // ログイン直後や userData 遅延到着で、未編集フィールドだけサーバ値に埋める。
  // 編集済み（dirty）は触らない。保存時の空上書きによるデータ消失を防ぐ。
  useEffect(() => {
    if (!schoolId || userDataLoading) return
    const n = notes[schoolId]
    const m = mine[schoolId]
    if (!dirtyRef.current.memo) setMemo(n?.note ?? '')
    if (!dirtyRef.current.commute) setCommuteNote(n?.commute_note ?? '')
    if (!dirtyRef.current.mineNote) setMineNote(m?.note ?? '')
    if (!dirtyRef.current.depts) {
      const src = m?.depts ?? {}
      const next: Record<string, string> = {}
      for (const [k, v] of Object.entries(src)) next[k] = v == null ? '' : String(v)
      setMineDeptDraft(next)
    }
  }, [schoolId, userDataLoading, notes, mine])

  useEffect(() => {
    if (!session) {
      setAdminUserId(null)
      return
    }
    let cancelled = false
    void (async () => {
      const { data, error } = await supabase.rpc('is_admin')
      if (!cancelled) setAdminUserId(!error && data === true ? session.user.id : null)
    })()
    return () => {
      cancelled = true
    }
  }, [session])

  useEffect(() => {
    if (!isAdmin || !schoolId) {
      setReviewRows([])
      return
    }
    let cancelled = false
    setReviewFailed(false)
    void (async () => {
      const { data, error } = await supabase.rpc('get_school_deviation_submissions', {
        p_school_id: schoolId,
        p_threshold: 5,
      })
      if (cancelled) return
      try {
        if (error) throw error
        setReviewRows(schoolSubmissions(data, schoolId, school?.departments ?? []))
      } catch { setReviewRows([]); setReviewFailed(true) }
    })()
    return () => {
      cancelled = true
    }
  }, [isAdmin, schoolId, school?.departments, generation])

  useEffect(() => {
    if (!isAdmin || !activeRequestId) return
    let cancelled = false
    const requestId = activeRequestId
    const poll = async () => {
      const { data, error } = await supabase.from('school_change_requests').select('id,state').eq('id', requestId).maybeSingle()
      if (cancelled) return
      try {
        if (error || !data) throw new Error('status unavailable')
        const receipt = intakeReceipt([{ request_id: data.id, state: data.state }], requestId)
        setAdminReceipt(receipt)
        setRequestStatusFailed(false)
      } catch { setRequestStatusFailed(true) }
    }
    const timer = window.setInterval(() => { void poll() }, 15000)
    return () => { cancelled = true; window.clearInterval(timer) }
  }, [isAdmin, activeRequestId, adminContext])

  if (!school) return null

  const fav = favorites[school.id]
  const mineRec = mine[school.id]
  const dist = home ? haversine(home, { lat: school.latitude, lng: school.longitude }) : null
  const routeUrl = home ? googleMapsRoute(home, school) : null
  const genderRatio = fmt.genderRatioLabel(school)
  // 所属市区町村ページ（c5 C6）。市区町村を解決できた校だけリンクを出す
  // （解決できない = そのラベルのページが生成されていない）。
  const cityPageSlug = prefectureByName(school.prefecture)?.slug ?? null
  const cityPageHref =
    cityPageSlug && extras?.cityGroup ? cityPagePath(cityPageSlug, extras.cityGroup) : null
  const admissionTrend = primaryAdmissionTrend(school)
  const hasCourseInfo = school.course_times.length > 0
  const hasScaleInfo =
    (school.total_students != null && school.enrollment_year != null) || scaleBand(school) != null
  const hasCampusInfo = Boolean(fmt.campusFull(school.campus_type))
  // DB 由来 URL は http(s) のみ許可（javascript: 等のスキームを href に通さない多層防御）
  const officialUrl =
    school.official_url && /^https?:\/\//i.test(school.official_url) ? school.official_url : null
  const lifecycleLabel = {
    planned: t('detail.lifecyclePlanned'),
    active: t('detail.lifecycleActive'),
    closing: t('detail.lifecycleClosing'),
    closed: t('detail.lifecycleClosed'),
  }[school.lifecycle_status_code]
  const recruitmentLabel = {
    unknown: t('detail.recruitmentUnknown'),
    not_started: t('detail.recruitmentNotStarted'),
    recruiting: t('detail.recruitmentRecruiting'),
    no_external_high_school_intake: t('detail.recruitmentNoExternal'),
    stopped: t('detail.recruitmentStopped'),
  }[school.recruitment_status_code]
  const showLifecycle =
    school.lifecycle_status_code !== 'active' ||
    school.recruitment_status_code !== 'recruiting' ||
    school.predecessor_relationships.length > 0 ||
    school.name_history.length > 0 ||
    school.legally_established_on != null ||
    school.opened_on != null ||
    successors.length > 0

  /**
   * 学校ページの href。末尾スラッシュ付きにして canonical（/school/<id>/）と揃える。
   * 付けないと Cloudflare Pages の 308 を 1 回挟むリンクになり、内部リンクが正規 URL を指さない。
   */
  const schoolHref = (id: string) => `/school/${id}/`

  /** シート内から別の学校ページへ SPA 遷移する（<a href> はクローラー・新規タブ用に残す） */
  const schoolLinkClick = (id: string) => (e: MouseEvent<HTMLAnchorElement>) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return
    e.preventDefault()
    navigate(`/school/${id}`)
  }

  const admissionSelections = school.admission_selections
    .slice()
    .sort((a, b) => b.year - a.year || a.unit_label.localeCompare(b.unit_label, 'ja'))
  const isAdditionalStage = (row: AdmissionSelection): boolean =>
    row.selection_stage_code === 'secondary' || row.selection_stage_code === 'supplemental'
  const primarySelections = admissionSelections.filter(
    (row) => row.selection_stage_code === 'primary' && row.is_ratio_comparable,
  )
  const additionalSelections = admissionSelections.filter(
    (row) => isAdditionalStage(row),
  )
  const incomparableSelections = admissionSelections.filter(
    (row) =>
      !isAdditionalStage(row) &&
      (!row.is_ratio_comparable || row.selection_stage_code !== 'primary'),
  )
  const admissionValue = (value: number | null): string =>
    value == null ? t('detail.admissionNoValue') : value.toLocaleString('en-US')
  const admissionRatio = (row: AdmissionSelection): string | null => {
    if (!row.is_ratio_comparable || row.capacity == null || row.capacity <= 0 || row.applicants == null) return null
    return (row.applicants / row.capacity).toFixed(2)
  }
  const qualityReasonLabel = (reason: AdmissionQualityReason): string =>
    t(`detail.admissionQualityReason.${reason}`)
  const examComponentLabel = (component: string): string =>
    t(`detail.admissionExamComponent.${component}`)
  const sourceFactLabel = (fact: string): string =>
    t(`detail.admissionFact.${fact}`)
  const safeSourceUrl = (url: string): string | null => (/^https?:\/\//i.test(url) ? url : null)
  const trendDescription = admissionTrend ? t(`detail.admissionTrend${
    admissionTrend.continuity === 'three'
      ? 'Three'
      : admissionTrend.continuity === 'two'
        ? 'Two'
        : admissionTrend.continuity === 'gapped'
          ? 'Gapped'
          : 'One'
  }`) : null

  const renderAdmissionRows = (rows: AdmissionSelection[], section: 'primary' | 'additional' | 'incomparable') => {
    if (rows.length === 0) return <p className="admission-empty">{t('detail.admissionNoRows')}</p>
    return rows.map((row) => {
      const hasMissingValue =
        row.capacity == null || row.applicants == null || row.examinees == null || row.admitted == null
      return (
        <article className="admission-record" key={row.id}>
          <div className="admission-record-head">
            <strong>{row.year}{t('detail.admissionYearSuffix')} / {row.unit_label}</strong>
            {section !== 'incomparable' && admissionRatio(row) && (
              <span className="admission-ratio">{t('detail.admissionRatio')}: {admissionRatio(row)}</span>
            )}
          </div>

          <dl className="admission-meta">
            <div>
              <dt>{t('detail.admissionUnit')}</dt>
              <dd>{row.unit_label}</dd>
            </div>
            <div>
              <dt>{t('detail.admissionUnitKind')}</dt>
              <dd><code>{row.unit_kind_code}</code></dd>
            </div>
            <div>
              <dt>{t('detail.admissionStage')}</dt>
              <dd>{t('detail.admissionRawAndCode', {
                raw: row.stage_label_raw || t('detail.admissionNoValue'),
                code: row.selection_stage_code,
              })}</dd>
            </div>
            <div>
              <dt>{t('detail.admissionTrack')}</dt>
              <dd>{t('detail.admissionRawAndCode', {
                raw: row.track_label_raw || t('detail.admissionNoValue'),
                code: row.selection_track_code,
              })}</dd>
            </div>
            <div>
              <dt>{t('detail.admissionSelectionScope')}</dt>
              <dd>{row.selection_scope_raw || t('detail.admissionNoValue')}</dd>
            </div>
            <div>
              <dt>{t('detail.admissionPopulationScope')}</dt>
              <dd>{row.population_scope_raw || t('detail.admissionNoValue')}</dd>
            </div>
            <div>
              <dt>{t('detail.admissionCourseTime')}</dt>
              <dd>{row.course_time ? t(`labels.course.${row.course_time}`) : t('detail.admissionNoValue')}</dd>
            </div>
          </dl>

          {row.is_ratio_comparable ? (
            <div className="admission-scroll">
              <table className="admission-table">
                <thead>
                  <tr>
                    <th>{t('detail.admissionYear')}</th>
                    <th>{t('detail.admissionCapacity')}</th>
                    <th>{t('detail.admissionApplicants')}</th>
                    <th>{t('detail.admissionExaminees')}</th>
                    <th>{t('detail.admissionAdmitted')}</th>
                  </tr>
                </thead>
                <tbody>
                  <tr>
                    <th scope="row">{row.year}</th>
                    <td>{admissionValue(row.capacity)}</td>
                    <td>{admissionValue(row.applicants)}</td>
                    <td>{admissionValue(row.examinees)}</td>
                    <td>{admissionValue(row.admitted)}</td>
                  </tr>
                </tbody>
              </table>
            </div>
          ) : (
            <p className="admission-unavailable">{t('detail.admissionValuesNotCompared')}</p>
          )}

          <div className="admission-detail-line">
            <b>{t('detail.admissionExam')}:</b>{' '}
            {row.exam_components.length > 0
              ? row.exam_components.map(examComponentLabel).join(' / ')
              : t('detail.admissionNoValue')}
          </div>
          {row.exam_scope_raw && (
            <div className="admission-detail-line">
              <b>{t('detail.admissionExamScope')}:</b> {row.exam_scope_raw}
            </div>
          )}

          {row.quality_flags.length > 0 && (
            <div className="admission-quality">
              <b>{t('detail.admissionQuality')}</b>
              <ul>
                {row.quality_flags.map((flag, index) => (
                  <li key={`${flag.reason_code}-${flag.metric_code ?? 'row'}-${index}`}>
                    {flag.metric_code && `${t('detail.admissionMetric', { metric: sourceFactLabel(flag.metric_code) })} / `}
                    {t('detail.admissionReason', { reason: qualityReasonLabel(flag.reason_code) })}
                    {flag.note && ` / ${flag.note}`}
                  </li>
                ))}
              </ul>
            </div>
          )}

          {row.sources.length > 0 && (
            <div className="admission-sources">
              <b>{t('detail.admissionSources')}</b>
              <ul>
                {row.sources.map((source, index) => {
                  const label = `${sourceFactLabel(source.fact_kind_code)}: ${source.doc_title}`
                  const href = safeSourceUrl(source.official_url)
                  return (
                    <li key={`${source.fact_kind_code}-${source.official_url}-${index}`}>
                      {href ? (
                        <a href={href} target="_blank" rel="noreferrer">{label}</a>
                      ) : label}
                      {source.source_page_or_table && <span> / {source.source_page_or_table}</span>}
                      {source.published_at && <span> / {t('detail.admissionPublishedAt', { date: source.published_at })}</span>}
                      {source.quoted_evidence && (
                        <span className="admission-evidence">{t('detail.admissionEvidence', { evidence: source.quoted_evidence })}</span>
                      )}
                    </li>
                  )
                })}
              </ul>
            </div>
          )}

          {hasMissingValue && (
            <div className="admission-foot admission-missing">
              <span>{t('common.infoPending')}</span>
              <DataReportForm
                schoolId={school.id}
                field="other"
                targetLabel={`${row.year}${t('detail.admissionYearSuffix')} / ${row.unit_label}`}
              />
            </div>
          )}
        </article>
      )
    })
  }

  const requireLogin = (): boolean => {
    if (session) return false
    setLoginOpen(true)
    return true
  }

  const handleFav = async () => {
    if (requireLogin()) return
    try {
      const result = await toggleFavoriteWithResult(school.id)
      if (result.status === 'success') toast(result.isFavorite ? t('detail.favAdded') : t('detail.favRemoved'))
    } catch {
      toast(t('detail.saveFail'))
    }
  }

  const handlePri = async (n: number) => {
    if (requireLogin()) return
    try {
      await setPriority(school.id, n)
    } catch {
      toast(t('detail.saveFail'))
    }
  }

  const noteSaveKey = `${sessionUserId}:${school.id}`

  const handleSave = async () => {
    if (requireLogin()) return
    setNoteSaveFailedFor(null)
    // userData 未到着のうちに空欄保存すると既存メモを上書きしてしまう
    if (userDataLoading || userDataLoadError) {
      toast(t(userDataLoadError ? 'common.dataLoadFailed' : 'common.loading'))
      setNoteSaveFailedFor(noteSaveKey)
      return
    }
    setSaving(true)
    let saved = false
    const sent: NoteTexts = { memo, commute: commuteNote, mineNote }
    try {
      const noteStatus = await saveNote(school.id, memo, commuteNote)
      if (noteStatus !== 'success') return
      if (mineNote !== (mineRec?.note ?? '')) {
        const mineNoteStatus = await saveMineNote(school.id, mineNote)
        if (mineNoteStatus !== 'success') return
      }
      // 保存中に書き足した欄は dirty のまま残す（あとの再 hydrate で送った値へ戻さない）
      dirtyRef.current = dirtyAfterNoteSave(dirtyRef.current, sent, typedRef.current)
      saved = true
      toast(t('detail.saveDone'))
    } catch {
      // 知らせは finally でシートの中に出す（帯だと、読み終わる前に消えることがある）
    } finally {
      setSaving(false)
      if (!saved) setNoteSaveFailedFor(noteSaveKey)
    }
  }

  const handleMineValue = async (departmentId: string, raw: string) => {
    if (requireLogin()) return
    const typed = raw === '' ? null : Number(raw)
    if (typed != null && (Number.isNaN(typed) || typed < 20 || typed > 80)) {
      toast(t('detail.adminValueInvalid'))
      return
    }
    // 記録は小数第 1 位まで（模試の結果の桁）。丸めたときは、保存する値を欄にも出して食い違わせない
    const v = typed == null ? null : Math.round(typed * 10) / 10
    if (v != null && String(v) !== raw) {
      setMineDeptDraft((prev) => ({ ...prev, [departmentId]: String(v) }))
    }
    // 既存値と同じなら DB 書込しない（無駄書込防止）
    const current = mineRec?.depts[departmentId] ?? null
    if (v === current) return
    try {
      await saveMineValue(school.id, departmentId, v)
    } catch {
      toast(t('detail.saveFailShort'))
    }
  }

  const handleMineBlur = (departmentId: string) => {
    const raw = mineDeptDraft[departmentId] ?? ''
    void handleMineValue(departmentId, raw)
  }

  const handleMineClear = (departmentId: string) => {
    dirtyRef.current.depts = true
    setMineDeptDraft((prev) => ({ ...prev, [departmentId]: '' }))
    void handleMineValue(departmentId, '')
  }

  const handleConsent = async (checked: boolean) => {
    if (requireLogin()) return
    try {
      const status = await saveMineConsent(school.id, checked)
      if (status === 'success' && checked) toast(t('detail.consentDone'))
    } catch {
      toast(t('detail.saveFailShort'))
    }
  }

  const handleAdminCorrection = async (departmentId: string) => {
    if (requireLogin()) return
    if (!isAdmin || !adminStateReady || adminBusy.current) return
    if (maintenanceMode) {
      toast(t('maintenance.toast'))
      return
    }
    const department = school.departments.find(d => d.id === departmentId)
    if (!generation || !department) {
      toast(t('detail.adminGenerationMissing'))
      return
    }
    // Stable for transport retries of the same request. Never retain the PIN in this identity.
    const key = JSON.stringify([adminContext, departmentId, adminDraft[departmentId], adminReason.trim(), department.deviation])
    if (requestAttempt.current?.key !== key) requestAttempt.current = { key, id: crypto.randomUUID() }
    let params: ReturnType<typeof deviationIntake>
    try {
      params = deviationIntake({ requestId: requestAttempt.current.id, departmentId, value: adminDraft[departmentId] ?? '',
        reason: adminReason, pin: adminPin, generation, expectedValue: department.deviation })
    } catch (error) {
      const field = error instanceof Error ? error.message : ''
      toast(t(field === 'pin' ? 'detail.adminPinRequired' : field === 'reason' ? 'detail.adminReasonRequired' : 'detail.adminValueInvalid'))
      return
    }
    const context = adminContext
    adminBusy.current = true
    setAdminSavingDept(departmentId)
    try {
      const { data, error } = await supabase.rpc('request_school_deviation', params)
      if (error) throw new Error('intake unavailable')
      const receipt = intakeReceipt(data, params.p_request_id)
      if (currentAdminContext.current !== context) return
      setAdminReceipt(receipt)
      toast(t('detail.adminCorrectionDone'))
    } catch {
      if (currentAdminContext.current === context) toast(t('detail.adminCorrectionFail'))
    } finally {
      adminBusy.current = false
      if (currentAdminContext.current === context) { setAdminSavingDept(null); setAdminPin('') }
    }
  }

  const handleSnapshotRebuild = async () => {
    if (requireLogin()) return
    if (!isAdmin || !adminStateReady || adminBusy.current) return
    if (maintenanceMode) {
      toast(t('maintenance.toast'))
      return
    }
    if (!generation) { toast(t('detail.adminGenerationMissing')); return }
    const key = JSON.stringify([adminContext, 'publication'])
    if (requestAttempt.current?.key !== key) requestAttempt.current = { key, id: crypto.randomUUID() }
    const requestId = requestAttempt.current.id
    const context = adminContext
    adminBusy.current = true
    setAdminRebuilding(true)
    try {
      const { data, error } = await supabase.functions.invoke('trigger-snapshot-rebuild', {
        body: { request_id: requestId, expected_generation: generation },
      })
      if (error) throw error
      const receipt = intakeReceipt([data], requestId)
      if (currentAdminContext.current !== context) return
      setAdminReceipt(receipt)
      toast(t('detail.adminRebuildDone'))
    } catch {
      if (currentAdminContext.current === context) toast(t('detail.adminRebuildFail'))
    } finally {
      adminBusy.current = false
      if (currentAdminContext.current === context) setAdminRebuilding(false)
    }
  }

  const handleTouchStart = (event: TouchEvent<HTMLDivElement>) => {
    const y = event.touches[0]?.clientY ?? null
    touchStartY.current = y
    touchCurrentY.current = y
  }

  const handleTouchMove = (event: TouchEvent<HTMLDivElement>) => {
    touchCurrentY.current = event.touches[0]?.clientY ?? touchCurrentY.current
  }

  const handleTouchEnd = (event: TouchEvent<HTMLDivElement>) => {
    const startY = touchStartY.current
    const currentY = touchCurrentY.current
    touchStartY.current = null
    touchCurrentY.current = null
    if (startY == null) return
    const endY = event.changedTouches[0]?.clientY ?? currentY ?? startY
    // ピーク中の上スワイプは全画面へ。下スワイプは従来どおり閉じる
    if (!expanded && startY - endY > 60) setExpanded(true)
    else if (endY - startY > 60) onClose()
  }

  return (
    <div
      ref={sheetRef}
      className={expanded ? 'sheet full' : 'sheet peek'}
      role="dialog"
      // ピーク中は背景（地図）を覆っていないので modal を宣言しない
      aria-modal={expanded ? true : undefined}
      aria-label={school.name}
      onTouchStart={handleTouchStart}
      onTouchMove={handleTouchMove}
      onTouchEnd={handleTouchEnd}
    >
      <button
        className="handle"
        onClick={expanded ? onClose : () => setExpanded(true)}
        aria-label={expanded ? t('common.close') : t('detail.expandSheet')}
      >
        {!expanded && <span className="handle-hint">▲ {t('detail.expandSheet')}</span>}
      </button>
      <div className="head">
        {standalone && (
          <button className="icon-btn" onClick={onClose} aria-label={t('common.back')}>
            ←
          </button>
        )}
        <span className="grow">
          {/*
            単独ページ（/school/:id）ではこれがページの主見出しなので h1。
            地図から開くシートではページ内の一部なので h3 のまま。
            見た目は .detail-title が決めるので変わらない（Tailwind preflight が
            h1/h3 の既定サイズを打ち消している）。
          */}
          {standalone ? (
            <h1 className="detail-title">{fmt.displayName(school)}</h1>
          ) : (
            <h3 className="detail-title">{fmt.displayName(school)}</h3>
          )}
          {school.name_kana ? (
            <span className="school-kana">{school.name_kana}</span>
          ) : (
            <span className="school-kana kana-empty">
              {t('detail.kanaEmpty')}
              <DataReportForm
                schoolId={school.id}
                field="other"
                targetLabel={t('detail.kanaEmpty')}
              />
            </span>
          )}
        </span>
      </div>
      <div className="body">
        <p className="detail-meta">
          {[fmt.ownFull(school), fmt.genFull(school.gender_type), fmt.typeFull(school.type)].join(' / ')}
        </p>

        <div className="info-grid">
          {school.address && (
            <div className="wide">
              <span>{t('detail.address')}</span>
              <b>
                {school.postal_code ? `〒${school.postal_code}　` : ''}
                {school.address}
              </b>
              {/* 所属市区町村ページへの導線（c5 C6）。同じ市区町村の他校へ 1 ホップで移れる。
                  静的 HTML にも <a href> として載るので、学校ページ → 市区町村ページの
                  内部リンクにもなる。 */}
              {cityPageHref && extras?.cityGroup && (
                <a
                  className="city-page-link-inline"
                  href={cityPageHref}
                  onClick={(e) => {
                    e.preventDefault()
                    navigate(cityPageHref)
                  }}
                >
                  {t('detail.cityPageLink', { city: extras.cityGroup })} →
                </a>
              )}
            </div>
          )}
          <div>
            <span>{t('detail.course')}</span>
            <b>{fmt.courseTimeLabel(school)}</b>
            {!hasCourseInfo && (
              <DataReportForm schoolId={school.id} field="other" targetLabel={t('detail.course')} />
            )}
          </div>
          <div>
            <span>{t('detail.scale')}</span>
            <b>{fmt.enrollmentLabel(school)}</b>
            {!hasScaleInfo && (
              <DataReportForm schoolId={school.id} field="capacity" targetLabel={t('detail.scale')} />
            )}
          </div>
          <div>
            <span>{t('detail.genderRatio')}</span>
            <b>{genderRatio ?? t('common.infoPending')}</b>
            {!genderRatio && (
              <DataReportForm schoolId={school.id} field="male_ratio" targetLabel={t('detail.genderRatio')} />
            )}
          </div>
          {school.campus_type !== 'main' && (
            <div>
              <span>{t('detail.campus')}</span>
              <b>
                {fmt.campusFull(school.campus_type) || t('common.infoPending')}
                {school.main_school_name ? ` / ${t('labels.mainSchool', { name: school.main_school_name })}` : ''}
              </b>
              {!hasCampusInfo && (
                <DataReportForm schoolId={school.id} field="other" targetLabel={t('detail.campus')} />
              )}
            </div>
          )}
        </div>

        {showLifecycle && (
          <section className="lifecycle-block">
            <h4>🏫 {t('detail.lifecycleTitle')}</h4>
            <dl>
              <div>
                <dt>{t('detail.lifecycleState')}</dt>
                <dd>{lifecycleLabel}</dd>
              </div>
              <div>
                <dt>{t('detail.recruitmentState')}</dt>
                <dd>{recruitmentLabel}</dd>
              </div>
              {school.legally_established_on && (
                <div>
                  <dt>{t('detail.legallyEstablishedOn')}</dt>
                  <dd>{school.legally_established_on}</dd>
                </div>
              )}
              {school.opened_on && (
                <div>
                  <dt>{t('detail.openedOn')}</dt>
                  <dd>{school.opened_on}</dd>
                </div>
              )}
            </dl>
            {school.predecessor_relationships.length > 0 && (
              <div className="lifecycle-list">
                <b>{t('detail.predecessorTitle')}</b>
                <ul>
                  {school.predecessor_relationships.map((relationship) => {
                    const relationshipEvidenceHref = safeSourceUrl(relationship.official_url)
                    return (
                    <li key={relationship.id}>
                      <div>
                        {isLinkableSchool(relationship.predecessor.id) ? (
                          <a
                            href={schoolHref(relationship.predecessor.id)}
                            onClick={schoolLinkClick(relationship.predecessor.id)}
                          >
                            {relationship.predecessor.name}
                          </a>
                        ) : (
                          relationship.predecessor.name
                        )}{' '}
                        <small>{t('detail.effectiveOn', { date: relationship.effective_on })}</small>{' '}
                        {relationshipEvidenceHref && (
                          <a href={relationshipEvidenceHref} target="_blank" rel="noreferrer">
                            {t('detail.officialEvidence')}
                          </a>
                        )}
                        {relationship.notes && <small> — {relationship.notes}</small>}
                      </div>
                      <details className="predecessor-admissions">
                        <summary>
                          {t('detail.predecessorAdmissions', {
                            count: relationship.predecessor.admission_selections.length,
                          })}
                        </summary>
                        {relationship.predecessor.admission_selections.length === 0 ? (
                          <p>{t('detail.predecessorAdmissionsEmpty')}</p>
                        ) : (
                          <ul>
                            {relationship.predecessor.admission_selections
                              .slice()
                              .sort((a, b) => b.year - a.year || a.unit_label.localeCompare(b.unit_label, 'ja'))
                              .map((row) => (
                                <li key={row.id}>
                                  <b>{row.year}{t('detail.admissionYearSuffix')} / {row.unit_label}</b>
                                  {' — '}{t('detail.admissionCapacity')}: {admissionValue(row.capacity)}
                                  {' / '}{t('detail.admissionApplicants')}: {admissionValue(row.applicants)}
                                  {admissionRatio(row) && ` / ${t('detail.admissionRatio')}: ${admissionRatio(row)}`}
                                  {row.sources[0] && (() => {
                                    const sourceHref = safeSourceUrl(row.sources[0].official_url)
                                    return sourceHref ? (
                                      <>{' '}<a href={sourceHref} target="_blank" rel="noreferrer">
                                        {t('detail.officialEvidence')}
                                      </a></>
                                    ) : null
                                  })()}
                                </li>
                              ))}
                          </ul>
                        )}
                      </details>
                    </li>
                    )
                  })}
                </ul>
              </div>
            )}
            {successors.length > 0 && (
              <p className="successor-note">
                {t('detail.successorPrefix')}
                {successors.map((s, i) => (
                  <span key={s.id}>
                    {i > 0 && '、'}
                    <a href={schoolHref(s.id)} onClick={schoolLinkClick(s.id)}>
                      {s.name}
                    </a>
                  </span>
                ))}
                {t('detail.successorSuffix')}
              </p>
            )}
            {school.name_history.length > 0 && (
              <div className="lifecycle-list">
                <b>{t('detail.previousNames')}</b>
                <ul>
                  {school.name_history.map((history) => (
                    <li key={history.id}>
                      {history.name}
                      {history.valid_to ? `（〜${history.valid_to}）` : ''}
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </section>
        )}

        <div className="detail-actions">
          <span className="pri-label">{t('detail.priority')}</span>
          <div className="stars" role="group" aria-label={t('detail.priority')}>
            {[1, 2, 3, 4, 5].map((n) => (
              <button
                key={n}
                className={(fav?.priority ?? 0) >= n ? 'on' : ''}
                onClick={() => void handlePri(n)}
                aria-pressed={fav?.priority === n}
                aria-label={t('detail.priorityN', { n })}
              >
                ★
              </button>
            ))}
          </div>
        </div>

        <div className="ext-links">
          {standalone && (
            <a
              href={`/map?school=${school.id}`}
              onClick={(e) => {
                if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return
                e.preventDefault()
                navigate(`/map?school=${school.id}`)
              }}
            >
              🗺 {t('detail.viewOnMap')}
            </a>
          )}
          {officialUrl ? (
            <a href={officialUrl} target="_blank" rel="noreferrer">
              🌐 {t('detail.official')}
            </a>
          ) : (
            <a href="#none" onClick={(e) => { e.preventDefault(); toast(t('detail.officialSoon')) }}>
              🌐 {t('detail.official')}
            </a>
          )}
          {routeUrl && (
            <a href={routeUrl} target="_blank" rel="noreferrer">
              🚗 {t('detail.googleMaps')}
            </a>
          )}
          {/*
            地図のシートから、その学校のリンクを取れるようにする
            （docs/local/review_school-sheet-map-links_2026-09-12.html Q1-1）。
            渡すのは座標ではなく学校ページの URL。学校名がタイトルに入るので、
            受け取った側にどの学校の話か伝わり、LINE ではカードになる。
            単独ページ（/school/:id）ではアドレスバーに同じ URL が出ているので出さない。
          */}
          {!standalone && (
            <button
              type="button"
              onClick={() => {
                const url = `${location.origin}${schoolHref(school.id)}`
                // http や古い環境では navigator.clipboard が無い。undefined.then で落とさない。
                const copying = navigator.clipboard?.writeText(url)
                if (!copying) {
                  toast(t('detail.copyLinkFailed'))
                  return
                }
                copying.then(
                  () => toast(t('detail.copyLinkDone')),
                  () => toast(t('detail.copyLinkFailed')),
                )
              }}
            >
              🔗 {t('detail.copyLink')}
            </button>
          )}
        </div>

        <div className="depts">
          <h4>🎓 {t('detail.deptDeviation')}</h4>
          {school.departments.length === 0 ? (
            <div className="depts-empty">
              <p>{t('detail.deptDeviationEmpty')}</p>
              <p>{t('detail.deptDeviationEvidenceGuide')}</p>
              <DataReportForm
                schoolId={school.id}
                field="other"
                targetLabel={t('detail.deptDeviation')}
              />
            </div>
          ) : (
          <>
          <div>
            {school.departments.map((d) => {
              const mv = mineRec?.depts[d.id]
              const dev = d.deviation
              return (
                <div className="dep-row" key={d.id}>
                  <span className="dep-name">{d.name}</span>
                  <div className="dep-dev">
                    {dev != null ? (
                      <>
                        {t('detail.refValue')} <b>{dev}</b>
                      </>
                    ) : (
                      <>{t('common.infoPending')}</>
                    )}
                    {mv != null && (
                      <span className="mine-val">
                        / {t('detail.myRecord')} <b>{mv}</b>
                        <span className="self-label">{t('detail.mineSelfLabel')}</span>
                      </span>
                    )}
                    {dev == null && (
                      <DataReportForm
                        schoolId={school.id}
                        departmentId={d.id}
                        field="deviation"
                        targetLabel={`${d.name} / ${t('detail.deptDeviation')}`}
                      />
                    )}
                  </div>
                </div>
              )
            })}
          </div>
          <p className="note">
            {t('detail.sourceNote')}
            {' '}
            <a
              href="/legal/deviation-methodology"
              onClick={(e) => {
                e.preventDefault()
                navigate('/legal/deviation-methodology')
              }}
            >
              {t('detail.methodologyLink')}
            </a>
            <br />
            {t('detail.disclaimer')}
          </p>
          </>
          )}
        </div>

        {/* key: 近隣校リンク等での学校切替時に、非制御の open 状態を初期値（閉）へ戻す */}
        <details className="admission-block" key={school.id}>
          <summary>
            <span className="admission-block-title">📈 {t('detail.admissionTitle')}</span>
            <span className="admission-block-hint">{t('detail.admissionSub')}</span>
          </summary>
          {admissionSelections.length > 0 ? (
            <>
              {admissionTrend && (
                <section className="admission-trend">
                  <h5>{t('detail.admissionTrendTitle')}</h5>
                  {/* 静的生成（gen-seo-pages.mjs）の年度表と同じ集計値を出す（内容一致・c4 C5） */}
                  <div className="admission-scroll">
                    <table className="admission-table">
                      <thead>
                        <tr>
                          <th>{t('detail.admissionYear')}</th>
                          <th>{t('detail.admissionCapacity')}</th>
                          <th>{t('detail.admissionApplicants')}</th>
                          <th>{t('detail.admissionExaminees')}</th>
                          <th>{t('detail.admissionAdmitted')}</th>
                          <th>{t('detail.admissionRatio')}</th>
                        </tr>
                      </thead>
                      <tbody>
                        {admissionTrend.annual.map((annual) => (
                          <tr key={annual.year}>
                            <th scope="row">{annual.year}{t('detail.admissionYearSuffix')}</th>
                            <td>{admissionValue(annual.capacity)}</td>
                            <td>{admissionValue(annual.applicants)}</td>
                            <td>{admissionValue(annual.examinees)}</td>
                            <td>{admissionValue(annual.admitted)}</td>
                            <td>{annual.ratio.toFixed(2)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  {trendDescription && <p>{trendDescription}</p>}
                  {admissionTrend.average != null && (
                    <p className="admission-average">
                      {t('detail.admissionAverage', { ratio: admissionTrend.average.toFixed(2) })}
                    </p>
                  )}
                </section>
              )}

              <section className="admission-section">
                <h5>{t('detail.admissionPrimarySection')}</h5>
                <p>{t('detail.admissionPrimaryHelp')}</p>
                {renderAdmissionRows(primarySelections, 'primary')}
              </section>
              <section className="admission-section">
                <h5>{t('detail.admissionAdditionalSection')}</h5>
                <p>{t('detail.admissionAdditionalHelp')}</p>
                {renderAdmissionRows(additionalSelections, 'additional')}
              </section>
              <section className="admission-section admission-section-warn">
                <h5>{t('detail.admissionIncomparableSection')}</h5>
                <p>{t('detail.admissionIncomparableHelp')}</p>
                {renderAdmissionRows(incomparableSelections, 'incomparable')}
              </section>
            </>
          ) : (
            <div className="admission-pending">
              <span>{t('common.infoPending')}</span>
              <DataReportForm
                schoolId={school.id}
                field="other"
                targetLabel={t('detail.admissionTitle')}
              />
            </div>
          )}
          <p className="note">{t('detail.disclaimer')}</p>
        </details>

        {neighbors.length > 0 && (
          /* 畳み中も li は DOM に残し CSS で隠す（条件レンダーにしない）。静的 HTML
             （gen-seo-pages.mjs）の全件掲載とレンダリング後 DOM の内部リンク網を一致させるため */
          <div className={`neighbor-block${neighborsExpanded ? '' : ' collapsed'}`}>
            <h4>📍 {t('detail.neighborTitle')}</h4>
            <p className="sub">{t('detail.neighborNote', { count: neighbors.length })}</p>
            <ul>
              {neighbors.map(({ school: neighbor, distanceKm }) => (
                <li key={neighbor.id}>
                  <a href={schoolHref(neighbor.id)} onClick={schoolLinkClick(neighbor.id)}>
                    {neighbor.name}
                  </a>
                  <span className="neighbor-meta">
                    （{t('detail.neighborMeta', {
                      place: neighborPlaceLabel(school, neighbor),
                      km: distanceKm.toFixed(1),
                    })}）
                  </span>
                </li>
              ))}
            </ul>
            {neighbors.length > NEIGHBOR_PREVIEW_COUNT && (
              <button
                type="button"
                className="chip neighbor-more"
                aria-expanded={neighborsExpanded}
                onClick={() => setNeighborsExpanded((v) => !v)}
              >
                {neighborsExpanded
                  ? t('detail.neighborLess')
                  : t('detail.neighborMore', { count: neighbors.length - NEIGHBOR_PREVIEW_COUNT })}
              </button>
            )}
          </div>
        )}

        <div className="mine-block">
          <h4>📊 {t('detail.myBlockTitle')}</h4>
          <p className="sub">
            {t('detail.myBlockSub')}
            <br />
            {t('detail.myBlockSub2')}
          </p>
          <div>
            {school.departments.map((d) => (
              <div className="mine-row" key={d.id}>
                <span className="n">{d.name}</span>
                <span className="ref">
                  {t('detail.refValue')} {d.deviation ?? t('common.dash')}
                </span>
                <input
                  className="val"
                  type="number"
                  inputMode="decimal"
                  // 小数を受け付ける。0.1 にすると矢印の増減まで 0.1 刻みになるので any（矢印は今までどおり 1 ずつ）
                  step="any"
                  min={20}
                  max={80}
                  placeholder={t('common.dash')}
                  value={personalDataReady ? (mineDeptDraft[d.id] ?? '') : ''}
                  onChange={(e) => {
                    dirtyRef.current.depts = true
                    setMineDeptDraft((prev) => ({ ...prev, [d.id]: e.target.value }))
                  }}
                  onBlur={() => handleMineBlur(d.id)}
                  aria-label={t('detail.myRecordAria', { name: d.name })}
                />
                {mineRec?.depts[d.id] != null && (
                  <button className="clr" title={t('common.clear')} onClick={() => handleMineClear(d.id)}>
                    ×
                  </button>
                )}
              </div>
            ))}
          </div>
          <textarea
            className="mine-note"
            placeholder={t('detail.myNotePlaceholder')}
            value={personalDataReady ? mineNote : ''}
            onChange={(e) => {
              dirtyRef.current.mineNote = true
              typedRef.current.mineNote = e.target.value
              setMineNote(e.target.value)
            }}
            aria-label={t('detail.myNoteAria')}
          />
          <label className="mine-consent">
            <input
              type="checkbox"
              checked={mineRec?.visibility === 'submit_to_manabi'}
              onChange={(e) => void handleConsent(e.target.checked)}
            />
            <span>{t('detail.consent')}</span>
          </label>
        </div>

        {isAdmin && (
          <div className="admin-block">
            <h4>{t('detail.adminTitle')}</h4>
            <p className="sub">{t('detail.adminSub')}</p>
            {!generation && <p className="sub" role="status">{t('detail.adminGenerationMissing')}</p>}
            {adminStateReady && adminReceipt && <div role="status">
              <p className="sub">{t('detail.adminReceipt', { id: adminReceipt.request_id })}</p>
              <p className="sub">{t(ADMIN_STATE_KEYS[adminReceipt.state])}</p>
              {requestStatusFailed && <p className="sub">{t('detail.adminRequestStatusFailed')}</p>}
            </div>}
            <label>
              {t('detail.adminReason')}
              <textarea
                value={adminStateReady ? adminReason : ''}
                maxLength={500}
                onChange={(e) => setAdminReason(e.target.value)}
                placeholder={t('detail.adminReasonPlaceholder')}
              />
            </label>
            <label>
              {t('detail.adminPin')}
              <input
                type="password"
                inputMode="numeric"
                value={adminStateReady ? adminPin : ''}
                maxLength={128}
                onChange={(e) => setAdminPin(e.target.value)}
                autoComplete="off"
              />
            </label>
            <div className="admin-dept-list">
              {school.departments.map((d) => (
                <div className="admin-dept-row" key={d.id}>
                  <span>
                    <b>{d.name}</b>
                    <small>
                      {t('detail.refValue')} {d.deviation ?? t('common.dash')}
                    </small>
                  </span>
                  <input
                    type="number"
                    min={20}
                    max={80}
                    value={adminDraft[d.id] ?? ''}
                    onChange={(e) => setAdminDraft((cur) => ({ ...cur, [d.id]: e.target.value }))}
                    aria-label={t('detail.adminValueAria', { name: d.name })}
                  />
                  <button
                    type="button"
                    onClick={() => void handleAdminCorrection(d.id)}
                    disabled={!generation || !adminStateReady || adminSavingDept !== null || adminRebuilding}
                  >
                    {adminSavingDept === d.id ? t('common.saving') : t('detail.adminApply')}
                  </button>
                </div>
              ))}
            </div>
            <div className="admin-review">
              <h5>{t('detail.adminReviewTitle')}</h5>
              {reviewFailed ? <p className="sub">{t('detail.adminReviewFailed')}</p> : reviewRows.length > 0 ? (
                reviewRows.map((r) => (
                  <div className="admin-review-row" key={r.department_id}>
                    <span>{r.department_name}</span>
                    <b>{t('detail.adminReviewStats', {
                      count: r.submission_count,
                      avg: r.avg_value,
                      median: r.median_value,
                      min: r.min_value,
                      max: r.max_value,
                    })}</b>
                  </div>
                ))
              ) : (
                <p className="sub">{t('detail.adminReviewEmpty')}</p>
              )}
            </div>
            <button
              type="button"
              className="admin-rebuild"
              onClick={() => void handleSnapshotRebuild()}
              disabled={!generation || !adminStateReady || adminRebuilding || adminSavingDept !== null}
            >
              {adminRebuilding ? t('detail.adminRebuildRunning') : t('detail.adminRebuild')}
            </button>
          </div>
        )}

        {home && dist != null && (
          <div className="commute">
            <h4>🏠 {t('detail.commute')}</h4>
            <div className="row">
              <span>{t('detail.straightDist')}</span>
              <b>{dist.toFixed(1)} km</b>
            </div>
            <div className="row">
              <span>{t('detail.commuteEst')}</span>
              <b>
                {t('detail.commuteEstVal', {
                  walk: estimateWalkMinutes(dist),
                  bike: estimateBikeMinutes(dist),
                  car: estimateCarMinutes(dist),
                  transit: estimateTransitMinutes(dist),
                })}
                <span className="todo"> {t('common.estimate')}</span>
              </b>
            </div>
            {routeUrl && (
              <a className="btn" href={routeUrl} target="_blank" rel="noreferrer">
                {t('detail.route')}
              </a>
            )}
            <label htmlFor="commute-note">{t('detail.commuteNote')}</label>
            <textarea
              id="commute-note"
              placeholder={t('detail.commutePlaceholder')}
              value={personalDataReady ? commuteNote : ''}
              onChange={(e) => {
                dirtyRef.current.commute = true
                typedRef.current.commute = e.target.value
                setCommuteNote(e.target.value)
              }}
            />
          </div>
        )}

        <div className="memo-section">
          <h4>📝 {t('detail.memo')}</h4>
          <textarea
            placeholder={t('detail.memoPlaceholder')}
            value={personalDataReady ? memo : ''}
            onChange={(e) => {
              dirtyRef.current.memo = true
              typedRef.current.memo = e.target.value
              setMemo(e.target.value)
            }}
            aria-label={t('detail.memoAria')}
          />
        </div>

        {noteSaveFailedFor === noteSaveKey && (
          <p className="save-error" role="alert">{t('detail.noteSaveFail')}</p>
        )}
        <button className="save-btn" onClick={() => void handleSave()} disabled={saving}>
          {saving ? t('common.saving') : t('common.save')}
        </button>

        <SchoolBookAd school={school} />
      </div>
      <div className="sheet-bottom-bar" role="navigation" aria-label={t('detail.bottomBar')}>
        <button className={`fav-toggle ${fav ? 'on' : ''}`} onClick={() => void handleFav()}>
          <span className="s">★</span> {fav ? t('detail.favorited') : t('detail.interested')}
        </button>
        <button className="sheet-close-bar" onClick={onClose} aria-label={t('detail.closeBar')}>
          ▼ {t('common.close')}
        </button>
      </div>
    </div>
  )
}
