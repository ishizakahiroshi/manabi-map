import { Children, isValidElement, type ReactNode } from 'react'
import type { Components } from 'react-markdown'
import { sanitizeLegalHref } from './legalUrl'

/**
 * 法務ページの見出しに付ける固定のアンカー。
 *
 * 本文の md に生の HTML（`<a id="...">`）を書いても、描画器は rehype-raw を入れていないので
 * 文字として出るだけで id にならない。生 HTML は通さず（skipHtml で捨てる）、
 * 見出しの文字列からここで id を引く。
 * 見出しを足すときは、その見出しが public/legal/*.md に実在することを legalMarkdownComponents.test.ts が照合する。
 * public/legal/privacy.md は本番の規約の URL を指す短い案内になり、広告の節（以前の #ads の着地先）は無い。
 * 外のリンク（広告の「広告について」・ad-slots.ts の baseUrl）の `#ads` は、着地先が無いのでページの先頭（案内）に着く。
 */
export const LEGAL_HEADING_IDS: Readonly<Record<string, string>> = {}

function textOf(children: ReactNode): string {
  let text = ''
  Children.forEach(children, (child) => {
    if (typeof child === 'string' || typeof child === 'number') {
      text += String(child)
    } else if (isValidElement<{ children?: ReactNode }>(child)) {
      text += textOf(child.props.children)
    }
  })
  return text
}

/** 見出しの文字列に固定のアンカーがあれば返す */
export function legalHeadingId(children: ReactNode): string | undefined {
  return LEGAL_HEADING_IDS[textOf(children).trim()]
}

/** /legal/* の Markdown に渡す components。SSR とクライアントで同じものを使う */
export const legalMarkdownComponents: Components = {
  a: ({ href, children, ...rest }) => {
    const { safe, isExternal } = sanitizeLegalHref(href)
    return (
      <a
        href={safe}
        target={isExternal ? '_blank' : undefined}
        rel={isExternal ? 'noopener noreferrer' : undefined}
        {...rest}
      >
        {children}
      </a>
    )
  },
  h2: ({ children, node: _node, ...rest }) => (
    <h2 id={legalHeadingId(children)} {...rest}>
      {children}
    </h2>
  ),
}

/**
 * /legal/* の Markdown に渡す設定。生の HTML は文字として出さずに捨てる
 * （rehype-raw は入れない。HTML を要素として通すと、md の差し替えだけで任意の要素が入る）。
 */
export const legalMarkdownOptions = {
  components: legalMarkdownComponents,
  skipHtml: true,
} as const
