// 時刻表データ（GTFS）の取得スクリプト。transit-sources.json の enabled: true だけを対象にする。
// 使い方: node scripts/transit/fetch-sources.ts                  （dry-run: 対象一覧を出すだけ）
//         node scripts/transit/fetch-sources.ts --dry-run        （同上）
//         node scripts/transit/fetch-sources.ts --apply [--out <dir>]
// --apply のときだけ取得し、<out>/<id>.zip と <out>/run-manifest.json を書く。
// 同じ out（既定は日付つき）に取得済みの入手元は取り直さない（1日1回以下）。APIキーは使わない。
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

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
}

export interface Deps {
  fetch: typeof fetch;
  now: () => Date;
  log: (line: string) => void;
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
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--apply") apply = true;
    else if (a === "--dry-run") apply = false;
    else if (a === "--out") {
      out = argv[++i];
      if (!out) throw new Error("--out にはフォルダを渡してください");
    } else throw new Error(`知らない引数です: ${a}`);
  }
  const dir = out ?? join(".cache", "transit", dateStamp(now));
  return { apply, out: isAbsolute(dir) ? dir : resolve(REPO_ROOT, dir) };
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
    const res = await deps.fetch(s.url, {
      headers: { "User-Agent": USER_AGENT },
      redirect: "follow",
    });
    if (!res.ok) throw new Error(`${s.id}: HTTP ${res.status}`);
    const buf = Buffer.from(await res.arrayBuffer());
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
    await run(loadSources(), opts, { fetch, now, log: (l) => console.log(l) });
  } catch (e) {
    console.error(e instanceof Error ? e.message : String(e));
    process.exit(1);
  }
}
