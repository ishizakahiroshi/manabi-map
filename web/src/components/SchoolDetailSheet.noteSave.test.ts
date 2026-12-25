// 保存中に打ったメモが、保存のあとの再 hydrate で消えないこと（U4-B3）を、詳細シート単位で
// 確かめるテスト。lib/noteDirty.test.ts は補助関数だけを見ているので、シートの保存処理が
// その補助関数を使っていること（配線）はここで見る。
//
// vitest の環境は node（DOM が無い）なので、src/hooks/useUserData.test.ts と同じく react の
// フックだけを小さな描画器に差し替え、シートを関数として呼んで返った要素の木を読む。
// JSX は本物の react/jsx-dev-runtime が作る。子のコンポーネントは呼ばれない（要素のまま）。

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { School } from '../types/school'

const mocks = vi.hoisted(() => {
  type Slot =
    | { kind: 'state'; value: unknown }
    | { kind: 'ref'; current: unknown }
    | { kind: 'memo'; value: unknown; deps: readonly unknown[] }
    | { kind: 'effect'; cleanup?: () => void; deps: readonly unknown[] }

  const slots: Slot[] = []
  let cursor = 0
  let tree: unknown
  let target: (() => unknown) | null = null
  let pendingEffects: Array<() => void> = []
  let rendering = false
  let rerenderRequested = false
  let scheduled = false

  const sameDeps = (left: readonly unknown[], right: readonly unknown[]) =>
    left.length === right.length && left.every((value, index) => Object.is(value, right[index]))

  const renderNow = () => {
    if (!target || rendering) return
    rendering = true
    cursor = 0
    pendingEffects = []
    tree = target()
    for (const runEffect of pendingEffects) runEffect()
    rendering = false
    if (rerenderRequested) {
      rerenderRequested = false
      renderNow()
    }
  }
  // React 18 以降と同じく、イベントや await の後の setState はまとめて、続きの同期処理の後に描く。
  const requestRender = () => {
    if (rendering) {
      rerenderRequested = true
      return
    }
    if (scheduled) return
    scheduled = true
    queueMicrotask(() => {
      scheduled = false
      renderNow()
    })
  }

  const memo = <T>(factory: () => T, deps: readonly unknown[]) => {
    const index = cursor++
    const previous = slots[index]
    if (!previous || previous.kind !== 'memo' || !sameDeps(previous.deps, deps)) slots[index] = { kind: 'memo', value: factory(), deps }
    return (slots[index] as Extract<Slot, { kind: 'memo' }>).value as T
  }

  const react = {
    useState<T>(initial: T | (() => T)) {
      const index = cursor++
      if (!slots[index]) slots[index] = { kind: 'state', value: typeof initial === 'function' ? (initial as () => T)() : initial }
      const slot = slots[index] as Extract<Slot, { kind: 'state' }>
      const setState = (next: T | ((previous: T) => T)) => {
        const value = typeof next === 'function' ? (next as (previous: T) => T)(slot.value as T) : next
        if (Object.is(value, slot.value)) return
        slot.value = value
        requestRender()
      }
      return [slot.value as T, setState] as const
    },
    useRef<T>(initial: T) {
      const index = cursor++
      if (!slots[index]) slots[index] = { kind: 'ref', current: initial }
      return slots[index] as Extract<Slot, { kind: 'ref' }> & { current: T }
    },
    useMemo: memo,
    useCallback: <T>(callback: T, deps: readonly unknown[]) => memo(() => callback, deps),
    useEffect(effect: () => void | (() => void), deps?: readonly unknown[]) {
      const index = cursor++
      const previous = slots[index]
      if (deps && previous?.kind === 'effect' && sameDeps(previous.deps, deps)) return
      pendingEffects.push(() => {
        if (previous?.kind === 'effect') previous.cleanup?.()
        const cleanup = effect()
        slots[index] = { kind: 'effect', cleanup: typeof cleanup === 'function' ? cleanup : undefined, deps: deps ?? [] }
      })
    },
  }

  const session = { user: { id: '00000000-0000-4000-8000-0000000000c1' } }
  const app = { home: null, toast: vi.fn(), setLoginOpen: vi.fn() }
  const auth = { session, kind: 'google' as const }
  const i18n = { t: (key: string) => key, lang: 'ja' }

  return {
    react,
    session,
    app,
    auth,
    i18n,
    rpc: vi.fn(),
    harness: {
      mount(render: () => unknown) {
        slots.length = 0
        target = render
        renderNow()
      },
      rerender: () => requestRender(),
      tree: () => tree,
      unmount() {
        for (const slot of slots) if (slot?.kind === 'effect') slot.cleanup?.()
        slots.length = 0
        target = null
      },
    },
  }
})

