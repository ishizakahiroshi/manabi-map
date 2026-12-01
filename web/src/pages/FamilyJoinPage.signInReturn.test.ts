// ログインを挟んだ家族招待の受諾（U3-B3）の配線を、ページ単位で確かめるテスト。
//
// LINE / Google のログインから戻ると、URL に招待トークンは無く、ページは端末に退避した
// トークンだけから読む。受諾の成功・失敗や、確認（preview）の失敗のあとに退避トークンを
// 消すと、次の描画でトークンが空になる。そのときに結果の画面が「招待リンクが正しく
// ありません」（family.inviteBad）へ切り替わらないことを見る。
//
// vitest の環境は node（DOM が無い）なので、src/hooks/useUserData.test.ts と同じく react の
// フックだけを小さな描画器に差し替え、FamilyJoinPage を関数として呼んで返った要素の木を読む。
// JSX は本物の react/jsx-dev-runtime が作る。

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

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
  // React 18 以降は、イベントや await の後の setState もまとめて（batch）、同じ処理の続きが
  // 終わってから描画する。ここでも描画を microtask へ送り、続く同期処理（finally での退避
  // トークンの削除など）が済んでから描く。
  let scheduled = false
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

  const react = {
    useState<T>(initial: T | (() => T)) {
      const index = cursor++
      if (!slots[index]) slots[index] = { kind: 'state', value: typeof initial === 'function' ? (initial as () => T)() : initial }
      const slot = slots[index] as Extract<Slot, { kind: 'state' }>
      const setState = (next: T | ((previous: T) => T)) => {
        slot.value = typeof next === 'function' ? (next as (previous: T) => T)(slot.value as T) : next
        requestRender()
      }
      return [slot.value as T, setState] as const
    },
    useRef<T>(initial: T) {
      const index = cursor++
      if (!slots[index]) slots[index] = { kind: 'ref', current: initial }
      return slots[index] as Extract<Slot, { kind: 'ref' }> & { current: T }
    },
    useCallback<T>(callback: T, deps: readonly unknown[]) {
      const index = cursor++
      const previous = slots[index]
      if (!previous || previous.kind !== 'memo' || !sameDeps(previous.deps, deps)) slots[index] = { kind: 'memo', value: callback, deps }
      return (slots[index] as Extract<Slot, { kind: 'memo' }>).value as T
    },
    useEffect(effect: () => void | (() => void), deps: readonly unknown[]) {
      const index = cursor++
      const previous = slots[index]
      if (previous?.kind === 'effect' && sameDeps(previous.deps, deps)) return
      pendingEffects.push(() => {
        if (previous?.kind === 'effect') previous.cleanup?.()
        const cleanup = effect()
        slots[index] = { kind: 'effect', cleanup: typeof cleanup === 'function' ? cleanup : undefined, deps }
      })
    },
  }

  // ログイン済みの実ユーザー（合成の id）。effect の deps に入るので、描画ごとに同じ物を返す。
  const session = { user: { id: '00000000-0000-4000-8000-0000000000a1' } }
  const auth = { session, kind: 'line' as const, signInLINE: vi.fn(), signInGoogle: vi.fn() }
  const location = { search: '', hash: '', pathname: '/family/join' }

  return {
    react,
    session,
    auth,
    location,
    rpc: vi.fn(),
    acceptInvite: vi.fn(),
    navigate: vi.fn(),
    harness: {
      mount(render: () => unknown) {
        slots.length = 0
        target = render
        renderNow()
      },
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
vi.mock('react-router-dom', () => ({ useLocation: () => mocks.location, useNavigate: () => mocks.navigate }))
vi.mock('../contexts/AuthContext', () => ({ useAuth: () => mocks.auth }))
vi.mock('../contexts/I18nContext', () => ({ useI18n: () => ({ t: (key: string) => key }) }))
vi.mock('../hooks/useFamilyShare', () => ({ useFamilyShare: () => ({ acceptInvite: mocks.acceptInvite }) }))
vi.mock('../lib/supabase', () => ({ supabase: { rpc: mocks.rpc }, LINE_PROVIDER: 'custom:line' }))
vi.mock('../components/OAuthButton', () => ({ OAuthButton: () => null }))
vi.mock('../lib/siteMoveRecovery', () => ({ isLegacySchoolShell: () => false }))

import { FamilyJoinPage } from './FamilyJoinPage'

const PENDING_KEY = 'mm.pending_family_invite'
const TOKEN = '00000000-0000-4000-8000-0000000000b1'

type Element = { type: unknown; props: { children?: unknown; onClick?: () => unknown } }

function isElement(node: unknown): node is Element {
  return typeof node === 'object' && node !== null && 'props' in node
}

function texts(node: unknown): string[] {
  if (typeof node === 'string') return [node]
  if (Array.isArray(node)) return node.flatMap(texts)
  if (isElement(node)) return texts(node.props.children)
  return []
}

function findButton(node: unknown, label: string): Element | null {
  if (Array.isArray(node)) {
    for (const child of node) {
      const found = findButton(child, label)
      if (found) return found
    }
    return null
  }
  if (!isElement(node)) return null
  if (node.type === 'button' && texts(node.props.children).includes(label)) return node
  return findButton(node.props.children, label)
}

const screen = () => texts(mocks.harness.tree())

async function flush() {
  for (let index = 0; index < 12; index += 1) await Promise.resolve()
}

function storage() {
  const values = new Map<string, string>()
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { values.set(key, value) },
    removeItem: (key: string) => { values.delete(key) },
    has: (key: string) => values.has(key),
  }
}

/** ログインから戻った状態: URL に token は無く、退避したトークンだけがある。 */
async function returnFromSignIn() {
  const local = storage()
  local.setItem(PENDING_KEY, JSON.stringify({ token: TOKEN, userId: mocks.session.user.id, savedAt: Date.now() }))
  vi.stubGlobal('localStorage', local)
  mocks.harness.mount(() => FamilyJoinPage())
  await flush()
  return local
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  mocks.rpc.mockReset()
  mocks.acceptInvite.mockReset()
  mocks.navigate.mockReset()
})

