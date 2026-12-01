// 県を足す作業が、県の一覧（prefectures.json）と県のスラッグの引数だけで回ることの検査（T10-02）。
// 合成の時刻表・合成の学校・合成の「県」2 つだけ。外部へ通信しない。実在の県の時刻表は取りに行かない。
// 見るもの: 2 県を同じコードで別々に回して束ができる・県ごとに座標の外枠が効く・県ごとに入手元の一覧が分かれる・
//          出力の置き場が県ごとに重ならない（月次 workflow の公開の段が、県ごとの置き場だけを入れ替えられる）・
//          実際の prefectures.json が正しい（群馬の中身が今までと同じ）。
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { checkSources, loadSources, loadSourcesFor, type Source } from "./fetch-sources.ts";
import { FIXTURE_DIR, SCHOOLS } from "./make-synthetic-gtfs.ts";
import {
  REGISTRY_PATH,
  enabledMatrix,
  findPrefecture,
  loadRegistry,
  parseRegistry,
  sourcesPathFor,
  type Registry,
} from "./prefectures.ts";
import { DEFAULT_MAX_QA_FAIL_RATIO, parseArgs, runMonthly, type MonthlyOptions } from "./run-monthly.ts";
import { makeZip } from "./test-zip.ts";
import { GUNMA_BOUNDS } from "./validate-gtfs.ts";

// 合成の町（太平洋上）の座標を、合成の県 A・B それぞれの外枠の中へ平行移動して使う（名前は合成のまま）。
// 県 A は群馬の範囲の中、県 B は別の場所（群馬の外）。
const SHIFT_A = { lat: 6.4, lon: -26.0 };
const SHIFT_B = { lat: 4.6, lon: -24.5 };
const BOUNDS_A = { latMin: 35.9, latMax: 37.15, lonMin: 138.3, lonMax: 139.8 };
const BOUNDS_B = { latMin: 34.0, latMax: 35.2, lonMin: 140.0, lonMax: 141.0 };

function writeInput(dir: string, shift: { lat: number; lon: number }): void {
  mkdirSync(dir, { recursive: true });
  const files: Record<string, string> = {};
  for (const f of readdirSync(FIXTURE_DIR).filter((x) => x.endsWith(".txt"))) files[f] = readFileSync(join(FIXTURE_DIR, f), "utf8");
  files["stops.txt"] = files["stops.txt"]
    .split("\n")
    .map((line, i) => {
      if (i === 0 || line.trim() === "") return line;
      const c = line.split(",");
      c[2] = (Number(c[2]) + shift.lat).toFixed(6);
      c[3] = (Number(c[3]) + shift.lon).toFixed(6);
      return c.join(",");
    })
    .join("\n");
  const zip = makeZip(files);
  writeFileSync(join(dir, "syn.zip"), zip);
  writeFileSync(
    join(dir, "run-manifest.json"),
    JSON.stringify({
      date: "2030-01-01",
      entries: [
        { id: "syn", url: "https://example.invalid/syn.zip", file: "syn.zip", sha256: "0".repeat(64), bytes: zip.length, fetchedAt: "2030-01-01T00:00:00.000Z", license: "合成ライセンス", attribution: "出典: 合成" },
      ],
    }),
  );
}

function writeSchools(file: string, shift: { lat: number; lon: number }): void {
  writeFileSync(
    file,
    JSON.stringify({ schools: SCHOOLS.map((s) => ({ id: s.id, name: s.name, city: "合成市", latitude: s.lat + shift.lat, longitude: s.lon + shift.lon })) }),
  );
}

const walk = (dir: string, base = dir): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? walk(join(dir, e.name), base) : [join(dir, e.name).slice(base.length + 1).replaceAll("\\", "/")],
  );

