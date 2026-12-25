import { describe, expect, it } from 'vitest'
import {
  matchCities,
  matchSchools,
  normalizeForMatch,
  schoolHaystack,
  type CityIndexEntry,
  type SchoolIndexEntry,
} from './searchIndex'

const cities: CityIndexEntry[] = [
  { pref: '千葉県', prefSlug: 'chiba', city: '鎌ケ谷市', kana: 'かまがやし', count: 3 },
  { pref: '茨城県', prefSlug: 'ibaraki', city: '龍ケ崎市', kana: 'りゅうがさきし', count: 2 },
  { pref: '千葉県', prefSlug: 'chiba', city: '袖ケ浦市', kana: 'そでがうらし', count: 1 },
  { pref: '埼玉県', prefSlug: 'saitama', city: '鶴ケ島市', kana: 'つるがしまし', count: 1 },
  { pref: '群馬県', prefSlug: 'gunma', city: '前橋市', kana: 'まえばしし', count: 10 },
]

const schools: SchoolIndexEntry[] = [
  { id: 'synthetic-kamakura', name: '鎌ケ谷合成高校', kana: 'かまがやごうせいこうこう', pref: '千葉県', city: '鎌ケ谷市', lat: 35, lng: 140 },
  { id: 'synthetic-maebashi', name: '前橋合成高校', kana: 'まえばしごうせいこうこう', pref: '群馬県', city: '前橋市', lat: 36, lng: 139 },
]

describe('normalizeForMatch', () => {
  it('カタカナ・小書きかな・空白を同じ形へ寄せる', () => {
    expect(normalizeForMatch(' 鎌ヶ谷 ')).toBe('鎌け谷')
    expect(normalizeForMatch('鎌ケ谷市')).toBe('鎌け谷市')
    expect(normalizeForMatch('キャッスル')).toBe('きやつする')
    expect(normalizeForMatch('Ｎ高')).toBe('n高')
    expect(normalizeForMatch('ﾏｴﾊﾞｼ')).toBe('まえばし')
  })
})

describe('matchCities', () => {
  it('漢字のヶ/ケ変種・かな・県名込みを前方/部分一致する', () => {
    expect(matchCities(cities, '鎌ヶ谷', 5).map((city) => city.city)).toContain('鎌ケ谷市')
    expect(matchCities(cities, 'りゅうがさき', 5).map((city) => city.city)).toContain('龍ケ崎市')
    expect(matchCities(cities, '群馬県前橋', 5).map((city) => city.city)).toContain('前橋市')
  })

  it('limit を超えて返さず空クエリは空配列にする', () => {
    expect(matchCities(cities, '市', 2)).toHaveLength(2)
    expect(matchCities(cities, '  ', 5)).toEqual([])
  })
})

describe('matchSchools', () => {
  it('校名・かな・県/市の部分一致と limit を扱う', () => {
    expect(matchSchools(schools, '鎌ヶ谷', 5).map((school) => school.id)).toEqual(['synthetic-kamakura'])
    expect(matchSchools(schools, 'まえばし', 5).map((school) => school.id)).toEqual(['synthetic-maebashi'])
    expect(matchSchools(schools, '群馬県', 1)).toHaveLength(1)
    expect(matchSchools(schools, '', 5)).toEqual([])
  })

  it('正式名が「高等学校」の学校を、「高校」・打ちかけ・短縮名・かなのどれでも見つける', () => {
    const formal: SchoolIndexEntry[] = [
      { id: 'formal', name: '群馬県立合成高等学校', kana: 'ぐんまけんりつごうせいこうとうがっこう', pref: '群馬県', city: '前橋市', lat: 36, lng: 139 },
      { id: 'municipal', name: '見本市立商業高等学校', kana: null, pref: '群馬県', city: '見本市', lat: 36, lng: 139 },
      { id: 'kosen', name: '合成工業高等専門学校', kana: null, pref: '群馬県', city: '前橋市', lat: 36, lng: 139 },
    ]
    const ids = (query: string) => matchSchools(formal, query, 5).map((school) => school.id)
    for (const query of ['合成高校', '群馬県立合成高校', '合成高等学校', '合成高等', 'ごうせいこうこう', 'ごうせいこうとうがっこう']) {
      expect(ids(query), query).toContain('formal')
    }
    expect(ids('見本商業高校')).toEqual(['municipal'])
    expect(ids('合成工業高専')).toEqual(['kosen'])
  })

  it('全角・半角の違いと、空白で区切った語を扱う', () => {
    const wide: SchoolIndexEntry[] = [
      { id: 'half', name: 'N見本高等学校', kana: null, pref: '群馬県', city: '前橋市', lat: 36, lng: 139 },
      { id: 'full', name: 'Ｎ見本高等学校', kana: null, pref: '千葉県', city: '鎌ケ谷市', lat: 35, lng: 140 },
    ]
    const ids = (query: string) => matchSchools(wide, query, 5).map((school) => school.id)
    expect(ids('Ｎ見本')).toEqual(['half', 'full'])
    expect(ids('n見本高校')).toEqual(['half', 'full'])
    expect(ids('群馬 前橋')).toEqual(['half'])
    expect(ids('前橋　見本')).toEqual(['half'])
    expect(ids('群馬 鎌ヶ谷')).toEqual([])
  })
})

describe('schoolHaystack', () => {
  it('校名の別の書き方と、続けて渡した住所などの両方を含む', () => {
    const haystack = schoolHaystack('群馬県立合成高等学校', null, '普通科群馬県前橋市')
    expect(haystack).toContain(normalizeForMatch('群馬県前橋市'))
    expect(haystack).toContain(normalizeForMatch('合成高校'))
  })
})