vi.mock('react', () => mocks.react)
vi.mock('react-router-dom', () => ({ useNavigate: () => vi.fn() }))
vi.mock('../contexts/AppContext', () => ({ useApp: () => mocks.app }))
vi.mock('../contexts/AuthContext', () => ({ useAuth: () => mocks.auth }))
vi.mock('../contexts/I18nContext', () => ({ useI18n: () => mocks.i18n }))
vi.mock('../hooks/useMaintenanceMode', () => ({ useMaintenanceMode: () => ({ isOn: false }) }))
vi.mock('../hooks/useFormat', () => ({ useFormat: () => new Proxy({}, { get: () => (value: unknown) => String(value ?? '') }) }))
vi.mock('../hooks/useFocusTrap', () => ({ useFocusTrap: () => {} }))
vi.mock('../hooks/useEscapeKey', () => ({ useEscapeKey: () => {} }))
vi.mock('../hooks/useSchools', () => ({ useSchoolsCache: () => ({ schools: [] }) }))
vi.mock('../hooks/useSchoolDetail', () => ({ useSchoolDetail: () => ({ school: null, extras: null }) }))
vi.mock('../lib/analytics', () => ({ trackEvent: vi.fn() }))
vi.mock('../lib/supabase', () => ({ supabase: { rpc: mocks.rpc } }))
vi.mock('./SchoolBookAd', () => ({ SchoolBookAd: () => null }))
vi.mock('./DataReportForm', () => ({ DataReportForm: () => null }))

import { SchoolDetailSheet } from './SchoolDetailSheet'

const SCHOOL_ID = 'synthetic-school'
const school = {
  id: SCHOOL_ID, record_key: SCHOOL_ID, name: '合成高等学校', name_kana: null, type: 'high', ownership: 'public',
  gender_type: 'coed', is_integrated: false, postal_code: null, prefecture: '合成県', city: '合成市', address: '合成市1',
  latitude: 35, longitude: 139, official_url: null, is_active: true, is_recruiting: true,
  lifecycle_status_code: 'active', recruitment_status_code: 'recruiting', legally_established_on: null, opened_on: null,
  recruitment_ended_on: null, closed_on: null, status_official_url: null, course_times: [], main_school_name: null,
  campus_type: 'main', total_students: null, enrollment_year: null, male_ratio: null, departments: [],
  admission_stats: [], admission_selections: [], predecessor_relationships: [], name_history: [],
} as unknown as School
const extras = { neighbors: [], successors: [], linkableSchoolIds: new Set<string>(), publicGeneration: null }

type Element = { type: unknown; key?: string | null; props: Record<string, unknown> & { children?: unknown } }
const isElement = (node: unknown): node is Element => typeof node === 'object' && node !== null && 'props' in node

function find(node: unknown, match: (element: Element) => boolean): Element | null {
  if (Array.isArray(node)) {
    for (const child of node) {
      const found = find(child, match)
      if (found) return found
    }
    return null
  }
  if (!isElement(node)) return null
  if (match(node)) return node
  return find(node.props.children, match)
}

const field = (label: string) => {
  const element = find(mocks.harness.tree(), (node) => node.type === 'textarea' && node.props['aria-label'] === label)
  if (!element) throw new Error(`textarea ${label} not rendered`)
  return element
}
const typeInto = (label: string, value: string) => (field(label).props.onChange as (event: unknown) => void)({ target: { value } })
const valueOf = (label: string) => field(label).props.value
const clickSave = () => {
  const button = find(mocks.harness.tree(), (node) => node.type === 'button' && node.props.className === 'save-btn')
  if (!button) throw new Error('save button not rendered')
  ;(button.props.onClick as () => void)()
}

async function flush() {
  for (let index = 0; index < 20; index += 1) await Promise.resolve()
}

type Notes = Record<string, { school_id: string; note: string; commute_note: string }>
let userData: Record<string, unknown>
let resolveSave: ((status: string) => void) | null

function makeUserData(notes: Notes) {
  return {
    favorites: {}, notes, mine: {}, dataUserId: mocks.session.user.id, loading: false, loadError: false,
    toggleFavoriteWithResult: vi.fn(), setPriority: vi.fn(), saveMineValue: vi.fn(), saveMineConsent: vi.fn(),
    saveMineNote: vi.fn(async () => 'success'),
    saveNote: vi.fn(() => new Promise<string>((resolve) => { resolveSave = resolve })),
  }
}

/** 保存の結果がサーバから戻り、利用者の記録（notes）が新しい物に変わる。 */
function serverNotesChange(note: string) {
  userData = { ...userData, notes: { [SCHOOL_ID]: { school_id: SCHOOL_ID, note, commute_note: '' } } }
  mocks.harness.rerender()
}

