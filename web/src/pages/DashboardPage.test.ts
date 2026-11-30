import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import type { Summary } from '../types/admin'
import { KpiTiles } from './DashboardPage'

function summary(gscDate: string | null): Summary {
  return {
    tiles: {
      clicks: 110, impressions: 1100, avgPosition: 11, gscDate,
      visits: 513, usersTotal: 63, favoritesTotal: 33,
      delta: { clicks: 7, impressions: 70, visits: 7, usersTotal: 7 },
    },
    series: { dates: ['2026-01-13', '2026-01-14'], clicks: [110, null], impressions: [1100, null], visits: [512, 513], newUsers: [1, 1] },
  }
}

describe('管理ダッシュボードの KPI タイル', () => {
  it('Search Console のタイルに、どの日の値かを出す', () => {
    const html = renderToStaticMarkup(createElement(KpiTiles, { summary: summary('2026-01-11') }))
    // GSC の 3 枚にだけ日付が付き、Cloudflare・Supabase のタイルには付かない。
    expect(html.match(/2026-01-11 時点/g)).toHaveLength(3)
  })

  it('期間内に確定した日が無いときは、そのことを出す', () => {
    const html = renderToStaticMarkup(createElement(KpiTiles, { summary: summary(null) }))
    expect(html.match(/確定した日がまだありません/g)).toHaveLength(3)
  })
})
