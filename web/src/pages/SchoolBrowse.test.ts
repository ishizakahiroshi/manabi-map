import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { SchoolFilterChips } from '../components/SchoolFilterChips'
import { useSchoolDetail } from '../hooks/useSchoolDetail'
import { CityPage } from './CityPage'
import { PrefecturePage } from './PrefecturePage'
import { HomePage } from './HomePage'
import App from '../App'

// DOM を使わず、同じ画面を再度呼んで入力後の要素を調べる。通信は行わない。
type Effect = () => void | (() => void)
const ui = vi.hoisted(() => ({
  slots: [] as unknown[], effects: [] as Effect[], cursor: 0,
  path: '', pref: 'alpha', geocode: vi.fn(), setHome: vi.fn(),
}))
vi.mock('react', async (original) => ({
  ...await original<typeof import('react')>(),
  useState(initial: unknown) {
    const i = ui.cursor++
    if (!(i in ui.slots)) ui.slots[i] = typeof initial === 'function' ? initial() : initial
    return [ui.slots[i], (v: unknown) => { ui.slots[i] = typeof v === 'function' ? v(ui.slots[i]) : v }]
  },
  useRef: (current: unknown) => (ui.slots[ui.cursor++] ??= { current }),
  useMemo: (fn: () => unknown) => fn(),
  useCallback: (fn: unknown) => fn,
  useEffect: (fn: Effect) => { ui.effects.push(fn) },
}))
vi.mock('react-router-dom', async (original) => ({
  ...await original<typeof import('react-router-dom')>(),
  useLocation: () => ({ pathname: ui.path }), useNavigate: () => vi.fn(),
  useParams: () => ({ pref: ui.pref, city: '合成市' }), useNavigationType: () => 'POP',
}))
vi.mock('../contexts/AppContext', () => ({ useApp: () => ({ setHome: ui.setHome, toast: vi.fn() }) }))
vi.mock('../contexts/I18nContext', () => ({ useI18n: () => ({ t: (k: string) => k, locale: 'ja' }) }))
vi.mock('../hooks/useUserData', () => ({ useUserData: () => ({ favorites: {}, notes: {} }) }))
vi.mock('../hooks/useIsAdmin', () => ({ useIsAdmin: () => ({}) }))
vi.mock('../lib/analytics', () => ({ trackEvent: vi.fn() }))
vi.mock('../lib/geo', () => ({ parsePostal: () => null, geocodeSearch: ui.geocode, ACTIVE_GEOCODER: 'gsi' }))
vi.mock('../lib/prefecture', () => ({
  PREFECTURES: [], REGION_KEYS: [], prefectureByName: () => null,
  prefectureBySlug: (slug: string) => ({ slug, name: '合成県' }),
}))
vi.mock('../data/ad-slots', () => ({ slotsForPlacement: () => [] }))
vi.mock('../lib/initialData', () => ({
  getInitialData: () => ({
    prefPage: {
      slug: 'alpha', cities: ['合成市'],
      schools: ['甲', '乙', '丙'].map((name, i) => ({
        i: `s${i}`, n: name + '合成高等学校', c: '合成市', o: i === 2 ? 'private' : 'municipal',
        ct: ['fulltime'], g: 'coed', k: null, lat: 1, lng: 2,
      })),
    },
    schoolDetail: { schools: [{ id: 'a', latitude: 1, longitude: 2 }], sourceCatalog: [], cityGroup: '合成市' },
  }),
}))

type Element = { type: unknown; props: Record<string, unknown> }
function elements(node: unknown): Element[] {
  if (Array.isArray(node)) return node.flatMap(elements)
  if (!node || typeof node !== 'object' || !('props' in node)) return []
  const el = node as Element
  return [el, ...elements(el.props.children)]
}
function render(fn: () => unknown) {
  ui.cursor = 0
  return elements(fn())
}

