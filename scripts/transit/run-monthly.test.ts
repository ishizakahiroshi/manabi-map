// run-monthly の検査（合成の時刻表と合成の学校だけ。外部へ通信しない）。
// 見るもの: 取得済みの時刻表 → 計算 → QA → 容量検査 → 便数 → 公開用の束、の一巡。どこかで失敗したら束を作らないこと。引数。
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { FIXTURE_DIR, SCHOOLS } from "./make-synthetic-gtfs.ts";
import { BUDGET_SCRIPT, DEFAULT_MAX_QA_FAIL_RATIO, parseArgs, runMonthly, type MonthlyOptions } from "./run-monthly.ts";
import { fileURLToPath } from "node:url";
import { haversine } from "../../web/src/lib/haversine.ts";
import { cellCenter, decodeReachGrid, reachClassAtLatLng } from "./reach-grid.ts";
import { GUNMA_BOUNDS } from "./validate-gtfs.ts";

/** 無圧縮の小さな zip（readZip が読める最小の形。run-batch.test.ts と同じ） */
function makeZip(files: Record<string, string>): Buffer {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const [n, text] of Object.entries(files)) {
    const name = Buffer.from(n, "utf8");
    const data = Buffer.from(text, "utf8");
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(name.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt32LE(data.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt32LE(offset, 42);
    locals.push(local, name, data);
    centrals.push(central, name);
    offset += 30 + name.length + data.length;
  }
  const cd = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(centrals.length / 2, 8);
  end.writeUInt16LE(centrals.length / 2, 10);
  end.writeUInt32LE(cd.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, cd, end]);
}

// 合成の町は太平洋上（到達圏の格子と県の範囲の外）なので、全体の一巡では座標だけを群馬の範囲の中へ平行移動して使う（名前は合成のまま）
const SHIFT = { lat: 6.4, lon: -26.0 };
const shiftedSchools = SCHOOLS.map((s) => ({ ...s, lat: s.lat + SHIFT.lat, lon: s.lon + SHIFT.lon }));

