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
  /** 停留所名（実地確認シート用。計算には使わない） */
  stopName: string[];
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

/** 1 つの GTFS フィードの表の読み出し口（無いファイルは null）。複数フィードを 1 つの時刻表に束ねる */
export interface FeedTables {
  /** 停留所 ID の接頭辞に使う（空なら接頭辞なし）。フィード間で stop_id が衝突しないようにする */
  id: string;
  read(name: string): Row[] | null;
}

/** calendar / calendar_dates の行から、代表日（YYYYMMDD）に動く service_id の集合を出す */
export function activeServicesFromRows(
  calendar: Row[] | null,
  calendarDates: Row[] | null,
  date: string,
): Set<string> {
  const y = Number(date.slice(0, 4));
  const mo = Number(date.slice(4, 6));
  const d = Number(date.slice(6, 8));
  const dow = DOW[new Date(Date.UTC(y, mo - 1, d)).getUTCDay()];
  const active = new Set<string>();
  for (const r of calendar ?? []) {
    if (r[dow] === "1" && r.start_date <= date && date <= r.end_date) active.add(r.service_id);
  }
  for (const r of calendarDates ?? []) {
    if (r.date !== date) continue;
    if (r.exception_type === "1") active.add(r.service_id);
    if (r.exception_type === "2") active.delete(r.service_id);
  }
  return active;
}

export function buildTimetable(dir: string, date: string, opts: BuildOptions = {}): Timetable {
  return buildTimetableFromFeeds(
    [{ id: "", read: (name) => readTable(dir, name) }],
    date,
    opts,
  );
}

/** 時刻の空欄（GTFS では「通過・補間」）を前後の時刻から直線で補う。先頭か末尾が空なら null（その便は捨てる） */
function fillTimes(arr: Array<number | null>, dep: Array<number | null>): boolean {
  const n = arr.length;
  const t: Array<number | null> = arr.map((v, i) => v ?? dep[i]);
  if (t[0] === null || t[n - 1] === null) return false;
  let prev = 0;
  for (let i = 1; i < n; i++) {
    if (t[i] === null) continue;
    const a = t[prev] as number;
    const b = t[i] as number;
    for (let k = prev + 1; k < i; k++) t[k] = Math.round(a + ((b - a) * (k - prev)) / (i - prev));
    prev = i;
  }
  for (let i = 0; i < n; i++) {
    arr[i] = arr[i] ?? (t[i] as number);
    dep[i] = dep[i] ?? arr[i];
  }
  return true;
}

export function buildTimetableFromFeeds(
  feeds: FeedTables[],
  date: string,
  opts: BuildOptions = {},
): Timetable {
  const transferRadiusM = opts.transferRadiusM ?? 300;
  const stopIds: string[] = [];
  const stopName: string[] = [];
  const latList: number[] = [];
  const lngList: number[] = [];
  const parentOf: string[] = []; // 接頭辞つきの parent_station（無ければ ""）

  interface Trip {
    id: string;
    stops: number[];
    arr: number[];
    dep: number[];
  }
  const patterns = new Map<string, Trip[]>();

  feeds.forEach((feed) => {
    const prefix = feed.id === "" ? "" : `${feed.id}:`;
    const stopRows = feed.read("stops.txt") ?? [];
    const index = new Map<string, number>();
    for (const r of stopRows) {
      index.set(r.stop_id, stopIds.length);
      stopIds.push(prefix + r.stop_id);
      stopName.push(r.stop_name ?? "");
      latList.push(r.stop_lat === "" || r.stop_lat === undefined ? NaN : Number(r.stop_lat));
      lngList.push(r.stop_lon === "" || r.stop_lon === undefined ? NaN : Number(r.stop_lon));
      parentOf.push(r.parent_station ? prefix + r.parent_station : "");
    }

    const services = activeServicesFromRows(
      feed.read("calendar.txt"),
      feed.read("calendar_dates.txt"),
      date,
    );
    const activeTrips = new Set(
      (feed.read("trips.txt") ?? []).filter((t) => services.has(t.service_id)).map((t) => t.trip_id),
    );

    // 便ごとの停車（stop_sequence 順）
    const byTrip = new Map<string, Row[]>();
    for (const r of feed.read("stop_times.txt") ?? []) {
      if (!activeTrips.has(r.trip_id)) continue;
      const list = byTrip.get(r.trip_id) ?? [];
      list.push(r);
      byTrip.set(r.trip_id, list);
    }

    for (const [id, rows] of byTrip) {
      rows.sort((a, b) => Number(a.stop_sequence) - Number(b.stop_sequence));
      if (rows.length < 2) continue;
      if (rows.some((r) => !index.has(r.stop_id))) continue;
      const arr: Array<number | null> = rows.map((r) => (r.arrival_time ? timeToSec(r.arrival_time) : null));
      const dep: Array<number | null> = rows.map((r) => (r.departure_time ? timeToSec(r.departure_time) : null));
      if (!fillTimes(arr, dep)) continue;
      const trip: Trip = {
        id: prefix + id,
        stops: rows.map((r) => index.get(r.stop_id) as number),
        arr: arr as number[],
        dep: dep as number[],
      };
      const key = trip.stops.join(",");
      const list = patterns.get(key) ?? [];
      list.push(trip);
      patterns.set(key, list);
    }
  });

  const n = stopIds.length;
  const stopLat = Float64Array.from(latList);
  const stopLng = Float64Array.from(lngList);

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
  const addFoot = (a: number, b: number, sec: number) => {
    foot[a].push({ to: b, sec });
    foot[b].push({ to: a, sec });
  };
  const linked = new Set<number>();
  // 同じ parent_station（同じフィードの中）は、距離に関わらず 0 秒（spec-reach 4.1）
  const byParent = new Map<string, number[]>();
  for (let s = 0; s < n; s++) {
    const key = parentOf[s] !== "" ? parentOf[s] : "";
    if (key === "") continue;
    const list = byParent.get(key) ?? [];
    list.push(s);
    byParent.set(key, list);
  }
  for (const list of byParent.values()) {
    for (let x = 0; x < list.length; x++) {
      for (let y = x + 1; y < list.length; y++) {
        addFoot(list[x], list[y], 0);
        linked.add(list[x] * n + list[y]);
      }
    }
  }
  for (let a = 0; a < n; a++) {
    if (Number.isNaN(stopLat[a])) continue;
    for (let b = a + 1; b < n; b++) {
      if (Number.isNaN(stopLat[b]) || linked.has(a * n + b)) continue;
      const km = haversineKm(
        { lat: stopLat[a], lng: stopLng[a] },
        { lat: stopLat[b], lng: stopLng[b] },
      );
      if (km * 1000 <= transferRadiusM) addFoot(a, b, walkSeconds(km));
    }
  }

  return { stopIds, stopName, stopLat, stopLng, routes, stopRoutes, foot };
}
