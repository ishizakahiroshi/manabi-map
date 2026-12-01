// 学校を終点にした逆向き range RAPTOR（ADR adr-routing-engine.md 2.1）。
//
// - latestDepartures: 到着期限 T 1 つについて、停留所ごとの「最も遅い出発」L_T(s) を出す逆向き RAPTOR。
// - minDurations: 学校に実際に着きうる時刻 T の集合 A を昇順に全部回し、
//     所要 = T − min(L_T(s), 出発窓の終わり) の最小を取る（出発が窓の始まり以上のものだけ）。
//   8:30 − 出発ではなく、実際の到着時刻 T − 出発で引くので、学校に早く着いた待ち時間は入らない（ADR 2.0）。
// 試作の範囲: T ごとに独立に回す（range の引き継ぎによる枝刈りは未実装）。起点は停留所（アクセス徒歩 0）。
import type { Timetable } from "./timetable.ts";

export const NEG = -1_000_000_000;

export interface SchoolEgress {
  /** 停留所の連番 → 停留所から学校までの徒歩秒（上限距離内の停留所だけ） */
  egressSec: Map<number, number>;
}

/** 到着期限 T（秒）に学校へ着くための、停留所ごとの最も遅い出発。届かない停留所は NEG。 */
export function latestDepartures(
  tt: Timetable,
  egressSec: Map<number, number>,
  deadlineSec: number,
  maxRounds = 4,
): Int32Array {
  const n = tt.stopIds.length;
  const L = new Int32Array(n).fill(NEG);
  for (const [s, sec] of egressSec) L[s] = deadlineSec - sec;
  relaxFoot(tt, L, null);

  for (let round = 0; round < maxRounds; round++) {
    const prev = L.slice();
    const marked = new Set<number>();
    for (const r of tt.routes) {
      const len = r.stops.length;
      let cur = -1;
      for (let pos = len - 1; pos >= 0; pos--) {
        const s = r.stops[pos];
        if (cur >= 0) {
          const cand = r.dep[cur * len + pos];
          if (cand > L[s]) {
            L[s] = cand;
            marked.add(s);
          }
        }
        if (prev[s] > NEG) {
          // arr <= prev[s] を満たす最も遅い便（追い越し無しなので arr は便順に単調）
          let lo = 0;
          let hi = r.nTrips - 1;
          let found = -1;
          while (lo <= hi) {
            const mid = (lo + hi) >> 1;
            if (r.arr[mid * len + pos] <= prev[s]) {
              found = mid;
              lo = mid + 1;
            } else hi = mid - 1;
          }
          if (found > cur) cur = found;
        }
      }
    }
    if (marked.size === 0) break;
    relaxFoot(tt, L, marked);
  }
  return L;
}

/** 停留所 s から s' へ歩いてから乗る: L[s] = max(L[s], L[s'] − 徒歩）。1 回だけ歩く（推移閉包は取らない）。 */
function relaxFoot(tt: Timetable, L: Int32Array, only: Set<number> | null): void {
  const snap = L.slice();
  for (let s = 0; s < L.length; s++) {
    for (const f of tt.foot[s]) {
      if (snap[f.to] <= NEG) continue;
      if (only && !only.has(f.to)) continue;
      const cand = snap[f.to] - f.sec;
      if (cand > L[s]) L[s] = cand;
    }
  }
}

export interface RangeOptions {
  /** 到着期限（既定 8:30 = 30600 秒） */
  deadlineSec?: number;
  /** 出発窓（既定 6:30〜8:00） */
  windowStartSec?: number;
  windowEndSec?: number;
  /** この秒を超える所要は出さない（既定 3600 = 60 分） */
  maxDurationSec?: number;
  maxRounds?: number;
}

/** 停留所ごとの最短所要（秒）。窓の中で出発して deadline までに学校へ着けない停留所は含めない。 */
export function minDurations(
  tt: Timetable,
  egressSec: Map<number, number>,
  opts: RangeOptions = {},
): Map<number, number> {
  const deadline = opts.deadlineSec ?? 8.5 * 3600;
  const wStart = opts.windowStartSec ?? 6.5 * 3600;
  const wEnd = opts.windowEndSec ?? 8 * 3600;
  const cap = opts.maxDurationSec ?? 3600;

  // 学校に実際に着きうる時刻の集合 A
  const arrivals = new Set<number>();
  for (const r of tt.routes) {
    const len = r.stops.length;
    for (let pos = 0; pos < len; pos++) {
      const e = egressSec.get(r.stops[pos]);
      if (e === undefined) continue;
      for (let t = 0; t < r.nTrips; t++) {
        const a = r.arr[t * len + pos] + e;
        if (a >= wStart && a <= deadline) arrivals.add(a);
      }
    }
  }

  const best = new Map<number, number>();
  const put = (s: number, v: number) => {
    if (v <= cap && v < (best.get(s) ?? Infinity)) best.set(s, v);
  };
  for (const T of [...arrivals].sort((x, y) => x - y)) {
    const L = latestDepartures(tt, egressSec, T, opts.maxRounds);
    for (let s = 0; s < L.length; s++) {
      if (L[s] <= NEG) continue;
      const d = Math.min(L[s], wEnd); // 窓の終わりを超える分は窓の終わりに出発して待つ扱い（上限側の値）
      if (d >= wStart) put(s, T - d);
    }
  }
  // 公共交通を使わず停留所から学校へ直接歩く（窓の始まりに出ても deadline に間に合うもの）
  for (const [s, e] of egressSec) if (wStart + e <= deadline) put(s, e);
  return best;
}
