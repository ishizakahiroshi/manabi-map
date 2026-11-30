// build-reach の検査（合成データだけ。実データ・実在の学校は使わない）。
// 見るもの: 区分の境界（30/45/60 分）・8:30 着・出発窓・徒歩の上限・同じ入力で同じバイト列（spec-reach 10 節）。
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { haversine } from "../../web/src/lib/haversine.ts";
import {
  ARRIVE_BY_SEC,
  DEFAULT_PARAMS,
  LIMITS_M,
  arrivalTimes,
  cellsWithin,
  classOfSeconds,
  compareWithLegacy,
  computeSchoolReach,
  legacyTransitMinutes,
  toReachCells,
  walkSec,
  type CellResult,
} from "./build-reach.ts";
import { encodeReachGrid } from "./reach-grid-encode.ts";
import { cellCenter, cellToId, idToCell } from "./reach-grid.ts";
import {
  buildTimetable,
  buildTimetableFromFeeds,
  egressStops,
  WALK_SEC_PER_KM,
  type FeedTables,
  type Timetable,
} from "./raptor/index.ts";

const HERE = dirname(fileURLToPath(import.meta.url));
const DATE = "20300107";

// 学校（SCHOOL）のそばに停留所 A（約 100m 北）、約 6km 北に停留所 B。B から A へ 1 本ずつバスが走る。
// B のまわり 1,000m のセルだけが、バスで学校に着ける（学校から 2km 超なので歩きだけの経路とは混ざらない）。
const SCHOOL = { lat: 36.0, lng: 139.0 };
const A_STOP = { lat: 36.0009, lng: 139.0 };
const B_STOP = { lat: 36.054, lng: 139.0 };

const hhmmss = (sec: number) =>
  [Math.floor(sec / 3600), Math.floor((sec % 3600) / 60), sec % 60].map((x) => String(x).padStart(2, "0")).join(":");

/** 便 = B を dep 秒に出て、ride 秒後に A に着く */
function feedOf(trips: Array<{ dep: number; ride: number }>): FeedTables {
  const tables: Record<string, Array<Record<string, string>>> = {
    "stops.txt": [
      { stop_id: "A", stop_name: "A", stop_lat: String(A_STOP.lat), stop_lon: String(A_STOP.lng) },
      { stop_id: "B", stop_name: "B", stop_lat: String(B_STOP.lat), stop_lon: String(B_STOP.lng) },
    ],
    "calendar.txt": [
      {
        service_id: "W", monday: "1", tuesday: "1", wednesday: "1", thursday: "1", friday: "1",
        saturday: "1", sunday: "1", start_date: "20300101", end_date: "20301231",
      },
    ],
    "trips.txt": trips.map((_, i) => ({ route_id: "R", service_id: "W", trip_id: `T${i}` })),
    "stop_times.txt": trips.flatMap((t, i) => [
      { trip_id: `T${i}`, arrival_time: hhmmss(t.dep), departure_time: hhmmss(t.dep), stop_id: "B", stop_sequence: "1" },
      { trip_id: `T${i}`, arrival_time: hhmmss(t.dep + t.ride), departure_time: hhmmss(t.dep + t.ride), stop_id: "A", stop_sequence: "2" },
    ]),
  };
  return { id: "syn", read: (name) => tables[name] ?? null };
}

function setup(trips: Array<{ dep: number; ride: number }>) {
  const tt = buildTimetableFromFeeds([feedOf(trips)], DATE);
  const a = tt.stopIds.indexOf("syn:A");
  const b = tt.stopIds.indexOf("syn:B");
  const e = egressStops(tt, SCHOOL, LIMITS_M.egress).get(a) as number;
  const results = computeSchoolReach(tt, SCHOOL);
  const cells = cellsWithin(B_STOP, LIMITS_M.access).map((c) => ({ id: cellToId(c.i, c.j), i: c.i, j: c.j, w: walkSec(c.km) }));
  return { tt, a, b, e, results, cells };
}

const bus = (r: Map<number, CellResult>) => [...r.entries()].filter(([, v]) => v.via >= 0);

