// 1 校分の到達圏データ（reach-grid-1）の書き出し（バッチ側だけ。画面は読むだけ）。
// 形式は docs/local/next-services/spec-reach-format.md。
// 出力は入力の並びに依存しない（同じセルの集合なら同じバイト列。仕様 6 節の 7）。

import {
  CLASS_TO_CODE,
  FORMAT_VERSION,
  HEADER_BYTES,
  MAGIC_0,
  MAGIC_1,
  type ReachClass,
} from "./reach-grid.ts";

export interface ReachCell {
  i: number;
  j: number;
  cls: ReachClass;
}

function pushVarint(out: number[], value: number): void {
  let v = value;
  while (v >= 0x80) {
    out.push((v % 0x80) | 0x80);
    v = Math.floor(v / 0x80);
  }
  out.push(v);
}

/**
 * 区分のあるセルの集まりを 1 校分のバイト列にする（gzip はかけない。配信側でかける）。
 * 同じセルが 2 回出たら小さい区分（速い方）を採る。セルが 0 個なら外接の長方形を持たない
 * 空のデータ（h=0, w=0）を返す。
 */
export function encodeReachGrid(cells: Iterable<ReachCell>, generation: number): Uint8Array {
  if (!Number.isInteger(generation) || generation < 0 || generation > 0xffffffff) {
    throw new Error("reach-grid: bad generation");
  }
  const best = new Map<number, number>(); // key = i * 2^32 + j → code（1..3）
  let iMin = Infinity;
  let iMax = -Infinity;
  let jMin = Infinity;
  let jMax = -Infinity;
  for (const c of cells) {
    if (!Number.isInteger(c.i) || !Number.isInteger(c.j) || c.i < 0 || c.j < 0) {
      throw new Error("reach-grid: bad cell");
    }
    const code = CLASS_TO_CODE[c.cls];
    if (code === undefined) throw new Error("reach-grid: bad class");
    const key = c.i * 2 ** 32 + c.j;
    const prev = best.get(key);
    if (prev === undefined || code < prev) best.set(key, code);
    if (c.i < iMin) iMin = c.i;
    if (c.i > iMax) iMax = c.i;
    if (c.j < jMin) jMin = c.j;
    if (c.j > jMax) jMax = c.j;
  }
  const empty = best.size === 0;
  const i0 = empty ? 0 : iMin;
  const j0 = empty ? 0 : jMin;
  const h = empty ? 0 : iMax - iMin + 1;
  const w = empty ? 0 : jMax - jMin + 1;
  if (h > 0xffff || w > 0xffff) throw new Error("reach-grid: bounding box too large");

  const body: number[] = [];
  let runCode = -1;
  let runLen = 0;
  for (let di = 0; di < h; di++) {
    for (let dj = 0; dj < w; dj++) {
      const code = best.get((i0 + di) * 2 ** 32 + (j0 + dj)) ?? 0;
      if (code === runCode) {
        runLen++;
      } else {
        if (runLen > 0) pushVarint(body, runLen * 4 + runCode);
        runCode = code;
        runLen = 1;
      }
    }
  }
  if (runLen > 0) pushVarint(body, runLen * 4 + runCode);

  const out = new Uint8Array(HEADER_BYTES + body.length);
  const view = new DataView(out.buffer);
  out[0] = MAGIC_0;
  out[1] = MAGIC_1;
  out[2] = FORMAT_VERSION;
  out[3] = 0;
  view.setUint32(4, generation, true);
  view.setUint32(8, i0, true);
  view.setUint32(12, j0, true);
  view.setUint16(16, h, true);
  view.setUint16(18, w, true);
  out.set(body, HEADER_BYTES);
  return out;
}
