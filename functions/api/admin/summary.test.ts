import assert from 'node:assert/strict'
import test from 'node:test'

import { onRequestGet } from './summary.ts'

const SYNTHETIC_ADMIN_ID = '00000000-0000-4000-8000-000000000001'

type Row = {
  snapshot_date: string
  gsc_clicks: number | null
  gsc_impressions: number | null
  gsc_avg_position: number | null
  cf_visits: number | null
  app_users_total: number | null
  favorites_total: number | null
}

function context(days: number) {
  return {
    request: new Request(`https://synthetic.example.test/api/admin/summary?days=${days}`, {
      headers: { authorization: 'Bearer synthetic-admin-token' },
    }),
    env: {
      SUPABASE_URL: 'https://synthetic-project.example.test',
      SUPABASE_ANON_KEY: 'synthetic-anon-key',
      SUPABASE_SERVICE_ROLE_KEY: 'synthetic-service-role-key',
    },
  }
}

function mockSupabase(t: { after: (fn: () => void) => void }, rows: Row[]) {
  const originalFetch = globalThis.fetch
  t.after(() => { globalThis.fetch = originalFetch })
  globalThis.fetch = async (input: RequestInfo | URL) => {
    const url = String(input)
    if (url.endsWith('/auth/v1/user')) return Response.json({ id: SYNTHETIC_ADMIN_ID })
    if (url.endsWith('/rest/v1/rpc/is_admin')) return Response.json(true)
    if (url.includes('/rest/v1/dash_daily?')) return Response.json(rows)
    return new Response('unexpected', { status: 500 })
  }
}

// 14 days of synthetic rows. Search Console only finalises a day after a lag,
// so the newest `pendingGscDays` rows have no GSC values yet (null in dash_daily).
function syntheticRows(pendingGscDays: number): Row[] {
  return Array.from({ length: 14 }, (_, index) => {
    const pending = index >= 14 - pendingGscDays
    return {
      snapshot_date: `2026-01-${String(index + 1).padStart(2, '0')}`,
      gsc_clicks: pending ? null : 100 + index,
      gsc_impressions: pending ? null : 1000 + index * 10,
      gsc_avg_position: pending ? null : 10 + index / 10,
      cf_visits: 500 + index,
      app_users_total: 50 + index,
      favorites_total: 20 + index,
    }
  })
}

test('summary tiles use the newest day that has Search Console data, not a pending day as 0', async (t) => {
  const rows = syntheticRows(3)
  mockSupabase(t, rows)

  const response = await onRequestGet(context(7))
  assert.equal(response.status, 200)
  const body = await response.json() as {
    tiles: {
      clicks: number; impressions: number; avgPosition: number | null; gscDate: string | null
      visits: number; delta: { clicks: number; impressions: number; visits: number }
    }
  }

  // rows[10] is the newest row with GSC values; the window before is 7 rows earlier (rows[3]).
  assert.equal(body.tiles.clicks, rows[10].gsc_clicks)
  assert.equal(body.tiles.impressions, rows[10].gsc_impressions)
  assert.equal(body.tiles.avgPosition, rows[10].gsc_avg_position)
  assert.equal(body.tiles.gscDate, rows[10].snapshot_date)
  assert.equal(body.tiles.delta.clicks, Number(rows[10].gsc_clicks) - Number(rows[3].gsc_clicks))
  assert.equal(body.tiles.delta.impressions, Number(rows[10].gsc_impressions) - Number(rows[3].gsc_impressions))

  // Cloudflare values are not delayed and still come from the newest row.
  assert.equal(body.tiles.visits, rows[13].cf_visits)
  assert.equal(body.tiles.delta.visits, Number(rows[13].cf_visits) - Number(rows[6].cf_visits))
})

test('summary keeps the newest row for Search Console tiles when it already has data', async (t) => {
  const rows = syntheticRows(0)
  mockSupabase(t, rows)

  const response = await onRequestGet(context(7))
  const body = await response.json() as { tiles: { clicks: number; gscDate: string | null; delta: { clicks: number } } }

  assert.equal(body.tiles.clicks, rows[13].gsc_clicks)
  assert.equal(body.tiles.gscDate, rows[13].snapshot_date)
  assert.equal(body.tiles.delta.clicks, Number(rows[13].gsc_clicks) - Number(rows[6].gsc_clicks))
})

test('summary series keep pending Search Console days as null, not 0', async (t) => {
  const rows = syntheticRows(3)
  mockSupabase(t, rows)

  const response = await onRequestGet(context(7))
  const body = await response.json() as {
    series: { dates: string[]; clicks: (number | null)[]; impressions: (number | null)[]; visits: number[] }
  }

  // The window is rows[7..13]; rows[11..13] have no GSC values yet.
  assert.deepEqual(body.series.dates, rows.slice(7).map((row) => row.snapshot_date))
  assert.deepEqual(body.series.clicks, rows.slice(7).map((row) => row.gsc_clicks))
  assert.deepEqual(body.series.impressions, rows.slice(7).map((row) => row.gsc_impressions))
  assert.deepEqual(body.series.clicks.slice(-3), [null, null, null])
  // A real 0 stays 0, and Cloudflare is not delayed.
  assert.deepEqual(body.series.visits, rows.slice(7).map((row) => row.cf_visits))
})

test('summary series keep a real 0 click day as 0', async (t) => {
  const rows = syntheticRows(0)
  rows[12] = { ...rows[12], gsc_clicks: 0, gsc_impressions: 0 }
  mockSupabase(t, rows)

  const response = await onRequestGet(context(7))
  const body = await response.json() as { series: { clicks: (number | null)[]; impressions: (number | null)[] } }

  assert.equal(body.series.clicks.at(-2), 0)
  assert.equal(body.series.impressions.at(-2), 0)
})

test('summary reports no Search Console date when no row in the window has GSC data', async (t) => {
  const rows = syntheticRows(14)
  mockSupabase(t, rows)

  const response = await onRequestGet(context(7))
  const body = await response.json() as { tiles: { clicks: number; avgPosition: number | null; gscDate: string | null; delta: { clicks: number } } }

  assert.equal(body.tiles.clicks, 0)
  assert.equal(body.tiles.avgPosition, null)
  assert.equal(body.tiles.gscDate, null)
  assert.equal(body.tiles.delta.clicks, 0)
})
