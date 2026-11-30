// build-stop-frequency の検査。合成の時刻表（太平洋上の架空の町）だけを使う。
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { buildSchoolStops, loadSchools, loadStops, type Output } from "./build-school-stops.ts";
import { bandOf, buildStopFrequency, fmtHm, loadFeeds, parseArgs } from "./build-stop-frequency.ts";

const FIX = join(fileURLToPath(new URL(".", import.meta.url)), "fixtures", "synthetic-gtfs");
const FEED = "synthetic-gtfs";
const WEEKDAY = "20300107";
const HOLIDAY = "20300112";
const ATTR = { [FEED]: "出典: 合成データ" };

const readme = readFileSync(join(FIX, "README.md"), "utf8");
const expected = JSON.parse(readme.slice(readme.lastIndexOf("```json") + 7, readme.lastIndexOf("```"))) as {
  schools: Record<
    string,
    { arrivals_7h: { weekday: number; holiday: number }; last_arrival_from_15h: { weekday: string | null; holiday: string | null } }
  >;
};

const feeds = loadFeeds(FIX);
const base = buildSchoolStops(loadSchools(readFileSync(join(FIX, "schools.json"), "utf8")), loadStops(FIX));

/** 指定の停留所 1 つだけを乗り場にした学校（対応表の形） */
function schoolAt(id: string, stopId: string, feed = FEED): Pick<Output, "schools"> {
  return {
    schools: [
      {
        id,
        name: id,
        tier: "near",
        platforms: [{ name: stopId, feed, stopIds: [stopId], distanceM: 10, walkSec: 9 }],
      },
    ],
  };
}

describe("build-stop-frequency: 合成の正解", () => {
  const wd = buildStopFrequency(base, feeds, WEEKDAY, ATTR);
  const hd = buildStopFrequency(base, feeds, HOLIDAY, ATTR);

  it("7時台の到着便数が README の正解と一致する（平日・休日）", () => {
    for (const [id, e] of Object.entries(expected.schools)) {
      assert.equal(wd.schools[id].platforms[0].arrivals.h7, e.arrivals_7h.weekday, `${id} 平日`);
      assert.equal(hd.schools[id].platforms[0].arrivals.h7, e.arrivals_7h.holiday, `${id} 休日`);
    }
  });

  it("時間帯別の内訳と 8:30 までの合計（8:30 ちょうどを含む）", () => {
    // S05: 06:30 / 07:00 07:30 07:37 / 08:00 08:30
    assert.deepEqual(wd.schools.SCH1.platforms[0].arrivals, { before6: 0, h6: 1, h7: 3, h8: 2, by0830: 6 });
    // S09: 06:44 / 07:24 / 08:04
    assert.deepEqual(wd.schools.SCH2.platforms[0].arrivals, { before6: 0, h6: 1, h7: 1, h8: 1, by0830: 3 });
    // 休日 S05 は 08:30 の 1 本だけ
    assert.deepEqual(hd.schools.SCH1.platforms[0].arrivals, { before6: 0, h6: 0, h7: 0, h8: 1, by0830: 1 });
  });

  it("終点の停留所は「出る便」が無いので最終便を出さない（到着の最終ではない）", () => {
    // README の last_arrival_from_15h は到着の値。出発側の最終便は終点では空になる。
    assert.ok(expected.schools.SCH1.last_arrival_from_15h.weekday); // 到着の最終はある
    assert.deepEqual(wd.schools.SCH1.platforms[0].lastDeparture, {});
    assert.deepEqual(wd.schools.SCH2.platforms[0].lastDeparture, {});
  });

  it("出典・データ版・注記を持つ", () => {
    assert.deepEqual(wd.sources, [{ feed: FEED, feedVersion: "synthetic-1", attribution: "出典: 合成データ" }]);
    assert.ok(wd.note.includes("スクールバス"));
    assert.equal(wd.date, WEEKDAY);
    assert.deepEqual(wd.summary, { schools: 2, withData: 2, omitted: 0 });
  });
});