async function openSheet(saved: string, shownSchool: School = school, extraUserData: Record<string, unknown> = {}) {
  userData = { ...makeUserData({ [SCHOOL_ID]: { school_id: SCHOOL_ID, note: saved, commute_note: '' } }), ...extraUserData }
  mocks.harness.mount(() => {
    const element = SchoolDetailSheet({ school: shownSchool, onClose: vi.fn(), userData: userData as never, extras: extras as never }) as unknown as Element
    return (element.type as (props: unknown) => unknown)(element.props)
  })
  await flush()
}

beforeEach(() => {
  resolveSave = null
  mocks.rpc.mockReset()
  mocks.rpc.mockResolvedValue({ data: false, error: null })
  mocks.app.toast.mockReset()
})

afterEach(() => {
  mocks.harness.unmount()
})

describe('詳細シートのメモの保存', () => {
  it('保存中に書き足した文字は、保存のあとに記録が変わっても残る', async () => {
    await openSheet('合成の保存済みメモ')
    expect(valueOf('detail.memoAria')).toBe('合成の保存済みメモ')

    typeInto('detail.memoAria', '合成の送るメモ')
    await flush()
    clickSave()
    await flush()
    expect(resolveSave).not.toBeNull()

    // 保存の往復の間に書き足す。
    typeInto('detail.memoAria', '合成の送るメモと追記')
    await flush()
    resolveSave?.('success')
    await flush()
    expect(mocks.app.toast).toHaveBeenCalledWith('detail.saveDone')

    // 記録が保存した値（追記の前）で戻ってくる。
    serverNotesChange('合成の送るメモ')
    await flush()
    expect(valueOf('detail.memoAria')).toBe('合成の送るメモと追記')
  })

  it('保存中に書き足していなければ、保存のあとは記録の値に合わせる', async () => {
    await openSheet('合成の保存済みメモ')
    typeInto('detail.memoAria', '合成の送るメモ')
    await flush()
    clickSave()
    await flush()
    resolveSave?.('success')
    await flush()

    // 保存した欄は未編集に戻るので、ほかの端末で変わった記録が入る。
    serverNotesChange('合成のほかの端末のメモ')
    await flush()
    expect(valueOf('detail.memoAria')).toBe('合成のほかの端末のメモ')
  })
})

describe('メモを保存できなかったときの知らせ', () => {
  const warning = () => find(mocks.harness.tree(), (node) => node.props.role === 'alert' && node.props.className === 'save-error')?.props.children
  const typeAndSave = async () => {
    typeInto('detail.memoAria', '合成の書いたメモ')
    await flush()
    clickSave()
    await flush()
  }

  it('保存に失敗したら、シートの中に残る文で知らせ、保存できたら消す', async () => {
    await openSheet('')
    expect(warning()).toBeUndefined()
    userData = { ...userData, saveNote: vi.fn(async () => { throw new Error('synthetic failure') }) }
    mocks.harness.rerender()
    await flush()
    await typeAndSave()
    expect(warning()).toBe('detail.noteSaveFail')
    // 消えてしまう帯では出さない（同じことを 2 度知らせない）
    expect(mocks.app.toast).not.toHaveBeenCalled()

    // 書き足しても残る。書いた文字も残る
    typeInto('detail.memoAria', '合成の書いたメモと追記')
    await flush()
    expect(warning()).toBe('detail.noteSaveFail')
    expect(valueOf('detail.memoAria')).toBe('合成の書いたメモと追記')

    userData = { ...userData, saveNote: vi.fn(async () => 'success') }
    mocks.harness.rerender()
    await flush()
    clickSave()
    await flush()
    expect(mocks.app.toast).toHaveBeenCalledWith('detail.saveDone')
    expect(warning()).toBeUndefined()
  })

  it('保存が止められたとき・記録を読み込めていないときも、保存できていないことを残して知らせる', async () => {
    await openSheet('', school, { saveNote: vi.fn(async () => 'blocked') })
    await typeAndSave()
    expect(warning()).toBe('detail.noteSaveFail')

    await openSheet('', school, { loadError: true })
    await typeAndSave()
    expect(userData.saveNote).not.toHaveBeenCalled()
    expect(mocks.app.toast).toHaveBeenCalledWith('common.dataLoadFailed')
    expect(warning()).toBe('detail.noteSaveFail')
  })

  it('保存に失敗したあとログインが切れて入り直したら、消えた書きかけの知らせは残さない', async () => {
    await openSheet('合成の保存済みメモ', school, { saveNote: vi.fn(async () => { throw new Error('synthetic failure') }) })
    const saved = userData.notes
    await typeAndSave()
    expect(warning()).toBe('detail.noteSaveFail')

    const signIn = async (session: typeof mocks.session | null) => {
      mocks.auth.session = session as typeof mocks.session
      userData = { ...userData, dataUserId: session?.user.id ?? null, notes: session ? { ...(saved as Notes) } : {} }
      mocks.harness.rerender()
      await flush()
    }
    try {
      await signIn(null)
      expect(warning()).toBeUndefined()
    } finally {
      await signIn(mocks.session)
    }
    // 書きかけは消え、保存済みの記録に戻っている
    expect(valueOf('detail.memoAria')).toBe('合成の保存済みメモ')
    expect(warning()).toBeUndefined()
  })

  it('別の学校へ移ったあとに失敗が返っても、移った先には出さない', async () => {
    let shown = school
    let reject: ((error: Error) => void) | null = null
    userData = { ...makeUserData({}), saveNote: vi.fn(() => new Promise<string>((_, fail) => { reject = fail })) }
    mocks.harness.mount(() => {
      const element = SchoolDetailSheet({ school: shown, onClose: vi.fn(), userData: userData as never, extras: extras as never }) as unknown as Element
      return (element.type as (props: unknown) => unknown)(element.props)
    })
    await flush()
    await typeAndSave()
    shown = { ...school, id: 'synthetic-school-2' } as School
    mocks.harness.rerender()
    await flush()
    reject!(new Error('synthetic failure'))
    await flush()
    expect(warning()).toBeUndefined()
  })
})

