import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import {
  COORD_BOUNDS,
  FIXTURE_DIR,
  buildFiles,
  checkFiles,
  writeFiles,
} from "./make-synthetic-gtfs.ts";

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), "make-synthetic-gtfs.ts");

type Row = Record<string, string>;

function parseCsv(text: string): Row[] {
  const lines = text.replace(/\r\n/g, "\n").split("\n").filter((l) => l !== "");
  const header = lines[0].split(",");
  return lines.slice(1).map((line) => {
    const cells = line.split(",");
    const row: Row = {};
    header.forEach((h, i) => {
      row[h] = cells[i] ?? "";
    });
    return row;
  });
}

function readTable(name: string): Row[] {
  return parseCsv(readFileSync(join(FIXTURE_DIR, name), "utf8"));
}

const toSec = (t: string): number => {
  const [h, m, s] = t.split(":").map(Number);
  return h * 3600 + m * 60 + s;
};

interface Leg {
  trip: string;
  board: string;
  alight: string;
  dep: string;
  arr: string;
}
interface Journey {
  id: string;
  date: "weekday" | "holiday";
  from: string;
  depart_after: string;
  to: string;
  arrive: string;
  transfers: number;
  duration_min: number;
  legs: Leg[];
}
interface Answers {
  dates: { weekday: string; holiday: string; holiday_exception: string };
  schools: Record<
    string,
    {
      nearest_stop: string;
      arrivals_7h: { weekday: number; holiday: number };
      last_arrival_from_15h: { weekday: string | null; holiday: string | null };
    }
  >;
  journeys: Journey[];
}

function readAnswers(): Answers {
  const md = readFileSync(join(FIXTURE_DIR, "README.md"), "utf8").replace(/\r\n/g, "\n");
  const m = /```json\n([\s\S]*?)\n```/.exec(md);
  assert.ok(m, "README.md に正解の JSON ブロックがありません");
  return JSON.parse(m[1]) as Answers;
}

// date（YYYYMMDD）に運行する service_id の集合
function activeServices(date: string): Set<string> {
  const y = Number(date.slice(0, 4));
  const mo = Number(date.slice(4, 6));
  const d = Number(date.slice(6, 8));
  const dow = new Date(Date.UTC(y, mo - 1, d)).getUTCDay(); // 0=日
  const cols = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
  const set = new Set<string>();
  for (const row of readTable("calendar.txt")) {
    if (row[cols[dow]] === "1" && row.start_date <= date && date <= row.end_date) {
      set.add(row.service_id);
    }
  }
  for (const row of readTable("calendar_dates.txt")) {
    if (row.date !== date) continue;
    if (row.exception_type === "1") set.add(row.service_id);
    if (row.exception_type === "2") set.delete(row.service_id);
  }
  return set;
}

function stopTimesOn(date: string): Row[] {
  const services = activeServices(date);
  const tripService = new Map(readTable("trips.txt").map((t) => [t.trip_id, t.service_id]));
  return readTable("stop_times.txt").filter((st) => services.has(tripService.get(st.trip_id) ?? ""));
}

function distM(aLat: number, aLon: number, bLat: number, bLon: number): number {
  const kLat = 111_000;
  const kLon = 111_000 * Math.cos((aLat * Math.PI) / 180);
  return Math.hypot((aLat - bLat) * kLat, (aLon - bLon) * kLon);
}

test("必須ファイルがそろっている", () => {
  const names = Object.keys(buildFiles());
  for (const f of [
    "agency.txt",
    "stops.txt",
    "routes.txt",
    "trips.txt",
    "stop_times.txt",
    "calendar.txt",
    "calendar_dates.txt",
    "feed_info.txt",
    "schools.json",
  ]) {
    assert.ok(names.includes(f), `${f} がありません`);
  }
});

test("規模: 停留所10・路線3・学校2", () => {
  assert.equal(readTable("stops.txt").length, 10);
  assert.equal(readTable("routes.txt").length, 3);
  const schools = JSON.parse(readFileSync(join(FIXTURE_DIR, "schools.json"), "utf8")) as unknown[];
  assert.equal(schools.length, 2);
});

test("コミット済みの内容が生成結果と一致する（checkFiles）", () => {
  assert.deepEqual(checkFiles(), []);
});

