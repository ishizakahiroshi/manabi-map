// 学校ごとの到達圏（格子セル → 30/45/60 分の区分）を計算して書き出す。仕様は spec-reach.md / spec-reach-format.md。
//
// 方式: 学校を終点にした逆向き range RAPTOR（raptor/）。学校に着きうる時刻 T ごとに独立に回し、
//   停留所ごとの「最も遅い出発」L_T(s) から、停留所の周り 1,000m の格子セルの所要を出す（spec-reach 6 節）。
//   T ごとの独立計算なので、range の引き継ぎ（枝刈り）は使わない（結果は定義から変わらない）。
//
// 使い方（実データは commit しない。出力は git の外）:
//   node scripts/transit/build-reach.ts --input F:/data/manabi-map/transit/2026-12-01 \
//     --schools-file <県の学校一覧 JSON> --schools <id,id,...> [--prefecture gunma] [--out <dir>] [--run <名前>] [--compare]
//   node scripts/transit/build-reach.ts --input ... --schools-file ... --candidates     （学校ごとの近さの一覧だけ出す）
//
// 出力: <out>/reach/<学校 ID>.bin（reach-grid-1）、reach-index.json（reach-index-1）、run-manifest.json、
//   --compare のとき compare.json（従来の係数推計との差。配信物ではない）。
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";
import { haversine } from "../../web/src/lib/haversine.ts";
import { encodeReachGrid, type ReachCell } from "./reach-grid-encode.ts";
import {
  LAT_STEP_MICRO,
  LNG_STEP_MICRO,
  cellCenter,
  cellToId,
  decodeReachGrid,
  idToCell,
  type ReachClass,
} from "./reach-grid.ts";
import {
  NEG,
  WALK_SEC_PER_KM,
  buildTimetableFromFeeds,
  egressStops,
  latestDepartures,
  type FeedTables,
  type Timetable,
} from "./raptor/index.ts";
import { parseCsv, readZip } from "./validate-gtfs.ts";

// ---- 仕様の定数（spec-reach 2・4・5 節。run-manifest の params にそのまま書く） ----
export const ARRIVE_BY_SEC = 30600; // 8:30:00（等号を含む）
export const DEPART_WINDOW_SEC: [number, number] = [23400, 28800]; // 6:30〜8:00（両端を含む）
export const MAX_DURATION_SEC = 3600; // 60 分（等号を含む）
export const CLASSES_MIN: ReachClass[] = [30, 45, 60];
export const LIMITS_M = { access: 1000, transfer: 300, egress: 800, directWalk: 2000 };
export const MAX_ROUNDS = 4; // 乗り換え 3 回まで
export const SPEC_VERSION = "reach-spec-1";

const KM_PER_DEG = 111.195; // 6371 × π / 180（spec-reach 1 節）

export interface ReachParams {
  arriveBySec: number;
  windowStartSec: number;
  windowEndSec: number;
  maxDurationSec: number;
  accessM: number;
  egressM: number;
  directWalkM: number;
  maxRounds: number;
}

export const DEFAULT_PARAMS: ReachParams = {
  arriveBySec: ARRIVE_BY_SEC,
  windowStartSec: DEPART_WINDOW_SEC[0],
  windowEndSec: DEPART_WINDOW_SEC[1],
  maxDurationSec: MAX_DURATION_SEC,
  accessM: LIMITS_M.access,
  egressM: LIMITS_M.egress,
  directWalkM: LIMITS_M.directWalk,
  maxRounds: MAX_ROUNDS,
};

/** 所要（秒）→ 区分。秒どうしの比較で、等号を含む（spec-reach 5 節）。60 分超は null */
export function classOfSeconds(sec: number): ReachClass | null {
  if (sec <= 1800) return 30;
  if (sec <= 2700) return 45;
  if (sec <= 3600) return 60;
  return null;
}

/** 直線距離 km → 徒歩の秒（整数。最低 1 分は持たない。spec-reach 4 節） */
export function walkSec(km: number): number {
  return Math.round(km * WALK_SEC_PER_KM);
}

export interface LatLng {
  lat: number;
  lng: number;
}

