import { createElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'

const row = (i: string, n: string, c: string) => ({
  i, n, k: null, c, o: 'prefectural', ls: 'active', rs: 'recruiting', ct: ['fulltime'], g: 'coed', lat: 36, lng: 139,
})
vi.mock('../lib/initialData', () => ({
  getInitialData: () => ({
    prefPage: {
      slug: 'gunma',
      cities: ['前橋市', '高崎市'],
      schools: [
        row('a', '群馬県立合成高等学校', '前橋市'),
        row('b', '見本育英高等学校', '前橋市'),
        row('c', '見本商科高等学校', '高崎市'),
      ],
    },
  }),
}))
vi.mock('../contexts/AppContext', () => ({ useApp: () => ({ setHome: vi.fn() }) }))
vi.mock('../lib/analytics', () => ({ trackEvent: vi.fn() }))

import { I18nProvider } from '../contexts/I18nContext'
import { PrefecturePage } from './PrefecturePage'

type Node = { props?: { id?: string; value?: string; onChange?: (e: unknown) => void; children?: ReactNode } }

function findById(node: unknown, id: string): Node | null {
  if (Array.isArray(node)) {
    for (const child of node) {
      const hit = findById(child, id)
      if (hit) return hit
    }
    return null
  }
  if (!node || typeof node !== 'object') return null
  const element = node as Node
  return element.props?.id === id ? element : findById(element.props?.children, id)
}

/** 県のページの欄に query を入れたときに並ぶ学校の id。DOM が無いので、描画の途中で欄の onChange を呼ぶ。 */
function search(query: string): string[] {
  const props = { userData: { favorites: {} } } as unknown as Parameters<typeof PrefecturePage>[0]
  function Typed() {
    const tree = PrefecturePage(props)
    const input = findById(tree, 'pref-q')
    if (input?.props?.value !== query) input?.props?.onChange?.({ target: { value: query } })
    return tree
  }
  const html = renderToStaticMarkup(
    createElement(MemoryRouter, { initialEntries: ['/pref/gunma'] },
      createElement(I18nProvider, null,
        createElement(Routes, null, createElement(Route, { path: '/pref/:pref', element: createElement(Typed) })))),
  )
  expect(html).toContain(`value="${query}"`)
  return [...html.matchAll(/href="\/school\/([a-z]+)\/"/g)].map((m) => m[1])
}

describe('県のページの校名しぼりこみ', () => {
  it('市区町村・県名・校名を空白で区切って組み合わせても見つける', () => {
    expect(search('前橋市 育英')).toEqual(['b'])
    expect(search('前橋 合成高校')).toEqual(['a'])
    expect(search('群馬 前橋')).toEqual(['a', 'b'])
    expect(search('群馬県前橋市')).toEqual(['a', 'b'])
    expect(search('高崎 育英')).toEqual([])
  })

  it('市区町村名だけならその市の学校が全部出て、県名だけなら校名に県名がある学校に絞る', () => {
    expect(search('前橋')).toEqual(['a', 'b'])
    expect(search('群馬')).toEqual(['a'])
    expect(search('群馬県')).toEqual(['a'])
  })
})
