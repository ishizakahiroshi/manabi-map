// 到達圏の品質検査（T05-03）。バッチ（run-batch.ts）が書いた 1 校ごとの .bin と reach-index.json を読み、
// 公開してはいけない学校（明らかな誤り）を機械で見つけて、従来の推計に戻す対象として JSON に書く。
// 外部へ通信しない。出力フォルダには qa-result.json だけを書く（.bin・索引は変えない）。
//
// 使い方:
//   node scripts/transit/qa-reach.ts --out <バッチの出力> [--schools-file <県の学校 JSON>] [--input <GTFS の取得フォルダ>] [--result <書き出し先>] [--strict]
//   --out           reach-index.json と reach/<学校 ID>.bin のあるフォルダ
//   --schools-file  既定は <out>/work/schools.json
//   --input         あれば時刻表の停留所を読み、「停留所から離れた飛び地」を検査する。無ければその検査は「未実施」と書く
//   --strict        不合格の学校が 1 校でもあれば終了コード 2
//
// 検査（落ちたら公開対象から外す＝fail）と注意（外さない＝warn）は QA_THRESHOLDS と下の関数のコメントが正本。
// 道路・川・海岸のデータは持たない（OSM は取らない方針）ため、川越え・離島は「停留所から離れた塊」「60 km 超」で近似する。

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { haversine } from "../../web/src/lib/haversine.ts";
import { cellsWithin, legacyTransitMinutes, loadFeeds, parseSchools, type SchoolInput } from "./build-reach.ts";
import {
  cellCenter,
  cellToId,
  decodeReachGrid,
  latLngToCell,
  reachClassAt,
  type ReachGrid,
} from "./reach-grid.ts";
import { buildTimetableFromFeeds } from "./raptor/timetable.ts";

export const QA_FORMAT = "reach-qa-1";

export const QA_THRESHOLDS = {
  /** 飛び地の塊のどれかのセルがこの距離（m）以内に停留所が無ければ fail。到達圏の降り歩き 800m + セルの半対角（約 190m）+ 余裕 */
  enclaveStopWithinM: 1000,
  /** この数以下のセルの飛び地は warn（停留所の近くなら時間切れの端の可能性が高く、fail にはしない） */
  tinyEnclaveCells: 2,
  /** 学校の中心からこの距離（km）を超えるセルがあれば fail（60 分 × 時速 60km。路線バス・歩きでは出ない） */
  maxReachKm: 60,
  /** 従来推計との比較範囲（学校の周り km。T04-04 と同じ） */
  legacyRadiusKm: 30,
  /** 乖離が大きい: 新しい 60 分以内のセル数が、従来推計の 60 分以内のセル数のこの割合より小さい */
  deviationRatio: 0.1,
  /** 「近くに停留所がある」の距離（m）。T03-01 の far と同じ 800m */
  nearStopM: 800,
  /** 歩きだけの到達圏の半径（m）。これ以内のセルしか無ければ「バスの到達圏なし」 */
  walkOnlyKm: 2.0,
} as const;

// ---------------------------------------------------------------- 包含

export interface WithinSets {
  /** 30 分以内のセルの ID の集合 */
  m30: ReadonlySet<number>;
  /** 45 分以内 */
  m45: ReadonlySet<number>;
  /** 60 分以内 */
  m60: ReadonlySet<number>;
}

/** 読み込んだ格子から「X 分以内」の 3 つの集合を作る（区分コード 1,2,3 = 30,45,60 の最小の区分） */
export function withinSets(grid: ReachGrid): WithinSets {
  const m30 = new Set<number>();
  const m45 = new Set<number>();
  const m60 = new Set<number>();
  for (let di = 0; di < grid.h; di++) {
    for (let dj = 0; dj < grid.w; dj++) {
      const code = grid.codes[di * grid.w + dj];
      if (code === 0) continue;
      const id = cellToId(grid.i0 + di, grid.j0 + dj);
      if (code <= 1) m30.add(id);
      if (code <= 2) m45.add(id);
      if (code <= 3) m60.add(id);
    }
  }
  return { m30, m45, m60 };
}