/** 中心から半径 radiusM（直線、含む）以内の格子セルを (i, j) の昇順に列挙する */
export function cellsWithin(
  center: LatLng,
  radiusM: number,
): Array<{ i: number; j: number; km: number }> {
  const dLat = radiusM / 1000 / KM_PER_DEG;
  const dLng = radiusM / 1000 / (KM_PER_DEG * Math.cos((center.lat * Math.PI) / 180));
  const iMin = Math.floor(Math.round((center.lat - dLat) * 1e6) / LAT_STEP_MICRO) - 1;
  const iMax = Math.floor(Math.round((center.lat + dLat) * 1e6) / LAT_STEP_MICRO) + 1;
  const jMin = Math.floor(Math.round((center.lng - dLng) * 1e6) / LNG_STEP_MICRO) - 1;
  const jMax = Math.floor(Math.round((center.lng + dLng) * 1e6) / LNG_STEP_MICRO) + 1;
  const out: Array<{ i: number; j: number; km: number }> = [];
  for (let i = iMin; i <= iMax; i++) {
    for (let j = jMin; j <= jMax; j++) {
      const km = haversine(center, cellCenter(i, j));
      if (km * 1000 <= radiusM) out.push({ i, j, km });
    }
  }
  return out;
}

/** セルごとの最短所要と、その中身（実地確認シート・デバッグ用。配信物には入れない） */
export interface CellResult {
  sec: number;
  /** 乗る停留所の連番。公共交通を使わない直接の徒歩は -1 */
  via: number;
  /** 学校に着く時刻（秒）。直接の徒歩は 窓の始まり + sec */
  arrive: number;
  /** 家を出る時刻（秒） */
  depart: number;
  /** 家 → 乗る停留所の徒歩（秒） */
  accessWalk: number;
}

/** 学校に着きうる時刻の集合 A（spec-reach 6 節の 2）。昇順 */
export function arrivalTimes(
  tt: Timetable,
  egress: Map<number, number>,
  p: ReachParams = DEFAULT_PARAMS,
): number[] {
  const set = new Set<number>();
  for (const r of tt.routes) {
    const len = r.stops.length;
    for (let pos = 0; pos < len; pos++) {
      const e = egress.get(r.stops[pos]);
      if (e === undefined) continue;
      for (let t = 0; t < r.nTrips; t++) {
        const a = r.arr[t * len + pos] + e;
        if (a >= p.windowStartSec && a <= p.arriveBySec) set.add(a);
      }
    }
  }
  return [...set].sort((x, y) => x - y);
}

/** 1 校分のセルごとの最短所要（spec-reach 6 節）。キーは格子 ID */
export function computeSchoolReach(
  tt: Timetable,
  school: LatLng,
  p: ReachParams = DEFAULT_PARAMS,
): Map<number, CellResult> {
  const best = new Map<number, CellResult>();
  const offer = (id: number, r: CellResult) => {
    if (r.sec > p.maxDurationSec) return;
    const cur = best.get(id);
    if (cur === undefined || r.sec < cur.sec) best.set(id, r);
  };

  const egress = egressStops(tt, school, p.egressM);
  const accessCache = new Map<number, Array<{ id: number; w: number }>>();
  const accessCells = (s: number) => {
    let list = accessCache.get(s);
    if (list === undefined) {
      list = cellsWithin({ lat: tt.stopLat[s], lng: tt.stopLng[s] }, p.accessM).map((c) => ({
        id: cellToId(c.i, c.j),
        w: walkSec(c.km),
      }));
      accessCache.set(s, list);
    }
    return list;
  };

  for (const T of arrivalTimes(tt, egress, p)) {
    const L = latestDepartures(tt, egress, T, p.maxRounds);
    for (let s = 0; s < L.length; s++) {
      if (L[s] <= NEG) continue;
      // 徒歩 0 秒でも届かない（窓の前・60 分超）なら、どのセルからも届かない
      const dBest = Math.min(L[s], p.windowEndSec);
      if (dBest < p.windowStartSec || T - dBest > p.maxDurationSec) continue;
      for (const c of accessCells(s)) {
        const dRaw = L[s] - c.w;
        const d = Math.min(dRaw, p.windowEndSec); // 8:00 に切り詰める（spec-reach 3.1）
        if (d < p.windowStartSec) continue;
        offer(c.id, { sec: T - d, via: s, arrive: T, depart: d, accessWalk: c.w });
      }
    }
  }

  // 公共交通を使わない直接の徒歩（spec-reach 6 節の 5）
  for (const c of cellsWithin(school, p.directWalkM)) {
    const t = walkSec(c.km);
    if (p.windowStartSec + t > p.arriveBySec) continue;
    offer(cellToId(c.i, c.j), {
      sec: t,
      via: -1,
      arrive: p.windowStartSec + t,
      depart: p.windowStartSec,
      accessWalk: t,
    });
  }
  return best;
}

