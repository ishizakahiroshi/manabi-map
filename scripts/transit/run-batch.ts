// 県の全校の到達圏を 1 本で回すバッチ（T05-01）。GitHub Actions（ubuntu の標準ランナー）でも手元でも同じコマンドで、手作業なしに動く。
//
// 流れ: 取得（fetch-sources）→ 検証と代表日（validate-gtfs）→ 学校の一覧の入手 → 学校と停留所の対応（build-school-stops）
//       → 到達圏の計算（build-reach。学校ごと・並列）→ reach-index.json と run-manifest.json の書き出し。
//
// 使い方（cwd はどこでもよい。--out を省くと <repo>/.cache/transit/out/<今日(JST)> に置く。.cache は git の外）:
//   node scripts/transit/run-batch.ts [--out <dir>] [--input <時刻表の置き場>] [--no-fetch]
//        [--schools-file <県の学校一覧 JSON> | --schools-url <URL>] [--prefecture gunma]
//        [--concurrency <N>] [--today YYYY-MM-DD] [--generation <整数>] [--schools <id,id,...>] [--force] [--stop-after <N>]
//   web/ の中からは `pnpm transit:batch -- <同じ引数>`。
//
//   --out          出力先。reach/*.bin・reach-index.json・run-manifest.json が配信物。done/ は学校ごとの完了印、work/ は作業用（配信しない）。
//   --input        取得済みの時刻表の置き場（run-manifest.json と zip）。省くと <out>/work/gtfs。
//   --no-fetch     取得しない（既定は取得する。同じ置き場に取得済みの入手元は取り直さない）。
//   --schools-file 学校の一覧を手元の JSON から読む。省くと公開 API（既定 https://high-school.manabi-map.app/api/v1/schools/<県>.json）から取る。
//                  どちらも公開のデータで、秘密・ログインは要らない（Actions でも手元でも同じに手に入る）。
//   --concurrency  並列数（worker_threads）。既定はこの機械の CPU 数。1 なら同じプロセスの中で順に回す。
//   --today        代表日を探し始める日。既定は今日（JST）。
//   --schools      試すときだけ。指定した学校だけを計算する（出力は指定した学校だけの索引になる。ほかの校の出力は消さない）。
//   --force        完了印を使わず全校を計算し直す。
//   --stop-after   N 校を新しく計算したら止める（途中停止と再開の確認用）。終了コード 3。
//
// 再開: 学校ごとに done/<学校 ID>.json（完了印）を書く。完了印の鍵 = 入力（時刻表の sha256・代表日・パラメータ・計算の版・世代・
//   その学校の座標）のハッシュ。鍵が違う・.bin が無い・.bin のハッシュが違うときは使わず計算し直す。
//   学校の一覧が変わっても、座標が同じ学校の出力は変わらないので、その学校の完了印は使い続ける（run-manifest の schoolsSha256 は一覧ごと）。
//
// 期限切れ: 有効期間が終わった時刻表は、その事業者だけを外して残りで計算する（警告に出す。出典の一覧にも載らない）。
//   外した地域の学校は、時刻表の無い地域と同じ扱い（到達圏は歩ける範囲だけ・便数なし。その外は画面が従来の推計に戻す）。
//   期限切れのほかにも誤りがある時刻表と、全部の期限切れは、致命的な失敗のまま。
//
// 終了コード: 0 全校完了 / 1 致命的な失敗（取得・検証・入力の不備） / 2 一部の学校が失敗（完了した分の索引は書く） / 3 --stop-after で停止。
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { availableParallelism } from "node:os";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Worker, isMainThread, parentPort, workerData } from "node:worker_threads";
import { gzipSync } from "node:zlib";
import {
  ARRIVE_BY_SEC,
  CLASSES_MIN,
  DEPART_WINDOW_SEC,
  LIMITS_M,
  MAX_DURATION_SEC,
  MAX_ROUNDS,
  SPEC_VERSION,
  computeSchoolReach,
  engineVersion,
  feedsFromDir,
  parseSchools,
  toReachCells,
  type SchoolInput,
} from "./build-reach.ts";
import { buildSchoolStops, loadStops } from "./build-school-stops.ts";
import { fetchBytes, loadSourcesFor, run as fetchRun, type Source } from "./fetch-sources.ts";
import { findPrefecture, loadRegistry, type Registry } from "./prefectures.ts";
import { encodeReachGrid } from "./reach-grid-encode.ts";
import { LAT_STEP_MICRO, LNG_STEP_MICRO, decodeReachGrid } from "./reach-grid.ts";
import { WALK_SEC_PER_KM, buildTimetableFromFeeds, type Timetable } from "./raptor/index.ts";
import { buildReport, jstToday, readZip } from "./validate-gtfs.ts";

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(SCRIPT_DIR, "..", "..");