test("区分: 1800 秒は 30、1801 は 45、2700 は 45、2701 は 60、3600 は 60、3601 は出さない", () => {
  assert.equal(classOfSeconds(0), 30);
  assert.equal(classOfSeconds(1800), 30);
  assert.equal(classOfSeconds(1801), 45);
  assert.equal(classOfSeconds(2700), 45);
  assert.equal(classOfSeconds(2701), 60);
  assert.equal(classOfSeconds(3600), 60);
  assert.equal(classOfSeconds(3601), null);
});

test("徒歩: 1km = 900 秒。最低 1 分は持たず、0m は 0 秒。geo.ts の係数と一致", () => {
  assert.equal(WALK_SEC_PER_KM, 900);
  assert.equal(walkSec(1), 900);
  assert.equal(walkSec(0), 0);
  assert.equal(walkSec(2), 1800); // 直接の徒歩の上限 2,000m はちょうど 30 分
  const geo = readFileSync(join(HERE, "..", "..", "web", "src", "lib", "geo.ts"), "utf8");
  assert.match(geo, /estimateWalkMinutes[\s\S]*?Math\.round\(distanceKm \* 15\)/);
  assert.match(geo, /estimateTransitMinutes[\s\S]*?Math\.round\(distanceKm \* 2\.5\)/);
  assert.equal(legacyTransitMinutes(1), 3);
  assert.equal(legacyTransitMinutes(0), 1);
});

test("セルの列挙: 半径の中だけ（含む）で、全セルの総当たりと一致する", () => {
  const got = cellsWithin(B_STOP, 1000);
  assert.ok(got.length > 30);
  for (const c of got) assert.ok(haversine(B_STOP, cellCenter(c.i, c.j)) * 1000 <= 1000);
  const ids = new Set(got.map((c) => cellToId(c.i, c.j)));
  // 外側 3 セル分まで総当たりで探し、半径内なのに漏れたセルが無いこと
  const c0 = got[0];
  for (let i = c0.i - 20; i <= c0.i + 40; i++) {
    for (let j = c0.j - 30; j <= c0.j + 30; j++) {
      const inside = haversine(B_STOP, cellCenter(i, j)) * 1000 <= 1000;
      assert.equal(ids.has(cellToId(i, j)), inside, `${i},${j}`);
    }
  }
});

test("区分の境界: 所要がちょうど 1800/2700/3600 秒のセルはその区分、3601 秒は出ない", () => {
  const D = 25000;
  const cases: Array<[number, 30 | 45 | 60 | null]> = [[1800, 30], [1801, 45], [2700, 45], [2701, 60], [3600, 60], [3601, null]];
  const probe = setup([{ dep: D, ride: 100 }]);
  const c = probe.cells[Math.floor(probe.cells.length / 2)];
  for (const [target, cls] of cases) {
    // 所要 = 乗車 + 学校までの徒歩 e + 家から乗り場までの徒歩 w（待ちなし）。乗車の長さで所要を target に合わせる
    const ride = target - probe.e - c.w;
    const s = setup([{ dep: D, ride }]);
    const r = s.results.get(c.id);
    if (cls === null) {
      assert.equal(r, undefined, "60 分超は出さない");
    } else {
      assert.equal(r?.sec, target);
      const out = toReachCells(s.results).find((x) => x.i === c.i && x.j === c.j);
      assert.equal(out?.cls, cls);
    }
  }
});

test("8:30 着: 停留所到着 + 徒歩 がちょうど 8:30:00 は可、1 秒超えは不可", () => {
  const probe = setup([{ dep: 28000, ride: 100 }]);
  const e = probe.e;
  assert.ok(e >= 1, "停留所 A から学校へは 1 秒以上歩く（等号の判定に効く）");
  const ride = ARRIVE_BY_SEC - e - 28000; // 到着 + 徒歩 = 30600
  const ok = setup([{ dep: 28000, ride }]);
  assert.ok(bus(ok.results).length > 30);
  assert.ok(bus(ok.results).every(([, v]) => v.arrive === ARRIVE_BY_SEC));
  const late = setup([{ dep: 28000, ride: ride + 1 }]);
  assert.equal(bus(late.results).length, 0);
  // 停留所 A に 8:30:00 ちょうどに着く便は、徒歩の分だけ遅れて間に合わない（spec-reach 3.2）
  const atStop = setup([{ dep: 28000, ride: ARRIVE_BY_SEC - 28000 }]);
  assert.equal(bus(atStop.results).length, 0);
});

