// 到達圏の格子 ID と、1 校分のデータ（reach-grid-1）の読み取り（バッチ側）。
//
// 同じ計算を学校側リポの web/src/lib/reachGrid.ts が持つ（画面側）。
// 片方を直したら、もう片方と reach-grid-vectors.json（両リポで同じ内容）も必ず直す。
// 仕様は docs/local/next-services/spec-reach.md の 1 節と spec-reach-format.md。
//
// 依存なしの純関数だけを置く（Node 24 で TypeScript のまま動く。import は .ts 付き）。

/** 緯度方向のセルの大きさ（マイクロ度）。約 250m */
export const LAT_STEP_MICRO = 2250;
/** 経度方向のセルの大きさ（マイクロ度）。約 245m */
export const LNG_STEP_MICRO = 2750;

/** 日本国内の範囲。外は「データ無し」（null）にする */
export const LAT_MIN = 20;
export const LAT_MAX = 46;
export const LNG_MIN = 122;
export const LNG_MAX = 154;

/** 格子 ID = i * ID_J_RADIX + j。j は 65536 未満（経度 154 度でも 56000 弱）なので衝突しない */
export const ID_J_RADIX = 65536;

export type ReachClass = 30 | 45 | 60;

export interface Cell {
  i: number;
  j: number;
}

export interface ReachGrid {
  /** 世代番号。県の索引の generation と同じ値でなければ捨てる */
  generation: number;
  /** 外接の長方形の左下（i が最小・j が最小）のセル */
  i0: number;
  j0: number;
  /** 行数（i 方向）と列数（j 方向） */
  h: number;
  w: number;
  /** 行優先（i の昇順、その中で j の昇順）。値は 0=なし 1=30 2=45 3=60 */
  codes: Uint8Array;
}

export const CLASS_TO_CODE: Readonly<Record<ReachClass, 1 | 2 | 3>> = { 30: 1, 45: 2, 60: 3 };
const CODE_TO_CLASS: readonly (ReachClass | null)[] = [null, 30, 45, 60];

export const MAGIC_0 = 0x52; // 'R'
export const MAGIC_1 = 0x47; // 'G'
export const FORMAT_VERSION = 1;
export const HEADER_BYTES = 20;

/** 緯度経度 → 格子セル。日本の範囲外・数でない値は null */
export function latLngToCell(lat: number, lng: number): Cell | null {
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  if (lat < LAT_MIN || lat > LAT_MAX || lng < LNG_MIN || lng > LNG_MAX) return null;
  const latMicro = Math.round(lat * 1e6);
  const lngMicro = Math.round(lng * 1e6);
  return {
    i: Math.floor(latMicro / LAT_STEP_MICRO),
    j: Math.floor(lngMicro / LNG_STEP_MICRO),
  };
}

/** セル → 格子 ID（整数 1 つ） */
export function cellToId(i: number, j: number): number {
  return i * ID_J_RADIX + j;
}

/** 格子 ID → セル */
export function idToCell(id: number): Cell {
  const j = id % ID_J_RADIX;
  return { i: (id - j) / ID_J_RADIX, j };
}

/** 緯度経度 → 格子 ID。範囲外は null */
export function latLngToCellId(lat: number, lng: number): number | null {
  const cell = latLngToCell(lat, lng);
  return cell === null ? null : cellToId(cell.i, cell.j);
}

/** セルの中心の緯度経度 */
export function cellCenter(i: number, j: number): { lat: number; lng: number } {
  return {
    lat: ((i + 0.5) * LAT_STEP_MICRO) / 1e6,
    lng: ((j + 0.5) * LNG_STEP_MICRO) / 1e6,
  };
}

/**
 * 1 校分のデータ（gzip を解いた後のバイト列）を読む。形式が壊れていたら Error を投げる。
 * 呼び出し側は、投げられたらその学校の到達圏を「データ無し」として扱う。
 */
export function decodeReachGrid(bytes: Uint8Array): ReachGrid {
  if (bytes.length < HEADER_BYTES) throw new Error("reach-grid: too short");
  if (bytes[0] !== MAGIC_0 || bytes[1] !== MAGIC_1) throw new Error("reach-grid: bad magic");
  if (bytes[2] !== FORMAT_VERSION) throw new Error("reach-grid: unsupported version");
  if (bytes[3] !== 0) throw new Error("reach-grid: unsupported flags");
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const generation = view.getUint32(4, true);
  const i0 = view.getUint32(8, true);
  const j0 = view.getUint32(12, true);
  const h = view.getUint16(16, true);
  const w = view.getUint16(18, true);
  const total = h * w;
  const codes = new Uint8Array(total);
  let pos = HEADER_BYTES;
  let filled = 0;
  while (filled < total) {
    // 1 本の run = varint（長さ << 2 | 区分コード）。長さは 1 以上
    let value = 0;
    let shift = 0;
    for (;;) {
      if (pos >= bytes.length) throw new Error("reach-grid: truncated");
      const b = bytes[pos++];
      value += (b & 0x7f) * 2 ** shift;
      if ((b & 0x80) === 0) break;
      shift += 7;
      if (shift > 35) throw new Error("reach-grid: varint too long");
    }
    const code = value % 4;
    const len = (value - code) / 4;
    if (len < 1 || filled + len > total) throw new Error("reach-grid: bad run length");
    if (code !== 0) codes.fill(code, filled, filled + len);
    filled += len;
  }
  if (pos !== bytes.length) throw new Error("reach-grid: trailing bytes");
  return { generation, i0, j0, h, w, codes };
}

/** あるセルの区分。外接の長方形の外・どの区分にも入らないセルは null */
export function reachClassAt(grid: ReachGrid, i: number, j: number): ReachClass | null {
  const di = i - grid.i0;
  const dj = j - grid.j0;
  if (di < 0 || dj < 0 || di >= grid.h || dj >= grid.w) return null;
  return CODE_TO_CLASS[grid.codes[di * grid.w + dj]];
}

/** 緯度経度の地点の区分。範囲外・データ無しは null */
export function reachClassAtLatLng(grid: ReachGrid, lat: number, lng: number): ReachClass | null {
  const cell = latLngToCell(lat, lng);
  return cell === null ? null : reachClassAt(grid, cell.i, cell.j);
}
