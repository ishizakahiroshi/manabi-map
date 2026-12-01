import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { LineChart } from './LineChart'

const dates = ['2026-01-01', '2026-01-02', '2026-01-03', '2026-01-04', '2026-01-05']

function render(values: (number | null)[]) {
  return renderToStaticMarkup(createElement(LineChart, { dates, values }))
}

function yOfCircles(html: string) {
  return [...html.matchAll(/<circle[^>]*cy="([^"]+)"/g)].map((match) => Number(match[1]))
}

describe('LineChart の欠測', () => {
  it('null の日は点を置かず、0 の高さにも描かない', () => {
    const html = render([10, 20, 30, null, null])
    expect(html.match(/<circle\b/g)).toHaveLength(3)
    // 0 の点は下端（y = 12 + 136 = 148）に置かれる。欠測の日をそこに描かない。
    expect(yOfCircles(html)).not.toContain(148)
    expect(html).toContain('2 日は未確定のため欠測')
  })

  it('末尾の値の表示は、最後に値のある日を使う', () => {
    const html = render([10, 20, 30, null, null])
    expect(html).toMatch(/<text[^>]*font-weight="700"[^>]*>30<\/text>/)
  })

  it('途中の欠測で線を区間に分ける', () => {
    const html = render([10, null, 30, 40, 50])
    expect(html.match(/<polyline\b/g)).toHaveLength(2)
  })

  it('本当の 0 は 0 として描く', () => {
    const html = render([10, 0, 30, 40, 50])
    expect(html.match(/<circle\b/g)).toHaveLength(5)
    expect(yOfCircles(html)).toContain(148)
    expect(html.match(/<polyline\b/g)).toHaveLength(1)
    expect(html).not.toContain('欠測')
  })

  it('全部が欠測でも落ちずに枠だけ描く', () => {
    const html = render([null, null, null, null, null])
    expect(html).not.toContain('<circle')
    expect(html).not.toContain('<polyline')
  })
})
