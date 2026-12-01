// 合成 GTFS の README『正解』と、逆向き range RAPTOR の計算結果を照合する。
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import {
  NEG,
  buildTimetable,
  egressStops,
  latestDepartures,
  minDurations,
  timeToSec,
  type Timetable,
} from "./index.ts";

const HERE = dirname(fileURLToPath(import.meta.url));
const DIR = join(HERE, "..", "fixtures", "synthetic-gtfs");
const schools = JSON.parse(readFileSync(join(DIR, "schools.json"), "utf8")) as Array<{
  id: string;
  lat: number;
  lon: number;
}>;
const school = (id: string) => {
  const s = schools.find((x) => x.id === id);
  if (!s) throw new Error(id);
  return { lat: s.lat, lng: s.lon };
};

const WEEKDAY = "20300107";
const HOLIDAY = "20300112";
const EGRESS_M = 200; // 学校のすぐ隣の停留所だけを egress にする（既定の 800m だと隣の停留所 D も入る）

const tt: Timetable = buildTimetable(DIR, WEEKDAY);
const idx = (id: string) => tt.stopIds.indexOf(id);
const hms = (t: string) => timeToSec(t);

function setup(schoolId: string, table: Timetable = tt) {
  const egress = egressStops(table, school(schoolId), EGRESS_M);
  return { egress, table };
}

test("egress: 学校 SCH1 は S05 だけ、SCH2 は S09 だけが徒歩圏", () => {
  assert.deepEqual([...setup("SCH1").egress.keys()], [idx("S05")]);
  assert.deepEqual([...setup("SCH2").egress.keys()], [idx("S09")]);
});

test("正解 a: S06→S05 は乗り換え 1 回・所要 30 分（+ 学校までの徒歩）", () => {
  const { egress } = setup("SCH1");
  const e = egress.get(idx("S05")) as number;
  const d = minDurations(tt, egress);
  assert.equal(d.get(idx("S06")), 30 * 60 + e);
});

test("正解 c: S10→S09 は乗り換え 1 回・所要 49 分（+ 学校までの徒歩）", () => {
  const { egress } = setup("SCH2");
  const e = egress.get(idx("S09")) as number;
  const d = minDurations(tt, egress);
  assert.equal(d.get(idx("S10")), 49 * 60 + e);
});

test("正解 d: S08→S05 は直通。最短所要は 14 分（README の 17 分は 07:20 から待った 3 分を含む）", () => {
  const { egress } = setup("SCH1");
  const e = egress.get(idx("S05")) as number;
  const d = minDurations(tt, egress);
  assert.equal(d.get(idx("S08")), 14 * 60 + e);
});

test("到着期限ごとの最も遅い出発が正解 a/b/c/d の便と一致する", () => {
  const s1 = setup("SCH1");
  const s2 = setup("SCH2");
  const e1 = s1.egress.get(idx("S05")) as number;
  const e2 = s2.egress.get(idx("S09")) as number;
  // a: 07:30 着
  assert.equal(latestDepartures(tt, s1.egress, hms("07:30:00") + e1)[idx("S06")], hms("07:00:00"));
  // b: 08:30 着（R2 07:40 発 → R1 08:10 発に乗り換え）
  assert.equal(latestDepartures(tt, s1.egress, hms("08:30:00") + e1)[idx("S06")], hms("07:40:00"));
  // c: 08:04 着
  assert.equal(latestDepartures(tt, s2.egress, hms("08:04:00") + e2)[idx("S10")], hms("07:15:00"));
  // d: 07:37 着（R3 は H を 07:23 に出る）
  assert.equal(latestDepartures(tt, s1.egress, hms("07:37:00") + e1)[idx("S08")], hms("07:23:00"));
});

test("境界: 1 秒でも遅れると乗れない（到着 ≤ 期限の等号）", () => {
  const { egress } = setup("SCH1");
  const e = egress.get(idx("S05")) as number;
  const L = (T: number) => latestDepartures(tt, egress, T)[idx("S06")];
  assert.equal(L(hms("08:30:00") + e), hms("07:40:00"));
  // 08:30 着の便に間に合わなくなると、b の組は使えず a の組（07:00 発）に戻る
  assert.equal(L(hms("08:30:00") + e - 1), hms("07:00:00"));
});