export const BATCH_VERSION = "run-batch-1";
export const SCHOOLS_API_BASE = "https://high-school.manabi-map.app/api/v1/schools";
const MAX_SCHOOLS_BYTES = 50 * 1024 * 1024;

export const EXIT = { complete: 0, fatal: 1, partial: 2, interrupted: 3 } as const;

export interface IndexEntry {
  id: string;
  file: string;
  lat: number;
  lng: number;
  i0: number;
  j0: number;
  h: number;
  w: number;
  cells: number;
  bytes: number;
  bytesGzip: number;
}

export interface SchoolStat {
  id: string;
  ms: number;
  cells: number;
  perClass: { 30: number; 45: number; 60: number };
  bytes: number;
  bytesGzip: number;
  h: number;
  w: number;
}

interface Mark {
  key: string;
  id: string;
  binSha256: string;
  entry: IndexEntry;
  stat: SchoolStat;
}

export interface BatchOptions {
  out: string;
  input?: string;
  fetchFeeds: boolean;
  prefecture: string;
  schoolsFile?: string;
  schoolsUrl?: string;
  concurrency: number;
  today?: string; // YYYYMMDD
  generation?: number;
  only?: string[];
  force: boolean;
  stopAfter?: number;
  // ---- 差し替え（テスト用。CLI からは渡さない） ----
  /** 県の一覧（prefectures.json）。省くと既定の一覧を読む（テストは合成の県を入れた一覧を渡す） */
  registry?: Registry;
  sources?: Source[];
  fetchFn?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  /** 警告を GitHub Actions の注釈（::warning::）で出すか。省くと Actions の中だけ出す */
  annotate?: boolean;
  validate?: Omit<Parameters<typeof buildReport>[1], "today">;
  failIds?: string[];
  now?: () => Date;
  log?: (line: string) => void;
}

export interface BatchResult {
  status: "complete" | "partial" | "interrupted";
  exitCode: number;
  computed: number;
  reused: number;
  failures: Array<{ id: string; error: string }>;
  out: string;
  /** 計算に使った時刻表の置き場（期限切れを外したときは、残りだけを写した work/gtfs-used） */
  input: string;
}

// ---- 1 校分の計算（呼び出し元は同じプロセスか worker） ----
export interface Computed {
  bytes: Uint8Array;
  entry: IndexEntry;
  stat: SchoolStat;
}

export function computeOne(tt: Timetable, s: SchoolInput, generation: number, failIds: readonly string[] = []): Computed {
  if (failIds.includes(s.id)) throw new Error("テスト用に失敗させた学校");
  const t0 = performance.now();
  const cells = toReachCells(computeSchoolReach(tt, s));
  const bytes = encodeReachGrid(cells, generation);
  const ms = Math.round(performance.now() - t0);
  const bytesGzip = gzipSync(bytes).length;
  const g = decodeReachGrid(bytes);
  const perClass = { 30: 0, 45: 0, 60: 0 };
  for (const c of cells) perClass[c.cls]++;
  return {
    bytes,
    entry: { id: s.id, file: `${s.id}.bin`, lat: s.lat, lng: s.lng, i0: g.i0, j0: g.j0, h: g.h, w: g.w, cells: cells.length, bytes: bytes.length, bytesGzip },
    stat: { id: s.id, ms, cells: cells.length, perClass, bytes: bytes.length, bytesGzip, h: g.h, w: g.w },
  };
}

// ---- worker ----
interface WorkerData {
  runBatchWorker: true;
  input: string;
  validity: Array<{ id: string; validFrom: string | null; validTo: string | null }>;
  repDate: string;
  generation: number;
  failIds: string[];
}
type WorkerReply =
  | { ready: true }
  | { ok: true; computed: Computed }
  | { ok: false; id: string; error: string }
  | { fatal: string };

