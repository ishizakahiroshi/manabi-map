// 到達圏の月次の入口（T05-05）。GitHub Actions の月次 workflow（.github/workflows/transit-reach.yml）と手元で、同じこの 1 本を回す。
//
// 流れ（どこかで失敗したら公開用の置き場を作らずに終わる。公開（transit-data への push）は workflow の最後の段で、ここでは push しない）:
//   1. 取得 → 検証 → 計算          run-batch（時刻表の取得・検証・学校と停留所の対応・到達圏）。期限切れの時刻表は、その事業者だけを外して続ける。一部の学校が失敗したら中止（exit 2 は公開しない）
//   2. QA                          qa-reach（停留所つき）。不合格の学校は外して続ける。ただし不合格が多すぎる・合格 0 校なら中止
//   3. 容量検査                    web/scripts/check-transit-budget.mjs（上限超え・食い違いは中止）
//   4. 便数                        build-stop-frequency（代表日の朝の便数・最終便）
//   5. 束の組み立て                --publish-dir の下に、配信するファイルだけを置く（作業用・QA 結果・run-manifest は置かない）
//
// 使い方（cwd はどこでもよい）:
//   node scripts/transit/run-monthly.ts --out <作業の置き場> --publish-dir <公開用の束の置き場（まだ無い場所）>
//        [--prefecture gunma] [--prefecture-code 10] [--no-fetch] [--input <時刻表の置き場>]
//        [--schools-file <県の学校 JSON> | --schools-url <URL>] [--today YYYY-MM-DD] [--generation <整数>] [--concurrency <N>]
//        [--max-qa-fail-ratio 0.2]
//   web/ の中からは `pnpm transit:monthly -- <同じ引数>`。
//
// 束の形（公開用ブランチ transit-data の中身と同じ。Cloudflare の静的アセットの根から /transit/* がそのまま引ける形。ADR adr-transit-delivery.md 3 節）:
//   <publish-dir>/transit/reach/<県の slug>/reach-index.json   QA で外した学校の行は無い。世代は run-batch の値のまま
//   <publish-dir>/transit/reach/<県の slug>/<学校 ID>.bin      索引の file と同じフォルダ。合格した学校だけ
//   <publish-dir>/transit/stop-frequency/<県コード 2 桁>.json
//
// 外部への通信は run-batch の取得（transit-sources.json の enabled の入手元）だけ。--no-fetch なら通信しない。秘密は使わない。
// 終了コード: 0 束ができた / 1 どこかで失敗（束は作らない）
import { spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { buildStopFrequency, loadAttributions, loadFeeds } from "./build-stop-frequency.ts";
import type { Output as SchoolStopsOutput } from "./build-school-stops.ts";
import { feedsFromDir, parseSchools } from "./build-reach.ts";
import { buildTimetableFromFeeds } from "./raptor/index.ts";
import { qaRun, type QaResult, type StopPoint } from "./qa-reach.ts";
import { loadRegistry, type Registry } from "./prefectures.ts";
import { EXIT, parseArgs as parseBatchArgs, runBatch, type BatchOptions } from "./run-batch.ts";

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(SCRIPT_DIR, "..", "..");
export const BUDGET_SCRIPT = join(REPO_ROOT, "web", "scripts", "check-transit-budget.mjs");

/** 県の slug → 県コード 2 桁（便数の県ファイルの名前）は prefectures.json が正本。県を足すときはそこへ足す（または --prefecture-code で渡す）。 */
export const prefectureCodeOf = (slug: string, reg: Registry = loadRegistry()): string | undefined => reg.prefectures.find((p) => p.slug === slug)?.code;
/** QA の不合格がこの割合（学校数に対して）を超えたら、計算全体の不具合とみなして公開しない。私が置いた値（本人の決定ではない） */
export const DEFAULT_MAX_QA_FAIL_RATIO = 0.2;

export interface MonthlyOptions {
  out: string;
  publishDir: string;
  prefecture: string;
  prefectureCode: string;
  input?: string;
  fetchFeeds: boolean;
  schoolsFile?: string;
  schoolsUrl?: string;
  today?: string; // YYYYMMDD
  generation?: number;
  concurrency: number;
  maxQaFailRatio: number;
  // ---- 差し替え（テスト用。CLI からは渡さない） ----
  batch?: Partial<BatchOptions>;
  budgetCheck?: (dir: string) => number;
  log?: (line: string) => void;
}

export interface MonthlyResult {
  ok: boolean;
  /** 失敗した段（ok のときは null） */
  failedStep: string | null;
  reason: string | null;
  publishDir: string | null;
  summary: { schools: number; published: number; excluded: number; generation: number | null } | null;
}

function fail(step: string, reason: string, log: (l: string) => void): MonthlyResult {
  log(`失敗（${step}）: ${reason}。公開用の束は作りません（前の世代のまま）`);
  return { ok: false, failedStep: step, reason, publishDir: null, summary: null };
}

function defaultBudgetCheck(dir: string): number {
  const r = spawnSync(process.execPath, [BUDGET_SCRIPT, "--dir", dir], { stdio: "inherit" });
  return r.status ?? 1;
}

const readJson = <T>(p: string): T => JSON.parse(readFileSync(p, "utf8")) as T;

interface IndexJson {
  format: string;
  generation: number;
  representativeDay: { date: string };
  schools: Array<{ id: string; file: string }>;
  [k: string]: unknown;
}

export async function runMonthly(o: MonthlyOptions): Promise<MonthlyResult> {
  const log = o.log ?? ((l: string) => console.log(l));
  const out = resolve(o.out);
  const publishDir = resolve(o.publishDir);
  if (existsSync(publishDir)) return fail("入力", `公開用の置き場がすでにあります: ${publishDir}`, log);
  if (!/^\d{2}$/.test(o.prefectureCode)) return fail("入力", "--prefecture-code は 2 桁の数字にしてください", log);

  // 1. 取得 → 検証 → 計算
  log("== 1/5 取得 → 検証 → 計算（run-batch）");
  let batchExit: number;
  let inputDir: string;
  try {
    const r = await runBatch({
      out,
      input: o.input,
      fetchFeeds: o.fetchFeeds,
      prefecture: o.prefecture,
      schoolsFile: o.schoolsFile,
      schoolsUrl: o.schoolsUrl,
      concurrency: o.concurrency,
      today: o.today,
      generation: o.generation,
      force: false,
      log,
      ...o.batch,
    });
    batchExit = r.exitCode;
    // 期限切れの事業者を外したときは、残りだけの置き場。QA と便数も同じ時刻表で行う
    inputDir = r.input;
  } catch (e) {
    return fail("取得・検証・計算", e instanceof Error ? e.message : String(e), log);
  }
  if (batchExit !== EXIT.complete) return fail("取得・検証・計算", `run-batch の終了コード ${batchExit}（0 以外は公開しない）`, log);
  const indexPath = join(out, "reach-index.json");
  const index = readJson<IndexJson>(indexPath);

  // 2. QA（不合格の学校は外して続ける）
  log("== 2/5 QA（qa-reach）");
  // qa-reach の CLI（--input）は run-manifest に representativeDate がある置き場を前提にするが、取得した置き場の run-manifest には無い。
  // そのため同じ qaRun を直に呼び、停留所は取得物と検証結果（work/validation-report.json）と索引の代表日から読む（検査の中身は CLI と同じ）。
  let qa: QaResult;
  try {
    const report = readJson<{ feeds: Array<{ id: string; validFrom: string | null; validTo: string | null }> }>(join(out, "work", "validation-report.json"));
    const { feeds } = feedsFromDir(inputDir, report.feeds.map((f) => ({ id: f.id, validFrom: f.validFrom, validTo: f.validTo })));
    const tt = buildTimetableFromFeeds(feeds, index.representativeDay.date.replaceAll("-", ""));
    const stops: StopPoint[] = [];
    for (let k = 0; k < tt.stopLat.length; k++) {
      if (Number.isFinite(tt.stopLat[k]) && Number.isFinite(tt.stopLng[k])) stops.push({ lat: tt.stopLat[k], lng: tt.stopLng[k] });
    }
    const { schools } = parseSchools(readFileSync(join(out, "work", "schools.json")));
    qa = qaRun({ outDir: out, schools, stops });
    writeFileSync(join(out, "qa-result.json"), JSON.stringify(qa, null, 2) + "\n");
  } catch (e) {
    return fail("QA", e instanceof Error ? e.message : String(e), log);
  }
  log(`qa: ${qa.summary.schools} 校 合格 ${qa.summary.pass} 不合格 ${qa.summary.fail}（飛び地の検査 ${qa.enclaveCheck}）`);
  for (const s of qa.schools.filter((x) => x.verdict === "fail")) log(`  不合格 ${s.id}: ${s.reasons.map((r) => `${r.code}（${r.message}）`).join("、")}`);
  if (qa.enclaveCheck !== "done") return fail("QA", "飛び地の検査が未実施（停留所を読めていない）", log);
  if (qa.generation !== index.generation) return fail("QA", `QA の世代 ${qa.generation} が索引の世代 ${index.generation} と違う`, log);
  if (qa.summary.pass === 0) return fail("QA", "合格した学校が 0 校", log);
  if (qa.summary.fail / qa.summary.schools > o.maxQaFailRatio) {
    return fail("QA", `不合格が ${qa.summary.fail}/${qa.summary.schools} 校で上限の割合 ${o.maxQaFailRatio} を超えた（計算全体の不具合の疑い）`, log);
  }

  // 3. 容量検査
  log("== 3/5 容量検査（check-transit-budget）");
  const budgetExit = (o.budgetCheck ?? defaultBudgetCheck)(out);
  if (budgetExit !== 0) return fail("容量検査", `check-transit-budget の終了コード ${budgetExit}`, log);

  // 4. 便数
  log("== 4/5 便数（build-stop-frequency）");
  let freq: string;
  try {
    const schoolStopsPath = join(out, "work", "school-stops.json");
    const manifestPath = join(inputDir, "run-manifest.json");
    const res = buildStopFrequency(
      readJson<SchoolStopsOutput>(schoolStopsPath),
      loadFeeds(inputDir),
      index.representativeDay.date.replaceAll("-", ""),
      existsSync(manifestPath) ? loadAttributions(manifestPath) : {},
    );
    freq = JSON.stringify(res) + "\n";
  } catch (e) {
    return fail("便数", e instanceof Error ? e.message : String(e), log);
  }

  // 5. 束の組み立て（途中で失敗したら置き場ごと消す。完成してから本来の名前へ移す）
  log("== 5/5 束の組み立て");
  const tmp = `${publishDir}.partial`;
  try {
    rmSync(tmp, { recursive: true, force: true });
    const excluded = new Set(qa.excludeIds);
    const keep = index.schools.filter((s) => !excluded.has(s.id));
    const reachOut = join(tmp, "transit", "reach", o.prefecture);
    mkdirSync(reachOut, { recursive: true });
    for (const s of keep) {
      const src = join(out, "reach", s.file);
      if (!/^[A-Za-z0-9_-]+\.bin$/.test(s.file) || !existsSync(src)) throw new Error(`.bin が無い・名前が不正: ${s.file}`);
      copyFileSync(src, join(reachOut, s.file));
    }
    const pubIndex = { ...index, schools: keep };
    writeFileSync(join(reachOut, "reach-index.json"), JSON.stringify(pubIndex, null, 2));
    mkdirSync(join(tmp, "transit", "stop-frequency"), { recursive: true });
    writeFileSync(join(tmp, "transit", "stop-frequency", `${o.prefectureCode}.json`), freq);
    // 置いたものが索引と過不足なく一致するか
    const bins = readdirSync(reachOut).filter((f) => f.endsWith(".bin")).sort();
    const want = keep.map((s) => s.file).sort();
    if (bins.length !== want.length || bins.some((f, i) => f !== want[i])) throw new Error("置いた .bin と索引が一致しない");
    renameSync(tmp, publishDir);
    log(`束を作りました: ${publishDir}（学校 ${keep.length}/${index.schools.length}、外した ${excluded.size}、世代 ${index.generation}）`);
    return {
      ok: true,
      failedStep: null,
      reason: null,
      publishDir,
      summary: { schools: index.schools.length, published: keep.length, excluded: excluded.size, generation: index.generation },
    };
  } catch (e) {
    rmSync(tmp, { recursive: true, force: true });
    return fail("束の組み立て", e instanceof Error ? e.message : String(e), log);
  }
}

export function parseArgs(argv: string[]): MonthlyOptions {
  const val = (i: number, name: string): string => {
    const v = argv[i + 1];
    if (v === undefined || v.startsWith("--")) throw new Error(`${name} には値を渡してください`);
    return v;
  };
  const batchPass: string[] = [];
  let out = "";
  let publishDir = "";
  let prefecture = "gunma";
  let prefectureCode: string | undefined;
  let maxQaFailRatio = DEFAULT_MAX_QA_FAIL_RATIO;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--out") out = val(i++, a);
    else if (a === "--publish-dir") publishDir = val(i++, a);
    else if (a === "--prefecture") {
      prefecture = val(i++, a);
      batchPass.push(a, prefecture);
    } else if (a === "--prefecture-code") prefectureCode = val(i++, a);
    else if (a === "--max-qa-fail-ratio") {
      maxQaFailRatio = Number(val(i++, a));
      if (!(maxQaFailRatio >= 0 && maxQaFailRatio <= 1)) throw new Error("--max-qa-fail-ratio は 0 以上 1 以下にしてください");
    } else if (a === "--no-fetch") batchPass.push(a);
    else if (["--input", "--schools-file", "--schools-url", "--today", "--generation", "--concurrency"].includes(a)) batchPass.push(a, val(i++, a));
    else throw new Error(`知らない引数です: ${a}`);
  }
  if (out === "" || publishDir === "") throw new Error("使い方: node scripts/transit/run-monthly.ts --out <作業の置き場> --publish-dir <公開用の束の置き場> [...]");
  // 引数の検査と既定値は run-batch と同じものを使う
  const b = parseBatchArgs(["--out", out, ...batchPass]);
  const code = prefectureCode ?? prefectureCodeOf(prefecture);
  if (code === undefined) throw new Error(`県コードが分かりません。prefectures.json に県を足すか、--prefecture-code <2 桁> を渡してください（${prefecture}）`);
  return {
    out: b.out,
    publishDir: resolve(process.cwd(), publishDir),
    prefecture: b.prefecture,
    prefectureCode: code,
    input: b.input,
    fetchFeeds: b.fetchFeeds,
    schoolsFile: b.schoolsFile,
    schoolsUrl: b.schoolsUrl,
    today: b.today,
    generation: b.generation,
    concurrency: b.concurrency,
    maxQaFailRatio,
  };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const r = await runMonthly(parseArgs(process.argv.slice(2)));
    process.exitCode = r.ok ? 0 : 1;
  } catch (e) {
    console.error(e instanceof Error ? e.message : String(e));
    process.exitCode = 1;
  }
}
