// 合成の時刻表（GTFS-JP 形式）を作る。架空の町だけで、実在の事業者・停留所・地名は使わない。
// 使い方: node scripts/transit/make-synthetic-gtfs.ts          （fixtures/synthetic-gtfs/ へ書き出す）
//         node scripts/transit/make-synthetic-gtfs.ts --check  （書き出す内容とコミット済みを比べ、違えば終了コード1）
// 正解（便数・最終便・経路）は fixtures/synthetic-gtfs/README.md に手で数えて書き、テストで照合する。
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export const FIXTURE_DIR = join(
  dirname(fileURLToPath(import.meta.url)),
  "fixtures",
  "synthetic-gtfs",
);

// 座標は日本の陸地から遠い太平洋上（北緯30度・東経165度付近）。
export const COORD_BOUNDS = { latMin: 29.5, latMax: 30.5, lonMin: 164.5, lonMax: 165.5 };

export interface Stop {
  id: string;
  name: string;
  lat: number;
  lon: number;
}

export interface Route {
  id: string;
  shortName: string;
  longName: string;
  stopIds: string[];
  // 始発停留所を 0 とした、各停留所への到着までの分（stopIds と同じ並び）
  offsetsMin: number[];
  weekdayDepartures: string[];
  holidayDepartures: string[];
}

export interface School {
  id: string;
  name: string;
  lat: number;
  lon: number;
}

export const STOPS: Stop[] = [
  { id: "S01", name: "停留所A", lat: 30.0, lon: 165.0 },
  { id: "S02", name: "停留所B", lat: 30.0, lon: 165.005 },
  { id: "S03", name: "停留所C", lat: 30.0, lon: 165.01 },
  { id: "S04", name: "停留所D", lat: 30.0, lon: 165.015 },
  { id: "S05", name: "停留所E", lat: 30.0, lon: 165.02 },
  { id: "S06", name: "停留所F", lat: 30.01, lon: 165.01 },
  { id: "S07", name: "停留所G", lat: 30.005, lon: 165.01 },
  { id: "S08", name: "停留所H", lat: 29.995, lon: 165.01 },
  { id: "S09", name: "停留所I", lat: 29.99, lon: 165.01 },
  { id: "S10", name: "停留所J", lat: 29.995, lon: 165.0 },
];

export const ROUTES: Route[] = [
  {
    id: "R1",
    shortName: "1号線",
    longName: "合成1号線",
    stopIds: ["S01", "S02", "S03", "S04", "S05"],
    offsetsMin: [0, 5, 10, 15, 20],
    weekdayDepartures: ["06:10", "06:40", "07:10", "07:40", "08:10", "15:10", "17:40", "21:10"],
    holidayDepartures: ["08:10", "12:10", "16:10"],
  },
  {
    id: "R2",
    shortName: "2号線",
    longName: "合成2号線",
    stopIds: ["S06", "S07", "S03", "S08", "S09"],
    offsetsMin: [0, 6, 12, 18, 24],
    weekdayDepartures: ["06:20", "07:00", "07:40", "15:20", "18:20", "20:20"],
    holidayDepartures: ["08:20", "14:20"],
  },
  {
    id: "R3",
    shortName: "3号線",
    longName: "合成3号線",
    stopIds: ["S10", "S08", "S04", "S05"],
    offsetsMin: [0, 8, 16, 22],
    weekdayDepartures: ["07:15", "16:15"],
    holidayDepartures: [],
  },
];

// 学校は GTFS の外の情報。最寄り停留所の判定に使う。
export const SCHOOLS: School[] = [
  { id: "SCH1", name: "合成第一高校", lat: 30.0003, lon: 165.0203 },
  { id: "SCH2", name: "合成第二高校", lat: 29.9903, lon: 165.0103 },
];

const SERVICE_START = "20300101";
const SERVICE_END = "20301231";