test("出発窓の終わり: 8:00 より後に出る便は、8:00 に家を出て待つ扱い（所要 = T − 8:00）", () => {
  const D = 29400; // 8:10 発
  const s = setup([{ dep: D, ride: 600 }]);
  const T = D + 600 + s.e;
  let clipped = 0;
  let notClipped = 0;
  for (const c of s.cells) {
    const r = s.results.get(c.id);
    assert.ok(r, "全セルがバスで届く");
    if (D - c.w >= 28800) {
      assert.equal(r.depart, 28800);
      assert.equal(r.sec, T - 28800);
      clipped++;
    } else {
      assert.equal(r.depart, D - c.w);
      assert.equal(r.sec, T - (D - c.w));
      notClipped++;
    }
  }
  assert.ok(clipped > 0 && notClipped > 0, "切り詰めるセルと切り詰めないセルの両方がある");
});

test("出発窓の始まり: 家を出るのが 6:30:00 ちょうどは可、1 秒でも前になるセルは捨てる", () => {
  const probe = setup([{ dep: 24000, ride: 100 }]);
  const c = probe.cells[Math.floor(probe.cells.length / 2)];
  const exact = setup([{ dep: 23400 + c.w, ride: 600 }]);
  assert.equal(exact.results.get(c.id)?.depart, 23400);
  const early = setup([{ dep: 23400 + c.w - 1, ride: 600 }]);
  assert.equal(early.results.get(c.id), undefined);
  // 6:30 に出られるセル（w が小さい）だけが残る
  for (const [, v] of bus(early.results)) assert.ok(v.depart >= 23400);
  const fromB = [...early.results.values()].filter((v) => v.via === early.b);
  assert.ok(fromB.length > 0 && fromB.length < early.cells.length);
});

test("総当たりと一致: 便が複数あっても、セルの所要は『便ごとに独立に出した最小』と全セル同じ", () => {
  const trips = [
    { dep: 24500, ride: 900 },
    { dep: 26400, ride: 700 },
    { dep: 28000, ride: 1200 },
    { dep: 29700, ride: 600 },
    { dep: 31000, ride: 600 }, // 8:30 に間に合わない便
  ];
  const s = setup(trips);
  for (const c of s.cells) {
    let best = Infinity;
    for (const t of trips) {
      const T = t.dep + t.ride + s.e;
      if (T < DEFAULT_PARAMS.windowStartSec || T > ARRIVE_BY_SEC) continue;
      const d = Math.min(t.dep - c.w, DEFAULT_PARAMS.windowEndSec);
      if (d < DEFAULT_PARAMS.windowStartSec) continue;
      if (T - d <= 3600) best = Math.min(best, T - d);
    }
    const got = s.results.get(c.id);
    assert.equal(got === undefined ? Infinity : got.sec, best, `${c.i},${c.j}`);
  }
});

test("徒歩の上限: 直接の徒歩は 2,000m まで、バスで着ける範囲は乗り場から 1,000m まで", () => {
  const s = setup([{ dep: 25000, ride: 900 }]);
  const walkOnly = [...s.results.entries()].filter(([, v]) => v.via < 0);
  assert.ok(walkOnly.length > 100);
  for (const [id, v] of walkOnly) {
    const { i, j } = idToCell(id);
    const km = haversine(SCHOOL, cellCenter(i, j));
    assert.ok(km * 1000 <= LIMITS_M.directWalk);
    assert.equal(v.sec, walkSec(km));
  }
  for (const [id, v] of bus(s.results)) {
    const { i, j } = idToCell(id);
    const stop = v.via === s.b ? B_STOP : A_STOP; // 乗る停留所からの距離
    assert.ok(haversine(stop, cellCenter(i, j)) * 1000 <= LIMITS_M.access);
  }
  // 学校から 2km を少し超えるセルは、歩きだけでは出ない
  const far = cellsWithin(SCHOOL, 2300).filter((c) => c.km * 1000 > 2000);
  assert.ok(far.length > 0);
  for (const c of far) assert.equal(s.results.get(cellToId(c.i, c.j)), undefined);
  // 2,000m 付近のセルも 1800 秒を超えない（区分 30 に入る）
  for (const [, v] of walkOnly) assert.ok(v.sec <= 1800);
});