function writeInput(dir: string, shift: boolean): void {
  mkdirSync(dir, { recursive: true });
  const files: Record<string, string> = {};
  for (const f of readdirSync(FIXTURE_DIR).filter((x) => x.endsWith(".txt"))) files[f] = readFileSync(join(FIXTURE_DIR, f), "utf8");
  if (shift) {
    files["stops.txt"] = files["stops.txt"]
      .split("\n")
      .map((line, i) => {
        if (i === 0 || line.trim() === "") return line;
        const c = line.split(",");
        c[2] = (Number(c[2]) + SHIFT.lat).toFixed(6);
        c[3] = (Number(c[3]) + SHIFT.lon).toFixed(6);
        return c.join(",");
      })
      .join("\n");
  }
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

describe("run-monthly", () => {
  let root: string;
  let n = 0;
  let input: string;
  let inputFar: string;
  let schoolsFile: string;
  const lines: string[] = [];
  const opts = (extra: Partial<MonthlyOptions> = {}): MonthlyOptions => {
    const k = n++;
    return {
      out: join(root, `out-${k}`),
      publishDir: join(root, `pub-${k}`),
      prefecture: "syn",
      prefectureCode: "99",
      fetchFeeds: false,
      concurrency: 1,
      maxQaFailRatio: DEFAULT_MAX_QA_FAIL_RATIO,
      input,
      schoolsFile,
      batch: { today: "20300101", validate: { bounds: GUNMA_BOUNDS, holidays: new Set<string>(), until: "20301231" } },
      log: (l) => lines.push(l),
      ...extra,
    };
  };
  const walk = (dir: string, base = dir): string[] =>
    readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
      e.isDirectory() ? walk(join(dir, e.name), base) : [join(dir, e.name).slice(base.length + 1).replaceAll("\\", "/")],
    );

  before(() => {
    root = mkdtempSync(join(tmpdir(), "run-monthly-"));
    input = join(root, "gtfs");
    writeInput(input, true);
    inputFar = join(root, "gtfs-far");
    writeInput(inputFar, false);
    schoolsFile = join(root, "schools.json");
    writeFileSync(
      schoolsFile,
      JSON.stringify({ schools: shiftedSchools.map((s) => ({ id: s.id, name: s.name, city: "合成市", latitude: s.lat, longitude: s.lon })) }),
    );
  });
  after(() => rmSync(root, { recursive: true, force: true }));

  it("取得済みの時刻表から、公開用の束（索引・合格校の .bin・便数）が一巡で作られる", async () => {
    const o = opts();
    const r = await runMonthly(o);
    assert.equal(r.ok, true, lines.join("\n"));
    assert.equal(r.summary?.published, SCHOOLS.length);
    const files = walk(o.publishDir);
    const want = [
      "transit/reach/syn/reach-index.json",
      ...SCHOOLS.map((s) => `transit/reach/syn/${s.id}.bin`),
      "transit/stop-frequency/99.json",
    ].sort();
    assert.deepEqual(files.sort(), want);
    // 作業用・QA の結果・run-manifest は束に入らない
    assert.ok(!files.some((f) => /qa-result|run-manifest|work|done/.test(f)));
    const index = JSON.parse(readFileSync(join(o.publishDir, "transit/reach/syn/reach-index.json"), "utf8"));
    assert.equal(index.format, "reach-index-1");
    assert.equal(index.schools.length, SCHOOLS.length);
    for (const s of index.schools) assert.ok(existsSync(join(o.publishDir, "transit/reach/syn", s.file)));
    const freq = JSON.parse(readFileSync(join(o.publishDir, "transit/stop-frequency/99.json"), "utf8"));
    assert.equal(freq.version, 1);
    assert.ok(!existsSync(`${o.publishDir}.partial`));
  });

  it("同じ入力で 2 回回すと、.bin と便数は同じバイト列（索引の generatedAt だけが違う）", async () => {
    const a = opts();
    const b = opts();
    assert.equal((await runMonthly(a)).ok, true);
    assert.equal((await runMonthly(b)).ok, true);
    const bins = (d: string) => walk(d).filter((f) => f.endsWith(".bin")).sort().map((f) => readFileSync(join(d, f)).toString("hex"));
    assert.deepEqual(bins(a.publishDir), bins(b.publishDir));
    const freq = (d: string) => readFileSync(join(d, "transit/stop-frequency/99.json"), "utf8");
    assert.equal(freq(a.publishDir), freq(b.publishDir));
  });

  it("公開用の置き場がすでにあれば、何も書かずに失敗する", async () => {
    const o = opts();
    mkdirSync(o.publishDir);
    const r = await runMonthly(o);
    assert.equal(r.ok, false);
    assert.equal(r.failedStep, "入力");
    assert.deepEqual(readdirSync(o.publishDir), []);
  });

  it("計算で失敗した学校があれば（run-batch の終了コード 2）束を作らない", async () => {
    const o = opts({ batch: { ...opts().batch, failIds: [SCHOOLS[0].id] } });
    const r = await runMonthly(o);
    assert.equal(r.ok, false);
    assert.equal(r.failedStep, "取得・検証・計算");
    assert.ok(!existsSync(o.publishDir));
    assert.ok(!existsSync(`${o.publishDir}.partial`));
  });

  it("時刻表の検証が通らなければ（合成の座標は日本の外）束を作らない", async () => {
    const o = opts({ input: inputFar });
    const r = await runMonthly(o);
    assert.equal(r.ok, false);
    assert.equal(r.failedStep, "取得・検証・計算");
    assert.ok(!existsSync(o.publishDir));
  });

  // 期限の切れた事業者（old）と期限内の事業者（syn）を並べる。old の停留所と学校 OLD1 は、syn から約 33km 北に置く
  const NORTH = 0.3;
  function writeTwoFeeds(dir: string, oldEnd: string, breakOld = false): void {
    writeInput(dir, true);
    const files: Record<string, string> = {};
    for (const f of readdirSync(FIXTURE_DIR).filter((x) => x.endsWith(".txt"))) files[f] = readFileSync(join(FIXTURE_DIR, f), "utf8");
    files["stops.txt"] = files["stops.txt"]
      .split("\n")
      .map((line, i) => {
        if (i === 0 || line.trim() === "") return line;
        const c = line.split(",");
        c[2] = (Number(c[2]) + SHIFT.lat + NORTH).toFixed(6);
        c[3] = (Number(c[3]) + SHIFT.lon).toFixed(6);
        return c.join(",");
      })
      .join("\n");
    for (const f of ["calendar.txt", "feed_info.txt"]) files[f] = files[f].replaceAll("20300101", "20290101").replaceAll("20301231", oldEnd);
    if (breakOld) files["routes.txt"] = files["routes.txt"].split("\n")[0] + "\n";
    const zip = makeZip(files);
    writeFileSync(join(dir, "old.zip"), zip);
    const path = join(dir, "run-manifest.json");
    const manifest = JSON.parse(readFileSync(path, "utf8"));
    manifest.entries.push({ ...manifest.entries[0], id: "old", url: "https://example.invalid/old.zip", file: "old.zip", bytes: zip.length, attribution: "出典: 合成の古い事業者" });
    writeFileSync(path, JSON.stringify(manifest));
  }
  const oldSchool = { ...shiftedSchools[0], id: "OLD1", lat: shiftedSchools[0].lat + NORTH };
  const twoFeeds = (name: string, oldEnd: string, breakOld = false) => {
    const dir = join(root, name);
    writeTwoFeeds(dir, oldEnd, breakOld);
    const schools = join(root, `${name}.json`);
    writeFileSync(
      schools,
      JSON.stringify({ schools: [...shiftedSchools, oldSchool].map((s) => ({ id: s.id, name: s.name, city: "合成市", latitude: s.lat, longitude: s.lon })) }),
    );
    const own: string[] = [];
    return { own, o: opts({ input: dir, schoolsFile: schools, log: (l) => own.push(l) }) };
  };
  const published = (o: MonthlyOptions) => ({
    index: JSON.parse(readFileSync(join(o.publishDir, "transit/reach/syn/reach-index.json"), "utf8")),
    freq: JSON.parse(readFileSync(join(o.publishDir, "transit/stop-frequency/99.json"), "utf8")),
    bin: (id: string) => readFileSync(join(o.publishDir, `transit/reach/syn/${id}.bin`)).toString("hex"),
  });

  it("1 つの事業者だけ期限が切れていたら、その事業者を外して、残りで束を作る", async () => {
    const both = twoFeeds("two-valid", "20301231");
    assert.equal((await runMonthly(both.o)).ok, true, both.own.join("\n"));
    const { own, o } = twoFeeds("two-expired", "20291231");
    const r = await runMonthly(o);
    assert.equal(r.ok, true, own.join("\n"));
    const before = published(both.o);
    const after = published(o);

    // 期限内の事業者の学校は、2 つとも期限内のときと同じ結果
    for (const s of SCHOOLS) {
      assert.equal(after.bin(s.id), before.bin(s.id));
      assert.deepEqual(after.freq.schools[s.id], before.freq.schools[s.id]);
    }
    // 出典から、外した事業者が消える（使っていない時刻表を出典に書かない）
    const attributions = (x: { sources: Array<{ attribution: string }> }) => x.sources.map((s) => s.attribution).sort();
    assert.deepEqual(attributions(before.index), ["出典: 合成", "出典: 合成の古い事業者"]);
    assert.deepEqual(attributions(after.index), ["出典: 合成"]);
    assert.deepEqual(attributions(after.freq), ["出典: 合成"]);
    assert.equal(after.index.validTo, "2030-12-31");

    // 外した地域の学校: 便数は出さず、到達圏は学校から歩ける所（約 2km）だけになる。その外は画面が従来の推計に戻す
    assert.ok(before.freq.schools.OLD1);
    assert.equal(after.freq.schools.OLD1, undefined);
    const { grid, farthestKm } = reachOf(o, "OLD1");
    assert.ok(farthestKm <= 2, `${farthestKm} km`);
    assert.ok(reachOf(both.o, "OLD1").farthestKm > 2);
    assert.equal(reachClassAtLatLng(grid, oldSchool.lat, oldSchool.lon), 30);

    // 外した事業者と期限を、警告で 1 行知らせる
    // GitHub Actions の中では、同じ警告が注釈（::warning::）の形で出る
    const warns = own.filter((l) => /^(?:警告: |::warning::)/.test(l) && l.includes("old"));
    assert.equal(warns.length, 1, own.join("\n"));
    assert.match(warns[0], /20291231/);
    assert.match(warns[0], /外して/);
    // 取得した置き場は書き換えない
    assert.deepEqual(readdirSync(o.input as string).sort(), ["old.zip", "run-manifest.json", "syn.zip"]);
  });

  const reachOf = (o: MonthlyOptions, id: string) => {
    const grid = decodeReachGrid(readFileSync(join(o.publishDir, `transit/reach/syn/${id}.bin`)));
    let farthestKm = 0;
    for (let di = 0; di < grid.h; di++) {
      for (let dj = 0; dj < grid.w; dj++) {
        if (grid.codes[di * grid.w + dj] === 0) continue;
        farthestKm = Math.max(farthestKm, haversine({ lat: oldSchool.lat, lng: oldSchool.lon }, cellCenter(grid.i0 + di, grid.j0 + dj)));
      }
    }
    return { grid, farthestKm };
  };

  it("期限切れのほかにも誤りのある時刻表や、全部の期限切れは、今までどおり止めて束を作らない", async () => {
    const broken = twoFeeds("two-broken", "20291231", true);
    const r = await runMonthly(broken.o);
    assert.equal(r.ok, false);
    assert.match(r.reason ?? "", /検証で error: old/);
    assert.ok(!existsSync(broken.o.publishDir));

    const o = opts({ batch: { today: "20310101", validate: { bounds: GUNMA_BOUNDS, holidays: new Set<string>(), until: "20311231" } } });
    const all = await runMonthly(o);
    assert.equal(all.ok, false);
    assert.match(all.reason ?? "", /期限/);
    assert.ok(!existsSync(o.publishDir));
  });

  it("内閣府の一覧と突き合わせていない年の祝日を使ったら、記録に警告を 1 行出して止めない", async () => {
    const own: string[] = [];
    // 祝日の一覧を渡さず、法律の決まりから計算した 2030 年の祝日を使う。突き合わせ済みを 2029 年までとして、2030 年を「まだ」にする
    const o = opts({
      batch: { today: "20300101", validate: { bounds: GUNMA_BOUNDS, until: "20301231", holidaysConfirmedThrough: 2029 } },
      log: (l) => own.push(l),
    });
    const r = await runMonthly(o);
    assert.equal(r.ok, true, own.join("\n"));
    assert.ok(existsSync(o.publishDir));
    const warns = own.filter((l) => l.includes("祝日は法律の決まりから計算した値で"));
    assert.equal(warns.length, 1, own.join("\n"));
    assert.match(warns[0], /^警告: 2030 年の祝日は法律の決まりから計算した値で、内閣府の公表とはまだ突き合わせていない/);
  });

  it("容量検査が失敗したら束を作らない", async () => {
    const o = opts({ budgetCheck: () => 1 });
    const r = await runMonthly(o);
    assert.equal(r.ok, false);
    assert.equal(r.failedStep, "容量検査");
    assert.ok(!existsSync(o.publishDir));
  });

  it("容量検査の本物（check-transit-budget.mjs）が、この束の元の出力を通す", async () => {
    const o = opts();
    assert.equal((await runMonthly(o)).ok, true);
    const r = spawnSync(process.execPath, [BUDGET_SCRIPT, "--dir", o.out], { encoding: "utf8" });
    assert.equal(r.status, 0, r.stdout + r.stderr);
  });

  it("引数: 必須・県コード・不正な値", () => {
    assert.throws(() => parseArgs([]), /使い方/);
    assert.throws(() => parseArgs(["--out", "a"]), /使い方/);
    assert.throws(() => parseArgs(["--out", "a", "--publish-dir", "b", "--prefecture", "nowhere"]), /県コード/);
    assert.throws(() => parseArgs(["--out", "a", "--publish-dir", "b", "--bogus"]), /知らない引数/);
    assert.throws(() => parseArgs(["--out", "a", "--publish-dir", "b", "--max-qa-fail-ratio", "2"]), /0 以上 1 以下/);
    const a = parseArgs(["--out", "a", "--publish-dir", "b", "--no-fetch", "--today", "2030-01-01"]);
    assert.equal(a.prefecture, "gunma");
    assert.equal(a.prefectureCode, "10");
    assert.equal(a.fetchFeeds, false);
    assert.equal(a.today, "20300101");
    assert.equal(parseArgs(["--out", "a", "--publish-dir", "b", "--prefecture", "nowhere", "--prefecture-code", "47"]).prefectureCode, "47");
    // 既定は取得する（月次の Actions は --no-fetch を付けない）
    assert.equal(parseArgs(["--out", "a", "--publish-dir", "b"]).fetchFeeds, true);
  });

  it("CLI: 引数が足りなければ通信も書き込みもせず終了コード 1", () => {
    const script = fileURLToPath(new URL("./run-monthly.ts", import.meta.url));
    const r = spawnSync(process.execPath, [script], { encoding: "utf8" });
    assert.equal(r.status, 1);
    assert.match(r.stderr, /使い方/);
  });
});
