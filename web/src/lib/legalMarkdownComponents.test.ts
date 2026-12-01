import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { markdownRuntime } from './markdownRuntimeImpl'
import { LEGAL_HEADING_IDS, legalMarkdownOptions } from './legalMarkdownComponents'

const legalDocs = ['terms', 'privacy', 'third-party', 'deviation-methodology'] as const

const legalSources = import.meta.glob<string>('../../public/legal/*.md', {
  query: '?raw',
  import: 'default',
  eager: true,
})

function readLegal(doc: string): string {
  const source = legalSources[`../../public/legal/${doc}.md`]
  if (source == null) throw new Error(`missing legal doc: ${doc}`)
  return source
}

function render(body: string): string {
  return renderToStaticMarkup(
    createElement(
      markdownRuntime.Markdown,
      { remarkPlugins: [markdownRuntime.remarkGfm], ...legalMarkdownOptions },
      body,
    ),
  )
}

describe('法務ページの見出しアンカー', () => {
  it('プライバシーポリシーの写しは、本番の規約の URL への案内を出す', () => {
    const html = render(readLegal('privacy'))
    expect(html).toContain('https://high-school.manabi-map.app/legal/privacy/')
    expect(html).not.toMatch(/<h2 id=/)
  })

  it('法務の本文にある生の HTML を文字として画面に出さない', () => {
    for (const doc of legalDocs) {
      const html = render(readLegal(doc))
      expect(html, doc).not.toMatch(/&lt;\/?[a-z][a-z0-9]*[\s>/]/i)
    }
  })

  it('対応表の見出しはすべて法務の本文に実在する（文言を変えたらアンカーが消えるのを防ぐ）', () => {
    const rendered = legalDocs.map((doc) => render(readLegal(doc))).join('\n')
    for (const [heading, id] of Object.entries(LEGAL_HEADING_IDS)) {
      expect(rendered.includes(`<h2 id="${id}">${heading}`), heading).toBe(true)
    }
  })

  it('生の HTML は要素にも文字にもならない', () => {
    expect(render('## 見出し <a id="x"></a>\n\n本文<script>x</script>')).toBe('<h2>見出し </h2>\n<p>本文x</p>')
  })

  it('対応表に無い見出しには id を付けない', () => {
    expect(render('## 1. はじめに')).toBe('<h2>1. はじめに</h2>')
  })
})
