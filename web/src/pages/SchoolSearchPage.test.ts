import { createElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { School } from '../types/school'

const school = (id: string, name: string, city: string) => ({
  id, name, name_kana: null, prefecture: '群馬県', city, departments: [],
}) as unknown as School
vi.mock('../hooks/useSchools', () => ({
  useSchools: () => ({
    schools: [school('a', '群馬県立合成高等学校', '前橋市'), school('b', '群馬県立見本高等学校', '高崎市')],
    loading: false,
    error: null,
  }),
}))
vi.mock('../contexts/AppContext', () => ({ useApp: () => ({ setHome: vi.fn() }) }))
vi.mock('../lib/analytics', () => ({ trackEvent: vi.fn() }))
const router = vi.hoisted(() => ({ navigate: vi.fn(), setSearchParams: vi.fn() }))
vi.mock('react-router-dom', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react-router-dom')>()
  return {
    ...actual,
    useNavigate: () => router.navigate,
    useSearchParams: () => [actual.useSearchParams()[0], router.setSearchParams],
  }
})

import { I18nProvider } from '../contexts/I18nContext'
import { SchoolSearchPage } from './SchoolSearchPage'

function render(entry: string | { pathname: string; search?: string; state?: unknown }) {
  return renderToStaticMarkup(
    createElement(MemoryRouter, { initialEntries: [entry] }, createElement(I18nProvider, null, createElement(SchoolSearchPage))),
  )
}

type Element = { props?: { id?: string; onChange?: (e: unknown) => void; children?: ReactNode } }

function findById(node: unknown, id: string): Element | null {
  if (Array.isArray(node)) {
    for (const child of node) {
      const hit = findById(child, id)
      if (hit) return hit
    }
    return null
  }
  if (!node || typeof node !== 'object') return null
  const element = node as Element
  return element.props?.id === id ? element : findById(element.props?.children, id)
}

/** DOM が無いので、描いた要素の木から検索欄を取り、書き換えたときの onChange を呼ぶ。 */
function type(entry: Parameters<typeof render>[0], value: string) {
  let tree: unknown
  function Captured() {
    const rendered = SchoolSearchPage()
    tree = rendered
    return rendered
  }
  renderToStaticMarkup(
    createElement(MemoryRouter, { initialEntries: [entry] }, createElement(I18nProvider, null, createElement(Captured))),
  )
  const input = findById(tree, 'school-q')
  if (!input?.props?.onChange) throw new Error('検索欄が見つからない')
  input.props.onChange({ target: { value } })
}

beforeEach(() => {
  router.navigate.mockClear()
  router.setSearchParams.mockClear()
})

describe('学校名の検索のページ', () => {
  it('URL の語を「〜高校」のまま探し、正式名が「高等学校」の学校を出す', () => {
    const html = render(`/search?q=${encodeURIComponent('合成高校')}`)
    expect(html).toContain('群馬県立合成高等学校')
    expect(html).not.toContain('群馬県立見本高等学校')
  })

  it('ホームから引き継いだ語で探し、URL の語があればそちらを使う', () => {
    expect(render({ pathname: '/search', state: { q: '見本高校' } })).toContain('群馬県立見本高等学校')
    const html = render({ pathname: '/search', search: `?q=${encodeURIComponent('合成高校')}`, state: { q: '見本高校' } })
    expect(html).toContain('群馬県立合成高等学校')
    expect(html).not.toContain('群馬県立見本高等学校')
  })

  it('ホームから引き継いだ語は、書き換えても消しても URL に載せない', () => {
    for (const value of ['前橋市合成町1-2-', '']) {
      router.navigate.mockClear()
      type({ pathname: '/search', state: { q: '前橋市合成町1-2-3' } }, value)
      expect(router.setSearchParams).not.toHaveBeenCalled()
      expect(router.navigate).toHaveBeenCalledTimes(1)
      const [to, options] = router.navigate.mock.calls[0]
      expect(JSON.stringify(to)).not.toContain('q=')
      expect(options).toEqual({ replace: true, state: { q: value } })
    }
    // 全部消したあとに打ち直した語も、URL へ移らない
    router.navigate.mockClear()
    type({ pathname: '/search', state: { q: '' } }, '前')
    expect(router.setSearchParams).not.toHaveBeenCalled()
    expect(router.navigate.mock.calls[0][1]).toEqual({ replace: true, state: { q: '前' } })
  })

  it('URL に語がある入口と、何も引き継がない入口では、今までどおり URL の語を書き換える', () => {
    for (const entry of [`/search?q=${encodeURIComponent('合成')}`, '/search']) {
      router.setSearchParams.mockClear()
      type(entry, '合成高校')
      expect(router.navigate).not.toHaveBeenCalled()
      const [update, options] = router.setSearchParams.mock.calls[0]
      expect(update(new URLSearchParams('')).get('q')).toBe('合成高校')
      expect(options).toEqual({ replace: true })
    }
  })
})
