import { useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import type { School } from '../types/school'
import { shortSchoolName } from '../lib/format'
import { useSchools } from '../hooks/useSchools'
import type { useUserData } from '../hooks/useUserData'
import { SchoolDetailSheet } from '../components/SchoolDetailSheet'
import { FamilyShareSheet } from '../components/FamilyShareSheet'
import { SiteMoveGuestNotice } from '../components/SiteMoveNotice'
import { AdSlot } from '../components/AdSlot'
import { slotsForPlacement } from '../data/ad-slots'
import { countMyData, downloadMyData } from '../lib/export'
import { useApp } from '../contexts/AppContext'
import { useI18n } from '../contexts/I18nContext'
import { useFormat } from '../hooks/useFormat'
import { savedSchoolEntries } from '../lib/saved-school-references'
import { SavedSchoolReference } from '../components/SavedSchoolReference'

interface Props {
  userData: ReturnType<typeof useUserData>
}

export function FavoritesPage({ userData }: Props) {
  const navigate = useNavigate()
  const { schools, loading: schoolsLoading, error: schoolsError } = useSchools()
  const { toast } = useApp()
  const { t } = useI18n()
  const fmt = useFormat()
  const { favorites, notes, mine, loadError, reload, toggleFavoriteWithResult } = userData
  const [detail, setDetail] = useState<School | null>(null)
  const [familyOpen, setFamilyOpen] = useState(false)

  const dataCount = useMemo(() => countMyData({ favorites, notes, mine }), [favorites, notes, mine])
  // 学校一覧が届く前・取得失敗のときに書き出すと、全件の校名が引けないまま出力される
  const schoolsReady = !schoolsLoading && !schoolsError

  const handleExport = () => {
    if (!schoolsReady) return
    try {
      downloadMyData(schools, { favorites, notes, mine })
      toast(t('favorites.exportDone'))
    } catch {
      toast(t('favorites.exportFail'))
    }
  }

  const handleRemoveFavorite = async (schoolId: string, schoolName: string) => {
    if (!window.confirm(t('favorites.removeFavoriteConfirm', { school: schoolName }))) return
    try {
      const result = await toggleFavoriteWithResult(schoolId)
      if (result.status !== 'success') return
      if (result.isFavorite) {
        toast(t('favorites.removeFavoriteFail'))
        return
      }
      toast(t('favorites.removeFavoriteDone'))
    } catch {
      toast(t('favorites.removeFavoriteFail'))
    }
  }

  const favList = useMemo(() => {
    return savedSchoolEntries(schools, favorites)
      .sort((a, b) => (favorites[b.id]?.priority ?? 0) - (favorites[a.id]?.priority ?? 0))
  }, [schools, favorites])

  return (
    <div className="screen">
      <div className="header">
        <button className="icon-btn" onClick={() => navigate('/map')} aria-label={t('favorites.backMap')}>
          ←
        </button>
        <div className="brand">{t('nav.favoritesTitle')}</div>
      </div>
      <main id="main-content" className="content favs-content" tabIndex={-1}>
        <SiteMoveGuestNotice hasUserData={dataCount > 0} />
        <div className="favs-toolbar">
          <span className="sort">{t('favorites.sort')}</span>
          <span style={{ display: 'flex', gap: 10 }}>
            {favList.filter(({ school }) => school).length >= 2 && (
              <button className="compare-link" onClick={() => navigate('/compare')}>
                ⚖ {t('favorites.compare')}
              </button>
            )}
            <button className="compare-link" onClick={() => setFamilyOpen(true)}>
              👨‍👩‍👧 {t('favorites.familyShare')}
            </button>
          </span>
        </div>

        {loadError && (
          <div className="mydata-note" role="alert">
            <p>{t('common.dataLoadFailed')}</p>
            <button className="cta secondary" onClick={reload}>{t('common.retry')}</button>
          </div>
        )}

        {!loadError && favList.length === 0 && (
          <div className="favs-empty">
            {t('favorites.empty')}
            <br />
            <small>{t('favorites.emptyHint')}</small>
          </div>
        )}

        {favList.map(({ id, school: s }, i) => {
          const pri = favorites[id]?.priority ?? 0
          const stars = '★'.repeat(pri) + '☆'.repeat(Math.max(0, 5 - pri))
          if (!s) {
            const schoolName = `${t('savedSchool.unavailable')} (${id})`
            return (
              <article className="fav-card" key={id}>
                <div className="fav-card-main saved-school-unavailable">
                  <span className="rank">{t('favorites.rank', { n: i + 1 })}</span>
                  <span className="stars-inline" aria-hidden="true">{stars}</span>
                  {pri > 0 && <span className="sr-only">{t('detail.priorityN', { n: pri })}</span>}
                  <span className="fav-card-title">{t('savedSchool.unavailable')}</span>
                  <SavedSchoolReference id={id} loading={schoolsLoading} error={schoolsError} />
                  <span className="memo saved-school-content">{[notes[id]?.note, notes[id]?.commute_note].filter(Boolean).join('\n') || t('common.noMemo')}</span>
                </div>
                <button type="button" className="fav-card-delete"
                  aria-label={t('favorites.removeFavorite', { school: schoolName })}
                  onClick={() => void handleRemoveFavorite(id, schoolName)}>
                  <span aria-hidden="true">🗑️</span>
                </button>
              </article>
            )
          }
          const memo = (notes[s.id]?.note ?? '').split('\n')[0] || t('common.noMemo')
          const schoolName = shortSchoolName(s.name, s)
          return (
            <article className="fav-card" key={s.id}>
              <button type="button" className="fav-card-main" onClick={() => setDetail(s)}>
                <span className="rank">{t('favorites.rank', { n: i + 1 })}</span>
                <span className="stars-inline" aria-hidden="true">{stars}</span>
                {pri > 0 && <span className="sr-only">{t('detail.priorityN', { n: pri })}</span>}
                <span className="fav-card-title">
                  {schoolName}（{fmt.displayCode(s)}：{fmt.devLabel(s)}）
                </span>
                <span className="meta">
                  {fmt.ownFull(s)} / {fmt.genFull(s.gender_type)} /{' '}
                  {s.departments.map((d) => d.name).join('・') || t('favorites.noDept')}
                </span>
                <span className="memo">{memo}</span>
                <span className="footer">
                  <span>{s.address}</span>
                  <span>{t('favorites.detail')}</span>
                </span>
              </button>
              <button
                type="button"
                className="fav-card-delete"
                aria-label={t('favorites.removeFavorite', { school: schoolName })}
                onClick={() => void handleRemoveFavorite(s.id, schoolName)}
              >
                <span aria-hidden="true">🗑️</span>
              </button>
            </article>
          )
        })}

        {favList.length >= 3 &&
          slotsForPlacement('favorites').map((s) => (
            <AdSlot key={s.id} slot={s} categoryLabel={t('favorites.adCategory')} />
          ))}

        <button className="cta secondary" onClick={() => navigate('/map')}>
          {t('favorites.addMore')}
        </button>

        <div className="mydata-export">
          <button className="cta secondary" onClick={handleExport} disabled={dataCount === 0 || !schoolsReady}>
            ⬇ {t('favorites.export')}
          </button>
          <p className="mydata-note">
            {dataCount === 0
              ? t('favorites.exportNoteEmpty')
              : schoolsLoading
                ? t('savedSchool.loading')
                : schoolsError
                  ? t('savedSchool.failed')
                  : t('favorites.exportNote', { count: dataCount })}
          </p>
        </div>
      </main>

      {detail && <SchoolDetailSheet school={detail} onClose={() => setDetail(null)} userData={userData} />}
      <FamilyShareSheet open={familyOpen} onClose={() => setFamilyOpen(false)} />
    </div>
  )
}