export interface InclusionViolation {
  /** "30⊄45" か "45⊄60" */
  rule: string;
  count: number;
  /** 破れているセルの ID（最大 3 件） */
  sample: number[];
}

/** 30 分 ⊂ 45 分 ⊂ 60 分。破れがあれば列挙する（無ければ空） */
export function checkInclusion(sets: WithinSets): InclusionViolation[] {
  const out: InclusionViolation[] = [];
  const pairs: Array<[string, ReadonlySet<number>, ReadonlySet<number>]> = [
    ["30⊄45", sets.m30, sets.m45],
    ["45⊄60", sets.m45, sets.m60],
  ];
  for (const [rule, a, b] of pairs) {
    const miss: number[] = [];
    for (const id of a) if (!b.has(id)) miss.push(id);
    if (miss.length > 0) out.push({ rule, count: miss.length, sample: miss.slice(0, 3) });
  }
  return out;
}

// ---------------------------------------------------------------- 飛び地

export interface Component {
  /** セルの ID */
  ids: number[];
  hasSchoolCell: boolean;
}

/** 区分のあるセル（0 以外）の連結成分（8 近傍）。学校のセルを含む塊に印を付ける */
export function connectedComponents(grid: ReachGrid, schoolCell: { i: number; j: number } | null): Component[] {
  const { h, w, codes } = grid;
  const seen = new Uint8Array(h * w);
  const comps: Component[] = [];
  const sIdx = schoolCell === null ? -1 : (schoolCell.i - grid.i0) * w + (schoolCell.j - grid.j0);
  const schoolInside =
    schoolCell !== null && schoolCell.i >= grid.i0 && schoolCell.j >= grid.j0 &&
    schoolCell.i - grid.i0 < h && schoolCell.j - grid.j0 < w;
  for (let start = 0; start < h * w; start++) {
    if (codes[start] === 0 || seen[start]) continue;
    const ids: number[] = [];
    let hasSchool = false;
    const stack = [start];
    seen[start] = 1;
    while (stack.length > 0) {
      const p = stack.pop() as number;
      const di = Math.floor(p / w);
      const dj = p % w;
      ids.push(cellToId(grid.i0 + di, grid.j0 + dj));
      if (schoolInside && p === sIdx) hasSchool = true;
      for (let a = -1; a <= 1; a++) {
        for (let b = -1; b <= 1; b++) {
          if (a === 0 && b === 0) continue;
          const ni = di + a;
          const nj = dj + b;
          if (ni < 0 || nj < 0 || ni >= h || nj >= w) continue;
          const q = ni * w + nj;
          if (codes[q] === 0 || seen[q]) continue;
          seen[q] = 1;
          stack.push(q);
        }
      }
    }
    comps.push({ ids, hasSchoolCell: hasSchool });
  }
  return comps;
}

const cellOfId = (id: number) => ({ i: Math.floor(id / 65536), j: id % 65536 });

// ---------------------------------------------------------------- 1 校分

export interface StopPoint {
  lat: number;
  lng: number;
}

export interface QaReason {
  code: string;
  message: string;
}

export interface SchoolQaInput {
  id: string;
  name: string;
  lat: number;
  lng: number;
  /** .bin のバイト列。無ければ null */
  bytes: Uint8Array | null;
  /** 索引の学校の行（無ければ null） */
  indexEntry: { lat: number; lng: number; i0: number; j0: number; h: number; w: number; cells: number } | null;
  /** 索引の generation */
  generation: number;
  /** 時刻表の停留所。null なら飛び地の検査を行わない（未実施） */
  stops: StopPoint[] | null;
}

