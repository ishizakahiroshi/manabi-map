// 学校と最寄り停留所の対応表を作る（T03-01）。
// 使い方: node scripts/transit/build-school-stops.ts --schools <学校の JSON> --input <時刻表の置き場> --out <出力先.json>
//   --schools: 公開 JSON のスナップショット（{schools:[{id,name,latitude,longitude}]}）。合成は {id,name,lat,lon} の配列。
//   --input: *.zip の入ったフォルダ、または展開済みの GTFS（stops.txt があるフォルダ）。
//   --out: 出力ファイル。実データは git の外（F:/data/manabi-map/transit/out/<run>/school-stops.json）に置く。公開物にはしない。
// 直線 500 m 以内を候補にし、無ければ 800 m まで広げる。徒歩は raptor/walk.ts の直線距離（haversine）の近似。
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { parseCsv, readZip } from "./validate-gtfs.ts";
import { haversineKm, walkSeconds } from "./raptor/walk.ts";

export const NEAR_M = 500;
export const FAR_M = 800;
// 同名で、この距離（m）以内の停留所は、道路の両側や別ポールとみなして 1 つの乗り場にまとめる。
export const MERGE_SAME_NAME_M = 30;
export const GATE_NOTE =
  "学校座標は校舎・敷地の代表点で、校門の位置とはずれうる。直線距離は校門までの実際の道のりとは違うため、徒歩の分は目安。";

export interface School {
  id: string;
  name: string;
  lat: number;
  lng: number;
}
export interface FeedStop {
  feed: string;
  stopId: string;
  name: string;
  lat: number;
  lng: number;
}
export interface Platform {
  name: string;
  feed: string;
  stopIds: string[];
  distanceM: number;
  walkSec: number;
}
export interface SchoolEntry {
  id: string;
  name: string;
  tier: "near" | "far" | "none";
  platforms: Platform[];
}
export interface Output {
  nearM: number;
  farM: number;
  mergeSameNameM: number;
  note: string;
  summary: { schools: number; withStops: number; near: number; far: number; none: number };
  schools: SchoolEntry[];
}

export function loadSchools(text: string): School[] {
  const raw = JSON.parse(text) as unknown;
  const list = Array.isArray(raw) ? raw : (raw as { schools?: unknown[] }).schools;
  if (!Array.isArray(list)) throw new Error("学校の一覧が見つかりません");
  const out: School[] = [];
  for (const r of list as Record<string, unknown>[]) {
    const lat = Number(r.latitude ?? r.lat);
    const lng = Number(r.longitude ?? r.lon ?? r.lng);
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || r.latitude === null) continue;
    out.push({ id: String(r.id), name: String(r.name ?? ""), lat, lng });
  }
  return out;
}

function feedStops(feed: string, files: Map<string, Buffer>): FeedStop[] {
  const stopsTxt = files.get("stops.txt");
  const timesTxt = files.get("stop_times.txt");
  if (!stopsTxt || !timesTxt) throw new Error(`${feed}: stops.txt か stop_times.txt がありません`);
  const used = new Set(parseCsv(timesTxt.toString("utf8")).map((r) => r.stop_id));
  const out: FeedStop[] = [];
  for (const r of parseCsv(stopsTxt.toString("utf8"))) {
    if (r.location_type && r.location_type !== "0") continue; // 乗り場だけ（駅・出入口は除く）
    if (!used.has(r.stop_id)) continue; // 便が通らない停留所は候補にしない
    const lat = Number(r.stop_lat);
    const lng = Number(r.stop_lon);
    if (!r.stop_lat || !r.stop_lon || !Number.isFinite(lat) || !Number.isFinite(lng)) continue;
    out.push({ feed, stopId: r.stop_id, name: r.stop_name, lat, lng });
  }
  return out;
}

export function loadStops(input: string): FeedStop[] {
  if (existsSync(join(input, "stops.txt"))) {
    const files = new Map<string, Buffer>();
    for (const f of readdirSync(input)) {
      if (f.endsWith(".txt")) files.set(f, readFileSync(join(input, f)));
    }
    return feedStops(basename(input), files);
  }
  const zips = readdirSync(input).filter((f) => f.endsWith(".zip")).sort();
  if (zips.length === 0) throw new Error("時刻表の zip が見つかりません");
  return zips.flatMap((z) => feedStops(z.replace(/\.zip$/, ""), readZip(readFileSync(join(input, z)))));
}

export function buildSchoolStops(schools: School[], stops: FeedStop[]): Output {
  const entries: SchoolEntry[] = schools.map((s) => {
    const hits = stops
      .map((st) => ({ st, m: haversineKm(s, st) * 1000 }))
      .filter((h) => h.m <= FAR_M)
      .sort((a, b) => a.m - b.m || (a.st.feed + a.st.stopId).localeCompare(b.st.feed + b.st.stopId));
    const near = hits.filter((h) => h.m <= NEAR_M);
    const use = near.length > 0 ? near : hits;
    const tier: SchoolEntry["tier"] = near.length > 0 ? "near" : hits.length > 0 ? "far" : "none";
    // 同じ feed・同名で近接する停留所を 1 つの乗り場にまとめる（近い順に見て、先に入った乗り場へ寄せる）
    const platforms: Platform[] = [];
    const anchors: FeedStop[] = [];
    for (const h of use) {
      const i = anchors.findIndex(
        (a) => a.feed === h.st.feed && a.name === h.st.name && haversineKm(a, h.st) * 1000 <= MERGE_SAME_NAME_M,
      );
      if (i >= 0) {
        platforms[i].stopIds.push(h.st.stopId);
      } else {
        anchors.push(h.st);
        platforms.push({
          name: h.st.name,
          feed: h.st.feed,
          stopIds: [h.st.stopId],
          distanceM: Math.round(h.m),
          walkSec: walkSeconds(h.m / 1000),
        });
      }
    }
    return { id: s.id, name: s.name, tier, platforms };
  });
  const count = (t: SchoolEntry["tier"]) => entries.filter((e) => e.tier === t).length;
  return {
    nearM: NEAR_M,
    farM: FAR_M,
    mergeSameNameM: MERGE_SAME_NAME_M,
    note: GATE_NOTE,
    summary: {
      schools: entries.length,
      withStops: entries.length - count("none"),
      near: count("near"),
      far: count("far"),
      none: count("none"),
    },
    schools: entries,
  };
}

export function parseArgs(argv: string[]): { schools: string; input: string; out: string } {
  const get = (k: string) => {
    const i = argv.indexOf(k);
    return i >= 0 ? argv[i + 1] : undefined;
  };
  const schools = get("--schools");
  const input = get("--input");
  const out = get("--out");
  if (!schools || !input || !out) throw new Error("使い方: --schools <json> --input <dir> --out <file>");
  return { schools, input, out };
}

function main(): number {
  try {
    const a = parseArgs(process.argv.slice(2));
    if (!existsSync(a.schools) || !statSync(a.schools).isFile()) throw new Error("学校の JSON がありません");
    const res = buildSchoolStops(loadSchools(readFileSync(a.schools, "utf8")), loadStops(a.input));
    mkdirSync(dirname(a.out), { recursive: true });
    writeFileSync(a.out, JSON.stringify(res, null, 2) + "\n");
    const s = res.summary;
    console.log(`学校 ${s.schools}: 500m 以内 ${s.near}、800m まで ${s.far}、停留所なし ${s.none}（出力: ${a.out}）`);
    return 0;
  } catch (e) {
    console.error(e instanceof Error ? e.message : String(e));
    return 1;
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) process.exitCode = main();
