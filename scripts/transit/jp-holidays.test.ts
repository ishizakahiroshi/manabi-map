// jp-holidays の検査。正解は内閣府の一覧から手で書いた表（下の CABINET_OFFICE_HOLIDAYS）。
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  HOLIDAYS_CONFIRMED_THROUGH,
  HOLIDAY_YEAR_MAX,
  HOLIDAY_YEAR_MIN,
  isJapaneseHoliday,
  japaneseHolidays,
  unconfirmedHolidayWarning,
} from "./jp-holidays.ts";

// 内閣府「国民の祝日について」の一覧から手で書いた表（振替休日・国民の休日を含む）。2026・2027 年は T01-04 で
// validate-gtfs.ts に書いた表をそのまま移した。計算した祝日の答え合わせに使う。
// 内閣府が翌年の祝日を公表したら（毎年 2 月ごろ）、ここに 1 年分を足し、jp-holidays.ts の HOLIDAYS_CONFIRMED_THROUGH を 1 つ上げる。
const CABINET_OFFICE_HOLIDAYS: Record<number, string[]> = {
  2026: [
    "20260101", "20260112", "20260211", "20260223", "20260320", "20260429", "20260503", "20260504",
    "20260505", "20260506", "20260720", "20260811", "20260921", "20260922", "20260923", "20261012",
    "20261103", "20261123",
  ],
  2027: [
    "20270101", "20270111", "20270211", "20270223", "20270321", "20270322", "20270429", "20270503",
    "20270504", "20270505", "20270719", "20270811", "20270920", "20270923", "20271011", "20271103",
    "20271123",
  ],
};

const nameOf = (date: string) => japaneseHolidays(Number(date.slice(0, 4))).find((h) => h.date === date)?.name ?? null;
const weekdayOf = (date: string) =>
  new Date(Date.UTC(Number(date.slice(0, 4)), Number(date.slice(4, 6)) - 1, Number(date.slice(6, 8)))).getUTCDay();

