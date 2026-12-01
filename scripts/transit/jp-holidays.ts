// 日本の祝日を、「国民の祝日に関する法律」の今の形から年ごとに計算する。代表日の選定（validate-gtfs の dayExclusion）が使う。
// 対象は 2022〜2099 年。範囲の外は例外で止める（推測で返さない）。2020・2021 年の東京大会の特例のような、範囲より前の特例は扱わない。
//
// 決まり（法 2 条の「国民の祝日」と、3 条の休日）:
//   固定の日       元日 1/1・建国記念の日 2/11・天皇誕生日 2/23・昭和の日 4/29・憲法記念日 5/3・みどりの日 5/4・こどもの日 5/5・
//                  山の日 8/11・文化の日 11/3・勤労感謝の日 11/23
//   ハッピーマンデー 成人の日（1 月の第 2 月曜）・海の日（7 月の第 3 月曜）・敬老の日（9 月の第 3 月曜）・スポーツの日（10 月の第 2 月曜）
//   春分の日・秋分の日 広く使われている近似式（1980〜2099 年用）。正式な日は、前の年の 2 月に官報で公表される暦要項で決まる
//   振替休日       祝日が日曜なら、その後でいちばん近い「祝日でない日」（3 条 2 項）
//   国民の休日     前の日と次の日が祝日で、その日は祝日でない日（3 条 3 項）
//
// 内閣府の一覧と突き合わせた年は HOLIDAYS_CONFIRMED_THROUGH まで（突き合わせの表は jp-holidays.test.ts の CABINET_OFFICE_HOLIDAYS）。

export const HOLIDAY_YEAR_MIN = 2022;
export const HOLIDAY_YEAR_MAX = 2099;

// 内閣府の「国民の祝日」の一覧で確かめた最後の年（確かめた年の上限はここ 1 か所）。
// これより後の年の祝日を代表日の探索に使うと、月次の実行の記録に警告を 1 行出す（止めはしない）。
// 内閣府が翌年の祝日を公表したら（毎年 2 月ごろ）、jp-holidays.test.ts の表 CABINET_OFFICE_HOLIDAYS に 1 年分を足して、この上限を 1 つ上げる。
export const HOLIDAYS_CONFIRMED_THROUGH = 2027;

export interface Holiday {
  date: string; // YYYYMMDD
  name: string;
}

const pad = (n: number) => String(n).padStart(2, "0");
const ymd = (y: number, m: number, d: number) => `${y}${pad(m)}${pad(d)}`;
const utc = (s: string) => new Date(Date.UTC(Number(s.slice(0, 4)), Number(s.slice(4, 6)) - 1, Number(s.slice(6, 8))));
const dayOfWeek = (s: string) => utc(s).getUTCDay(); // 0=日 … 6=土
function nextDay(s: string): string {
  const d = new Date(utc(s).getTime() + 86400000);
  return ymd(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate());
}
/** その月の第 nth 月曜の日 */
function nthMonday(year: number, month: number, nth: number): number {
  const first = dayOfWeek(ymd(year, month, 1));
  return 1 + ((8 - first) % 7) + 7 * (nth - 1);
}
/** 春分日・秋分日の近似式（1980〜2099 年用）: floor(基準 + 0.242194 × (年 − 1980) − floor((年 − 1980) / 4))。
 *  基準は春分 20.8431・秋分 23.2488。小数の誤差で日がずれないよう、100 万倍した整数で計算する。 */
function equinoxDay(year: number, baseMicro: number): number {
  const n = year - 1980;
  return Math.floor((baseMicro + 242194 * n - 1_000_000 * Math.floor(n / 4)) / 1_000_000);
}

/** その年の祝日（振替休日・国民の休日を含む）を日付の順に返す。2022〜2099 年の外は RangeError。 */
export function japaneseHolidays(year: number): Holiday[] {
  if (!Number.isInteger(year) || year < HOLIDAY_YEAR_MIN || year > HOLIDAY_YEAR_MAX) {
    throw new RangeError(`${year} 年の祝日は計算できる範囲（${HOLIDAY_YEAR_MIN}〜${HOLIDAY_YEAR_MAX} 年）の外です`);
  }
  const national = new Map<string, string>(); // 法 2 条の「国民の祝日」
  const add = (month: number, day: number, name: string) => national.set(ymd(year, month, day), name);
  add(1, 1, "元日");
  add(1, nthMonday(year, 1, 2), "成人の日");
  add(2, 11, "建国記念の日");
  add(2, 23, "天皇誕生日");
  add(3, equinoxDay(year, 20_843_100), "春分の日");
  add(4, 29, "昭和の日");
  add(5, 3, "憲法記念日");
  add(5, 4, "みどりの日");
  add(5, 5, "こどもの日");
  add(7, nthMonday(year, 7, 3), "海の日");
  add(8, 11, "山の日");
  add(9, nthMonday(year, 9, 3), "敬老の日");
  add(9, equinoxDay(year, 23_248_800), "秋分の日");
  add(10, nthMonday(year, 10, 2), "スポーツの日");
  add(11, 3, "文化の日");
  add(11, 23, "勤労感謝の日");

  const all = new Map(national);
  for (const date of national.keys()) {
    if (dayOfWeek(date) !== 0) continue;
    let sub = nextDay(date);
    while (national.has(sub)) sub = nextDay(sub);
    all.set(sub, "振替休日");
  }
  for (const date of national.keys()) {
    const mid = nextDay(date);
    if (!national.has(mid) && national.has(nextDay(mid)) && !all.has(mid)) all.set(mid, "国民の休日");
  }
  return [...all].map(([date, name]) => ({ date, name })).sort((a, b) => a.date.localeCompare(b.date));
}

const yearCache = new Map<number, Set<string>>();

/** YYYYMMDD がその年の祝日（振替休日・国民の休日を含む）か。年が 2022〜2099 年の外なら RangeError。 */
export function isJapaneseHoliday(date: string): boolean {
  if (!/^\d{8}$/.test(date)) throw new Error(`日付は YYYYMMDD で渡してください: ${date}`);
  const year = Number(date.slice(0, 4));
  let set = yearCache.get(year);
  if (!set) {
    set = new Set(japaneseHolidays(year).map((h) => h.date));
    yearCache.set(year, set);
  }
  return set.has(date);
}

/** 内閣府の一覧とまだ突き合わせていない年の祝日を使ったときの警告（1 行）。使っていなければ null。 */
export function unconfirmedHolidayWarning(years: readonly number[], confirmedThrough: number = HOLIDAYS_CONFIRMED_THROUGH): string | null {
  if (years.length === 0) return null;
  const ys = [...years].sort((a, b) => a - b);
  const contiguous = ys.every((y, i) => i === 0 || y === ys[i - 1] + 1);
  const label = ys.length === 1 ? `${ys[0]}` : contiguous ? `${ys[0]}〜${ys[ys.length - 1]}` : ys.join("・");
  return (
    `警告: ${label} 年の祝日は法律の決まりから計算した値で、内閣府の公表とはまだ突き合わせていない` +
    `（突き合わせ済みは ${confirmedThrough} 年まで。公表を確かめたら jp-holidays.test.ts の表に足し、HOLIDAYS_CONFIRMED_THROUGH を上げる）`
  );
}
