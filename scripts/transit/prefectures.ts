// 県の一覧（prefectures.json）を読む。県を足す作業の入口（T10-02）。
// 県ごとに変わるもの（県コード・座標の外枠・時刻表の入手元の一覧ファイル・月次に含めるか）はここだけに置き、
// 取得・検証・バッチ・月次の各スクリプトは、県のスラッグ（例 gunma）を引数に受けてここを引く。
// 使い方: node scripts/transit/prefectures.ts --enabled-matrix   （月次 workflow の matrix 用 JSON を 1 行で出す）
//         node scripts/transit/prefectures.ts                    （一覧を人が読む形で出す）
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
export const REGISTRY_PATH = join(SCRIPT_DIR, "prefectures.json");

export interface PrefectureBounds {
  latMin: number;
  latMax: number;
  lonMin: number;
  lonMax: number;
}

export interface PrefectureEntry {
  slug: string;
  /** 県コード 2 桁（便数ファイルの名前） */
  code: string;
  name: string;
  bounds: PrefectureBounds;
  /** 入手元の一覧ファイル（この一覧ファイルのあるフォルダからの相対） */
  sourcesFile: string;
  /** true の県だけ月次の自動実行で回る */
  enabled: boolean;
}

export interface Registry {
  /** 一覧ファイルのあるフォルダ（sourcesFile の基準） */
  dir: string;
  prefectures: PrefectureEntry[];
}

const SLUG = /^[a-z][a-z0-9-]*$/;
const num = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

export function parseRegistry(json: unknown, dir: string): Registry {
  const list = (json as { prefectures?: unknown })?.prefectures;
  if (!Array.isArray(list)) throw new Error("prefectures.json に prefectures の配列がありません");
  const seenSlug = new Set<string>();
  const seenCode = new Set<string>();
  const prefectures = list.map((raw, i): PrefectureEntry => {
    const p = raw as Partial<PrefectureEntry>;
    const where = `prefectures[${i}]`;
    if (typeof p.slug !== "string" || !SLUG.test(p.slug)) throw new Error(`${where}: slug は英小文字の slug にしてください`);
    if (typeof p.code !== "string" || !/^\d{2}$/.test(p.code)) throw new Error(`${where}（${p.slug}）: code は 2 桁の数字の文字列にしてください`);
    if (typeof p.name !== "string" || p.name === "") throw new Error(`${where}（${p.slug}）: name がありません`);
    const b = p.bounds;
    if (!b || !num(b.latMin) || !num(b.latMax) || !num(b.lonMin) || !num(b.lonMax) || b.latMin >= b.latMax || b.lonMin >= b.lonMax) {
      throw new Error(`${where}（${p.slug}）: bounds が不正です（latMin < latMax・lonMin < lonMax の数値）`);
    }
    if (typeof p.sourcesFile !== "string" || p.sourcesFile === "" || /^([A-Za-z]:|\/|\\)/.test(p.sourcesFile) || p.sourcesFile.includes("..")) {
      throw new Error(`${where}（${p.slug}）: sourcesFile は一覧ファイルからの相対パスにしてください`);
    }
    if (typeof p.enabled !== "boolean") throw new Error(`${where}（${p.slug}）: enabled は true / false にしてください`);
    if (seenSlug.has(p.slug)) throw new Error(`slug が重複しています: ${p.slug}`);
    if (seenCode.has(p.code)) throw new Error(`県コードが重複しています: ${p.code}`);
    seenSlug.add(p.slug);
    seenCode.add(p.code);
    return { slug: p.slug, code: p.code, name: p.name, bounds: { ...b }, sourcesFile: p.sourcesFile, enabled: p.enabled };
  });
  return { dir, prefectures };
}

export function loadRegistry(path: string = REGISTRY_PATH): Registry {
  return parseRegistry(JSON.parse(readFileSync(path, "utf8")), dirname(resolve(path)));
}

/** 県を引く。一覧に無い県は、足し方を添えて失敗にする（黙って群馬などに倒さない） */
export function findPrefecture(reg: Registry, slug: string): PrefectureEntry {
  const p = reg.prefectures.find((x) => x.slug === slug);
  if (!p) {
    throw new Error(`県 ${slug} は prefectures.json にありません（足し方は docs/local/next-services/tasks/TEMPLATE-prefecture.md）。ある県: ${reg.prefectures.map((x) => x.slug).join(", ")}`);
  }
  return p;
}

export function sourcesPathFor(reg: Registry, p: PrefectureEntry): string {
  return resolve(reg.dir, p.sourcesFile);
}

export function enabledPrefectures(reg: Registry): PrefectureEntry[] {
  return reg.prefectures.filter((p) => p.enabled);
}

/** 月次 workflow の matrix（{"include":[{"slug":..,"code":..}]}）。有効な県が 0 件なら include は空 */
export function enabledMatrix(reg: Registry): { include: Array<{ slug: string; code: string }> } {
  return { include: enabledPrefectures(reg).map((p) => ({ slug: p.slug, code: p.code })) };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const reg = loadRegistry();
    if (process.argv.includes("--enabled-matrix")) console.log(JSON.stringify(enabledMatrix(reg)));
    else for (const p of reg.prefectures) console.log(`${p.slug}\t${p.code}\t${p.name}\t${p.enabled ? "月次あり" : "月次なし"}\t${p.sourcesFile}`);
  } catch (e) {
    console.error(e instanceof Error ? e.message : String(e));
    process.exitCode = 1;
  }
}
