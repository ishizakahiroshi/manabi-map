// 徒歩の近似。道路データは使わず、直線距離（haversine）に係数をかけるだけ。
//
// 係数の出典（web/src/lib/geo.ts と同じ値を写している。両者を食い違わせない）:
//   - web/src/lib/geo.ts:82-85 estimateWalkMinutes = max(1, round(distanceKm * 15))
//     徒歩は 15 分/km（道の迂回・登坂を係数に畳み込む）。ここは秒にするので 1 km = 900 秒。
//   - web/src/lib/haversine.ts:14-24 haversine（地球半径 6371 km）の式をそのまま写す。
//     scripts/ から web/ を import してよいかは T04-02 で決めるため、試作は式を写して持つ。
// geo.ts の「最低 1 分」「分への丸め」は持たない。秒単位の整数にするだけ（T04-02 で確定する）。

export const WALK_SEC_PER_KM = 15 * 60;

export interface LatLng {
  lat: number;
  lng: number;
}

/** 直線距離（km）。web/src/lib/haversine.ts:14-24 と同じ式。 */
export function haversineKm(a: LatLng, b: LatLng): number {
  const R = 6371;
  const toR = (x: number) => (x * Math.PI) / 180;
  const dLat = toR(b.lat - a.lat);
  const dLng = toR(b.lng - a.lng);
  const s =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toR(a.lat)) * Math.cos(toR(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(s));
}

/** 直線距離 km から徒歩の秒（整数）。 */
export function walkSeconds(distanceKm: number): number {
  return Math.round(distanceKm * WALK_SEC_PER_KM);
}
