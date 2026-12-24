// fetch-sources の検査。ネットワークは使わず、fetch を差し替える。
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import {
  loadSources,
  parseArgs,
  run,
  USER_AGENT,
  type Deps,
  type Manifest,
  type Source,
} from "./fetch-sources.ts";

const mk = (id: string, enabled: boolean): Source => ({
  id,
  operator: "合成事業者",
  scope: "合成路線",
  url: `https://example.invalid/${id}.zip`,
  license: "CC BY 4.0",
  licenseUrl: "https://creativecommons.org/licenses/by/4.0/deed.ja",
  attribution: "出典: 合成",
  attributionConfirmed: false,
  enabled,
  disabledReason: enabled ? undefined : "登録が要る",
  acquire: enabled ? "direct" : "registration",
  checked: "2026-12-01",
});

describe("fetch-sources", () => {
  let dir: string;
  let calls: { url: string; ua: string }[];
  let logs: string[];
  let waits: number[];
  let deps: Deps;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "fetch-sources-"));
    calls = [];
    logs = [];
    waits = [];
    deps = {
      fetch: (async (url: string, init?: RequestInit) => {
        calls.push({ url, ua: (init?.headers as Record<string, string>)["User-Agent"] });
        return new Response(new TextEncoder().encode(`zip:${url}`), { status: 200 });
      }) as typeof fetch,
      now: () => new Date("2026-12-05T01:02:03Z"),
      log: (l) => logs.push(l),
      sleep: async (ms) => { waits.push(ms); },
    };
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it("dry-run は取得せず、対象だけ出す", async () => {
    await run([mk("a", true), mk("b", false)], { apply: false, out: dir }, deps);
    assert.equal(calls.length, 0);
    assert.ok(logs.some((l) => l.startsWith("target a")));
    assert.ok(!logs.some((l) => l.startsWith("target b")));
    assert.ok(!existsSync(join(dir, "run-manifest.json")));
  });

  it("--apply は enabled だけ取り、manifest に必要な項目を書く", async () => {
    await run([mk("a", true), mk("b", false)], { apply: true, out: dir }, deps);
    assert.deepEqual(calls.map((c) => c.url), ["https://example.invalid/a.zip"]);
    assert.equal(calls[0].ua, USER_AGENT);
    assert.ok(!/@|http/.test(USER_AGENT));
    const m = JSON.parse(readFileSync(join(dir, "run-manifest.json"), "utf8")) as Manifest;
    assert.equal(m.date, "2026-12-05");
    assert.equal(m.entries.length, 1);
    const e = m.entries[0];
    assert.equal(e.url, "https://example.invalid/a.zip");
    assert.match(e.sha256, /^[0-9a-f]{64}$/);
    assert.equal(e.bytes, readFileSync(join(dir, "a.zip")).length);
    assert.equal(e.fetchedAt, "2026-12-05T01:02:03.000Z");
    assert.equal(e.license, "CC BY 4.0");
    assert.equal(e.attribution, "出典: 合成");
    assert.ok(!existsSync(join(dir, "b.zip")));
  });

  it("同じ out への再実行は取り直さない", async () => {
    await run([mk("a", true)], { apply: true, out: dir }, deps);
    await run([mk("a", true)], { apply: true, out: dir }, deps);
    assert.equal(calls.length, 1);
    assert.ok(logs.some((l) => l.startsWith("keep   a")));
    const m = JSON.parse(readFileSync(join(dir, "run-manifest.json"), "utf8")) as Manifest;
    assert.equal(m.entries.length, 1);
  });

  it("失敗した入手元までは manifest に残り、取れた分は次回取り直さない", async () => {
    let n = 0;
    deps.fetch = (async () => {
      n++;
      return n === 1 ? new Response("ok") : new Response("ng", { status: 500 });
    }) as typeof fetch;
    await assert.rejects(run([mk("a", true), mk("b", true)], { apply: true, out: dir }, deps));
    const m = JSON.parse(readFileSync(join(dir, "run-manifest.json"), "utf8")) as Manifest;
    assert.deepEqual(m.entries.map((e) => e.id), ["a"]);
  });

  it("一時的な失敗（503・通信エラー）は間を空けてやり直し、残りの入手元まで取り切る", async () => {
    let n = 0;
    deps.fetch = (async () => {
      n++;
      if (n === 2) return new Response("busy", { status: 503 });
      if (n === 3) throw new TypeError("fetch failed");
      return new Response("ok");
    }) as typeof fetch;
    const m = await run([mk("a", true), mk("b", true), mk("c", true)], { apply: true, out: dir }, deps);
    assert.deepEqual(m.entries.map((e) => e.id), ["a", "b", "c"]);
    assert.equal(n, 5);
    assert.deepEqual(waits, [5000, 20000]);
    assert.ok(logs.some((l) => l.includes("b: HTTP 503")));
  });

  it("3 回とも失敗したら止める。4xx はやり直さない", async () => {
    let n = 0;
    deps.fetch = (async () => { n++; return new Response("busy", { status: 503 }); }) as typeof fetch;
    await assert.rejects(run([mk("a", true)], { apply: true, out: dir }, deps), /a: HTTP 503/);
    assert.equal(n, 3);
    n = 0;
    deps.fetch = (async () => { n++; return new Response("none", { status: 404 }); }) as typeof fetch;
    await assert.rejects(run([mk("a", true)], { apply: true, out: dir }, deps), /a: HTTP 404/);
    assert.equal(n, 1);
  });

  it("既定の出力先は .cache/transit/<日付>/、既定は dry-run", () => {
    const o = parseArgs([], new Date("2026-12-05T01:02:03Z"));
    assert.equal(o.apply, false);
    assert.match(o.out.replaceAll("\\", "/"), /\.cache\/transit\/2026-12-05$/);
    assert.equal(parseArgs(["--apply"], new Date()).apply, true);
    assert.throws(() => parseArgs(["--bogus"], new Date()));
  });

  it("transit-sources.json は 4 件だけ enabled で、要登録は理由つきで無効", () => {
    const s = loadSources();
    assert.deepEqual(
      s.filter((x) => x.enabled).map((x) => x.id).sort(),
      ["annaka-anbus", "nagai-bus", "oizumi-aozora", "ota-citybus"],
    );
    for (const x of s.filter((y) => !y.enabled)) assert.ok(x.disabledReason);
    for (const x of s.filter((y) => y.enabled)) assert.equal(x.license, "CC BY 4.0");
  });
});
