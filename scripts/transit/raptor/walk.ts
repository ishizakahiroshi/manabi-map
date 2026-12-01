// 徒歩の近似。道路データは使わず、直線距離（haversine）に係数をかけるだけ。
//
// 係数の出典（web/src/lib/geo.ts と同じ値を写している。両者を食い違わせない）:
//   - web/src/lib/geo.ts:82-85 estimateWalkMinutes = max(1, round(distanceKm * 15))
//     徒歩は 15 分/km（道の迂回・登坂を係数に畳み込む）。ここは秒にするので 1 km = 900 秒。
//   - web/src/lib/haversine.ts の haversine（地球半径 6371 km）を直接 import する（T04-04 で写しをやめた）。
// geo.ts の「最低 1 分」「分への丸め」は持たない。秒単位の整数にするだけ（T04-02 で確定する）。

import { haversine } from "../../../web/src/lib/haversine.ts";

export const WALK_SEC_PER_KM = 15 * 60;

export interface LatLng {
  lat: number;
  lng: number;
}

/** 直線距離（km）。web/src/lib/haversine.ts の 1 実装をそのまま使う（spec-reach 4 節）。 */
export function haversineKm(a: LatLng, b: LatLng): number {
  return haversine(a, b);
}

/** 直線距離 km から徒歩の秒（整数）。 */
export function walkSeconds(distanceKm: number): number {
  return Math.round(distanceKm * WALK_SEC_PER_KM);
}