afterEach(() => {
  mocks.harness.unmount()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

describe('ログインを挟んだ家族招待の受諾', () => {
  it('退避したトークンから参加先を確かめて、確認の画面を出す', async () => {
    mocks.rpc.mockResolvedValue({ data: '合成テスト家族', error: null })
    await returnFromSignIn()

    expect(mocks.rpc).toHaveBeenCalledWith('preview_family_invite', { p_token: TOKEN })
    expect(screen()).toContain('family.confirmAccept')
  })

  it('参加に成功したら、トークンを消したあとも参加した画面のまま', async () => {
    mocks.rpc.mockResolvedValue({ data: '合成テスト家族', error: null })
    mocks.acceptInvite.mockResolvedValue('synthetic-group')
    const local = await returnFromSignIn()

    await findButton(mocks.harness.tree(), 'family.confirmAccept')?.props.onClick?.()
    await flush()

    expect(mocks.acceptInvite).toHaveBeenCalledWith(TOKEN)
    expect(local.has(PENDING_KEY)).toBe(false)
    expect(screen()).toContain('family.accepted')
    expect(screen()).not.toContain('family.inviteBad')
  })

  it('参加に失敗したら、トークンを消したあとも失敗の画面のまま', async () => {
    mocks.rpc.mockResolvedValue({ data: '合成テスト家族', error: null })
    mocks.acceptInvite.mockRejectedValue(new Error('synthetic failure'))
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const local = await returnFromSignIn()

    await findButton(mocks.harness.tree(), 'family.confirmAccept')?.props.onClick?.()
    await flush()

    expect(local.has(PENDING_KEY)).toBe(false)
    expect(screen()).toContain('family.acceptFail')
    expect(screen()).not.toContain('family.inviteBad')
  })

  it('参加先の確認に失敗したら、トークンを消したあとも「使えない招待」の画面のまま', async () => {
    mocks.rpc.mockResolvedValue({ data: null, error: { message: 'invitation expired' } })
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const local = await returnFromSignIn()

    expect(local.has(PENDING_KEY)).toBe(false)
    expect(screen()).toContain('family.inviteUnavailable')
    expect(screen()).not.toContain('family.inviteBad')
  })

  it('最初から token が無いときは「招待リンクが正しくありません」を出す', async () => {
    vi.stubGlobal('localStorage', storage())
    mocks.harness.mount(() => FamilyJoinPage())
    await flush()

    expect(screen()).toContain('family.inviteBad')
  })
})
