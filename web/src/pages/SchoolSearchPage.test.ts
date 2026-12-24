import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'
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

import { I18nProvider } from '../contexts/I18nContext'
import { SchoolSearchPage } from './SchoolSearchPage'

function render(entry: string | { pathname: string; search?: string; state?: unknown }) {
  return renderToStaticMarkup(
    createElement(MemoryRouter, { initialEntries: [entry] }, createElement(I18nProvider, null, createElement(SchoolSearchPage))),
  )
}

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
})