function workerMain(d: WorkerData): void {
  const port = parentPort;
  if (!port) return;
  let tt: Timetable;
  try {
    const { feeds } = feedsFromDir(d.input, d.validity);
    tt = buildTimetableFromFeeds(feeds, d.repDate);
  } catch (e) {
    port.postMessage({ fatal: e instanceof Error ? e.message : String(e) } satisfies WorkerReply);
    return;
  }
  port.postMessage({ ready: true } satisfies WorkerReply);
  port.on("message", (m: { school: SchoolInput }) => {
    try {
      port.postMessage({ ok: true, computed: computeOne(tt, m.school, d.generation, d.failIds) } satisfies WorkerReply);
    } catch (e) {
      port.postMessage({ ok: false, id: m.school.id, error: e instanceof Error ? e.message : String(e) } satisfies WorkerReply);
    }
  });
}

interface Runner {
  run(s: SchoolInput): Promise<WorkerReply>;
  close(): Promise<void>;
}

function inProcessRunner(tt: Timetable, generation: number, failIds: string[]): Runner {
  return {
    async run(s) {
      try {
        return { ok: true, computed: computeOne(tt, s, generation, failIds) };
      } catch (e) {
        return { ok: false, id: s.id, error: e instanceof Error ? e.message : String(e) };
      }
    },
    async close() {},
  };
}

function nextMessage(w: Worker): Promise<WorkerReply> {
  return new Promise((resolveMsg, reject) => {
    const onMsg = (m: WorkerReply) => {
      w.off("error", onErr);
      w.off("exit", onExit);
      resolveMsg(m);
    };
    const onErr = (e: Error) => {
      w.off("message", onMsg);
      w.off("exit", onExit);
      reject(e);
    };
    const onExit = (code: number) => {
      w.off("message", onMsg);
      w.off("error", onErr);
      reject(new Error(`worker が途中で終わった（終了コード ${code}）`));
    };
    w.once("message", onMsg);
    w.once("error", onErr);
    w.once("exit", onExit);
  });
}

async function workerRunner(d: WorkerData): Promise<Runner> {
  const w = new Worker(fileURLToPath(import.meta.url), { workerData: d });
  const ready = await nextMessage(w);
  if ("fatal" in ready) {
    await w.terminate();
    throw new Error(`worker の準備に失敗: ${ready.fatal}`);
  }
  return {
    async run(s) {
      const p = nextMessage(w);
      w.postMessage({ school: s });
      return p;
    },
    async close() {
      await w.terminate();
    },
  };
}

// ---- 入出力の小物 ----
const sha256 = (b: Uint8Array | string) => createHash("sha256").update(b).digest("hex");

function writeAtomic(path: string, data: Uint8Array | string): void {
  const tmp = `${path}.tmp`;
  writeFileSync(tmp, data);
  renameSync(tmp, path);
}

function readMark(path: string): Mark | null {
  try {
    return JSON.parse(readFileSync(path, "utf8")) as Mark;
  } catch {
    return null;
  }
}

const iso = (d: string | null) => (d === null ? null : `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}`);

/** 取得した置き場から、exclude の事業者を除いた写しを dest に作り直す（取得した置き場は変えない） */
function copyFeedsWithout(input: string, dest: string, exclude: ReadonlySet<string>): string {
  const manifest = JSON.parse(readFileSync(join(input, "run-manifest.json"), "utf8")) as { entries: Array<{ id: string; file: string }> };
  const entries = manifest.entries.filter((e) => !exclude.has(e.id));
  rmSync(dest, { recursive: true, force: true });
  mkdirSync(dest, { recursive: true });
  for (const e of entries) copyFileSync(join(input, e.file), join(dest, e.file));
  writeAtomic(join(dest, "run-manifest.json"), `${JSON.stringify({ ...manifest, entries }, null, 2)}\n`);
  return dest;
}