/** セルごとの結果 → 書き出し用のセル（60 分超は出ない）。(i, j) の昇順 */
export function toReachCells(results: Map<number, CellResult>): ReachCell[] {
  const cells: ReachCell[] = [];
  for (const [id, r] of results) {
    const cls = classOfSeconds(r.sec);
    if (cls === null) continue;
    const { i, j } = idToCell(id);
    cells.push({ i, j, cls });
  }
  cells.sort((a, b) => a.i - b.i || a.j - b.j);
  return cells;
}

// ---- 従来の係数推計との比較（web/src/lib/geo.ts の estimateTransitMinutes と同じ式） ----
/** geo.ts の estimateTransitMinutes: max(1, round(km × 2.5)) 分。geo.ts は Node から直接読めないので式を写す（テストで照合） */
export function legacyTransitMinutes(km: number): number {
  return Math.max(1, Math.round(km * 2.5));
}

function levelOf(min: number | null): number {
  if (min === null) return 4;
  if (min <= 30) return 1;
  if (min <= 45) return 2;
  if (min <= 60) return 3;
  return 4;
}

export interface CompareSample {
  /** slower: 旧は 30 分以内なのに新は 60 分（差 2 区分以上、バスで届く）／ unreached: 旧は 60 分以内なのに新は届かない（学校に近い順）／ boundary: 区分の境の ±2 分 */
  kind: "slower" | "unreached" | "boundary";
  lat: number;
  lng: number;
  km: number;
  legacyMin: number;
  newMin: number | null;
  cells: number;
  via: string | null;
  departHm: string | null;
  arriveHm: string | null;
  accessWalkMin: number | null;
}

const hm = (sec: number) =>
  `${String(Math.floor(sec / 3600)).padStart(2, "0")}:${String(Math.floor((sec % 3600) / 60)).padStart(2, "0")}`;