test("--check: 一致なら 0、書き換えると 1（実行して確かめる）", () => {
  const ok = spawnSync(process.execPath, [SCRIPT, "--check"], { encoding: "utf8" });
  assert.equal(ok.status, 0, ok.stderr);

  const tmp = mkdtempSync(join(tmpdir(), "synthetic-gtfs-"));
  try {
    writeFiles(tmp);
    assert.deepEqual(checkFiles(tmp), []);
    writeFileSync(join(tmp, "stops.txt"), "stop_id\nX\n", "utf8");
    assert.ok(checkFiles(tmp).some((p) => p.startsWith("stops.txt")));
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test("座標は日本の陸地から遠い外洋の範囲に収まる", () => {
  const b = COORD_BOUNDS;
  const points = [
    ...readTable("stops.txt").map((s) => [Number(s.stop_lat), Number(s.stop_lon)]),
    ...(
      JSON.parse(readFileSync(join(FIXTURE_DIR, "schools.json"), "utf8")) as {
        lat: number;
        lon: number;
      }[]
    ).map((s) => [s.lat, s.lon]),
  ];
  for (const [lat, lon] of points) {
    assert.ok(lat >= b.latMin && lat <= b.latMax, `緯度 ${lat} が範囲外`);
    assert.ok(lon >= b.lonMin && lon <= b.lonMax, `経度 ${lon} が範囲外`);
  }
  // 範囲そのものが、東経 140 度より東・北緯 35 度より南（本州の東の外洋）にあること
  assert.ok(b.lonMin > 150 && b.latMax < 35);
});

test("実在しそうな名前を使っていない（停留所は「停留所A〜J」、事業者は合成）", () => {
  for (const s of readTable("stops.txt")) assert.match(s.stop_name, /^停留所[A-J]$/);
  assert.match(readTable("agency.txt")[0].agency_name, /^合成/);
});

test("README の正解: 最寄り停留所・7時台の便数・15時以降の最終便", () => {
  const answers = readAnswers();
  const stops = readTable("stops.txt");
  const schools = JSON.parse(readFileSync(join(FIXTURE_DIR, "schools.json"), "utf8")) as {
    id: string;
    lat: number;
    lon: number;
  }[];
  assert.deepEqual(Object.keys(answers.schools).sort(), schools.map((s) => s.id).sort());

  for (const school of schools) {
    const expected = answers.schools[school.id];
    const nearest = stops
      .map((s) => ({
        id: s.stop_id,
        d: distM(school.lat, school.lon, Number(s.stop_lat), Number(s.stop_lon)),
      }))
      .sort((a, b) => a.d - b.d)[0];
    assert.equal(nearest.id, expected.nearest_stop, `${school.id} の最寄り停留所`);

    for (const kind of ["weekday", "holiday"] as const) {
      const times = stopTimesOn(answers.dates[kind])
        .filter((st) => st.stop_id === expected.nearest_stop)
        .map((st) => st.arrival_time)
        .sort();
      const seven = times.filter((t) => toSec(t) >= 7 * 3600 && toSec(t) < 8 * 3600).length;
      assert.equal(seven, expected.arrivals_7h[kind], `${school.id} ${kind} の7時台`);
      const late = times.filter((t) => toSec(t) >= 15 * 3600);
      const last = late.length > 0 ? late[late.length - 1] : null;
      assert.equal(last, expected.last_arrival_from_15h[kind], `${school.id} ${kind} の最終便`);
    }
  }
});

test("README の例外日（2030-01-01）は休日ダイヤで運行する", () => {
  const answers = readAnswers();
  assert.deepEqual([...activeServices(answers.dates.holiday_exception)], ["HD"]);
  assert.deepEqual([...activeServices(answers.dates.weekday)], ["WD"]);
  assert.deepEqual([...activeServices(answers.dates.holiday)], ["HD"]);
});

test("README の経路: 各区間が stop_times と一致し、乗り換え回数・所要が合う", () => {
  const answers = readAnswers();
  for (const j of answers.journeys) {
    const all = stopTimesOn(answers.dates[j.date]);
    assert.equal(j.legs.length - 1, j.transfers, `${j.id} の乗り換え回数`);
    let prevArr = toSec(j.depart_after);
    j.legs.forEach((leg, i) => {
      const rows = all.filter((st) => st.trip_id === leg.trip);
      assert.ok(rows.length > 0, `${j.id}: 便 ${leg.trip} が運行日にありません`);
      const board = rows.find((r) => r.stop_id === leg.board);
      const alight = rows.find((r) => r.stop_id === leg.alight);
      assert.ok(board && alight, `${j.id}: ${leg.trip} が乗降の停留所を通りません`);
      assert.ok(Number(board.stop_sequence) < Number(alight.stop_sequence));
      assert.equal(board.departure_time, leg.dep, `${j.id} 区間${i} の発時刻`);
      assert.equal(alight.arrival_time, leg.arr, `${j.id} 区間${i} の着時刻`);
      assert.ok(toSec(leg.dep) >= prevArr, `${j.id} 区間${i}: 前の到着より前に出発しています`);
      prevArr = toSec(leg.arr);
    });
    assert.equal(j.legs[0].board, j.from);
    assert.equal(j.legs[j.legs.length - 1].alight, j.to);
    assert.equal(j.legs[j.legs.length - 1].arr, j.arrive);
    assert.equal((toSec(j.arrive) - toSec(j.depart_after)) / 60, j.duration_min, `${j.id} の所要`);
  }
});

test("README の経路は、全探索の最早到着と一致する（乗り換え 0〜1 回）", () => {
  const answers = readAnswers();
  for (const j of answers.journeys) {
    const rows = stopTimesOn(answers.dates[j.date]);
    const byTrip = new Map<string, Row[]>();
    for (const r of rows) {
      const list = byTrip.get(r.trip_id) ?? [];
      list.push(r);
      byTrip.set(r.trip_id, list);
    }
    for (const list of byTrip.values()) list.sort((a, b) => Number(a.stop_sequence) - Number(b.stop_sequence));

    // 便に乗って降りられる (停留所, 時刻) の一覧を、出発地から広げる
    const ride = (from: string, after: number): Map<string, number> => {
      const best = new Map<string, number>();
      for (const list of byTrip.values()) {
        const i = list.findIndex((r) => r.stop_id === from && toSec(r.departure_time) >= after);
        if (i < 0) continue;
        for (const r of list.slice(i + 1)) {
          const t = toSec(r.arrival_time);
          if (t < (best.get(r.stop_id) ?? Infinity)) best.set(r.stop_id, t);
        }
      }
      return best;
    };
    let earliest = ride(j.from, toSec(j.depart_after)).get(j.to) ?? Infinity;
    for (const [mid, t] of ride(j.from, toSec(j.depart_after))) {
      const second = ride(mid, t).get(j.to);
      if (second !== undefined && second < earliest) earliest = second;
    }
    assert.equal(earliest, toSec(j.arrive), `${j.id} の最早到着`);
  }
});
