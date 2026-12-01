// reach-grid.ts / reach-grid-encode.ts のテスト。共通ベクトル reach-grid-vectors.json は
// 学校側リポの web/src/lib/reach-grid-vectors.json と同じ内容に保つ（片方を直したらもう片方も直す）。
// 2 つが同じ内容かは、下の「共通ベクトルの指紋」のテストが見張る（両リポに同じ指紋の値を書く）。

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";
import { encodeReachGrid, type ReachCell } from "./reach-grid-encode.ts";
import {
  cellCenter,
  cellToId,
  decodeReachGrid,
  idToCell,
  latLngToCell,
  latLngToCellId,
  reachClassAt,
  reachClassAtLatLng,
  type ReachClass,
} from "./reach-grid.ts";

type Vectors = {
  latLngToCell: { lat: number; lng: number; i: number; j: number; id: number }[];
  cellCenter: { i: number; j: number; lat: number; lng: number }[];
  outOfRange: [number, number][];
  roundtrip: {
    name: string;
    generation: number;
    cells: [number, number, ReachClass][];
    fill: [number, number, number, number, ReachClass][];
    hex: string;
  }[];
  invalid: { name: string; hex: string }[];
};

/** 先頭の BOM（U+FEFF）を外す。保存した道具の違いで付いても、同じ中身として読む */
const stripBom = (text: string): string => (text.charCodeAt(0) === 0xfeff ? text.slice(1) : text);

// 学校側の JSON の import と同じく、BOM の有無でテストが落ちないようにする
const vectorsText = stripBom(
  readFileSync(join(dirname(fileURLToPath(import.meta.url)), "reach-grid-vectors.json"), "utf8"),
);
const vectors: Vectors = JSON.parse(vectorsText);

/**
 * 共通ベクトルの指紋（下の vectorsFingerprint の値）。学校側リポの web/src/lib/reachGrid.test.ts にも同じ値を書く。
 * ベクトルを直すときは、両リポのファイルとこの値を同じ変更の単位で直す（手順は fingerprintMismatchMessage）。
 */
const REACH_GRID_VECTORS_SHA256 = "b1d2afaf3c64d6c5f6542d7c109cf97c6db07d7d4dc5c714e81a803144fc7015";

/**
 * JSON の値を決まった形の 1 本の文字列にする。オブジェクトのキーは並べ替え、空白と改行は入れない。
 * 改行の種類・字下げ・キーの順・数の書き方（139 と 139.0）・文字のエスケープの違いは結果に出ない。
 */
