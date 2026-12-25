import { useMemo } from 'react'
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom'
import { useApp } from '../contexts/AppContext'
import { useI18n } from '../contexts/I18nContext'
import { useGoBack } from '../hooks/useGoBack'
import { useSchools } from '../hooks/useSchools'
import { trackEvent } from '../lib/analytics'
import { createQueryMatcher, schoolHaystack } from '../lib/searchIndex'
import type { School } from '../types/school'

const MAX_RESULTS = 50
const MAX_QUERY_LENGTH = 120

function topDeviation(school: School): number | null {
  let best: number | null = null
  for (const d of school.departments) {
    if (d.deviation != null && (best == null || d.deviation > best)) best = d.deviation
  }
  return best
}

export function SchoolSearchPage() {
  const navigate = useNavigate()
  const goBack = useGoBack('/')
  const { setHome } = useApp()
  const { t } = useI18n()
  const { schools, loading, error } = useSchools()
  const [searchParams, setSearchParams] = useSearchParams()
  // The school directory submits a plain GET form. URL state also survives back/forward.
  // ホームから引き継ぐ語は URL に載せない（ホームの検索欄には住所も入るため）。引き継いだあとに書き換えた語も同じ。
  const location = useLocation()
  const carried = (location.state as { q?: unknown } | null)?.q
  const urlQuery = searchParams.get('q')
  const keepOutOfUrl = urlQuery === null && typeof carried === 'string'
  const q = (urlQuery ?? (typeof carried === 'string' ? carried : '')).slice(0, MAX_QUERY_LENGTH)
  const setQ = (value: string) => {
    if (keepOutOfUrl) {
      navigate(
        { pathname: location.pathname, search: location.search },
        { replace: true, state: { ...location.state, q: value.slice(0, MAX_QUERY_LENGTH) } },
      )
      return
    }
    setSearchParams((current) => {
      const next = new URLSearchParams(current)
      if (value) next.set('q', value.slice(0, MAX_QUERY_LENGTH))
      else next.delete('q')
      return next
    }, { replace: true })
  }

  const haystackById = useMemo(
    () => new Map(schools.map((s) => [s.id, schoolHaystack(s.name, s.name_kana, `${s.prefecture}${s.city ?? ''}`)])),
    [schools],
  )

  const results = useMemo(() => {
    const matches = createQueryMatcher(q)
    if (!matches) return []
    return schools.filter((s) => matches(haystackById.get(s.id) ?? '')).slice(0, MAX_RESULTS)
  }, [schools, haystackById, q])

  const openSchool = (school: School) => {
    trackEvent('search', { source: 'school_name' })
    setHome({ label: school.name, lat: school.latitude, lng: school.longitude })
    navigate(`/school/${school.id}`)
  }

  return (
    <div className="screen">
      <div className="header">
        <button className="icon-btn" onClick={goBack} aria-label={t('common.back')}>
          ←
        </button>
        <div className="brand">{t('schoolSearch.title')}</div>
      </div>
      <main id="main-content" className="content home-content" tabIndex={-1}>
        <label htmlFor="school-q" className="form-label">
          {t('schoolSearch.label')}
        </label>
        <div className="q-wrap">
          <input
            id="school-q"
            className="input"
            autoComplete="off"
            autoFocus
            maxLength={MAX_QUERY_LENGTH}
            placeholder={t('schoolSearch.placeholder')}
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
          {q && (
            <button className="q-clear" onClick={() => setQ('')} title={t('common.clear')} aria-label={t('common.clear')}>
              ×
            </button>
          )}
        </div>

        {loading && <div className="mini-hint">{t('common.loading')}</div>}
        {error && <div className="mini-hint bad" role="alert">{error}</div>}

        {!loading && !error && q.trim().length === 0 && (
          <div className="mini-hint soft">{t('schoolSearch.hint')}</div>
        )}

        {!loading && !error && q.trim().length > 0 && results.length === 0 && (
          <div className="mini-hint">{t('schoolSearch.noResults')}</div>
        )}

        {results.length > 0 && (
          <div className="mini-hint soft" aria-live="polite">
            {t('schoolSearch.resultCount', { n: String(results.length), max: String(MAX_RESULTS) })}
          </div>
        )}

        <div className="q-results" role="listbox" aria-label={t('schoolSearch.label')}>
          {results.map((s) => {
            const dev = topDeviation(s)
            return (
              <button
                key={s.id}
                role="option"
                aria-selected={false}
                className="cand"
                onClick={() => openSchool(s)}
              >
                <span className="cand-body">
                  <b>{s.name}</b>
                  <span className="cand-sub">
                    {s.prefecture}
                    {s.city ? ` ${s.city}` : ''}
                    {dev != null ? ` ・ ${t('schoolSearch.deviationLabel', { v: String(dev) })}` : ''}
                  </span>
                </span>
              </button>
            )
          })}
        </div>
      </main>
    </div>
  )
}
