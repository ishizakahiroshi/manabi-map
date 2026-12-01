// 法務ページ（LegalPage）そのものを描いて、規約の写し（本番の規約への案内）が本文として出ることを確かめる（U4-B1・c2-C7）。
// lib/legalMarkdownComponents.test.ts は描画の設定だけを見ているので、LegalPage がその設定を
// 渡していること（配線）はここで見る。プリレンダーと同じく、埋め込みの本文と読み込み済みの
// 描画器で初回 render から本文を描く経路を使う。

import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { setInitialData, type InitialData } from '../lib/initialData'
import { setMarkdownRuntime } from '../lib/markdownRuntime'
import { markdownRuntime } from '../lib/markdownRuntimeImpl'

vi.mock('../contexts/I18nContext', () => ({ useI18n: () => ({ t: (key: string) => key }) }))
vi.mock('../hooks/useGoBack', () => ({ useGoBack: () => () => {} }))

import { LegalPage } from './LegalPage'

const legalSources = import.meta.glob<string>('../../public/legal/*.md', {
  query: '?raw',
  import: 'default',
  eager: true,
})

function renderLegal(doc: 'terms' | 'privacy' | 'third-party' | 'deviation-methodology'): string {
  const text = legalSources[`../../public/legal/${doc}.md`]
  if (text == null) throw new Error(`missing legal doc: ${doc}`)
  setMarkdownRuntime(markdownRuntime)
  setInitialData({ docMarkdown: { key: `legal/${doc}`, text } } as unknown as InitialData)
  return renderToStaticMarkup(createElement(LegalPage, { doc }))
}

afterEach(() => {
  setInitialData(null)
})

describe('法務ページ', () => {
  it('プライバシーポリシーの写しは、本番の規約の URL への案内を本文に出す', () => {
    const html = renderLegal('privacy')
    expect(html).toContain('legal-content')
    expect(html).toContain('https://high-school.manabi-map.app/legal/privacy/')
  })

  it('法務の本文にある生の HTML を文字として画面に出さない', () => {
    for (const doc of ['terms', 'privacy', 'third-party', 'deviation-methodology'] as const) {
      const html = renderLegal(doc)
      expect(html, doc).toContain('legal-content')
      expect(html, doc).not.toMatch(/&lt;\/?[a-z][a-z0-9]*[\s>/]/i)
    }
  })
})