async function loadSchoolsInput(o: BatchOptions, workDir: string, fetchFn: typeof fetch, log: (line: string) => void) {
  let raw: Buffer;
  let source: { kind: "file" | "url"; location: string };
  if (o.schoolsFile) {
    raw = readFileSync(o.schoolsFile);
    source = { kind: "file", location: basename(o.schoolsFile) };
  } else {
    const url = o.schoolsUrl ?? `${SCHOOLS_API_BASE}/${o.prefecture}.json`;
    // 応答が返らないまま月次の実行が止まり続けないよう、60 秒で打ち切って失敗にする（前の世代のまま残る）
    raw = await fetchBytes(url, `学校の一覧の取得に失敗（${url}）`, 60_000, { fetch: fetchFn, log, sleep: o.sleep });
    if (raw.length === 0 || raw.length > MAX_SCHOOLS_BYTES) throw new Error(`学校の一覧の大きさが想定外: ${raw.length} bytes`);
    source = { kind: "url", location: url };
  }
  writeAtomic(join(workDir, "schools.json"), raw);
  const parsed = parseSchools(raw);
  return { ...parsed, source };
}

// ---- 本体 ----
export async function runBatch(o: BatchOptions): Promise<BatchResult> {
  const log = o.log ?? ((l: string) => console.log(l));
  const now = o.now ?? (() => new Date());
  const fetchFn = o.fetchFn ?? fetch;
  // 県ごとに変わる設定（入手元の一覧・座標の外枠）は県の一覧（prefectures.json）から引く。必要になったときだけ読む
  let reg: Registry | undefined;
  const registry = (): Registry => (reg ??= o.registry ?? loadRegistry());
  const startedAt = now().toISOString();
  const t00 = performance.now();
  const phases: Record<string, number> = {};
  const lap = (name: string, t0: number) => {
    phases[name] = Math.round(performance.now() - t0);
  };

  const out = resolve(o.out);
  const workDir = join(out, "work");
  const reachDir = join(out, "reach");
  const doneDir = join(out, "done");
  for (const d of [workDir, reachDir, doneDir]) mkdirSync(d, { recursive: true });
  let input = resolve(o.input ?? join(workDir, "gtfs"));

  // 1. 取得
  let t = performance.now();
  if (o.fetchFeeds) {
    await fetchRun(o.sources ?? loadSourcesFor(o.prefecture, registry()), { apply: true, out: input }, { fetch: fetchFn, now, log, sleep: o.sleep });
  }
  lap("fetch", t);
  const fetchManifestPath = join(input, "run-manifest.json");
  if (!existsSync(fetchManifestPath)) throw new Error(`時刻表の取得結果（run-manifest.json）がありません: ${input}`);
  const fetched = JSON.parse(readFileSync(fetchManifestPath, "utf8")) as { entries: Array<{ id: string; file: string }> };
  if (fetched.entries.length === 0) throw new Error("取得した時刻表が 0 件です");

  // 2. 検証と代表日（入力の置き場には書かない。結果は work/ へ）
  t = performance.now();
  const today = o.today ?? jstToday(now());
  const pref = o.validate?.bounds ? undefined : findPrefecture(registry(), o.prefecture);
  const prefValidate = pref ? { bounds: pref.bounds, boundsLabel: pref.name } : {};
  const report = buildReport(
    [...fetched.entries]
      .sort((a, b) => a.id.localeCompare(b.id))
      .map((e) => ({ id: e.id, files: readZip(readFileSync(join(input, e.file))) })),
    { today, ...prefValidate, ...o.validate },
    now(),
  );
  writeAtomic(join(workDir, "validation-report.json"), `${JSON.stringify(report, null, 2)}\n`);
  const bad = report.feeds.filter((f) => f.warnings.some((w) => w.severity === "error" && w.code !== "expired"));
  if (bad.length > 0) throw new Error(`時刻表の検証で error: ${bad.map((f) => f.id).join(", ")}（work/validation-report.json を見る）`);
  const notice = (o.annotate ?? process.env.GITHUB_ACTIONS === "true") ? "::warning::" : "警告: ";
  // 期限の切れた事業者だけを外して続ける（1 つの期限切れで、ほかの事業者の更新まで止めない）
  const expired = report.feeds.filter((f) => f.warnings.some((w) => w.code === "expired"));
  if (expired.length === report.feeds.length) {
    throw new Error(`時刻表がすべて期限切れです: ${expired.map((f) => `${f.id}（終了 ${f.validTo}）`).join(", ")}`);
  }
  if (expired.length > 0) {
    input = copyFeedsWithout(input, join(workDir, "gtfs-used"), new Set(expired.map((f) => f.id)));
    for (const f of expired) {
      log(`${notice}${f.id}: 有効期間が終わっている（終了 ${f.validTo}）ので、この事業者を外して計算する。新しい時刻表が出ているか確かめる`);
    }
  }
  const rep = report.representativeDate;
  if (rep.date === null) throw new Error("代表日が見つかりません（全フィードで使える火〜木が無い）");
  const repDate = rep.date;
  lap("validate", t);
  log(`検証: 使う時刻表 ${report.feeds.length - expired.length} フィード・外した期限切れ ${expired.length}・代表日 ${repDate}（${rep.weekday}）`);
  // 期限が切れると、その回からその事業者のバスが結果から消える。切れる前の回で、実行の画面の上に出る形で知らせる
  for (const f of report.feeds) {
    const soon = f.warnings.find((w) => w.code === "expiring_soon");
    if (soon) log(`${notice}${f.id}: ${soon.message}。期限が切れると、この事業者を外して計算するので、新しい時刻表が出ているか確かめる`);
  }
  // 内閣府の一覧と突き合わせていない年の祝日を使ったときは 1 行だけ警告する（止めはしない。直し方は jp-holidays.ts の HOLIDAYS_CONFIRMED_THROUGH）
  if (rep.holidayWarning) log(rep.holidayWarning);

  // 3. 学校の一覧
  t = performance.now();
  const loaded = await loadSchoolsInput(o, workDir, fetchFn, log);
  let schools = loaded.schools;
  if (o.only && o.only.length > 0) {
    schools = o.only.map((id) => {
      const s = loaded.schools.find((x) => x.id === id);
      if (!s) throw new Error(`学校 ${id} が一覧に無い`);
      return s;
    }).sort((a, b) => a.id.localeCompare(b.id));
  }
  if (schools.length === 0) throw new Error("学校が 0 件です");
  lap("schools", t);
  log(`学校: ${schools.length} 校（座標なし ${loaded.skipped} 校は除く。入手元 ${loaded.source.kind}）`);

  // 4. 学校と停留所の対応（配信しない作業用）
  t = performance.now();
  const stops = buildSchoolStops(schools.map((s) => ({ id: s.id, name: s.name, lat: s.lat, lng: s.lng })), loadStops(input));
  writeAtomic(join(workDir, "school-stops.json"), `${JSON.stringify(stops, null, 2)}\n`);
  lap("schoolStops", t);
  log(`学校と停留所: 500m 以内 ${stops.summary.near}、800m まで ${stops.summary.far}、なし ${stops.summary.none}`);

  // 5. 到達圏
  const validity = report.feeds.map((f) => ({ id: f.id, validFrom: f.validFrom, validTo: f.validTo }));
  const { feeds, metas } = feedsFromDir(input, validity);
  const engine = engineVersion();
  const generation = o.generation ?? Number(repDate);
  const params = {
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
  };
  const baseKey = sha256(
    JSON.stringify({ BATCH_VERSION, SPEC_VERSION, engine, params, repDate, generation, feeds: metas.map((m) => [m.id, m.sha256]) }),
  );
  const inputHash = sha256(`${baseKey}:${loaded.sha256}`);
  const keyOf = (s: SchoolInput) => sha256(`${baseKey}:${JSON.stringify([s.id, s.lat, s.lng])}`);

  t = performance.now();
  const tt = buildTimetableFromFeeds(feeds, repDate);
  const ttMs = Math.round(performance.now() - t);

  if (!o.only || o.only.length === 0) {
    // 一覧から消えた学校の出力は配信物に残さない
    const ids = new Set(schools.map((s) => s.id));
    for (const f of readdirSync(reachDir)) if (f.endsWith(".bin") && !ids.has(f.slice(0, -4))) rmSync(join(reachDir, f));
    for (const f of readdirSync(doneDir)) if (f.endsWith(".json") && !ids.has(f.slice(0, -5))) rmSync(join(doneDir, f));
  }

  const binPath = (id: string) => join(reachDir, `${id}.bin`);
  const markPath = (id: string) => join(doneDir, `${id}.json`);
  const marks = new Map<string, Mark>();
  const pending: SchoolInput[] = [];
  for (const s of schools) {
    const m = o.force ? null : readMark(markPath(s.id));
    if (m && m.key === keyOf(s) && existsSync(binPath(s.id)) && sha256(readFileSync(binPath(s.id))) === m.binSha256) {
      marks.set(s.id, m);
    } else {
      pending.push(s);
    }
  }
  const reused = marks.size;
  log(`到達圏: 完了印あり ${reused} 校、計算する ${pending.length} 校`);

  const failures: Array<{ id: string; error: string }> = [];
  let computed = 0;
  let interrupted = false;
  const concurrency = Math.max(1, Math.min(o.concurrency, pending.length));
  t = performance.now();
  if (pending.length > 0) {
    const failIds = o.failIds ?? [];
    const queue = [...pending];
    const lane = async (): Promise<void> => {
      const runner =
        concurrency === 1
          ? inProcessRunner(tt, generation, failIds)
          : await workerRunner({ runBatchWorker: true, input, validity, repDate, generation, failIds });
      try {
        while (!interrupted) {
          const s = queue.shift();
          if (!s) break;
          const r = await runner.run(s);
          if (!("ok" in r)) throw new Error("worker の返事が想定外");
          if (!r.ok) {
            // 古い出力は配信しない
            rmSync(binPath(r.id), { force: true });
            rmSync(markPath(r.id), { force: true });
            failures.push({ id: r.id, error: r.error });
            log(`失敗 ${r.id}: ${r.error}`);
            continue;
          }
          const c = r.computed;
          // .bin を先に書き、完了印は最後（印があれば .bin は揃っている）
          writeAtomic(binPath(s.id), c.bytes);
          const mark: Mark = { key: keyOf(s), id: s.id, binSha256: sha256(c.bytes), entry: c.entry, stat: c.stat };
          writeAtomic(markPath(s.id), JSON.stringify(mark));
          marks.set(s.id, mark);
          computed++;
          log(`${s.id} ${c.stat.ms}ms cells=${c.stat.cells} gzip=${c.stat.bytesGzip}`);
          if (o.stopAfter !== undefined && computed >= o.stopAfter) interrupted = true;
        }
      } finally {
        await runner.close();
      }
    };
    await Promise.all(Array.from({ length: concurrency }, lane));
  }
  lap("compute", t);

  if (interrupted && marks.size + failures.length < schools.length) {
    log(`--stop-after で停止: 完了 ${marks.size}/${schools.length} 校。同じコマンドで続きから再開できる`);
    return { status: "interrupted", exitCode: EXIT.interrupted, computed, reused, failures, out, input };
  }

  // 6. 索引と run-manifest
  t = performance.now();
  const done = schools.filter((s) => marks.has(s.id)).map((s) => marks.get(s.id) as Mark);
  let operators = new Map<string, string>();
  try {
    operators = new Map((o.sources ?? loadSourcesFor(o.prefecture, registry())).map((s) => [s.id, s.operator]));
  } catch {
    // 入手元の一覧が読めなくても、出典の表記（attribution）は取得物のものを使える
  }
  const validFrom = metas.map((m) => m.validFrom).filter((x): x is string => x !== null).sort().pop() ?? null;
  const validTo = metas.map((m) => m.validTo).filter((x): x is string => x !== null).sort()[0] ?? null;
  const generatedAt = now().toISOString();
  const index = {
    format: "reach-index-1",
    specVersion: SPEC_VERSION,
    generation,
    dataVersion: iso(repDate),
    generatedAt,
    prefecture: o.prefecture,
    modes: ["bus"],
    representativeDay: { date: iso(repDate), weekday: rep.weekday },
    validFrom: iso(validFrom),
    validTo: iso(validTo),
    sources: metas.map((m) => ({ id: m.id, name: operators.get(m.id) ?? m.id, attribution: m.attribution, license: m.license, url: m.url })),
    schools: done.map((m) => m.entry),
  };
  writeAtomic(join(out, "reach-index.json"), JSON.stringify(index, null, 2));

  lap("write", t);
  const totalMs = Math.round(performance.now() - t00);
  const manifest = {
    specVersion: SPEC_VERSION,
    batchVersion: BATCH_VERSION,
    engineVersion: engine,
    generatedAt,
    input: {
      feeds: metas.map((m) => ({ id: m.id, sha256: m.sha256, validFrom: iso(m.validFrom), validTo: iso(m.validTo) })),
      schoolsSha256: loaded.sha256,
      schools: { source: loaded.source, count: schools.length, skippedNoCoordinates: loaded.skipped },
      modes: ["bus"],
      inputHash,
    },
    representativeDay: { date: iso(repDate), weekday: rep.weekday, why: rep.checks.join(" / ") },
    params,
    validation: {
      feeds: report.summary.feeds,
      withErrors: report.summary.withErrors,
      withWarnings: report.summary.withWarnings,
      excludedExpired: expired.map((f) => ({ id: f.id, validTo: iso(f.validTo) })),
    },
    schoolStops: stops.summary,
    timetable: { stops: tt.stopIds.length, routes: tt.routes.length, buildMs: ttMs },
    run: {
      startedAt,
      finishedAt: now().toISOString(),
      totalMs,
      phasesMs: phases,
      concurrency,
      node: process.version,
      computed,
      reused,
      failed: failures.length,
      maxRssMB: Math.round(process.resourceUsage().maxRSS / 1024),
    },
    output: {
      schools: done.length,
      cells: done.reduce((a, m) => a + m.entry.cells, 0),
      bytesGzip: done.reduce((a, m) => a + m.entry.bytesGzip, 0),
    },
    failures,
    perSchool: done.map((m) => m.stat),
  };
  writeAtomic(join(out, "run-manifest.json"), JSON.stringify(manifest, null, 2));
  log(
    `完了 ${done.length}/${schools.length} 校（新しく計算 ${computed}・完了印を使用 ${reused}・失敗 ${failures.length}）` +
      `。並列 ${concurrency}、全体 ${totalMs}ms（計算 ${phases.compute}ms）。出力: ${out}`,
  );
  const status = failures.length > 0 ? "partial" : "complete";
  return { status, exitCode: failures.length > 0 ? EXIT.partial : EXIT.complete, computed, reused, failures, out, input };
}