beforeEach(() => {
  ui.slots.length = 0
  ui.effects.length = 0
  ui.cursor = 0
  ui.pref = 'alpha'
  ui.setHome.mockClear()
  ui.geocode.mockReset()
  vi.useFakeTimers()
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

function control(name: string, page = render(HomePage)) {
  return page.find(({ props }) => props.id === name || props.className === name)?.props as {
    onClick: () => void; onChange: (e: { target: { value: string } }) => void
  }
}
function type(value: string) {
  control('q').onChange({ target: { value } })
}

it('検索中に消したら即座に待ち表示を消す', () => {
  ui.geocode.mockReturnValueOnce(new Promise(() => {}))
  type('合成')
  vi.advanceTimersByTime(400)
  expect(control('spinner')).toBeDefined()
  control('q-clear').onClick()
  expect(control('spinner')).toBeUndefined()
})

it('同じ語を入れ直しても旧応答で上書きしない', async () => {
  let finish!: (items: unknown[]) => void
  ui.geocode.mockReturnValueOnce(new Promise((resolve) => { finish = resolve }))
    .mockResolvedValueOnce([{ label: '新候補', lat: 1, lng: 2 }])
  type('合成')
  vi.advanceTimersByTime(400)
  control('q-clear').onClick()
  type('合成')
  await vi.advanceTimersByTimeAsync(400)
  finish([{ label: '旧候補', lat: 3, lng: 4 }])
  await Promise.resolve()
  control('cta').onClick()
  expect(ui.setHome).toHaveBeenCalledWith({ label: '新候補', lat: 1, lng: 2 })
})

it('別の語の入力直後、次の検索が始まる前にも旧候補で地図へ進まない', async () => {
  ui.geocode.mockResolvedValue([{ label: '旧候補', lat: 1, lng: 2 }])
  type('合成甲')
  vi.advanceTimersByTime(400)
  type('合成乙')
  await Promise.resolve()
  control('cta').onClick()
  expect(ui.setHome).not.toHaveBeenCalled()
})

const props = { userData: { favorites: {} } } as unknown as Parameters<typeof PrefecturePage>[0]

it('校名と公立を併用した表示件数に、校名の消去も反映する', () => {
  const page = () => render(() => PrefecturePage(props))
  const chips = () =>
    page().find((e) => e.type === SchoolFilterChips)!.props as unknown as Parameters<typeof SchoolFilterChips>[0]
  chips().chips.find((c) => c.key === 'own-public')!.toggle()
  for (const [value, expected] of [['甲', 1], ['丙', 0], ['', 2]] as const) {
    if (value) control('pref-q', page()).onChange({ target: { value } })
    else control('q-clear', page()).onClick()
    expect(chips().shown).toBe(expected)
    expect(page().filter((e) => String(e.props.href).startsWith('/school/'))).toHaveLength(expected)
  }
  chips().onClear()
  expect(chips().shown).toBe(3)
})

it('県と市の一覧は地域ごとに分け、末尾のスラッシュだけでは作り直さない', () => {
  function key(path: string, route: string) {
    ui.path = path
    const el = render(App).find((e) => e.props.path === route)!.props.element
    return (el as { key: string | null }).key
  }
  const pref = '/pref/:pref'
  const city = '/pref/:pref/:city'
  expect(key('/pref/alpha', pref)).toBe(key('/pref/alpha/', pref))
  expect(key('/pref/alpha', pref)).not.toBe(key('/pref/beta', pref))
  expect(key('/pref/alpha/one', city)).not.toBe(key('/pref/alpha/two', city))
})

it('詳細の切り替え直後に前の学校と市の情報を返さない', () => {
  expect(useSchoolDetail('a').school?.id).toBe('a')
  ui.cursor = 0
  const next = useSchoolDetail('b')
  expect(next.school).toBeNull()
  expect(next.extras).toBeNull()
  expect(next.loading).toBe(true)
})

// StrictMode の初回と同じく、開始 → 破棄 → 再開してから応答を処理する。
async function replayEffects() {
  const effects = ui.effects.splice(0)
  effects.map((start) => start()).forEach((stop) => stop?.())
  const cleanup = effects.map((start) => start())
  await vi.advanceTimersByTimeAsync(0)
  cleanup.forEach((stop) => stop?.())
}

it('詳細を再度読み始め、一覧の形式しか取れない場合も指定校を表示する', async () => {
  vi.stubGlobal('fetch', async () => Response.json([{ id: 'b', latitude: 1, longitude: 2 }]))
  useSchoolDetail('b')
  await replayEffects()
  ui.cursor = 0
  expect(useSchoolDetail('b').school?.id).toBe('b')
  ui.cursor = 0
  expect(useSchoolDetail('c').loading).toBe(true)
})

for (const [name, Page] of [['県', PrefecturePage], ['市', CityPage]] as const) {
  it(name + '一覧の初回取得をやり直して失敗したらエラーを出す', async () => {
    ui.pref = 'beta'
    vi.stubGlobal('fetch', async () => new Response(null, { status: 503 }))
    render(() => Page(props))
    await replayEffects()
    expect(render(() => Page(props)).find((e) => e.props.role === 'alert')).toBeDefined()
  })
}

it('一覧へ戻った直後に閉じた初期状態で保存値を上書きしない', async () => {
  let saved = JSON.stringify({ open: ['合成市'], scroll: 123 })
  const sessionStorage = {
    getItem: () => saved,
    setItem: (_: string, value: string) => { saved = value },
  }
  vi.stubGlobal('window', { sessionStorage })
  vi.stubGlobal('requestAnimationFrame', () => 1)
  vi.stubGlobal('cancelAnimationFrame', vi.fn())
  vi.stubGlobal('fetch', async () => new Response(null, { status: 503 }))
  render(() => PrefecturePage(props))
  await replayEffects()
  const group = render(() => PrefecturePage(props)).find((e) => e.type === 'details')
  expect(group?.props.open).toBe(true)
  expect(JSON.parse(saved).scroll).toBe(123)
})
