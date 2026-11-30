// 朝の便数と帰りの最終便を計算する（T03-02）。
// 使い方: node scripts/transit/build-stop-frequency.ts --stops <school-stops.json> --input <時刻表の置き場> --date <YYYYMMDD> [--manifest <run-manifest.json>] [--out <出力先.json>]
//   --stops: build-school-stops.ts の出力（学校ID→乗り場→停留所ID）。
//   --input: *.zip の入ったフォルダ、または展開済みの GTFS（stops.txt があるフォルダ）。
//   --date: 代表日（T01-04 で決めた日。実データは 20261201）。
//   --manifest: 出典表記（attribution）を持つ run-manifest.json。省略時は --input の中を探す。
//   --out: 既定は git の外（F:/data/manabi-map/transit/out/<date>/stop-frequency.json）。公開物にはしない。
// 数え方:
//   朝 = 乗り場のどれかの停留所に「着く」便（その便の最初の停車は着くとは数えない）。時間帯は
//        6時前(before6)・6時台(h6)・7時台(h7)・8:00〜8:30(h8。8:30 ちょうどを含む)。by0830 はその合計。
//   帰り = 乗り場を 15:00 以降に「出る」便（その便の最後の停車は出るとは数えない）の最終時刻を、方面別に。
//        方面 = trip_headsign（空なら便の終点の停留所名）。時刻は GTFS のまま（24 時を超えれば 25:10 のように書く）。
//   便は trip_id ごとに 1 回だけ数える（同じ乗り場の複数ポールや環状で重ねない）。
//   その日に 1 本も便が止まらない乗り場・学校は出力しない（「0本」を誤って見せないため）。
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { parseCsv, parseTime, readZip } from "./validate-gtfs.ts";
import type { Output as SchoolStopsOutput } from "./build-school-stops.ts";

export const MORNING_END = 8 * 3600 + 30 * 60; // 8:30（含む）
export const RETURN_FROM = 15 * 3600; // 15:00（含む）
export const BANDS = ["before6", "h6", "h7", "h8"] as const;
export type Band = (typeof BANDS)[number];
export const SCOPE_NOTE =
  "代表日 1 日のダイヤから数えた値。デマンド交通・スクールバスなど、時刻表データにない便は含まない。祝日・長期休みのダイヤとは違いうる。";

export type Feeds = Map<string, Map<string, Buffer>>;

export interface Source {
  feed: string;
  feedVersion: string | null;
  attribution: string | null;
}
export interface PlatformFreq {
  name: string;
  feed: string;
  distanceM: number;
  arrivals: Record<Band, number> & { by0830: number };
  lastDeparture: Record<string, string>;
}
export interface FreqOutput {
  version: 1;
  date: string;
  note: string;
  sources: Source[];
  summary: { schools: number; withData: number; omitted: number };
  schools: Record<string, { platforms: PlatformFreq[] }>;
}

function text(files: Map<string, Buffer>, name: string): string | null {
  const b = files.get(name);
  return b ? b.toString("utf8") : null;
}

export function loadFeeds(input: string): Feeds {
  const feeds: Feeds = new Map();
  if (existsSync(join(input, "stops.txt"))) {
    const files = new Map<string, Buffer>();
    for (const f of readdirSync(input)) if (f.endsWith(".txt")) files.set(f, readFileSync(join(input, f)));
    feeds.set(basename(input), files);
    return feeds;
  }
  const zips = readdirSync(input).filter((f) => f.endsWith(".zip")).sort();
  if (zips.length === 0) throw new Error("時刻表の zip が見つかりません");
  for (const z of zips) feeds.set(z.replace(/\.zip$/, ""), readZip(readFileSync(join(input, z))));
  return feeds;
}

const DOW = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];

/** 代表日（YYYYMMDD）に運行する service_id（calendar.txt + calendar_dates.txt） */
export function activeServiceIds(files: Map<string, Buffer>, date: string): Set<string> {
  const dow = DOW[new Date(Date.UTC(+date.slice(0, 4), +date.slice(4, 6) - 1, +date.slice(6, 8))).getUTCDay()];
  const active = new Set<string>();
  const cal = text(files, "calendar.txt");
  if (cal) {
    for (const r of parseCsv(cal)) {
      if (r[dow] === "1" && r.start_date <= date && date <= r.end_date) active.add(r.service_id);
    }
  }
  const dates = text(files, "calendar_dates.txt");
  if (dates) {
    for (const r of parseCsv(dates)) {
      if (r.date !== date) continue;
      if (r.exception_type === "1") active.add(r.service_id);
      if (r.exception_type === "2") active.delete(r.service_id);
    }
  }
  return active;
}