// ---- CLI ----
export function parseArgs(argv: string[], now: Date = new Date()): BatchOptions {
  const o: BatchOptions = {
    out: "",
    fetchFeeds: true,
    prefecture: "gunma",
    concurrency: availableParallelism(),
    force: false,
  };
  const val = (i: number, name: string): string => {
    const v = argv[i + 1];
    if (v === undefined || v.startsWith("--")) throw new Error(`${name} には値を渡してください`);
    return v;
  };
  const int = (s: string, name: string): number => {
    if (!/^\d+$/.test(s) || Number(s) < 1) throw new Error(`${name} は 1 以上の整数にしてください`);
    return Number(s);
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--out") o.out = val(i++, a);
    else if (a === "--input") o.input = val(i++, a);
    else if (a === "--no-fetch") o.fetchFeeds = false;
    else if (a === "--schools-file") o.schoolsFile = val(i++, a);
    else if (a === "--schools-url") o.schoolsUrl = val(i++, a);
    else if (a === "--prefecture") o.prefecture = val(i++, a);
    else if (a === "--concurrency") o.concurrency = int(val(i++, a), a);
    else if (a === "--today") {
      const d = val(i++, a).replaceAll("-", "");
      if (!/^\d{8}$/.test(d)) throw new Error("--today は YYYY-MM-DD で渡してください");
      o.today = d;
    } else if (a === "--generation") o.generation = int(val(i++, a), a);
    else if (a === "--schools") o.only = val(i++, a).split(",").filter((x) => x !== "");
    else if (a === "--force") o.force = true;
    else if (a === "--stop-after") o.stopAfter = int(val(i++, a), a);
    else throw new Error(`知らない引数です: ${a}`);
  }
  if (!/^[a-z][a-z0-9-]*$/.test(o.prefecture)) throw new Error("--prefecture は英小文字の slug（例 gunma）にしてください");
  if (o.schoolsFile && o.schoolsUrl) throw new Error("--schools-file と --schools-url は同時に使えません");
  if (o.out === "") o.out = join(REPO_ROOT, ".cache", "transit", "out", jstToday(now));
  if (!isAbsolute(o.out)) o.out = resolve(process.cwd(), o.out);
  return o;
}

if (!isMainThread && (workerData as WorkerData | null)?.runBatchWorker) {
  workerMain(workerData as WorkerData);
} else if (isMainThread && process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const r = await runBatch(parseArgs(process.argv.slice(2)));
    process.exitCode = r.exitCode;
  } catch (e) {
    console.error(e instanceof Error ? e.message : String(e));
    process.exitCode = EXIT.fatal;
  }
}