export interface DeviationInfo {
  /** データ範囲の外（近くに停留所が無い）か中か。停留所が渡されていなければ "unknown" */
  range: "inside-data-range" | "outside-data-range" | "unknown";
  nearestStopM: number | null;
  legacyCells60: number;
  newCells60: number;
  /** newCells60 / legacyCells60（従来が 0 なら null） */
  ratio: number | null;
  /** 従来推計が 60 分以内（km ≤ 約 24）とするセルのうち、新しい計算では届かないセル数 */
  unreachedOfLegacy: number;
  /** 新しい区分が従来より 2 区分以上速いセル数（計算の誤りの疑い） */
  fasterThanLegacyCells: number;
  maxReachKm: number;
  /** 乖離が大きい（ratio が閾値未満） */
  large: boolean;
  /** 計算の誤りの疑いの理由（空なら「データの範囲の外・範囲の狭さで説明できる乖離」） */
  suspects: string[];
}

export interface SchoolQa {
  id: string;
  name: string;
  verdict: "pass" | "fail";
  /** 配る索引に残してよいか。fail なら false（従来の推計に戻す） */
  publish: boolean;
  /** fail のとき "legacy"（画面は従来の推計を使う）。pass なら null */
  fallback: "legacy" | null;
  reasons: QaReason[];
  warnings: QaReason[];
  metrics: {
    cells: number;
    cells30: number;
    cells45: number;
    cells60: number;
    components: number;
    enclaves: number;
    tinyEnclaves: number;
  } | null;
  deviation: DeviationInfo | null;
}

function levelOfMin(min: number): number {
  if (min <= 30) return 1;
  if (min <= 45) return 2;
  if (min <= 60) return 3;
  return 4;
}