describe('詳細シートの「自分の記録」の偏差値', () => {
  const withDepartment = {
    ...school, departments: [{ id: 'synthetic-department', name: '合成学科', deviation: null }],
  } as unknown as School
  const input = () => {
    const element = find(mocks.harness.tree(), (node) => node.type === 'input' && node.props.type === 'number')
    if (!element) throw new Error('deviation input not rendered')
    return element
  }
  async function enter(value: string) {
    ;(input().props.onChange as (event: unknown) => void)({ target: { value } })
    await flush()
    ;(input().props.onBlur as () => void)()
    await flush()
  }

  it('範囲の外の値は保存せず、入れられる範囲を知らせる', async () => {
    for (const value of ['85', '19']) {
      mocks.app.toast.mockReset()
      await openSheet('', withDepartment)
      await enter(value)
      expect(userData.saveMineValue).not.toHaveBeenCalled()
      expect(mocks.app.toast).toHaveBeenCalledWith('detail.adminValueInvalid')
    }
  })

  it('小数第 1 位までをそのまま残す', async () => {
    await openSheet('', withDepartment)
    await enter('58.7')
    expect(userData.saveMineValue).toHaveBeenCalledWith(SCHOOL_ID, 'synthetic-department', 58.7)
    expect(input().props.value).toBe('58.7')
    expect(mocks.app.toast).not.toHaveBeenCalled()
  })

  it('小数第 2 位から下は四捨五入し、欄にも保存した値を出す', async () => {
    await openSheet('', withDepartment)
    await enter('58.76')
    expect(userData.saveMineValue).toHaveBeenCalledWith(SCHOOL_ID, 'synthetic-department', 58.8)
    expect(input().props.value).toBe('58.8')
  })

  it('範囲をわずかに外れた小数は、丸めて入れずに知らせる', async () => {
    for (const value of ['80.04', '19.96']) {
      mocks.app.toast.mockReset()
      await openSheet('', withDepartment)
      await enter(value)
      expect(userData.saveMineValue).not.toHaveBeenCalled()
      expect(mocks.app.toast).toHaveBeenCalledWith('detail.adminValueInvalid')
    }
  })

  it('前に整数で保存した値は、そのまま読めて書き直さない', async () => {
    await openSheet('', withDepartment, {
      mine: { [SCHOOL_ID]: { depts: { 'synthetic-department': 58 }, note: '', visibility: 'private' } },
    })
    expect(input().props.value).toBe('58')
    ;(input().props.onBlur as () => void)()
    await flush()
    expect(userData.saveMineValue).not.toHaveBeenCalled()
  })
})

describe('詳細シートの志望度の星', () => {
  it('いまの志望度のボタンだけを、押されている状態として伝える', async () => {
    await openSheet('', school, { favorites: { [SCHOOL_ID]: { school_id: SCHOOL_ID, priority: 3, status: '' } } })
    const pressed = [1, 2, 3, 4, 5].map((n) => {
      const star = find(mocks.harness.tree(), (node) => node.type === 'button' && node.key === String(n) && node.props['aria-label'] === 'detail.priorityN')
      return star?.props['aria-pressed']
    })
    expect(pressed).toEqual([false, false, true, false, false])
  })
})