/** 学校の周り 30km の全セルで、従来推計と新しい区分を比べる。差の大きい所を 1km 角ごとにまとめて返す */
export function compareWithLegacy(
  tt: Timetable,
  school: LatLng,
  results: Map<number, CellResult>,
  top = 8,
) {
  const matrix: Record<string, number> = {}; // "旧>新" → セル数（区分: 30,45,60,none）
  const names = ["30", "45", "60", "none"];
  const groups = new Map<string, { kind: CompareSample["kind"]; members: Array<{ id: number; km: number; sec: number | null; legacy: number }> }>();
  const push = (kind: CompareSample["kind"], id: number, km: number, sec: number | null, legacy: number) => {
    const { i, j } = idToCell(id);
    const key = `${kind}:${Math.floor(i / 4)}:${Math.floor(j / 4)}`;
    const g = groups.get(key) ?? { kind, members: [] };
    g.members.push({ id, km, sec, legacy });
    groups.set(key, g);
  };
  for (const c of cellsWithin(school, 30000)) {
    const id = cellToId(c.i, c.j);
    const legacy = legacyTransitMinutes(c.km);
    const r = results.get(id);
    const cls = r === undefined ? null : classOfSeconds(r.sec);
    const sec = cls === null || r === undefined ? null : r.sec;
    const lo = levelOf(legacy);
    const ln = levelOf(sec === null ? null : sec / 60);
    const key = `${names[lo - 1]}>${names[ln - 1]}`;
    matrix[key] = (matrix[key] ?? 0) + 1;
    if (ln <= 3 && ln - lo >= 2) push("slower", id, c.km, sec, legacy);
    else if (ln === 4 && lo <= 3) push("unreached", id, c.km, sec, legacy);
    if (sec !== null && [1800, 2700, 3600].some((b) => Math.abs(sec - b) <= 120)) {
      push("boundary", id, c.km, sec, legacy);
    }
  }
  const samples: CompareSample[] = [];
  const nearest = (g: { members: Array<{ km: number }> }) => Math.min(...g.members.map((x) => x.km));
  for (const kind of ["slower", "unreached", "boundary"] as const) {
    const list = [...groups.values()]
      .filter((g) => g.kind === kind && (kind !== "unreached" || g.members.length >= 8))
      .sort((a, b) => (kind === "unreached" ? nearest(a) - nearest(b) : b.members.length - a.members.length));
    for (const g of list.slice(0, top)) {
      // 1km 角の中で、学校に最も近いセルを代表にする（再現しやすいよう決定的に選ぶ）
      const m = [...g.members].sort((a, b) => a.km - b.km || a.id - b.id)[0];
      const { i, j } = idToCell(m.id);
      const ctr = cellCenter(i, j);
      const r = results.get(m.id);
      samples.push({
        kind,
        lat: Number(ctr.lat.toFixed(6)),
        lng: Number(ctr.lng.toFixed(6)),
        km: Number(m.km.toFixed(2)),
        legacyMin: m.legacy,
        newMin: m.sec === null ? null : Number((m.sec / 60).toFixed(1)),
        cells: g.members.length,
        via: r === undefined || r.via < 0 ? (r === undefined ? null : "（歩きだけ）") : tt.stopName[r.via],
        departHm: r === undefined ? null : hm(r.depart),
        arriveHm: r === undefined ? null : hm(r.arrive),
        accessWalkMin: r === undefined ? null : Number((r.accessWalk / 60).toFixed(1)),
      });
    }
  }
  return { matrix, samples };
}

// ---- 入力（GTFS の zip・学校一覧） ----
export interface FeedMeta {
  id: string;
  file: string;
  sha256: string;
  attribution: string;
  license: string;
  url: string;
  validFrom: string | null;
  validTo: string | null;
}

function tablesOf(zip: Map<string, Buffer>): (name: string) => Array<Record<string, string>> | null {
  const cache = new Map<string, Array<Record<string, string>> | null>();
  return (name) => {
    if (!cache.has(name)) {
      const buf = zip.get(name);
      cache.set(name, buf === undefined ? null : parseCsv(buf.toString("utf8")));
    }
    return cache.get(name) ?? null;
  };
}

export function loadFeeds(inputDir: string): { feeds: FeedTables[]; metas: FeedMeta[]; date: string } {
  const manifest = JSON.parse(readFileSync(join(inputDir, "run-manifest.json"), "utf8")) as {
    representativeDate: { date: string };
  };
  const reportPath = join(inputDir, "validation-report.json");
  const report = existsSync(reportPath)
    ? (JSON.parse(readFileSync(reportPath, "utf8")) as { feeds: Array<{ id: string; validFrom: string; validTo: string }> })
    : { feeds: [] };
  const { feeds, metas } = feedsFromDir(inputDir, report.feeds);
  return { feeds, metas, date: manifest.representativeDate.date };
}

/** 取得物のフォルダ（run-manifest.json の entries の zip）を読む。有効期間は検証の結果（id ごと）から。フォルダには書かない */
export function feedsFromDir(
  inputDir: string,
  validity: Array<{ id: string; validFrom: string | null; validTo: string | null }>,
): { feeds: FeedTables[]; metas: FeedMeta[] } {
  const manifest = JSON.parse(readFileSync(join(inputDir, "run-manifest.json"), "utf8")) as {
    entries: Array<{ id: string; file: string; attribution: string; license: string; url: string }>;
  };
  const report = { feeds: validity };
  const feeds: FeedTables[] = [];
  const metas: FeedMeta[] = [];
  for (const e of [...manifest.entries].sort((a, b) => a.id.localeCompare(b.id))) {
    const buf = readFileSync(join(inputDir, e.file));
    const v = report.feeds.find((f) => f.id === e.id);
    metas.push({
      id: e.id,
      file: e.file,
      sha256: createHash("sha256").update(buf).digest("hex"),
      attribution: e.attribution,
      license: e.license,
      url: e.url,
      validFrom: v?.validFrom ?? null,
      validTo: v?.validTo ?? null,
    });
    feeds.push({ id: e.id, read: tablesOf(readZip(buf)) });
  }
  return { feeds, metas };
}