describe("祝日の計算", () => {
  it("2026・2027 年は、内閣府の一覧から書いた表と 1 日も違わない", () => {
    for (const [year, want] of Object.entries(CABINET_OFFICE_HOLIDAYS)) {
      assert.deepEqual(japaneseHolidays(Number(year)).map((h) => h.date), want, `${year} 年`);
    }
  });

  it("表の年は 2026 年から HOLIDAYS_CONFIRMED_THROUGH まで（上限を上げたら表にも足す）", () => {
    const years = Object.keys(CABINET_OFFICE_HOLIDAYS).map(Number).sort((a, b) => a - b);
    const want = Array.from({ length: HOLIDAYS_CONFIRMED_THROUGH - 2026 + 1 }, (_, i) => 2026 + i);
    assert.deepEqual(years, want);
  });

  it("振替休日: 日曜の祝日の後で、いちばん近い祝日でない日", () => {
    // 2026-05-03（日・憲法記念日）→ 5/4・5/5 は祝日なので 5/6（水）
    assert.equal(weekdayOf("20260503"), 0);
    assert.equal(nameOf("20260504"), "みどりの日");
    assert.equal(nameOf("20260505"), "こどもの日");
    assert.equal(nameOf("20260506"), "振替休日");
    // 2027-03-21（日・春分の日）→ 3/22（月）
    assert.equal(weekdayOf("20270321"), 0);
    assert.equal(nameOf("20270321"), "春分の日");
    assert.equal(nameOf("20270322"), "振替休日");
  });

  it("国民の休日: 前の日と次の日が祝日の日（2026 年はある・2027 年は無い）", () => {
    assert.equal(nameOf("20260921"), "敬老の日");
    assert.equal(nameOf("20260922"), "国民の休日");
    assert.equal(nameOf("20260923"), "秋分の日");
    // 2027 年は敬老の日 9/20 と秋分の日 9/23 の間が 2 日あくので、間の日は休みにならない
    assert.equal(isJapaneseHoliday("20270921"), false);
    assert.equal(isJapaneseHoliday("20270922"), false);
    assert.ok(japaneseHolidays(2027).every((h) => h.name !== "国民の休日"));
  });

  it("ハッピーマンデー: 成人の日・海の日・敬老の日・スポーツの日が決まった週の月曜", () => {
    const want: Array<[string, string]> = [
      ["20260112", "成人の日"], // 1 月の第 2 月曜
      ["20270111", "成人の日"],
      ["20260720", "海の日"], // 7 月の第 3 月曜
      ["20270719", "海の日"],
      ["20260921", "敬老の日"], // 9 月の第 3 月曜
      ["20270920", "敬老の日"],
      ["20261012", "スポーツの日"], // 10 月の第 2 月曜
      ["20271011", "スポーツの日"],
    ];
    for (const [date, name] of want) {
      assert.equal(nameOf(date), name, date);
      assert.equal(weekdayOf(date), 1, `${date} は月曜`);
    }
  });

  it("範囲の外の年（2021・2100）は例外で止める（推測で返さない）", () => {
    assert.throws(() => japaneseHolidays(2021), (e: unknown) => e instanceof RangeError && /2022〜2099/.test(e.message));
    assert.throws(() => japaneseHolidays(2100), (e: unknown) => e instanceof RangeError && /2022〜2099/.test(e.message));
    assert.throws(() => isJapaneseHoliday("20211123"), RangeError);
    assert.throws(() => isJapaneseHoliday("21000101"), RangeError);
    assert.throws(() => japaneseHolidays(2026.5), RangeError);
    assert.throws(() => isJapaneseHoliday("2026-01-01"), /YYYYMMDD/);
    assert.equal(HOLIDAY_YEAR_MIN, 2022);
    assert.equal(HOLIDAY_YEAR_MAX, 2099);
    assert.ok(japaneseHolidays(2022).length > 0);
    assert.ok(japaneseHolidays(2099).length > 0);
  });

  it("2022〜2099 年のどの年も、決まりの形が崩れていない", () => {
    const monday = new Set(["成人の日", "海の日", "敬老の日", "スポーツの日"]);
    for (let y = HOLIDAY_YEAR_MIN; y <= HOLIDAY_YEAR_MAX; y++) {
      const hs = japaneseHolidays(y);
      const dates = hs.map((h) => h.date);
      assert.deepEqual(dates, [...new Set(dates)].sort(), `${y} 年: 重複なし・日付の順`);
      assert.ok(dates.every((d) => d.startsWith(String(y))), `${y} 年: その年の日だけ`);
      assert.equal(hs.filter((h) => !["振替休日", "国民の休日"].includes(h.name)).length, 16, `${y} 年: 国民の祝日は 16 日`);
      for (const h of hs) {
        if (monday.has(h.name)) assert.equal(weekdayOf(h.date), 1, `${h.date} ${h.name}`);
        if (h.name === "春分の日") assert.ok(h.date.slice(4) >= "0319" && h.date.slice(4) <= "0321", h.date);
        if (h.name === "秋分の日") assert.ok(h.date.slice(4) >= "0921" && h.date.slice(4) <= "0924", h.date);
        if (h.name === "振替休日") assert.notEqual(weekdayOf(h.date), 0, h.date);
      }
    }
  });
});

describe("突き合わせていない年の警告", () => {
  it("使った年が無ければ null、あれば 1 行", () => {
    assert.equal(unconfirmedHolidayWarning([]), null);
    const w = unconfirmedHolidayWarning([2028], 2027);
    assert.match(w ?? "", /^警告: 2028 年の祝日は法律の決まりから計算した値で、内閣府の公表とはまだ突き合わせていない/);
    assert.match(w ?? "", /突き合わせ済みは 2027 年まで/);
    assert.ok(!(w ?? "").includes("\n"));
    assert.match(unconfirmedHolidayWarning([2029, 2028], 2027) ?? "", /^警告: 2028〜2029 年の祝日は/);
    assert.match(unconfirmedHolidayWarning([2028, 2030], 2027) ?? "", /^警告: 2028・2030 年の祝日は/);
  });
});