function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (value !== null && typeof value === "object") {
    const obj = value as Record<string, unknown>;
    return `{${Object.keys(obj)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${canonicalJson(obj[k])}`)
      .join(",")}}`;
  }
  return JSON.stringify(value);
}

/** ファイルの中身から指紋（SHA-256 の 16 進）を出す。先頭の BOM は外してから読む */
function vectorsFingerprint(text: string): string {
  const canonical = canonicalJson(JSON.parse(stripBom(text)));
  return createHash("sha256").update(canonical, "utf8").digest("hex");
}

/** 指紋が違うときの文。もう片方のリポのファイルの場所と、両方を同じ変更の単位で直す手順を書く */
const fingerprintMismatchMessage = (actual: string): string =>
  [
    "共通ベクトル scripts/transit/reach-grid-vectors.json の指紋が、決めた値と違う。",
    `  決めた値: ${REACH_GRID_VECTORS_SHA256}`,
    `  今の値:   ${actual}`,
    "このファイルは、学校側リポ（manabi-map-school）の web/src/lib/reach-grid-vectors.json と同じ内容に保つ。",
    "片方だけ直すと、両方のテストが通ったまま、画面（学校側）とバッチ（公開側）で格子の判定がずれる。",
    "直し方（両方のファイルと両方の指紋の値を、同じ変更の単位で直す）:",
    "  1. 2 つのファイルに同じ変更を入れる",
    "     公開 manabi-map: scripts/transit/reach-grid-vectors.json",
    "     学校 manabi-map-school: web/src/lib/reach-grid-vectors.json",
    "  2. 両方のリポでこのテストを回し、「今の値」が 2 つのリポで同じになることを確かめる",
    "  3. その値を、両方のテストの REACH_GRID_VECTORS_SHA256 に書く",
    "     公開 manabi-map: scripts/transit/reach-grid.test.ts",
    "     学校 manabi-map-school: web/src/lib/reachGrid.test.ts",
    "  4. 2 つのリポの変更を同じタスクのブランチで commit し、一緒に取り込む",
    "ベクトルを変えるつもりが無かったなら、このファイルの変更を元に戻す。",
  ].join("\n");

const fromHex = (hex: string): Uint8Array => new Uint8Array(Buffer.from(hex, "hex"));
const toHex = (bytes: Uint8Array): string => Buffer.from(bytes).toString("hex");

/** cells と fill を展開する。同じセルが重なったら小さい区分が勝つ */
function expand(c: Vectors["roundtrip"][number]): Map<number, ReachClass> {
  const m = new Map<number, ReachClass>();
  const put = (i: number, j: number, cls: ReachClass) => {
    const key = cellToId(i, j);
    const prev = m.get(key);
    if (prev === undefined || cls < prev) m.set(key, cls);
  };
  for (const [i, j, cls] of c.cells) put(i, j, cls);
  for (const [i0, j0, h, w, cls] of c.fill) {
    for (let i = 0; i < h; i++) for (let j = 0; j < w; j++) put(i0 + i, j0 + j, cls);
  }
  return m;
}

test("共通ベクトルの指紋が決めた値と一致（学校側リポのベクトルと同じ内容）", () => {
  const actual = vectorsFingerprint(vectorsText);
  assert.equal(actual, REACH_GRID_VECTORS_SHA256, fingerprintMismatchMessage(actual));
});

test("緯度経度 → 格子（共通ベクトル）", () => {
  for (const v of vectors.latLngToCell) {
    assert.deepEqual(latLngToCell(v.lat, v.lng), { i: v.i, j: v.j }, `${v.lat},${v.lng}`);
    assert.equal(latLngToCellId(v.lat, v.lng), v.id);
    assert.deepEqual(idToCell(v.id), { i: v.i, j: v.j });
    assert.equal(cellToId(v.i, v.j), v.id);
  }
});

test("仕様 1 節のテストベクトル (36.4, 139.0) → i=16177, j=50545", () => {
  assert.deepEqual(latLngToCell(36.4, 139.0), { i: 16177, j: 50545 });
});

test("セルの中心", () => {
  for (const v of vectors.cellCenter) {
    const c = cellCenter(v.i, v.j);
    assert.ok(Math.abs(c.lat - v.lat) < 1e-9 && Math.abs(c.lng - v.lng) < 1e-9);
    // 中心は同じセルに戻る
    assert.deepEqual(latLngToCell(c.lat, c.lng), { i: v.i, j: v.j });
  }
});

test("範囲外・数でない値は null", () => {
  for (const [lat, lng] of vectors.outOfRange) assert.equal(latLngToCell(lat, lng), null);
  assert.equal(latLngToCell(Number.NaN, 139), null);
  assert.equal(latLngToCell(36, Number.POSITIVE_INFINITY), null);
});

test("エンコード → デコードの往復と、エンコード結果が共通ベクトルの hex と一致", () => {
  for (const c of vectors.roundtrip) {
    const expected = expand(c);
    const cells: ReachCell[] = [...expected].map(([id, cls]) => ({ ...idToCell(id), cls }));
    // 入力順に依存しない
    const bytes = encodeReachGrid(cells.reverse(), c.generation);
    assert.equal(toHex(bytes), c.hex, c.name);

    const grid = decodeReachGrid(fromHex(c.hex));
    assert.equal(grid.generation, c.generation);
    let seen = 0;
    for (let di = 0; di < grid.h; di++) {
      for (let dj = 0; dj < grid.w; dj++) {
        const i = grid.i0 + di;
        const j = grid.j0 + dj;
        const want = expected.get(cellToId(i, j)) ?? null;
        assert.equal(reachClassAt(grid, i, j), want, `${c.name} ${i},${j}`);
        if (want !== null) seen++;
      }
    }
    assert.equal(seen, expected.size);
  }
});

test("外接の長方形の外は null、緯度経度からも引ける", () => {
  const grid = decodeReachGrid(fromHex(vectors.roundtrip[0].hex));
  assert.equal(reachClassAt(grid, 16176, 50545), null);
  assert.equal(reachClassAt(grid, 16177, 50547), null);
  assert.equal(reachClassAtLatLng(grid, 36.4, 139.0), 30);
  assert.equal(reachClassAtLatLng(grid, 10, 139.0), null);
});

test("壊れたデータは例外", () => {
  for (const v of vectors.invalid) {
    assert.throws(() => decodeReachGrid(fromHex(v.hex)), /reach-grid/, v.name);
  }
});

test("同じセルが 2 回出たら小さい区分、区分の不正は例外", () => {
  const bytes = encodeReachGrid(
    [
      { i: 100, j: 200, cls: 60 },
      { i: 100, j: 200, cls: 30 },
    ],
    1,
  );
  assert.equal(reachClassAt(decodeReachGrid(bytes), 100, 200), 30);
  assert.throws(() => encodeReachGrid([{ i: 1, j: 1, cls: 99 as ReachClass }], 1), /reach-grid/);
  assert.throws(() => encodeReachGrid([{ i: -1, j: 1, cls: 30 }], 1), /reach-grid/);
});

test("空のデータ", () => {
  const grid = decodeReachGrid(encodeReachGrid([], 5));
  assert.equal(grid.h * grid.w, 0);
  assert.equal(reachClassAt(grid, 0, 0), null);
});

test("目安のサイズ: 合成した 1 校（半径約 20km の 60 分圏と 2 本の路線）が gzip 後 8KB 以内", () => {
  // 仕様のサイズ試算（spec-reach-format.md 5 節）の根拠。実データの値ではない。
  const cells: ReachCell[] = [];
  const ci = 16177;
  const cj = 50545;
  const rLat = 80; // 約 20km / 250m
  for (let di = -rLat; di <= rLat; di++) {
    for (let dj = -rLat; dj <= rLat; dj++) {
      const d = Math.hypot(di, dj);
      if (d <= 8) cells.push({ i: ci + di, j: cj + dj, cls: 30 });
      // 路線の帯（東西と南北、幅 3 セル）だけ 45・60 分まで伸びる
      else if (Math.abs(di) <= 1 && Math.abs(dj) <= 80) {
        cells.push({ i: ci + di, j: cj + dj, cls: d <= 40 ? 45 : 60 });
      } else if (Math.abs(dj) <= 1 && Math.abs(di) <= 60) {
        cells.push({ i: ci + di, j: cj + dj, cls: d <= 30 ? 45 : 60 });
      }
    }
  }
  const raw = encodeReachGrid(cells, 1);
  const gz = gzipSync(raw).length;
  assert.ok(gz <= 8 * 1024, `gzip ${gz} bytes（raw ${raw.length}）`);
});