export interface SchoolInput {
  id: string;
  lat: number;
  lng: number;
  name: string;
  city: string;
}

export function loadSchools(file: string): { schools: SchoolInput[]; sha256: string } {
  return parseSchools(readFileSync(file));
}

/** 公開 API の県別 JSON（{schools:[{id,name,city,latitude,longitude}]}）の本文から。座標の無い学校は除く（数は skipped） */
export function parseSchools(raw: Buffer): { schools: SchoolInput[]; sha256: string; skipped: number } {
  const json = JSON.parse(raw.toString("utf8")) as {
    schools?: Array<{ id: string; name: string; city: string; latitude: number | null; longitude: number | null }>;
  };
  if (!Array.isArray(json.schools)) throw new Error("学校の一覧に schools の配列がありません");
  const schools = json.schools
    .filter(
      (s) =>
        typeof s.latitude === "number" && typeof s.longitude === "number" &&
        Number.isFinite(s.latitude) && Number.isFinite(s.longitude),
    )
    .map((s) => ({ id: s.id, lat: s.latitude as number, lng: s.longitude as number, name: s.name, city: s.city }))
    .sort((a, b) => a.id.localeCompare(b.id));
  return { schools, sha256: createHash("sha256").update(raw).digest("hex"), skipped: json.schools.length - schools.length };
}

// ---- 実行 ----
function arg(args: string[], name: string): string | undefined {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
}

export function engineVersion(): string {
  const dir = resolve(dirname(fileURLToPath(import.meta.url)), "raptor");
  const h = createHash("sha256");
  for (const f of readdirSync(dir).filter((x) => x.endsWith(".ts") && !x.endsWith(".test.ts")).sort()) {
    h.update(readFileSync(join(dir, f)));
  }
  return `raptor-src-${h.digest("hex").slice(0, 12)}`;
}