/** 1 校分の検査。fail の理由は reasons、注意は warnings、従来推計との比較は deviation */
export function qaSchool(inp: SchoolQaInput): SchoolQa {
  const reasons: QaReason[] = [];
  const warnings: QaReason[] = [];
  const result = (grid: ReachGrid | null, metrics: SchoolQa["metrics"], deviation: DeviationInfo | null): SchoolQa => {
    const fail = reasons.length > 0;
    return {
      id: inp.id,
      name: inp.name,
      verdict: fail ? "fail" : "pass",
      publish: !fail,
      fallback: fail ? "legacy" : null,
      reasons,
      warnings,
      metrics: grid === null ? null : metrics,
      deviation,
    };
  };

  // 1. 読めるか・索引と合うか
  if (inp.indexEntry === null) {
    reasons.push({ code: "NOT_IN_INDEX", message: "reach-index.json にこの学校が無い" });
    return result(null, null, null);
  }
  if (inp.bytes === null) {
    reasons.push({ code: "BIN_MISSING", message: "学校の .bin が無い" });
    return result(null, null, null);
  }
  let grid: ReachGrid;
  try {
    grid = decodeReachGrid(inp.bytes);
  } catch (e) {
    reasons.push({ code: "DECODE_FAILED", message: `.bin を読めない（${(e as Error).message}）` });
    return result(null, null, null);
  }
  const e = inp.indexEntry;
  if (grid.generation !== inp.generation) {
    reasons.push({ code: "GENERATION_MISMATCH", message: `世代番号が索引と違う（.bin ${grid.generation} / 索引 ${inp.generation}）` });
  }
  if (grid.i0 !== e.i0 || grid.j0 !== e.j0 || grid.h !== e.h || grid.w !== e.w) {
    reasons.push({ code: "INDEX_BBOX_MISMATCH", message: "外接の長方形が索引の行と違う" });
  }
  if (Math.abs(e.lat - inp.lat) > 1e-5 || Math.abs(e.lng - inp.lng) > 1e-5) {
    reasons.push({ code: "INDEX_COORD_MISMATCH", message: "索引の学校の座標が学校データと違う" });
  }

  const sets = withinSets(grid);
  const cells = sets.m60.size;
  if (cells !== e.cells) {
    reasons.push({ code: "INDEX_CELLS_MISMATCH", message: `セル数が索引と違う（.bin ${cells} / 索引 ${e.cells}）` });
  }
  if (cells === 0) {
    reasons.push({ code: "EMPTY", message: "到達圏のセルが 1 つも無い（歩きの円さえ無い）" });
  }

  // 2. 30 ⊂ 45 ⊂ 60
  for (const v of checkInclusion(sets)) {
    reasons.push({ code: "INCLUSION_BROKEN", message: `包含の破れ ${v.rule}: ${v.count} セル` });
  }

  // 3. 学校のセル自身が最小の区分（30）
  const schoolCell = latLngToCell(inp.lat, inp.lng);
  if (schoolCell === null) {
    reasons.push({ code: "SCHOOL_OUT_OF_GRID", message: "学校の座標が格子の範囲外" });
  } else {
    const cls = reachClassAt(grid, schoolCell.i, schoolCell.j);
    if (cls !== 30) {
      reasons.push({ code: "SCHOOL_CELL_NOT_MIN", message: `学校のセルの区分が ${cls === null ? "無し" : String(cls)}（30 であるべき）` });
    }
  }

  // 4. 遠すぎるセル
  const school = { lat: inp.lat, lng: inp.lng };
  let maxKm = 0;
  for (const id of sets.m60) {
    const { i, j } = cellOfId(id);
    const km = haversine(school, cellCenter(i, j));
    if (km > maxKm) maxKm = km;
  }
  if (maxKm > QA_THRESHOLDS.maxReachKm) {
    reasons.push({ code: "TOO_FAR", message: `学校から ${maxKm.toFixed(1)} km のセルがある（上限 ${QA_THRESHOLDS.maxReachKm} km）` });
  }

  // 5. 飛び地（学校のセルとつながらない塊）。停留所が渡されたときだけ「停留所から離れた塊」を fail にする
  const comps = connectedComponents(grid, schoolCell);
  const others = comps.filter((c) => !c.hasSchoolCell);
  let enclaves = 0;
  let tiny = 0;
  for (const c of others) {
    enclaves++;
    if (inp.stops !== null) {
      let near = false;
      outer: for (const id of c.ids) {
        const { i, j } = cellOfId(id);
        const ctr = cellCenter(i, j);
        for (const s of inp.stops) {
          if (haversine(ctr, s) * 1000 <= QA_THRESHOLDS.enclaveStopWithinM) {
            near = true;
            break outer;
          }
        }
      }
      if (!near) {
        const { i, j } = cellOfId(c.ids[0]);
        const ctr = cellCenter(i, j);
        reasons.push({
          code: "ENCLAVE_NO_STOP",
          message: `停留所から ${QA_THRESHOLDS.enclaveStopWithinM}m 以内に無い飛び地（${c.ids.length} セル、例 ${ctr.lat.toFixed(4)},${ctr.lng.toFixed(4)}）`,
        });
        continue;
      }
    }
    if (c.ids.length <= QA_THRESHOLDS.tinyEnclaveCells) tiny++;
  }
  if (tiny > 0) {
    warnings.push({ code: "TINY_ENCLAVE", message: `${QA_THRESHOLDS.tinyEnclaveCells} セル以下の飛び地が ${tiny} 個（停留所の近く。60 分の端の可能性）` });
  }
  if (inp.stops === null) {
    warnings.push({ code: "ENCLAVE_CHECK_SKIPPED", message: "停留所を渡していないので、停留所から離れた飛び地の検査を行っていない" });
  }

  // 6. 従来の推計との乖離（fail にはしない。一覧と理由の分類のため）
  const deviation = deviationOf(sets, school, inp.stops, maxKm);
  if (deviation.suspects.length > 0) {
    warnings.push({ code: "LEGACY_SUSPECT", message: `従来推計との乖離に計算の誤りの疑い: ${deviation.suspects.join("、")}` });
  }

  return result(
    grid,
    {
      cells,
      cells30: sets.m30.size,
      cells45: sets.m45.size,
      cells60: sets.m60.size,
      components: comps.length,
      enclaves,
      tinyEnclaves: tiny,
    },
    deviation,
  );
}

