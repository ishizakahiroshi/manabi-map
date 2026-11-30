import { adminRows, daysParam, json, requireAdmin, since, type Context } from './_auth.ts'
type Daily = { snapshot_date: string; gsc_clicks: number | null; gsc_impressions: number | null; gsc_avg_position: number | null; cf_visits: number | null; app_users_total: number | null; favorites_total: number | null }
export const onRequestGet = async (context: Context) => {
  const denied = await requireAdmin(context); if (denied) return denied
  try {
    const days = daysParam(context.request); const rows = await adminRows<Daily>(context.env, 'dash_daily', `select=*&snapshot_date=gte.${since(days * 2)}&order=snapshot_date.asc`)
    const current = rows.slice(-days), previous = rows.slice(-days * 2, -days)
    const last: Partial<Daily> = current.at(-1) ?? {}; const prev: Partial<Daily> = previous.at(-1) ?? {}
    // Search Console only returns finalised days, so the newest rows have null GSC columns for a few days.
    // Read the GSC tiles from the newest row that has them, and compare with the row `days` rows earlier,
    // the same offset the other tiles use. gscDate tells the caller which day the GSC tiles describe.
    // The GSC series keep those pending days as null, so the chart shows them as missing instead of 0.
    const hasGsc = (row: Daily) => row.gsc_clicks != null
    const lastGscIndex = rows.findLastIndex((row, index) => index >= rows.length - current.length && hasGsc(row))
    const lastGsc: Partial<Daily> = lastGscIndex >= 0 ? rows[lastGscIndex] : {}
    const prevGsc: Partial<Daily> = lastGscIndex >= 0 ? rows.slice(0, Math.max(0, lastGscIndex - days + 1)).findLast(hasGsc) ?? {} : {}
    const delta = (key: keyof Daily, from = last, to = prev) => Number(from[key] ?? 0) - Number(to[key] ?? 0)
    return json({ tiles: { clicks: lastGsc.gsc_clicks ?? 0, impressions: lastGsc.gsc_impressions ?? 0, avgPosition: lastGsc.gsc_avg_position ?? null, gscDate: lastGsc.snapshot_date ?? null, visits: last.cf_visits ?? 0, usersTotal: last.app_users_total ?? 0, favoritesTotal: last.favorites_total ?? 0, delta: { clicks: delta('gsc_clicks', lastGsc, prevGsc), impressions: delta('gsc_impressions', lastGsc, prevGsc), visits: delta('cf_visits'), usersTotal: delta('app_users_total') } }, series: { dates: current.map((r) => r.snapshot_date), clicks: current.map((r) => r.gsc_clicks ?? null), impressions: current.map((r) => r.gsc_impressions ?? null), visits: current.map((r) => r.cf_visits ?? 0), newUsers: current.map((r, i) => Math.max(0, Number(r.app_users_total ?? 0) - Number(current[i - 1]?.app_users_total ?? r.app_users_total ?? 0))) } })
  } catch { return json({ error: 'internal' }, 500) }
}
