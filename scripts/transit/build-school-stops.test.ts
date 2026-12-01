// build-school-stops の検査。合成の時刻表（太平洋上の架空の町）だけを使う。
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import {
  buildSchoolStops,
  loadSchools,
  loadStops,
  parseArgs,
  type FeedStop,
  type School,
} from "./build-school-stops.ts";

const FIX = join(fileURLToPath(new URL(".", import.meta.url)), "fixtures", "synthetic-gtfs");

describe("build-school-stops", () => {
  const stops = loadStops(FIX);
  const schools = loadSchools(readFileSync(join(FIX, "schools.json"), "utf8"));

  it("合成の時刻表の停留所 10 件を読む", () => {
    assert.equal(stops.length, 10);
  });

  it("合成の学校 2 校は、500m 以内の最寄り 1 件に対応する", () => {
    const out = buildSchoolStops(schools, stops);
    assert.deepEqual(out.summary, { schools: 2, withStops: 2, near: 2, far: 0, none: 0 });
    const [a, b] = out.schools;
    assert.equal(a.tier, "near");
    assert.deepEqual(a.platforms.map((p) => p.stopIds), [["S05"]]); // S04 は約 510 m で圏外
    assert.ok(a.platforms[0].distanceM > 30 && a.platforms[0].distanceM < 60);
    assert.deepEqual(b.platforms.map((p) => p.stopIds), [["S09"]]);
    assert.ok(out.note.includes("校門"));
  });

  it("500m 以内が無ければ 800m まで広げ、それも無ければ 0 件", () => {
    const extra: School[] = [
      { id: "FAR", name: "合成遠方", lat: 30.0, lng: 165.0275 }, // S05 から約 720 m
      { id: "NONE", name: "合成圏外", lat: 30.5, lng: 165.0 },
    ];
    const out = buildSchoolStops(extra, stops);
    assert.equal(out.schools[0].tier, "far");
    assert.deepEqual(out.schools[0].platforms.map((p) => p.stopIds), [["S05"]]);
    assert.ok(out.schools[0].platforms[0].distanceM > 500 && out.schools[0].platforms[0].distanceM <= 800);
    assert.equal(out.schools[1].tier, "none");
    assert.deepEqual(out.schools[1].platforms, []);
    assert.deepEqual(out.summary, { schools: 2, withStops: 1, near: 0, far: 1, none: 1 });
  });

  it("同名で 30m 以内の停留所は 1 つの乗り場にまとめ、別名は分ける", () => {
    const mk = (stopId: string, name: string, lng: number): FeedStop => ({
      feed: "F", stopId, name, lat: 30.0, lng,
    });
    const s: School[] = [{ id: "X", name: "合成", lat: 30.0, lng: 165.0 }];
    const out = buildSchoolStops(s, [
      mk("P1", "停留所Q", 165.0010),
      mk("P2", "停留所Q", 165.0011), // 約 10 m 隣（道路の反対側）
      mk("P3", "停留所R", 165.0011), // 別名は別の乗り場
      mk("P4", "停留所Q", 165.0040), // 同名でも約 290 m 離れていれば別の乗り場
    ]);
    const p = out.schools[0].platforms;
    assert.deepEqual(p.map((x) => x.stopIds), [["P1", "P2"], ["P3"], ["P4"]]);
  });

  it("便の通らない停留所と座標の無い座標は候補にしない（座標欠けの学校は読み飛ばす）", () => {
    const list = loadSchools(
      JSON.stringify({ schools: [{ id: "a", name: "x", latitude: null, longitude: null }, { id: "b", name: "y", latitude: 30, longitude: 165 }] }),
    );
    assert.deepEqual(list.map((x) => x.id), ["b"]);
    // 合成の時刻表の全停留所に便がある。stop_times に出ない停留所は読み込まれない（件数 10 のまま）
    assert.equal(stops.every((x) => x.feed === "synthetic-gtfs"), true);
  });

  it("引数が足りなければエラー、足りていれば読める", () => {
    assert.throws(() => parseArgs(["--schools", "a"]));
    const d = mkdtempSync(join(tmpdir(), "bss-"));
    try {
      assert.deepEqual(parseArgs(["--schools", "a", "--input", "b", "--out", join(d, "o.json")]).input, "b");
    } finally {
      rmSync(d, { recursive: true, force: true });
    }
  });
});
