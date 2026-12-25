// run-batch の検査（合成の時刻表と合成の学校だけ。外部へ通信しない。fetch は差し替える）。
// 見るもの: 取得→検証→対応→計算→索引・run-manifest の一巡、並列数が違っても同じバイト列、途中停止からの再開、
//   入力が変わったら完了印を使わない、失敗した学校の扱い、公開 API の学校一覧の入手元、引数。
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { availableParallelism, tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { COORD_BOUNDS, FIXTURE_DIR, SCHOOLS } from "./make-synthetic-gtfs.ts";
import { SCHOOLS_API_BASE, parseArgs, runBatch, type BatchOptions } from "./run-batch.ts";
import type { Source } from "./fetch-sources.ts";

const sha = (b: Uint8Array | string) => createHash("sha256").update(b).digest("hex");

/** 無圧縮の小さな zip（readZip が読める最小の形） */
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

function fixtureFiles(): Record<string, string> {
  const files: Record<string, string> = {};
  for (const f of readdirSync(FIXTURE_DIR).filter((x) => x.endsWith(".txt"))) {
    files[f] = readFileSync(join(FIXTURE_DIR, f), "utf8");
  }
  return files;
}

const manifestFor = (zip: Buffer) => ({
  date: "2030-01-01",
  entries: [
    {
      id: "syn",
      url: "https://example.invalid/syn.zip",
      file: "syn.zip",
      sha256: sha(zip),
      bytes: zip.length,
      fetchedAt: "2030-01-01T00:00:00.000Z",
      license: "合成ライセンス",
      attribution: "出典: 合成",
    },
  ],
});

/** 取得済みの置き場（zip と run-manifest.json）を作る */
function writeInput(dir: string, files: Record<string, string> = fixtureFiles()): Buffer {
  mkdirSync(dir, { recursive: true });
  const zip = makeZip(files);
  writeFileSync(join(dir, "syn.zip"), zip);
  writeFileSync(join(dir, "run-manifest.json"), JSON.stringify(manifestFor(zip)));
  return zip;
}

/** 公開 API の県別 JSON の形。座標の無い学校を 1 校混ぜる */
function schoolsJson(shift = 0): string {
  return JSON.stringify({
    schools: [
      ...SCHOOLS.map((s, i) => ({
        id: s.id,
        name: s.name,
        city: "合成市",
        latitude: s.lat + (i === 0 ? shift : 0),
        longitude: s.lon,
      })),
      { id: "NOCOORD", name: "座標なしの合成校", city: "合成市", latitude: null, longitude: null },
    ],
  });
}

const validate = { bounds: COORD_BOUNDS, holidays: new Set<string>(), until: "20301231" };

describe("run-batch", () => {
  let root: string;
  let n = 0;
  let input: string;
  let schoolsFile: string;
  const fresh = () => join(root, `out-${n++}`);
  const opts = (out: string, extra: Partial<BatchOptions> = {}): BatchOptions => ({
    out,
    input,
    fetchFeeds: false,
    prefecture: "syn",
    schoolsFile,
    concurrency: 1,
    today: "20300101",
    force: false,
    validate,
    log: () => {},
    ...extra,
  });
  const binHashes = (out: string) =>
    Object.fromEntries(readdirSync(join(out, "reach")).sort().map((f) => [f, sha(readFileSync(join(out, "reach", f)))]));
  const json = (p: string) => JSON.parse(readFileSync(p, "utf8"));

  before(() => {
    root = mkdtempSync(join(tmpdir(), "run-batch-"));
    input = join(root, "gtfs");
    writeInput(input);
    schoolsFile = join(root, "schools.json");
    writeFileSync(schoolsFile, schoolsJson());
  });
  after(() => rmSync(root, { recursive: true, force: true }));

  it("取得済みの時刻表から、索引・run-manifest・学校ごとの .bin を作る", async () => {
    const out = fresh();
    const r = await runBatch(opts(out));
    assert.equal(r.status, "complete");
    assert.equal(r.exitCode, 0);
    assert.equal(r.computed, 2);
    const index = json(join(out, "reach-index.json"));
    assert.equal(index.format, "reach-index-1");
    assert.equal(index.generation, 20300108);
    assert.deepEqual(index.representativeDay, { date: "2030-01-08", weekday: "火" });
    assert.deepEqual(index.schools.map((s: { id: string }) => s.id), ["SCH1", "SCH2"]);
    assert.equal(index.sources[0].attribution, "出典: 合成");
    assert.equal(index.sources[0].license, "合成ライセンス");
    assert.equal(index.sources[0].name, "syn");
    for (const s of index.schools) {
      assert.ok(existsSync(join(out, "reach", s.file)));
      assert.equal(s.bytes, readFileSync(join(out, "reach", s.file)).length);
      assert.ok(s.cells > 0);
    }
    const m = json(join(out, "run-manifest.json"));
    assert.equal(m.specVersion, "reach-spec-1");
    assert.match(m.engineVersion, /^raptor-src-[0-9a-f]{12}$/);
    assert.equal(m.input.feeds[0].id, "syn");
    assert.equal(m.input.feeds[0].sha256, sha(readFileSync(join(input, "syn.zip"))));
    assert.equal(m.input.schoolsSha256, sha(readFileSync(schoolsFile)));
    assert.match(m.input.inputHash, /^[0-9a-f]{64}$/);
    assert.equal(m.input.schools.count, 2);
    assert.equal(m.input.schools.skippedNoCoordinates, 1);
    assert.equal(m.representativeDay.date, "2030-01-08");
    assert.equal(m.params.arriveBySec, 30600);
    assert.deepEqual(m.params.departWindowSec, [23400, 28800]);
    assert.equal(m.params.maxTransfers, 3);
    assert.equal(m.run.concurrency, 1);
    assert.equal(typeof m.run.totalMs, "number");
    assert.equal(typeof m.run.phasesMs.compute, "number");
    assert.deepEqual(m.failures, []);
    assert.equal(m.perSchool.length, 2);
    assert.equal(m.output.schools, 2);
    assert.equal(m.schoolStops.schools, 2);
    // 入力の置き場には何も書かない
    assert.ok(!existsSync(join(input, "validation-report.json")));
    assert.ok(existsSync(join(out, "work", "validation-report.json")));
    assert.ok(existsSync(join(out, "work", "school-stops.json")));
  });

  it("並列数が違っても同じバイト列になる", async () => {
    const a = fresh();
    const b = fresh();
    await runBatch(opts(a, { concurrency: 1 }));
    const r = await runBatch(opts(b, { concurrency: 2 }));
    assert.equal(json(join(b, "run-manifest.json")).run.concurrency, 2);
    assert.equal(r.computed, 2);
    assert.deepEqual(binHashes(b), binHashes(a));
  });

  it("途中で止めても、同じコマンドで続きから再開できる（再開した結果は通しで回したものと同じ）", async () => {
    const whole = fresh();
    await runBatch(opts(whole));
    const out = fresh();
    const stopped = await runBatch(opts(out, { stopAfter: 1 }));
    assert.equal(stopped.status, "interrupted");
    assert.equal(stopped.exitCode, 3);
    assert.equal(readdirSync(join(out, "done")).length, 1);
    assert.ok(!existsSync(join(out, "reach-index.json")));
    const resumed = await runBatch(opts(out));
    assert.equal(resumed.status, "complete");
    assert.equal(resumed.reused, 1);
    assert.equal(resumed.computed, 1);
    assert.deepEqual(binHashes(out), binHashes(whole));
    assert.equal(json(join(out, "run-manifest.json")).run.reused, 1);
    // 全部済んでいれば何も計算しない
    const again = await runBatch(opts(out));
    assert.equal(again.computed, 0);
    assert.equal(again.reused, 2);
  });

  it("完了印があっても .bin が無い・壊れていれば計算し直す", async () => {
    const out = fresh();
    await runBatch(opts(out));
    const good = binHashes(out);
    rmSync(join(out, "reach", "SCH1.bin"));
    writeFileSync(join(out, "reach", "SCH2.bin"), Buffer.from("broken"));
    const r = await runBatch(opts(out));
    assert.equal(r.computed, 2);
    assert.deepEqual(binHashes(out), good);
  });

  it("入力が変わったら完了印を使わない（時刻表・学校の座標・世代・--force）", async () => {
    const out = fresh();
    await runBatch(opts(out));
    // 学校の座標が変わった 1 校だけ計算し直す
    const moved = join(root, "schools-moved.json");
    writeFileSync(moved, schoolsJson(0.0005));
    const r1 = await runBatch(opts(out, { schoolsFile: moved }));
    assert.equal(r1.computed, 1);
    assert.equal(r1.reused, 1);
    assert.equal(json(join(out, "run-manifest.json")).input.schoolsSha256, sha(readFileSync(moved)));
    // 世代が変われば全校
    const r2 = await runBatch(opts(out, { schoolsFile: moved, generation: 20300109 }));
    assert.equal(r2.computed, 2);
    assert.equal(json(join(out, "reach-index.json")).generation, 20300109);
    // 時刻表が変われば全校
    const input2 = join(root, `gtfs-${n++}`);
    const files = fixtureFiles();
    files["stops.txt"] = files["stops.txt"].replace("停留所A", "停留所A改");
    writeInput(input2, files);
    const r3 = await runBatch(opts(out, { schoolsFile: moved, generation: 20300109, input: input2 }));
    assert.equal(r3.computed, 2);
    const m = json(join(out, "run-manifest.json"));
    assert.equal(m.input.feeds[0].sha256, sha(readFileSync(join(input2, "syn.zip"))));
    // --force は全校
    const r4 = await runBatch(opts(out, { schoolsFile: moved, generation: 20300109, input: input2, force: true }));
    assert.equal(r4.computed, 2);
    // 一覧から消えた学校の出力は残さない
    const only1 = join(root, "schools-one.json");
    writeFileSync(only1, JSON.stringify({ schools: [JSON.parse(schoolsJson(0.0005)).schools[1]] }));
    const r5 = await runBatch(opts(out, { schoolsFile: only1, generation: 20300109, input: input2 }));
    assert.equal(r5.computed, 0);
    assert.deepEqual(readdirSync(join(out, "reach")), ["SCH2.bin"]);
    assert.deepEqual(readdirSync(join(out, "done")), ["SCH2.json"]);
  });

  it("失敗した学校は manifest に書き、古い出力を残さず、ほかの学校は続ける（終了コード 2）", async () => {
    const out = fresh();
    await runBatch(opts(out));
    const r = await runBatch(opts(out, { force: true, failIds: ["SCH1"] }));
    assert.equal(r.status, "partial");
    assert.equal(r.exitCode, 2);
    assert.equal(r.failures[0].id, "SCH1");
    assert.ok(!existsSync(join(out, "reach", "SCH1.bin")));
    assert.ok(!existsSync(join(out, "done", "SCH1.json")));
    const m = json(join(out, "run-manifest.json"));
    assert.equal(m.failures.length, 1);
    assert.equal(m.failures[0].id, "SCH1");
    assert.equal(m.run.failed, 1);
    assert.deepEqual(json(join(out, "reach-index.json")).schools.map((s: { id: string }) => s.id), ["SCH2"]);
    // 直して回し直せば、失敗した学校だけ計算する
    const fixed = await runBatch(opts(out));
    assert.equal(fixed.status, "complete");
    assert.equal(fixed.computed, 1);
  });

  it("worker の中の失敗も 1 校の失敗として扱う", async () => {
    const out = fresh();
    const r = await runBatch(opts(out, { concurrency: 2, failIds: ["SCH2"] }));
    assert.equal(r.exitCode, 2);
    assert.deepEqual(r.failures.map((f) => f.id), ["SCH2"]);
  });

  it("--schools で指定した学校だけを計算する。一覧に無い ID は止める", async () => {
    const out = fresh();
    const r = await runBatch(opts(out, { only: ["SCH2"] }));
    assert.equal(r.computed, 1);
    assert.deepEqual(json(join(out, "reach-index.json")).schools.map((s: { id: string }) => s.id), ["SCH2"]);
    await assert.rejects(runBatch(opts(fresh(), { only: ["NOPE"] })), /NOPE/);
  });

  it("取得（差し替えた fetch）から学校の一覧の入手まで通信なしで一巡し、入手元は公開 API の既定の URL", async () => {
    const zip = makeZip(fixtureFiles());
    const urls: string[] = [];
    const fetchFn = (async (url: string) => {
      urls.push(String(url));
      if (String(url).endsWith(".zip")) return new Response(new Uint8Array(zip), { status: 200 });
      return new Response(schoolsJson(), { status: 200 });
    }) as typeof fetch;
    const source: Source = {
      id: "syn",
      operator: "合成事業者",
      scope: "合成路線",
      url: "https://example.invalid/syn.zip",
      license: "合成ライセンス",
      licenseUrl: "https://example.invalid/license",
      attribution: "出典: 合成事業者",
      attributionConfirmed: true,
      enabled: true,
      acquire: "direct",
      checked: "2030-01-01",
    };
    const out = fresh();
    const r = await runBatch({
      ...opts(out, { prefecture: "gunma", fetchFn, sources: [source] }),
      input: undefined,
      fetchFeeds: true,
      schoolsFile: undefined,
    });
    assert.equal(r.status, "complete");
    assert.deepEqual(urls, ["https://example.invalid/syn.zip", `${SCHOOLS_API_BASE}/gunma.json`]);
    const index = json(join(out, "reach-index.json"));
    assert.equal(index.prefecture, "gunma");
    assert.equal(index.sources[0].name, "合成事業者");
    const m = json(join(out, "run-manifest.json"));
    assert.deepEqual(m.input.schools.source, { kind: "url", location: `${SCHOOLS_API_BASE}/gunma.json` });
    // 取得済みの入手元は取り直さない
    urls.length = 0;
    const again = await runBatch({
      ...opts(out, { prefecture: "gunma", fetchFn, sources: [source] }),
      input: undefined,
      fetchFeeds: true,
      schoolsFile: undefined,
    });
    assert.equal(again.computed, 0);
    assert.deepEqual(urls, [`${SCHOOLS_API_BASE}/gunma.json`]);
  });

  it("学校の一覧の取得に失敗したら止める", async () => {
    const fetchFn = (async () => new Response("no", { status: 503 })) as typeof fetch;
    await assert.rejects(runBatch(opts(fresh(), { schoolsFile: undefined, fetchFn, sleep: async () => {} })), /HTTP 503/);
  });

  it("学校の一覧の取得が 1 回だけ失敗しても、やり直して続ける", async () => {
    let calls = 0;
    const fetchFn = (async () => (++calls === 1 ? new Response("no", { status: 503 }) : new Response(schoolsJson(), { status: 200 }))) as typeof fetch;
    const r = await runBatch(opts(fresh(), { schoolsFile: undefined, fetchFn, sleep: async () => {} }));
    assert.equal(r.status, "complete");
    assert.equal(calls, 2);
  });

  it("有効期間が 30 日以内に終わる時刻表は、止めずに目立つ警告で知らせる", async () => {
    const soon = json(join(input, "run-manifest.json")).entries[0].id;
    const run = async (today: string, annotate: boolean) => {
      const lines: string[] = [];
      await runBatch(opts(fresh(), { today, annotate, log: (l) => lines.push(l) }));
      return lines.filter((l) => l.includes("有効期間が 30 日以内に終わる"));
    };
    assert.deepEqual(await run("20300101", true), []);
    const [line, ...rest] = await run("20301202", true);
    assert.deepEqual(rest, []);
    assert.ok(line.startsWith(`::warning::${soon}: `), line);
    assert.ok((await run("20301202", false))[0].startsWith("警告: "));
  });

  it("時刻表の検証で error なら計算に進まない", async () => {
    const bad = join(root, `gtfs-bad-${n++}`);
    const files = fixtureFiles();
    delete files["trips.txt"];
    writeInput(bad, files);
    const out = fresh();
    await assert.rejects(runBatch(opts(out, { input: bad })), /検証で error/);
    assert.ok(!existsSync(join(out, "reach-index.json")));
  });
});

describe("run-batch の引数", () => {
  it("既定: 並列数は CPU 数、取得する、出力先は .cache の下", () => {
    const o = parseArgs([], new Date("2026-12-01T03:00:00Z"));
    assert.equal(o.concurrency, availableParallelism());
    assert.equal(o.fetchFeeds, true);
    assert.equal(o.prefecture, "gunma");
    assert.match(o.out.replaceAll("\\", "/"), /\.cache\/transit\/out\/20261201$/);
  });

  it("並列数・停止・再計算・取得なしを指定できる", () => {
    const o = parseArgs(["--out", "/tmp/x", "--concurrency", "3", "--stop-after", "5", "--force", "--no-fetch", "--today", "2030-01-01", "--schools", "a,b"]);
    assert.equal(o.concurrency, 3);
    assert.equal(o.stopAfter, 5);
    assert.equal(o.force, true);
    assert.equal(o.fetchFeeds, false);
    assert.equal(o.today, "20300101");
    assert.deepEqual(o.only, ["a", "b"]);
  });

  it("不正な引数は止める", () => {
    assert.throws(() => parseArgs(["--concurrency", "0"]), /1 以上/);
    assert.throws(() => parseArgs(["--concurrency"]), /値/);
    assert.throws(() => parseArgs(["--today", "2030/01/01"]), /YYYY-MM-DD/);
    assert.throws(() => parseArgs(["--nope"]), /知らない引数/);
    assert.throws(() => parseArgs(["--schools-file", "a", "--schools-url", "b"]), /同時/);
    assert.throws(() => parseArgs(["--prefecture", "../x"]), /slug/);
  });
});