function main(args: string[]): void {
  const input = arg(args, "--input");
  const schoolsFile = arg(args, "--schools-file");
  if (!input || !schoolsFile) throw new Error("--input と --schools-file が要ります");
  const { feeds, metas, date } = loadFeeds(input);
  const { schools: all, sha256: schoolsSha } = loadSchools(schoolsFile);

  const t0 = performance.now();
  const tt = buildTimetableFromFeeds(feeds, arg(args, "--date") ?? date);
  const buildMs = Math.round(performance.now() - t0);

  if (args.includes("--candidates")) {
    for (const s of all) {
      const eg = egressStops(tt, s, LIMITS_M.egress);
      const feedsNear = new Set([...eg.keys()].map((k) => tt.stopIds[k].split(":")[0]));
      const A = arrivalTimes(tt, eg);
      console.log(JSON.stringify({ id: s.id, name: s.name, city: s.city, lat: s.lat, lng: s.lng, feeds: [...feedsNear], egress: eg.size, arrivals: A.length }));
    }
    return;
  }

  const wanted = (arg(args, "--schools") ?? "").split(",").filter((x) => x !== "");
  const schools = wanted.length > 0 ? wanted.map((id) => {
    const s = all.find((x) => x.id === id);
    if (!s) throw new Error(`学校 ${id} が一覧に無い`);
    return s;
  }) : all;
  const runName = arg(args, "--run") ?? new Date().toISOString().replace(/[:.]/g, "-");
  const out = resolve(arg(args, "--out") ?? join("F:/data/manabi-map/transit/out", runName));
  const reachDir = join(out, "reach");
  mkdirSync(reachDir, { recursive: true });
  const generation = Number(arg(args, "--generation") ?? (arg(args, "--date") ?? date));

  const entries: Array<Record<string, unknown>> = [];
  const stats: Array<Record<string, unknown>> = [];
  const compare: Record<string, unknown> = {};
  for (const s of schools) {
    const t1 = performance.now();
    const results = computeSchoolReach(tt, s);
    const cells = toReachCells(results);
    const bytes = encodeReachGrid(cells, generation);
    const ms = Math.round(performance.now() - t1);
    const gz = gzipSync(bytes).length;
    writeFileSync(join(reachDir, `${s.id}.bin`), bytes);
    const g = decodeReachGrid(bytes);
    const perClass = { 30: 0, 45: 0, 60: 0 };
    for (const c of cells) perClass[c.cls]++;
    entries.push({ id: s.id, file: `${s.id}.bin`, lat: s.lat, lng: s.lng, i0: g.i0, j0: g.j0, h: g.h, w: g.w, cells: cells.length, bytes: bytes.length, bytesGzip: gz });
    stats.push({ id: s.id, ms, cells: cells.length, perClass, bytes: bytes.length, bytesGzip: gz, h: g.h, w: g.w, maxRssMB: Math.round(process.resourceUsage().maxRSS / 1024) });
    console.log(`${s.id} ${ms}ms cells=${cells.length} (30:${perClass[30]} 45:${perClass[45]} 60:${perClass[60]}) bytes=${bytes.length} gzip=${gz} ${g.h}x${g.w}`);
    if (args.includes("--compare")) compare[s.id] = compareWithLegacy(tt, s, results);
  }

  const validFrom = metas.map((m) => m.validFrom).filter((x): x is string => x !== null).sort().pop() ?? null;
  const validTo = metas.map((m) => m.validTo).filter((x): x is string => x !== null).sort()[0] ?? null;
  const iso = (d: string | null) => (d === null ? null : `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}`);
  const repDate = arg(args, "--date") ?? date;
  const index = {
    format: "reach-index-1",
    specVersion: SPEC_VERSION,
    generation,
    dataVersion: iso(repDate),
    generatedAt: new Date().toISOString(),
    prefecture: arg(args, "--prefecture") ?? "gunma",
    modes: ["bus"],
    representativeDay: { date: iso(repDate) },
    validFrom: iso(validFrom),
    validTo: iso(validTo),
    sources: metas.map((m) => ({ id: m.id, attribution: m.attribution, license: m.license, url: m.url })),
    schools: entries,
  };
  writeFileSync(join(out, "reach-index.json"), JSON.stringify(index, null, 2));
  const manifest = {
    specVersion: SPEC_VERSION,
    engineVersion: engineVersion(),
    generatedAt: index.generatedAt,
    input: { feeds: metas.map((m) => ({ id: m.id, sha256: m.sha256, validFrom: iso(m.validFrom), validTo: iso(m.validTo) })), schoolsSha256: schoolsSha, modes: ["bus"] },
    representativeDay: { date: iso(repDate) },
    params: {
      grid: { latStepMicro: LAT_STEP_MICRO, lngStepMicro: LNG_STEP_MICRO, originLat: 0, originLng: 0 },
      arriveBySec: ARRIVE_BY_SEC,
      departWindowSec: DEPART_WINDOW_SEC,
      maxDurationSec: MAX_DURATION_SEC,
      classesMin: CLASSES_MIN,
      walkSecPerKm: WALK_SEC_PER_KM,
      limitsM: LIMITS_M,
      maxTransfers: MAX_ROUNDS - 1,
      transferMarginSec: 0,
      haversineRadiusKm: 6371,
    },
    timetable: { stops: tt.stopIds.length, routes: tt.routes.length, buildMs },
    output: { schools: entries.length, cells: entries.reduce((a, e) => a + (e.cells as number), 0), bytesGzip: entries.reduce((a, e) => a + (e.bytesGzip as number), 0) },
    perSchool: stats,
    maxRssMB: Math.round(process.resourceUsage().maxRSS / 1024),
  };
  writeFileSync(join(out, "run-manifest.json"), JSON.stringify(manifest, null, 2));
  if (args.includes("--compare")) writeFileSync(join(out, "compare.json"), JSON.stringify(compare, null, 2));
  console.log(`時刻表 ${tt.stopIds.length} 停留所・${tt.routes.length} 路線（読み込み ${buildMs}ms）。出力: ${out}。最大 RSS ${manifest.maxRssMB}MB`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    main(process.argv.slice(2));
  } catch (e) {
    console.error(e instanceof Error ? e.message : String(e));
    process.exit(1);
  }
}