function csv(header: string[], rows: (string | number)[][]): string {
  const esc = (v: string | number): string => {
    const s = String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return [header, ...rows].map((r) => r.map(esc).join(",")).join("\n") + "\n";
}

function hms(totalMin: number): string {
  const h = Math.floor(totalMin / 60);
  const m = totalMin % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:00`;
}

function toMin(hhmm: string): number {
  const [h, m] = hhmm.split(":").map(Number);
  return h * 60 + m;
}

export function tripId(route: Route, service: "WD" | "HD", dep: string): string {
  return `${route.id}-${service}-${dep.replace(":", "")}`;
}

export function buildFiles(): Record<string, string> {
  const trips: (string | number)[][] = [];
  const stopTimes: (string | number)[][] = [];
  for (const route of ROUTES) {
    const last = STOPS.find((s) => s.id === route.stopIds[route.stopIds.length - 1]);
    const headsign = last ? last.name : "";
    const sets: ["WD" | "HD", string[]][] = [
      ["WD", route.weekdayDepartures],
      ["HD", route.holidayDepartures],
    ];
    for (const [service, deps] of sets) {
      for (const dep of deps) {
        const id = tripId(route, service, dep);
        trips.push([route.id, service, id, headsign, 0]);
        route.stopIds.forEach((stopId, i) => {
          const t = hms(toMin(dep) + route.offsetsMin[i]);
          stopTimes.push([id, t, t, stopId, i + 1]);
        });
      }
    }
  }
  return {
    "agency.txt": csv(
      ["agency_id", "agency_name", "agency_url", "agency_timezone", "agency_lang"],
      [["A1", "合成バス", "https://example.invalid/", "Asia/Tokyo", "ja"]],
    ),
    "stops.txt": csv(
      ["stop_id", "stop_name", "stop_lat", "stop_lon"],
      STOPS.map((s) => [s.id, s.name, s.lat.toFixed(6), s.lon.toFixed(6)]),
    ),
    "routes.txt": csv(
      ["route_id", "agency_id", "route_short_name", "route_long_name", "route_type"],
      ROUTES.map((r) => [r.id, "A1", r.shortName, r.longName, 3]),
    ),
    "trips.txt": csv(
      ["route_id", "service_id", "trip_id", "trip_headsign", "direction_id"],
      trips,
    ),
    "stop_times.txt": csv(
      ["trip_id", "arrival_time", "departure_time", "stop_id", "stop_sequence"],
      stopTimes,
    ),
    "calendar.txt": csv(
      [
        "service_id",
        "monday",
        "tuesday",
        "wednesday",
        "thursday",
        "friday",
        "saturday",
        "sunday",
        "start_date",
        "end_date",
      ],
      [
        ["WD", 1, 1, 1, 1, 1, 0, 0, SERVICE_START, SERVICE_END],
        ["HD", 0, 0, 0, 0, 0, 1, 1, SERVICE_START, SERVICE_END],
      ],
    ),
    // 2030-01-01（火曜）は休日ダイヤで運行する
    "calendar_dates.txt": csv(
      ["service_id", "date", "exception_type"],
      [
        ["WD", "20300101", 2],
        ["HD", "20300101", 1],
      ],
    ),
    "feed_info.txt": csv(
      [
        "feed_publisher_name",
        "feed_publisher_url",
        "feed_lang",
        "feed_start_date",
        "feed_end_date",
        "feed_version",
      ],
      [["合成フィード", "https://example.invalid/", "ja", SERVICE_START, SERVICE_END, "synthetic-1"]],
    ),
    "schools.json":
      JSON.stringify(
        SCHOOLS.map((s) => ({ id: s.id, name: s.name, lat: s.lat, lon: s.lon })),
        null,
        2,
      ) + "\n",
  };
}

const normalize = (s: string): string => s.replace(/\r\n/g, "\n");

export function checkFiles(dir: string = FIXTURE_DIR): string[] {
  const problems: string[] = [];
  const expected = buildFiles();
  for (const [name, body] of Object.entries(expected)) {
    const path = join(dir, name);
    if (!existsSync(path)) {
      problems.push(`${name}: ファイルがありません`);
    } else if (normalize(readFileSync(path, "utf8")) !== body) {
      problems.push(`${name}: 内容が生成結果と違います`);
    }
  }
  if (existsSync(dir)) {
    for (const name of readdirSync(dir)) {
      if (name !== "README.md" && !(name in expected)) {
        problems.push(`${name}: 生成されないファイルがあります`);
      }
    }
  }
  return problems;
}

export function writeFiles(dir: string = FIXTURE_DIR): void {
  mkdirSync(dir, { recursive: true });
  for (const [name, body] of Object.entries(buildFiles())) {
    writeFileSync(join(dir, name), body, "utf8");
  }
}

function main(): number {
  if (process.argv.includes("--check")) {
    const problems = checkFiles();
    if (problems.length > 0) {
      for (const p of problems) console.error(p);
      console.error("合成GTFSがコミット済みと違います。node scripts/transit/make-synthetic-gtfs.ts で書き直してください。");
      return 1;
    }
    console.log("合成GTFS: コミット済みと一致");
    return 0;
  }
  writeFiles();
  console.log(`合成GTFSを書き出しました: ${FIXTURE_DIR}`);
  return 0;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  process.exitCode = main();
}