describe("build-stop-frequency: 方面と最終便", () => {
  it("2 路線が通る停留所 S03 は、方面（trip_headsign）別に 15 時以降の最終の出発を出す", () => {
    const out = buildStopFrequency(schoolAt("MID", "S03"), feeds, WEEKDAY, ATTR);
    const p = out.schools.MID.platforms[0];
    assert.deepEqual(p.lastDeparture, { 停留所E: "21:20", 停留所I: "20:32" });
    // 朝は両方向の便が着く: R1 06:20 06:50 07:20 07:50 08:20、R2 06:32 07:12 07:52
    assert.deepEqual(p.arrivals, { before6: 0, h6: 3, h7: 4, h8: 1, by0830: 8 });
  });

  it("休日ダイヤでは休日の最終便（R1 16:20、R2 14:32 は 15 時前なので出ない）", () => {
    const out = buildStopFrequency(schoolAt("MID", "S03"), feeds, HOLIDAY, ATTR);
    assert.deepEqual(out.schools.MID.platforms[0].lastDeparture, { 停留所E: "16:20" });
  });

  it("始発の停留所は「着く便」に数えず、出る便だけを数える（stop_sequence）", () => {
    const out = buildStopFrequency(schoolAt("TOP", "S01"), feeds, WEEKDAY, ATTR);
    const p = out.schools.TOP.platforms[0];
    assert.equal(p.arrivals.by0830, 0);
    assert.deepEqual(p.lastDeparture, { 停留所E: "21:10" });
  });

  it("trip_headsign が空なら、便の終点の停留所名を方面にする", () => {
    const files = new Map(feeds.get(FEED));
    const trips = files.get("trips.txt")!.toString("utf8").replace(/,停留所[EI],0/g, ",,0");
    files.set("trips.txt", Buffer.from(trips));
    const out = buildStopFrequency(schoolAt("MID", "S03"), new Map([[FEED, files]]), WEEKDAY, ATTR);
    assert.deepEqual(out.schools.MID.platforms[0].lastDeparture, { 停留所E: "21:20", 停留所I: "20:32" });
  });

  it("同じ便が 2 本のポールに止まる乗り場は 1 回だけ数える", () => {
    const both: Pick<Output, "schools"> = {
      schools: [
        {
          id: "TWO",
          name: "TWO",
          tier: "near",
          platforms: [{ name: "C-D", feed: FEED, stopIds: ["S03", "S04"], distanceM: 10, walkSec: 9 }],
        },
      ],
    };
    // R1 は S03 と S04 の両方に止まる。S03 だけの数（R1 5 + R2 3 = 8）に R3 07:31（S04）が 1 本足されるだけ。
    const out = buildStopFrequency(both, feeds, WEEKDAY, ATTR);
    assert.equal(out.schools.TWO.platforms[0].arrivals.by0830, 9);
  });
});

describe("build-stop-frequency: データが無い学校は出さない", () => {
  it("その日に便が止まらない乗り場の学校は、0 本ではなく出力に入れない", () => {
    // S10 は R3（平日だけ）の始発。休日は便が無い。
    const out = buildStopFrequency(schoolAt("NONE", "S10"), feeds, HOLIDAY, ATTR);
    assert.deepEqual(out.schools, {});
    assert.deepEqual(out.summary, { schools: 1, withData: 0, omitted: 1 });
    assert.deepEqual(out.sources, []);
  });

  it("時刻表が読めない feed の乗り場・停留所なしの学校は出さない", () => {
    const none: Pick<Output, "schools"> = {
      schools: [
        { id: "NOSTOP", name: "NOSTOP", tier: "none", platforms: [] },
        ...schoolAt("NOFEED", "S05", "other-feed").schools,
      ],
    };
    const out = buildStopFrequency(none, feeds, WEEKDAY, ATTR);
    assert.deepEqual(out.schools, {});
    assert.equal(out.summary.omitted, 2);
  });

  it("運行期間の外の日は何も出さない", () => {
    const out = buildStopFrequency(base, feeds, "20310107", ATTR);
    assert.deepEqual(out.schools, {});
  });

  it("出典が渡されなければ null（公開前に気づけるよう黙って補わない）", () => {
    const out = buildStopFrequency(base, feeds, WEEKDAY);
    assert.equal(out.sources[0].attribution, null);
  });
});

describe("build-stop-frequency: 部品", () => {
  it("時間帯の境界", () => {
    assert.equal(bandOf(5 * 3600 + 59 * 60 + 59), "before6");
    assert.equal(bandOf(6 * 3600), "h6");
    assert.equal(bandOf(7 * 3600), "h7");
    assert.equal(bandOf(8 * 3600), "h8");
    assert.equal(bandOf(8 * 3600 + 30 * 60), "h8");
    assert.equal(bandOf(8 * 3600 + 30 * 60 + 1), null);
  });
  it("24 時を超える時刻はそのまま書く", () => {
    assert.equal(fmtHm(25 * 3600 + 10 * 60), "25:10");
    assert.equal(fmtHm(15 * 3600 + 5 * 60), "15:05");
  });
  it("引数: 既定の出力先は git の外", () => {
    const a = parseArgs(["--stops", "s.json", "--input", "d", "--date", "20261201"]);
    assert.equal(a.out, "F:/data/manabi-map/transit/out/2026-12-01/stop-frequency.json");
    assert.throws(() => parseArgs(["--stops", "s.json"]));
    assert.throws(() => parseArgs(["--stops", "s", "--input", "d", "--date", "2026-12-01"]));
  });
});
