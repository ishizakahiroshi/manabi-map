// Shift+Tab で開いているシートの外へ抜けないこと。vitest の環境は node（DOM が無い）なので、
// フックが使う分だけの小さな要素を並べ、文書の並び順（compareDocumentPosition）もその配列で決める。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('react', () => ({ useEffect: (effect: () => void) => { effect() } }))

import { useFocusTrap } from './useFocusTrap'

const PRECEDING = 2
const FOLLOWING = 4

interface FakeElement {
  name: string
  tabIndex: number
  focus: () => void
  compareDocumentPosition: (other: FakeElement) => number
}

let focused: FakeElement | null
/** 文書の並び順。先頭はシートの後ろの画面のボタン。 */
let order: FakeElement[]
const element = (name: string, tabIndex = 0): FakeElement => {
  const self: FakeElement = {
    name,
    tabIndex,
    focus: () => { focused = self },
    compareDocumentPosition: (other) => (other === self ? 0 : order.indexOf(other) < order.indexOf(self) ? PRECEDING : FOLLOWING),
  }
  return self
}

let behind: FakeElement
let title: FakeElement
let back: FakeElement
let note: FakeElement
let last: FakeElement
let press: (shiftKey: boolean) => boolean

beforeEach(() => {
  behind = element('behind')
  title = element('title', -1)
  back = element('back')
  note = element('note', -1)
  last = element('last')
  order = [behind, title, back, note, last]
  focused = null
  let onKeyDown: ((event: unknown) => void) | null = null
  const container = {
    querySelectorAll: () => [back, last].map((el) => Object.assign(el, { hasAttribute: () => false, classList: { contains: () => false } })),
    contains: (el: FakeElement) => el !== behind && order.includes(el),
    addEventListener: (_: string, handler: (event: unknown) => void) => { onKeyDown = handler },
    removeEventListener: () => {},
  }
  vi.stubGlobal('requestAnimationFrame', () => 0)
  vi.stubGlobal('cancelAnimationFrame', () => {})
  vi.stubGlobal('Node', { DOCUMENT_POSITION_PRECEDING: PRECEDING })
  vi.stubGlobal('document', { get activeElement() { return focused } })
  useFocusTrap({ current: container as unknown as HTMLElement }, true)
  /** Tab を押す。ブラウザの既定の動きを止めたら true。 */
  press = (shiftKey) => {
    const preventDefault = vi.fn()
    onKeyDown!({ key: 'Tab', shiftKey, preventDefault })
    return preventDefault.mock.calls.length > 0
  }
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('useFocusTrap', () => {
  it('先頭のボタンより前の見出しに移っているとき、Shift+Tab は末尾へ回す', () => {
    title.focus()
    expect(press(true)).toBe(true)
    expect(focused?.name).toBe('last')
  })

  it('先頭のボタンからの Shift+Tab は末尾へ、末尾からの Tab は先頭へ回す', () => {
    back.focus()
    expect(press(true)).toBe(true)
    expect(focused?.name).toBe('last')
    expect(press(false)).toBe(true)
    expect(focused?.name).toBe('back')
  })

  it('途中からの Tab・Shift+Tab と、見出しからの Tab は、ブラウザの動きに任せる', () => {
    note.focus()
    expect(press(true)).toBe(false)
    expect(press(false)).toBe(false)
    title.focus()
    expect(press(false)).toBe(false)
    last.focus()
    expect(press(true)).toBe(false)
  })
})
