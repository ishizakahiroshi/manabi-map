// 時刻表データ（GTFS）の取得スクリプト。transit-sources.json の enabled: true だけを対象にする。
// 使い方: node scripts/transit/fetch-sources.ts [--prefecture gunma]  （dry-run: 対象一覧を出すだけ。県は prefectures.json のスラッグ）
//         node scripts/transit/fetch-sources.ts --dry-run        （同上）
//         node scripts/transit/fetch-sources.ts [--prefecture gunma] --apply [--out <dir>]
// --apply のときだけ取得し、<out>/<id>.zip と <out>/run-manifest.json を書く。
// 同じ out（既定は日付つき）に取得済みの入手元は取り直さない（1日1回以下。一時的な失敗のときだけ 3 回まで試す）。APIキーは使わない。
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { findPrefecture, loadRegistry, sourcesPathFor, type Registry } from "./prefectures.ts";

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(SCRIPT_DIR, "..", "..");
export const SOURCES_PATH = join(SCRIPT_DIR, "transit-sources.json");
export const USER_AGENT = "transit-data-fetcher/1.0 (open-data GTFS monthly fetch)";
export const MAX_BYTES = 200 * 1024 * 1024;
export const MANIFEST_NAME = "run-manifest.json";

export interface Source {
  id: string;
  operator: string;
  scope: string;
  url: string;
  license: string;
  licenseUrl: string;
  attribution: string;
  attributionConfirmed: boolean;
  enabled: boolean;
  disabledReason?: string;
  acquire: string;
  checked: string;
}

export interface ManifestEntry {
  id: string;
  url: string;
  file: string;
  sha256: string;
  bytes: number;
  fetchedAt: string;
  license: string;
  attribution: string;
}

export interface Manifest {
  date: string;
  entries: ManifestEntry[];
}

export interface Options {
  apply: boolean;
  out: string;
  /** 県のスラッグ（prefectures.json）。入手元の一覧ファイルを決める（CLI だけが使う。run には要らない） */
  prefecture?: string;
}

/** 取り込んでよいライセンス（G1 の方針。PLAN.md 方針変更 14）。これ以外（CC BY 2.1 JP など）は enabled にできない */
export const ALLOWED_LICENSES: readonly string[] = ["CC BY 4.0", "CC0 1.0"];

/**
 * enabled な入手元が、取り込みの条件を満たすか確かめる。満たさなければ全部の問題を並べて失敗にする。
 * 条件: 許可されたライセンス・出典の指定文言が書いてある（未確認でない）・https の URL・登録が要る入手元でない。
 */
export function checkSources(sources: Source[]): void {
  const problems: string[] = [];
  for (const s of sources.filter((x) => x.enabled)) {
    if (!ALLOWED_LICENSES.includes(s.license)) problems.push(`${s.id}: ライセンス「${s.license}」は取り込めません（許可: ${ALLOWED_LICENSES.join(" / ")}）`);
    if (s.attribution.trim() === "" || s.attribution.trim() === "未確認") problems.push(`${s.id}: 出典の指定文言が未確認です`);
    if (!s.url.startsWith("https://")) problems.push(`${s.id}: URL が https ではありません`);
    if (s.acquire.startsWith("registration")) problems.push(`${s.id}: 登録が要る入手元は取得しません（enabled を false に）`);
  }
  if (problems.length > 0) throw new Error(`入手元の一覧が取り込みの条件を満たしません:\n${problems.join("\n")}`);
}

/** 県の入手元の一覧を読む（県ごとに一覧ファイルが分かれる。一覧に無い県・条件を満たさない入手元は失敗） */
export function loadSourcesFor(prefecture: string, registry: Registry = loadRegistry()): Source[] {
  const sources = loadSources(sourcesPathFor(registry, findPrefecture(registry, prefecture)));
  checkSources(sources);
  return sources;
}

export interface Deps {
  fetch: typeof fetch;
  now: () => Date;
  log: (line: string) => void;
  /** 待ち時間の差し替え（テスト用） */
  sleep?: (ms: number) => Promise<void>;
}

/** やり直す前の待ち時間。最初の 1 回とあわせて 3 回まで試す */
const RETRY_WAITS_MS: readonly number[] = [5_000, 20_000];

/**
 * URL の中身を取る。5xx・429・通信エラー・時間切れは一時的な失敗とみなして、間を空けて 3 回まで試す
 * （月 1 回の実行なので、配布元の数秒の不調でその月の更新を飛ばさないため）。ほかの 4xx はすぐ失敗にする。
 */
