import { haversineKm, walkSeconds, type LatLng } from "./walk.ts";
import type { Timetable } from "./timetable.ts";

export * from "./walk.ts";
export * from "./timetable.ts";
export * from "./raptor-reverse.ts";

/** 学校から直線 maxM m 以内の停留所と徒歩秒（ADR 4 節: egress 叩き台 800m） */
export function egressStops(tt: Timetable, school: LatLng, maxM = 800): Map<number, number> {
  const out = new Map<number, number>();
  for (let s = 0; s < tt.stopIds.length; s++) {
    const km = haversineKm(school, { lat: tt.stopLat[s], lng: tt.stopLng[s] });
    if (km * 1000 <= maxM) out.set(s, walkSeconds(km));
  }
  return out;
}
