// GTFS（合成データ）→ RAPTOR 用の表。停留所・停車パターンごとの路線・時刻順の便・乗り換え。
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { haversineKm, walkSeconds } from "./walk.ts";

type Row = Record<string, string>;

export interface RouteTable {
  /** 路線（停車パターン。GTFS の route_id とは別物）の停留所の連番の並び */
  stops: Uint32Array;
  nTrips: number;
  /** 便 × 停留所を平坦化（便順 = 先頭停留所の出発の昇順）。秒。24 時超えはそのまま */
  arr: Int32Array;
  dep: Int32Array;
  tripIds: string[];
}

export interface Timetable {
  stopIds: string[];
  stopLat: Float64Array;
  stopLng: Float64Array;
  routes: RouteTable[];
  /** 停留所 → その停留所を通る (路線, 路線内の位置)。環状は位置を複数持つ */
  stopRoutes: Array<Array<{ route: number; pos: number }>>;
  /** 停留所 → 徒歩で乗り換えられる (停留所, 秒)。双方向 */
  foot: Array<Array<{ to: number; sec: number }>>;
}

export function parseCsv(text: string): Row[] {
  const lines = text.replace(/\r\n/g, "\n").split("\n").filter((l) => l !== "");
  const header = lines[0].replace(/^﻿/, "").split(",");
  return lines.slice(1).map((line) => {
    const cells = line.split(",");
    const row: Row = {};
    header.forEach((h, i) => {
      row[h] = cells[i] ?? "";
    });
    return row;
  });
}

export function readTable(dir: string, name: string): Row[] {
  return parseCsv(readFileSync(join(dir, name), "utf8"));
}

export function timeToSec(t: string): number {
  const [h, m, s] = t.split(":").map(Number);
  return h * 3600 + m * 60 + s;
}

const DOW = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];

/** 代表日（YYYYMMDD）に運行する service_id の集合（calendar + calendar_dates） */
export function activeServices(dir: string, date: string): Set<string> {
  const y = Number(date.slice(0, 4));
  const mo = Number(date.slice(4, 6));
  const d = Number(date.slice(6, 8));
  const dow = DOW[new Date(Date.UTC(y, mo - 1, d)).getUTCDay()];
  const active = new Set<string>();
  for (const r of readTable(dir, "calendar.txt")) {
    if (r[dow] === "1" && r.start_date <= date && date <= r.end_date) active.add(r.service_id);
  }
  for (const r of readTable(dir, "calendar_dates.txt")) {
    if (r.date !== date) continue;
    if (r.exception_type === "1") active.add(r.service_id);
    if (r.exception_type === "2") active.delete(r.service_id);
  }
  return active;
}

export interface BuildOptions {
  /** 停留所間の徒歩乗り換えを作る直線距離の上限 m（ADR 4 節の叩き台は 300） */
  transferRadiusM?: number;
}

export function buildTimetable(dir: string, date: string, opts: BuildOptions = {}): Timetable {
  const transferRadiusM = opts.transferRadiusM ?? 300;
  const stopRows = readTable(dir, "stops.txt");
  const index = new Map<string, number>();
  stopRows.forEach((r, i) => index.set(r.stop_id, i));
  const n = stopRows.length;
  const stopLat = new Float64Array(n);
  const stopLng = new Float64Array(n);
  stopRows.forEach((r, i) => {
    stopLat[i] = Number(r.stop_lat);
    stopLng[i] = Number(r.stop_lon);
  });

  const services = activeServices(dir, date);
  const activeTrips = new Set(
    readTable(dir, "trips.txt").filter((t) => services.has(t.service_id)).map((t) => t.trip_id),
  );

  // 便ごとの停車（stop_sequence 順）
  const byTrip = new Map<string, Row[]>();
  for (const r of readTable(dir, "stop_times.txt")) {
    if (!activeTrips.has(r.trip_id)) continue;
    const list = byTrip.get(r.trip_id) ?? [];
    list.push(r);
    byTrip.set(r.trip_id, list);
  }

  interface Trip {
    id: string;
    stops: number[];
    arr: number[];
    dep: number[];
  }
  const patterns = new Map<string, Trip[]>();
  for (const [id, rows] of byTrip) {
    rows.sort((a, b) => Number(a.stop_sequence) - Number(b.stop_sequence));
    const trip: Trip = {
      id,
      stops: rows.map((r) => index.get(r.stop_id) as number),
      arr: rows.map((r) => timeToSec(r.arrival_time)),
      dep: rows.map((r) => timeToSec(r.departure_time)),
    };
    const key = trip.stops.join(",");
    const list = patterns.get(key) ?? [];
    list.push(trip);
    patterns.set(key, list);
  }

  // 同じ停車パターンの便を、追い越しの無い組（= 1 つの route）に分ける
  const routes: RouteTable[] = [];
  for (const trips of patterns.values()) {
    trips.sort((a, b) => a.dep[0] - b.dep[0] || a.id.localeCompare(b.id));
    const groups: Trip[][] = [];
    for (const t of trips) {
      const g = groups.find((grp) => {
        const last = grp[grp.length - 1];
        return t.dep.every((v, i) => v >= last.dep[i]) && t.arr.every((v, i) => v >= last.arr[i]);
      });
      if (g) g.push(t);
      else groups.push([t]);
    }
    for (const g of groups) {
      const len = g[0].stops.length;
      const arr = new Int32Array(g.length * len);
      const dep = new Int32Array(g.length * len);
      g.forEach((t, ti) => {
        arr.set(t.arr, ti * len);
        dep.set(t.dep, ti * len);
      });
      routes.push({
        stops: Uint32Array.from(g[0].stops),
        nTrips: g.length,
        arr,
        dep,
        tripIds: g.map((t) => t.id),
      });
    }
  }

  const stopRoutes: Timetable["stopRoutes"] = Array.from({ length: n }, () => []);
  routes.forEach((r, ri) => {
    r.stops.forEach((s, pos) => stopRoutes[s].push({ route: ri, pos }));
  });

  const foot: Timetable["foot"] = Array.from({ length: n }, () => []);
  for (let a = 0; a < n; a++) {
    for (let b = a + 1; b < n; b++) {
      const km = haversineKm(
        { lat: stopLat[a], lng: stopLng[a] },
        { lat: stopLat[b], lng: stopLng[b] },
      );
      if (km * 1000 <= transferRadiusM) {
        const sec = walkSeconds(km);
        foot[a].push({ to: b, sec });
        foot[b].push({ to: a, sec });
      }
    }
  }

  return { stopIds: stopRows.map((r) => r.stop_id), stopLat, stopLng, routes, stopRoutes, foot };
}