describe("県を足す作業（合成の 2 県）", () => {
  let root: string;
  let registry: Registry;
  let n = 0;
  const lines: string[] = [];
  const dirs = (slug: string) => ({ input: join(root, `gtfs-${slug}`), schools: join(root, `schools-${slug}.json`) });
  const monthly = (slug: string, code: string, extra: Partial<MonthlyOptions> = {}): MonthlyOptions => {
    const k = n++;
    const d = dirs(slug);
    return {
      out: join(root, `out-${k}`),
      publishDir: join(root, `pub-${slug}-${k}`),
      prefecture: slug,
      prefectureCode: code,
      fetchFeeds: false,
      concurrency: 1,
      maxQaFailRatio: DEFAULT_MAX_QA_FAIL_RATIO,
      input: d.input,
      schoolsFile: d.schools,
      // 座標の外枠は渡さない（県の一覧から引かれることを見る）
      batch: { today: "20300101", registry, validate: { holidays: new Set<string>(), until: "20301231" } },
      log: (l) => lines.push(l),
      ...extra,
    };
  };

  before(() => {
    root = mkdtempSync(join(tmpdir(), "multi-pref-"));
    writeInput(dirs("syn-a").input, SHIFT_A);
    writeInput(dirs("syn-b").input, SHIFT_B);
    writeSchools(dirs("syn-a").schools, SHIFT_A);
    writeSchools(dirs("syn-b").schools, SHIFT_B);
    // 県ごとの入手元の一覧（別々のファイル）。入手元の operator 名で、どちらの一覧が読まれたかを見分ける
    const src = (operator: string) =>
      JSON.stringify({
        sources: [
          { id: "syn", operator, scope: "合成", url: "https://example.invalid/syn.zip", license: "CC BY 4.0", licenseUrl: "https://creativecommons.org/licenses/by/4.0/deed.ja", attribution: "出典: 合成", attributionConfirmed: false, enabled: true, acquire: "direct", checked: "2030-01-01" },
        ],
      });
    writeFileSync(join(root, "sources-a.json"), src("合成事業者A"));
    mkdirSync(join(root, "sources"), { recursive: true });
    writeFileSync(join(root, "sources", "syn-b.json"), src("合成事業者B"));
    writeFileSync(
      join(root, "prefectures.json"),
      JSON.stringify({
        prefectures: [
          { slug: "syn-a", code: "98", name: "合成県A", bounds: BOUNDS_A, sourcesFile: "sources-a.json", enabled: true },
          { slug: "syn-b", code: "99", name: "合成県B", bounds: BOUNDS_B, sourcesFile: "sources/syn-b.json", enabled: true },
          { slug: "syn-off", code: "97", name: "合成県C", bounds: BOUNDS_B, sourcesFile: "sources/syn-b.json", enabled: false },
        ],
      }),
    );
    registry = loadRegistry(join(root, "prefectures.json"));
  });
  after(() => rmSync(root, { recursive: true, force: true }));

  it("2 県を県のスラッグと県コードだけで回すと、県ごとに別の置き場へ束ができる", async () => {
    const a = monthly("syn-a", "98");
    const b = monthly("syn-b", "99");
    const ra = await runMonthly(a);
    const rb = await runMonthly(b);
    assert.equal(ra.ok, true, lines.join("\n"));
    assert.equal(rb.ok, true, lines.join("\n"));
    const fa = walk(a.publishDir);
    const fb = walk(b.publishDir);
    assert.deepEqual(
      fa.sort(),
      ["transit/reach/syn-a/reach-index.json", ...SCHOOLS.map((s) => `transit/reach/syn-a/${s.id}.bin`), "transit/stop-frequency/98.json"].sort(),
    );
    assert.deepEqual(
      fb.sort(),
      ["transit/reach/syn-b/reach-index.json", ...SCHOOLS.map((s) => `transit/reach/syn-b/${s.id}.bin`), "transit/stop-frequency/99.json"].sort(),
    );
    // 2 県の置き場は 1 つも重ならない（公開の段が県ごとの置き場だけを入れ替えても、ほかの県を壊さない）
    assert.deepEqual(fa.filter((f) => fb.includes(f)), []);
    const ia = JSON.parse(readFileSync(join(a.publishDir, "transit/reach/syn-a/reach-index.json"), "utf8"));
    const ib = JSON.parse(readFileSync(join(b.publishDir, "transit/reach/syn-b/reach-index.json"), "utf8"));
    assert.equal(ia.prefecture, "syn-a");
    assert.equal(ib.prefecture, "syn-b");
    assert.equal(ia.schools.length, SCHOOLS.length);
    assert.equal(ib.schools.length, SCHOOLS.length);
  });

  it("座標の外枠は県の一覧から引かれる（県 A の時刻表を県 B として回すと範囲外で失敗する）", async () => {
    const wrong = monthly("syn-b", "99", { input: dirs("syn-a").input, schoolsFile: dirs("syn-a").schools });
    const r = await runMonthly(wrong);
    assert.equal(r.ok, false);
    assert.equal(r.failedStep, "取得・検証・計算");
    const report = JSON.parse(readFileSync(join(wrong.out, "work", "validation-report.json"), "utf8"));
    const w = report.feeds[0].warnings.find((x: { code: string }) => x.code === "stop_out_of_range");
    assert.ok(w, "範囲外の警告が出る");
    assert.match(w.message, /合成県B/); // 県の名前が警告に出る（群馬県の決め打ちではない）
  });

  it("入手元の一覧は県ごとに別ファイルで、県のスラッグで引き分けられる", () => {
    assert.equal(loadSourcesFor("syn-a", registry)[0].operator, "合成事業者A");
    assert.equal(loadSourcesFor("syn-b", registry)[0].operator, "合成事業者B");
    assert.notEqual(sourcesPathFor(registry, findPrefecture(registry, "syn-a")), sourcesPathFor(registry, findPrefecture(registry, "syn-b")));
  });

  it("一覧に無い県は、黙って別の県に倒さず、足し方を添えて失敗する", async () => {
    assert.throws(() => findPrefecture(registry, "nowhere"), /TEMPLATE-prefecture/);
    assert.throws(() => loadSourcesFor("nowhere", registry), /prefectures\.json にありません/);
    const o = monthly("nowhere", "55", { input: dirs("syn-a").input, schoolsFile: dirs("syn-a").schools });
    const r = await runMonthly(o);
    assert.equal(r.ok, false);
    assert.match(r.reason ?? "", /prefectures\.json にありません/);
  });

  it("取り込みの条件: 許可外のライセンス・出典が未確認・登録が要る入手元は enabled にできない", () => {
    const ok = loadSourcesFor("syn-a", registry)[0];
    checkSources([ok]);
    const bad = (x: Partial<Source>) => () => checkSources([{ ...ok, ...x }]);
    assert.throws(bad({ license: "CC BY 2.1 JP" }), /ライセンス/);
    assert.throws(bad({ attribution: "未確認" }), /出典の指定文言/);
    assert.throws(bad({ url: "http://example.invalid/a.zip" }), /https/);
    assert.throws(bad({ acquire: "registration" }), /登録/);
    // 無効（enabled: false）の入手元は条件を見ない（理由つきで残してよい）
    checkSources([{ ...ok, enabled: false, license: "CC BY 2.1 JP", attribution: "未確認", acquire: "registration" }]);
  });

  it("月次の matrix には enabled な県だけが入る", () => {
    assert.deepEqual(enabledMatrix(registry), { include: [{ slug: "syn-a", code: "98" }, { slug: "syn-b", code: "99" }] });
    assert.deepEqual(enabledMatrix({ dir: registry.dir, prefectures: [] }), { include: [] });
  });

  it("引数: 県のスラッグだけで県コードが決まる（一覧に無ければ --prefecture-code が要る）", () => {
    assert.equal(parseArgs(["--out", "a", "--publish-dir", "b", "--prefecture", "gunma"]).prefectureCode, "10");
    assert.throws(() => parseArgs(["--out", "a", "--publish-dir", "b", "--prefecture", "syn-a"]), /prefectures\.json/);
  });

  it("県の一覧の検査: 重複・不正な値を拒む", () => {
    const base = { slug: "x", code: "11", name: "県", bounds: BOUNDS_A, sourcesFile: "s.json", enabled: true };
    assert.throws(() => parseRegistry({ prefectures: [base, { ...base, slug: "y" }] }, "."), /県コードが重複/);
    assert.throws(() => parseRegistry({ prefectures: [base, { ...base, code: "12" }] }, "."), /slug が重複/);
    assert.throws(() => parseRegistry({ prefectures: [{ ...base, code: "1" }] }, "."), /code は 2 桁/);
    assert.throws(() => parseRegistry({ prefectures: [{ ...base, bounds: { ...BOUNDS_A, latMin: 40 } }] }, "."), /bounds が不正/);
    assert.throws(() => parseRegistry({ prefectures: [{ ...base, sourcesFile: "../x.json" }] }, "."), /相対パス/);
    assert.throws(() => parseRegistry({ prefectures: [{ ...base, enabled: "yes" }] }, "."), /enabled/);
  });
});

describe("実際の prefectures.json（群馬の中身は今までと同じ）", () => {
  it("群馬は県コード 10・今までの座標の外枠・今までの入手元の一覧で、月次に含まれる", () => {
    const reg = loadRegistry(REGISTRY_PATH);
    const g = findPrefecture(reg, "gunma");
    assert.equal(g.code, "10");
    assert.deepEqual(g.bounds, GUNMA_BOUNDS);
    assert.equal(g.enabled, true);
    assert.equal(g.sourcesFile, "transit-sources.json");
    assert.deepEqual(loadSourcesFor("gunma", reg), loadSources());
    assert.deepEqual(enabledMatrix(reg).include.find((x) => x.slug === "gunma"), { slug: "gunma", code: "10" });
  });
});
