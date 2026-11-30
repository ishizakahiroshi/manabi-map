// 法務ページ（LegalPage）そのものを描いて、広告の節に #ads の着地先があることを確かめる（U4-B1）。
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
  it('プライバシーポリシーの広告の節に id="ads" が付き、/legal/privacy#ads の着地先になる', () => {
    const html = renderLegal('privacy')
    expect(html).toMatch(/<h2 id="ads">5\.5 広告表示について\s*<\/h2>/)
  })

  it('法務の本文にある生の HTML を文字として画面に出さない', () => {
    for (const doc of ['terms', 'privacy', 'third-party', 'deviation-methodology'] as const) {
      const html = renderLegal(doc)
      expect(html, doc).toContain('legal-content')
      expect(html, doc).not.toMatch(/&lt;\/?[a-z][a-z0-9]*[\s>/]/i)
    }
  })
})