/** 従来の推計（estimateTransitMinutes: 直線距離 × 2.5 分/km。T04-04 と同じ）との比較。学校の周り 30km の全セル */
export function deviationOf(
  sets: WithinSets,
  school: StopPoint,
  stops: StopPoint[] | null,
  maxKm: number,
): DeviationInfo {
  let legacy60 = 0;
  let new60 = 0;
  let unreached = 0;
  let faster = 0;
  for (const c of cellsWithin(school, QA_THRESHOLDS.legacyRadiusKm * 1000)) {
    const lo = levelOfMin(legacyTransitMinutes(c.km));
    const id = cellToId(c.i, c.j);
    const ln = sets.m30.has(id) ? 1 : sets.m45.has(id) ? 2 : sets.m60.has(id) ? 3 : 4;
    if (lo <= 3) legacy60++;
    if (ln <= 3) new60++;
    if (lo <= 3 && ln === 4) unreached++;
    if (ln <= 3 && lo - ln >= 2) faster++;
  }
  let nearest: number | null = null;
  if (stops !== null) {
    nearest = Infinity;
    for (const s of stops) {
      if (!Number.isFinite(s.lat) || !Number.isFinite(s.lng)) continue;
      const m = haversine(school, s) * 1000;
      if (m < nearest) nearest = m;
    }
    if (!Number.isFinite(nearest)) nearest = null;
  }
  const range: DeviationInfo["range"] =
    nearest === null ? "unknown" : nearest > QA_THRESHOLDS.nearStopM ? "outside-data-range" : "inside-data-range";
  const ratio = legacy60 === 0 ? null : new60 / legacy60;
  const suspects: string[] = [];
  if (faster > 0) suspects.push(`従来より 2 区分以上速いセルが ${faster} 個`);
  if (ratio !== null && ratio > 1) suspects.push("新しい 60 分以内のセル数が従来推計より多い");
  if (range === "inside-data-range" && maxKm <= QA_THRESHOLDS.walkOnlyKm) {
    suspects.push("近くに停留所があるのにバスの到達圏が無い（歩きの円だけ）");
  }
  return {
    range,
    nearestStopM: nearest === null ? null : Math.round(nearest),
    legacyCells60: legacy60,
    newCells60: new60,
    ratio: ratio === null ? null : Number(ratio.toFixed(4)),
    unreachedOfLegacy: unreached,
    fasterThanLegacyCells: faster,
    maxReachKm: Number(maxKm.toFixed(2)),
    large: ratio !== null && ratio < QA_THRESHOLDS.deviationRatio,
    suspects,
  };
}

// ---------------------------------------------------------------- 県全体

export interface QaResult {
  format: typeof QA_FORMAT;
  generation: number;
  prefecture: string;
  generatedAt: string;
  thresholds: typeof QA_THRESHOLDS;
  enclaveCheck: "done" | "skipped";
  summary: { schools: number; pass: number; fail: number; reasonCounts: Record<string, number>; suspects: number };
  /** 配る索引から外す学校の ID（昇順）。T05-04 はこれを reach-index.json の schools と配布する .bin から除く */
  excludeIds: string[];
  schools: SchoolQa[];
}

export interface QaRunInput {
  outDir: string;
  schools: SchoolInput[];
  stops: StopPoint[] | null;
  generatedAt?: string;
}