test("同じ入力で 2 回回すと、書き出しのバイト列が完全に一致する", () => {
  const trips = [{ dep: 25000, ride: 900 }, { dep: 28000, ride: 900 }];
  const x = setup(trips);
  const y = setup(trips);
  const bx = encodeReachGrid(toReachCells(x.results), 20300107);
  const by = encodeReachGrid(toReachCells(y.results), 20300107);
  assert.deepEqual(Buffer.from(bx), Buffer.from(by));
});

test("到着時刻の集合: 6:30 未満と 8:30 超は入らない。重複は 1 つ", () => {
  const s = setup([{ dep: 20000, ride: 100 }, { dep: 25000, ride: 900 }, { dep: 25000, ride: 900 }, { dep: 31000, ride: 100 }]);
  const A = arrivalTimes(s.tt, egressStops(s.tt, SCHOOL, 800));
  assert.deepEqual(A, [25000 + 900 + s.e]);
});

test("従来推計との比較: 区分の混同行列と差の大きい地点が出る（旧は直線 × 2.5 分/km）", () => {
  const s = setup([{ dep: 25000, ride: 900 }]);
  const r = compareWithLegacy(s.tt, SCHOOL, s.results);
  const total = Object.values(r.matrix).reduce((a, b) => a + b, 0);
  assert.equal(total, cellsWithin(SCHOOL, 30000).length);
  // 学校から 3km の歩きもバスも無いセルは「旧は 30 分以内、新は無し」になる
  assert.ok((r.matrix["30>none"] ?? 0) > 0);
  assert.ok(r.samples.some((x) => x.kind === "unreached"));
});

test("時刻表: 複数フィードで stop_id が衝突しない。時刻の空欄は前後から補う。合成 GTFS も読める", () => {
  const f1 = feedOf([{ dep: 25000, ride: 900 }]);
  const f2 = { ...feedOf([{ dep: 26000, ride: 900 }]), id: "other" };
  const tt = buildTimetableFromFeeds([f1, f2], DATE);
  assert.deepEqual([...tt.stopIds].sort(), ["other:A", "other:B", "syn:A", "syn:B"]);
  const holes: FeedTables = {
    id: "h",
    read: (name) =>
      ({
        "stops.txt": [0, 1, 2].map((k) => ({ stop_id: `S${k}`, stop_name: "", stop_lat: String(36 + k * 0.01), stop_lon: "139" })),
        "calendar.txt": [{ service_id: "W", monday: "1", tuesday: "1", wednesday: "1", thursday: "1", friday: "1", saturday: "1", sunday: "1", start_date: "20300101", end_date: "20301231" }],
        "trips.txt": [{ trip_id: "T", service_id: "W" }],
        "stop_times.txt": [
          { trip_id: "T", arrival_time: "07:00:00", departure_time: "07:00:00", stop_id: "S0", stop_sequence: "1" },
          { trip_id: "T", arrival_time: "", departure_time: "", stop_id: "S1", stop_sequence: "2" },
          { trip_id: "T", arrival_time: "07:20:00", departure_time: "07:20:00", stop_id: "S2", stop_sequence: "3" },
        ],
      })[name] ?? null,
  };
  const th: Timetable = buildTimetableFromFeeds([holes], DATE);
  assert.equal(th.routes[0].arr[1], 7 * 3600 + 600);
  const syn = buildTimetable(join(HERE, "fixtures", "synthetic-gtfs"), DATE);
  assert.ok(syn.stopIds.length > 0);
});