export function bandOf(sec: number): Band | null {
  if (sec > MORNING_END) return null;
  if (sec < 6 * 3600) return "before6";
  if (sec < 7 * 3600) return "h6";
  if (sec < 8 * 3600) return "h7";
  return "h8";
}

export function fmtHm(sec: number): string {
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

interface Stat {
  arrTrips: Map<string, number>; // trip_id → 着く時刻（朝の判定用。最初の便の時刻で足りる）
  lastDep: Map<string, number>; // 方面 → 最終の出発（秒）
  seen: boolean; // その日に便が止まった
}

/** 1 つの feed から、乗り場（停留所 ID の組）ごとの集計を作る */
export function statsForFeed(
  files: Map<string, Buffer>,
  date: string,
  platforms: Map<string, string[]>, // 乗り場キー → stopIds
): Map<string, Stat> {
  const out = new Map<string, Stat>();
  for (const k of platforms.keys()) out.set(k, { arrTrips: new Map(), lastDep: new Map(), seen: false });
  const tripsTxt = text(files, "trips.txt");
  const timesTxt = text(files, "stop_times.txt");
  if (!tripsTxt || !timesTxt) return out;

  const services = activeServiceIds(files, date);
  const stopToPlat = new Map<string, string[]>();
  for (const [k, ids] of platforms) for (const id of ids) stopToPlat.set(id, [...(stopToPlat.get(id) ?? []), k]);

  const trips = new Map<string, { headsign: string }>();
  for (const r of parseCsv(tripsTxt)) {
    if (services.has(r.service_id)) trips.set(r.trip_id, { headsign: r.trip_headsign ?? "" });
  }
  const rows = parseCsv(timesTxt).filter((r) => trips.has(r.trip_id));

  // 便ごとの最初と最後の stop_sequence、終点の停留所 ID
  const first = new Map<string, number>();
  const last = new Map<string, { seq: number; stop: string }>();
  for (const r of rows) {
    const seq = Number(r.stop_sequence);
    const f0 = first.get(r.trip_id);
    if (f0 === undefined || seq < f0) first.set(r.trip_id, seq);
    const l = last.get(r.trip_id);
    if (!l || seq > l.seq) last.set(r.trip_id, { seq, stop: r.stop_id });
  }
  const stopNames = new Map(parseCsv(text(files, "stops.txt") ?? "stop_id,stop_name\n").map((r) => [r.stop_id, r.stop_name]));

  for (const r of rows) {
    const keys = stopToPlat.get(r.stop_id);
    if (!keys) continue;
    const seq = Number(r.stop_sequence);
    const trip = trips.get(r.trip_id)!;
    const arr = parseTime(r.arrival_time ?? "") ?? parseTime(r.departure_time ?? "");
    const dep = parseTime(r.departure_time ?? "") ?? arr;
    for (const k of keys) {
      const st = out.get(k)!;
      st.seen = true;
      if (seq > (first.get(r.trip_id) as number) && arr !== null && arr <= MORNING_END) {
        const prev = st.arrTrips.get(r.trip_id);
        if (prev === undefined || arr < prev) st.arrTrips.set(r.trip_id, arr);
      }
      const l = last.get(r.trip_id)!;
      if (seq < l.seq && dep !== null && dep >= RETURN_FROM) {
        const dir = trip.headsign || (stopNames.get(l.stop) ?? "");
        if (dir === "") continue; // 方面が決められない便は出さない
        const prev = st.lastDep.get(dir);
        if (prev === undefined || dep > prev) st.lastDep.set(dir, dep);
      }
    }
  }
  return out;
}

export function buildStopFrequency(
  schoolStops: Pick<SchoolStopsOutput, "schools">,
  feeds: Feeds,
  date: string,
  attributions: Record<string, string> = {},
): FreqOutput {
  // feed ごとに必要な乗り場をまとめる
  const need = new Map<string, Map<string, string[]>>();
  for (const s of schoolStops.schools) {
    for (const p of s.platforms) {
      if (!feeds.has(p.feed)) continue;
      const m = need.get(p.feed) ?? new Map<string, string[]>();
      m.set(p.stopIds.join("|"), p.stopIds);
      need.set(p.feed, m);
    }
  }
  const stats = new Map<string, Map<string, Stat>>();
  for (const [feed, plats] of need) stats.set(feed, statsForFeed(feeds.get(feed)!, date, plats));

  const schools: FreqOutput["schools"] = {};
  const usedFeeds = new Set<string>();
  for (const s of schoolStops.schools) {
    const platforms: PlatformFreq[] = [];
    for (const p of s.platforms) {
      const st = stats.get(p.feed)?.get(p.stopIds.join("|"));
      if (!st || !st.seen) continue; // その日に便が無い乗り場は出さない
      const arrivals = { before6: 0, h6: 0, h7: 0, h8: 0, by0830: 0 };
      for (const t of st.arrTrips.values()) {
        const b = bandOf(t);
        if (b) {
          arrivals[b]++;
          arrivals.by0830++;
        }
      }
      const lastDeparture: Record<string, string> = {};
      for (const dir of [...st.lastDep.keys()].sort()) lastDeparture[dir] = fmtHm(st.lastDep.get(dir) as number);
      platforms.push({ name: p.name, feed: p.feed, distanceM: p.distanceM, arrivals, lastDeparture });
      usedFeeds.add(p.feed);
    }
    if (platforms.length > 0) schools[s.id] = { platforms };
  }

  const sources: Source[] = [...usedFeeds].sort().map((feed) => {
    const info = text(feeds.get(feed)!, "feed_info.txt");
    const ver = info ? parseCsv(info)[0]?.feed_version : undefined;
    return { feed, feedVersion: ver || null, attribution: attributions[feed] ?? null };
  });
  const total = schoolStops.schools.length;
  const withData = Object.keys(schools).length;
  return {
    version: 1,
    date,
    note: SCOPE_NOTE,
    sources,
    summary: { schools: total, withData, omitted: total - withData },
    schools,
  };
}

export function loadAttributions(path: string): Record<string, string> {
  const m = JSON.parse(readFileSync(path, "utf8")) as { entries?: { id: string; attribution?: string }[] };
  const out: Record<string, string> = {};
  for (const e of m.entries ?? []) if (e.attribution) out[e.id] = e.attribution;
  return out;
}

export interface Args {
  stops: string;
  input: string;
  date: string;
  manifest: string | undefined;
  out: string;
}
export function parseArgs(argv: string[]): Args {
  const get = (k: string) => {
    const i = argv.indexOf(k);
    return i >= 0 ? argv[i + 1] : undefined;
  };
  const stops = get("--stops");
  const input = get("--input");
  const date = get("--date");
  if (!stops || !input || !date) {
    throw new Error("使い方: --stops <school-stops.json> --input <dir> --date <YYYYMMDD> [--manifest <json>] [--out <file>]");
  }
  if (!/^\d{8}$/.test(date)) throw new Error("--date は YYYYMMDD で指定します");
  const run = `${date.slice(0, 4)}-${date.slice(4, 6)}-${date.slice(6, 8)}`;
  return {
    stops,
    input,
    date,
    manifest: get("--manifest"),
    out: get("--out") ?? `F:/data/manabi-map/transit/out/${run}/stop-frequency.json`,
  };
}

function main(): number {
  try {
    const a = parseArgs(process.argv.slice(2));
    if (!existsSync(a.stops) || !statSync(a.stops).isFile()) throw new Error("学校と停留所の対応表がありません");
    const manifest = a.manifest ?? join(a.input, "run-manifest.json");
    const attributions = existsSync(manifest) ? loadAttributions(manifest) : {};
    if (!existsSync(manifest)) console.error("注意: run-manifest.json が無いため、出典表記が空です（公開前に必須）");
    const res = buildStopFrequency(
      JSON.parse(readFileSync(a.stops, "utf8")) as SchoolStopsOutput,
      loadFeeds(a.input),
      a.date,
      attributions,
    );
    mkdirSync(dirname(a.out), { recursive: true });
    writeFileSync(a.out, JSON.stringify(res) + "\n");
    const s = res.summary;
    console.log(`学校 ${s.schools}: 便数あり ${s.withData}、出さない ${s.omitted}（出力: ${a.out}）`);
    return 0;
  } catch (e) {
    console.error(e instanceof Error ? e.message : String(e));
    return 1;
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) process.exitCode = main();