export async function fetchBytes(url: string, label: string, timeoutMs: number, deps: Pick<Deps, "fetch" | "log" | "sleep">): Promise<Buffer> {
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((done) => setTimeout(done, ms)));
  for (let attempt = 0; ; attempt++) {
    let error: Error;
    let retryable = true;
    try {
      const res = await deps.fetch(url, {
        headers: { "User-Agent": USER_AGENT },
        redirect: "follow",
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (res.ok) return Buffer.from(await res.arrayBuffer());
      error = new Error(`${label}: HTTP ${res.status}`);
      retryable = res.status >= 500 || res.status === 429;
    } catch (e) {
      error = new Error(`${label}: ${e instanceof Error ? e.message : String(e)}`);
    }
    if (!retryable || attempt >= RETRY_WAITS_MS.length) throw error;
    deps.log(`retry  ${error.message}（${RETRY_WAITS_MS[attempt] / 1000} 秒後にやり直す）`);
    await sleep(RETRY_WAITS_MS[attempt]);
  }
}

export function loadSources(path: string = SOURCES_PATH): Source[] {
  const json = JSON.parse(readFileSync(path, "utf8")) as { sources: Source[] };
  return json.sources;
}

export function dateStamp(d: Date): string {
  return d.toISOString().slice(0, 10);
}

export function parseArgs(argv: string[], now: Date): Options {
  let apply = false;
  let out: string | undefined;
  let prefecture = "gunma";
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--prefecture") {
      prefecture = argv[++i] ?? "";
      if (!/^[a-z][a-z0-9-]*$/.test(prefecture)) throw new Error("--prefecture は英小文字の slug（例 gunma）にしてください");
    } else if (a === "--apply") apply = true;
    else if (a === "--dry-run") apply = false;
    else if (a === "--out") {
      out = argv[++i];
      if (!out) throw new Error("--out にはフォルダを渡してください");
    } else throw new Error(`知らない引数です: ${a}`);
  }
  const dir = out ?? join(".cache", "transit", dateStamp(now));
  return { apply, out: isAbsolute(dir) ? dir : resolve(REPO_ROOT, dir), prefecture };
}

function readManifest(dir: string, date: string): Manifest {
  const p = join(dir, MANIFEST_NAME);
  if (!existsSync(p)) return { date, entries: [] };
  return JSON.parse(readFileSync(p, "utf8")) as Manifest;
}

export async function run(sources: Source[], opts: Options, deps: Deps): Promise<Manifest> {
  const targets = sources.filter((s) => s.enabled);
  for (const s of sources.filter((x) => !x.enabled)) {
    deps.log(`skip   ${s.id}: ${s.disabledReason ?? "enabled: false"}`);
  }
  const date = dateStamp(deps.now());
  if (!opts.apply) {
    deps.log(`dry-run: 対象 ${targets.length} 件（--apply で取得。出力先 ${opts.out}）`);
    for (const s of targets) deps.log(`target ${s.id}  ${s.url}  [${s.license}]`);
    return { date, entries: [] };
  }
  mkdirSync(opts.out, { recursive: true });
  const manifest = readManifest(opts.out, date);
  for (const s of targets) {
    if (manifest.entries.some((e) => e.id === s.id)) {
      deps.log(`keep   ${s.id}: 取得済みのため取り直さない`);
      continue;
    }
    const buf = await fetchBytes(s.url, s.id, 120_000, deps);
    if (buf.length === 0) throw new Error(`${s.id}: 空の応答`);
    if (buf.length > MAX_BYTES) throw new Error(`${s.id}: 大きすぎます (${buf.length} bytes)`);
    const file = `${s.id}.zip`;
    writeFileSync(join(opts.out, file), buf);
    manifest.entries.push({
      id: s.id,
      url: s.url,
      file,
      sha256: createHash("sha256").update(buf).digest("hex"),
      bytes: buf.length,
      fetchedAt: deps.now().toISOString(),
      license: s.license,
      attribution: s.attribution,
    });
    // 1件ごとに書く（途中で失敗しても、取れた分は次回取り直さない）
    writeFileSync(join(opts.out, MANIFEST_NAME), `${JSON.stringify(manifest, null, 2)}\n`);
    deps.log(`fetch  ${s.id}: ${buf.length} bytes`);
  }
  writeFileSync(join(opts.out, MANIFEST_NAME), `${JSON.stringify(manifest, null, 2)}\n`);
  return manifest;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const now = () => new Date();
    const opts = parseArgs(process.argv.slice(2), now());
    await run(loadSourcesFor(opts.prefecture ?? "gunma"), opts, { fetch, now, log: (l) => console.log(l) });
  } catch (e) {
    console.error(e instanceof Error ? e.message : String(e));
    process.exit(1);
  }
}