export function qaRun(inp: QaRunInput): QaResult {
  const indexPath = join(inp.outDir, "reach-index.json");
  const index = JSON.parse(readFileSync(indexPath, "utf8")) as {
    generation: number;
    prefecture: string;
    schools: Array<{ id: string; file: string; lat: number; lng: number; i0: number; j0: number; h: number; w: number; cells: number }>;
  };
  const byId = new Map(index.schools.map((s) => [s.id, s]));
  const results: SchoolQa[] = [];
  for (const s of [...inp.schools].sort((a, b) => a.id.localeCompare(b.id))) {
    const entry = byId.get(s.id) ?? null;
    let bytes: Uint8Array | null = null;
    if (entry !== null) {
      const p = join(inp.outDir, "reach", entry.file);
      if (existsSync(p)) bytes = new Uint8Array(readFileSync(p));
    }
    results.push(
      qaSchool({
        id: s.id,
        name: s.name,
        lat: s.lat,
        lng: s.lng,
        bytes,
        indexEntry: entry,
        generation: index.generation,
        stops: inp.stops,
      }),
    );
  }
  // 索引にあって学校データに無い学校（座標なしで外した等）は、公開対象から外す
  const known = new Set(inp.schools.map((s) => s.id));
  for (const e of index.schools) {
    if (known.has(e.id)) continue;
    results.push({
      id: e.id,
      name: "",
      verdict: "fail",
      publish: false,
      fallback: "legacy",
      reasons: [{ code: "NOT_IN_SCHOOLS", message: "索引にあるが学校データに無い" }],
      warnings: [],
      metrics: null,
      deviation: null,
    });
  }
  results.sort((a, b) => a.id.localeCompare(b.id));
  const reasonCounts: Record<string, number> = {};
  for (const r of results) for (const x of r.reasons) reasonCounts[x.code] = (reasonCounts[x.code] ?? 0) + 1;
  const fail = results.filter((r) => r.verdict === "fail");
  return {
    format: QA_FORMAT,
    generation: index.generation,
    prefecture: index.prefecture,
    generatedAt: inp.generatedAt ?? new Date().toISOString(),
    thresholds: QA_THRESHOLDS,
    enclaveCheck: inp.stops === null ? "skipped" : "done",
    summary: {
      schools: results.length,
      pass: results.length - fail.length,
      fail: fail.length,
      reasonCounts,
      suspects: results.filter((r) => (r.deviation?.suspects.length ?? 0) > 0).length,
    },
    excludeIds: fail.map((r) => r.id),
    schools: results,
  };
}

// ---------------------------------------------------------------- CLI

function arg(args: string[], name: string): string | undefined {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
}

export function stopsFromInput(inputDir: string): StopPoint[] {
  const { feeds, date } = loadFeeds(inputDir);
  const tt = buildTimetableFromFeeds(feeds, date);
  const out: StopPoint[] = [];
  for (let k = 0; k < tt.stopLat.length; k++) {
    if (Number.isFinite(tt.stopLat[k]) && Number.isFinite(tt.stopLng[k])) out.push({ lat: tt.stopLat[k], lng: tt.stopLng[k] });
  }
  return out;
}

export function main(args: string[]): number {
  const out = arg(args, "--out");
  if (out === undefined) {
    console.error("使い方: node scripts/transit/qa-reach.ts --out <出力フォルダ> [--schools-file <JSON>] [--input <GTFS フォルダ>] [--result <JSON>] [--strict]");
    return 1;
  }
  const outDir = resolve(out);
  const schoolsFile = resolve(arg(args, "--schools-file") ?? join(outDir, "work", "schools.json"));
  const { schools } = parseSchools(readFileSync(schoolsFile));
  const input = arg(args, "--input");
  const stops = input === undefined ? null : stopsFromInput(resolve(input));
  const result = qaRun({ outDir, schools, stops });
  const resultPath = resolve(arg(args, "--result") ?? join(outDir, "qa-result.json"));
  mkdirSync(dirname(resultPath), { recursive: true });
  writeFileSync(resultPath, JSON.stringify(result, null, 2) + "\n");
  const s = result.summary;
  console.log(`qa-reach: ${s.schools} 校 合格 ${s.pass} 不合格 ${s.fail}（計算の誤りの疑い ${s.suspects}）→ ${resultPath}`);
  for (const [k, v] of Object.entries(s.reasonCounts)) console.log(`  ${k}: ${v}`);
  return args.includes("--strict") && s.fail > 0 ? 2 : 0;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = main(process.argv.slice(2));
}