test("待ち時間を入れない: 学校に早く着いた分は所要に入らない（S05 は学校までの徒歩だけ）", () => {
  const { egress } = setup("SCH1");
  const e = egress.get(idx("S05")) as number;
  const d = minDurations(tt, egress);
  assert.equal(d.get(idx("S05")), e);
  // 08:30 を基準にした引き算なら、S06 は 8:30 − 07:00 = 90 分になってしまう。そうなっていない。
  assert.ok((d.get(idx("S06")) as number) < 40 * 60);
});

test("出発窓: S01→S05 は 20 分（06:10 発は窓の外、06:40 発以降が窓の中）", () => {
  const { egress } = setup("SCH1");
  const e = egress.get(idx("S05")) as number;
  assert.equal(minDurations(tt, egress).get(idx("S01")), 20 * 60 + e);
  // 窓を 06:00〜06:30 にすると 06:10 発（06:30 着）だけが使える
  const early = minDurations(tt, egress, { windowStartSec: hms("06:00:00"), windowEndSec: hms("06:30:00") });
  assert.equal(early.get(idx("S01")), 20 * 60 + e);
});

test("出発窓の端: 窓の終わりちょうどの出発は使える。窓の外の便は、窓の終わりに出て待つ扱い", () => {
  const { egress } = setup("SCH1");
  const e = egress.get(idx("S05")) as number;
  const exact = minDurations(tt, egress, { windowStartSec: hms("07:10:00"), windowEndSec: hms("07:10:00") });
  assert.equal(exact.get(idx("S01")), 20 * 60 + e);
  // 07:11〜07:20: 07:10 発は窓の前で捨てる。07:40 発（08:00 着）は 07:20 に出た扱いで 40 分
  const after = minDurations(tt, egress, { windowStartSec: hms("07:11:00"), windowEndSec: hms("07:20:00") });
  assert.equal(after.get(idx("S01")), 40 * 60 + e);
});

test("60 分超（上限）は出さない: 上限を 25 分にすると S06 は消え、S10 は残る。届かない停留所も出ない", () => {
  const { egress } = setup("SCH1");
  const d = minDurations(tt, egress, { maxDurationSec: 25 * 60 });
  assert.equal(d.has(idx("S06")), false);
  assert.ok(d.has(idx("S10")));
  assert.equal(d.has(idx("S09")), false); // R2 の終点。SCH1 には届かない
});

test("上限の等号: ちょうど上限の所要は残り、1 秒短いと消える", () => {
  const { egress } = setup("SCH1");
  const e = egress.get(idx("S05")) as number;
  const exact = 30 * 60 + e;
  assert.equal(minDurations(tt, egress, { maxDurationSec: exact }).get(idx("S06")), exact);
  assert.equal(minDurations(tt, egress, { maxDurationSec: exact - 1 }).has(idx("S06")), false);
});

test("休日ダイヤ: R3 は運休、S10 は届かない。S01 も 08:30 着に間に合わない", () => {
  const hol = buildTimetable(DIR, HOLIDAY);
  const { egress } = setup("SCH1", hol);
  const d = minDurations(hol, egress);
  assert.equal(d.has(hol.stopIds.indexOf("S10")), false);
  assert.equal(d.has(hol.stopIds.indexOf("S01")), false);
  assert.equal(hol.routes.length, 2);
});

test("到着が無い（NEG）停留所は L が NEG", () => {
  const { egress } = setup("SCH1");
  const L = latestDepartures(tt, egress, hms("08:30:00"));
  assert.equal(L[idx("S09")], NEG);
});

test("乗り換えの徒歩: 半径 300m では 0 本、600m では S03-S07（約 555m）がつながる", () => {
  const small = buildTimetable(DIR, WEEKDAY, { transferRadiusM: 300 });
  assert.equal(small.foot.flat().length, 0);
  const wide = buildTimetable(DIR, WEEKDAY, { transferRadiusM: 600 });
  assert.ok(wide.foot[wide.stopIds.indexOf("S03")].some((f) => f.to === wide.stopIds.indexOf("S07")));
});

test("停車パターン: 平日は 3 路線（追い越しなし）、便数 8・6・2", () => {
  const counts = tt.routes.map((r) => r.nTrips).sort((a, b) => b - a);
  assert.deepEqual(counts, [8, 6, 2]);
});
