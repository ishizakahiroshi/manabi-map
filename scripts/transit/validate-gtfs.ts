// 時刻表（GTFS）の検証と、代表日（学期中の平日）の選定。TypeScript の自前の検査が正本（Java 製の検証ツールは使わない）。
// 使い方: node scripts/transit/validate-gtfs.ts --input <fetch-sources の出力先> [--prefecture gunma] [--today YYYY-MM-DD]
// <input>/*.zip を読み、<input>/validation-report.json を書く。run-manifest.json があれば representativeDate を足す。
// 実データは commit しない。warnings は件数と要約が中心（停留所 ID などの詳細は手元の report だけに置く）。
// zip は node の組み込み（zlib）だけで読む。
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { inflateRawSync } from "node:zlib";
import { HOLIDAYS_CONFIRMED_THROUGH, HOLIDAY_YEAR_MAX, isJapaneseHoliday, unconfirmedHolidayWarning } from "./jp-holidays.ts";
import { findPrefecture, loadRegistry } from "./prefectures.ts";

export const REQUIRED_FILES = ["agency.txt", "stops.txt", "routes.txt", "trips.txt", "stop_times.txt"];
// 群馬県の外枠（県域より少し広い）。外れた座標は warnings に数える。
export const GUNMA_BOUNDS = { latMin: 35.9, latMax: 37.15, lonMin: 138.3, lonMax: 139.8 };
export type Bounds = typeof GUNMA_BOUNDS;
export const MAX_ENTRY_BYTES = 300 * 1024 * 1024;
export const EXPIRING_SOON_DAYS = 30;
// 朝便の判定窓（家を出る 6:30 から到着 8:30 までに、どこかの停留所を出る便があるか）
export const MORNING_FROM = 6 * 3600 + 30 * 60;
export const MORNING_TO = 8 * 3600 + 30 * 60;

// ---- 代表日の決め方（spec-reach 2.1 に合わせる） ----
// 祝日: 「国民の祝日に関する法律」の決まりから年ごとに計算する（jp-holidays.ts。振替休日・国民の休日を含む。2022〜2099 年）。
// 内閣府の一覧と突き合わせた年（HOLIDAYS_CONFIRMED_THROUGH まで）より後の年の祝日を使ったら、代表日の結果に警告を 1 行付ける（止めはしない）。
// 長期休み・休業期間（月日の範囲。群馬県の公立高校の標準的な暦の近似で、学校ごとの差は見ない）:
//   夏 7/21〜8/31、お盆 8/13〜8/16（夏に含まれる）、冬 12/25〜1/7（年末年始 12/29〜1/3 を含む）、春 3/25〜4/5。
export const VACATIONS: { name: string; from: string; to: string }[] = [
  { name: "夏休み", from: "0721", to: "0831" },
  { name: "冬休み", from: "1225", to: "1231" },
  { name: "冬休み", from: "0101", to: "0107" },
  { name: "春休み", from: "0325", to: "0405" },
];
// 選ぶ曜日: 火・水・木（月・金は事業者によって別ダイヤがありうるので避ける）。
export const PICK_WEEKDAYS = new Set([2, 3, 4]);

// ---- zip と CSV ----
export function readZip(buf: Buffer): Map<string, Buffer> {
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 22 - 65535); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error("zip の終端が見つかりません");
  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  const files = new Map<string, Buffer>();
  for (let n = 0; n < count; n++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) throw new Error("zip の目次が壊れています");
    const method = buf.readUInt16LE(p + 10);
    const csize = buf.readUInt32LE(p + 20);
    const usize = buf.readUInt32LE(p + 24);
    const nameLen = buf.readUInt16LE(p + 28);
    const extraLen = buf.readUInt16LE(p + 30);
    const commentLen = buf.readUInt16LE(p + 32);
    const localOff = buf.readUInt32LE(p + 42);
    const name = buf.subarray(p + 46, p + 46 + nameLen).toString("utf8");
    p += 46 + nameLen + extraLen + commentLen;
    if (name.endsWith("/")) continue;
    if (usize > MAX_ENTRY_BYTES) throw new Error(`zip の中身が大きすぎます: ${basename(name)}`);
    const lnLen = buf.readUInt16LE(localOff + 26);
    const leLen = buf.readUInt16LE(localOff + 28);
    const start = localOff + 30 + lnLen + leLen;
    const raw = buf.subarray(start, start + csize);
    let data: Buffer;
    if (method === 0) data = Buffer.from(raw);
    else if (method === 8) data = inflateRawSync(raw, { maxOutputLength: MAX_ENTRY_BYTES });
    else throw new Error(`zip の圧縮方式が未対応です: ${method}`);
    files.set(name, data);
  }
  return files;
}

export function parseCsv(text: string): Record<string, string>[] {
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i++;
        } else q = false;
      } else cell += c;
    } else if (c === '"') q = true;
    else if (c === ",") {
      row.push(cell);
      cell = "";
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(cell);
      cell = "";
      if (row.length > 1 || row[0] !== "") rows.push(row);
      row = [];
    } else cell += c;
  }
  if (cell !== "" || row.length > 0) {
    row.push(cell);
    if (row.length > 1 || row[0] !== "") rows.push(row);
  }
  const header = (rows.shift() ?? []).map((h) => h.trim());
  return rows.map((r) => {
    const o: Record<string, string> = {};
    header.forEach((h, i) => {
      o[h] = (r[i] ?? "").trim();
    });
    return o;
  });
}

export function parseTime(s: string): number | null {
  const m = /^(\d{1,3}):(\d{2}):(\d{2})$/.exec(s.trim());
  if (!m) return null;
  return Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]);
}

// ---- 日付 ----
const pad = (n: number) => String(n).padStart(2, "0");
export const isDate = (s: string) => /^\d{8}$/.test(s);
export function toDate(s: string): Date {
  return new Date(Date.UTC(Number(s.slice(0, 4)), Number(s.slice(4, 6)) - 1, Number(s.slice(6, 8))));
}
export function fmtDate(d: Date): string {
  return `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}`;
}
export function addDays(s: string, n: number): string {
  return fmtDate(new Date(toDate(s).getTime() + n * 86400000));
}
export function weekday(s: string): number {
  return toDate(s).getUTCDay(); // 0=日 … 6=土
}
export function vacationOf(s: string): string | null {
  const md = s.slice(4);
  for (const v of VACATIONS) if (md >= v.from && md <= v.to) return v.name;
  return null;
}
const DOW_KEYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];

// ---- 検証 ----
export type Severity = "error" | "warn" | "info";
export interface Warning {
  code: string;
  severity: Severity;
  count: number;
  message: string;
}

export interface FeedInfo {
  id: string;
  files: string[];
  counts: { agencies: number; stops: number; routes: number; trips: number; stopTimes: number; services: number };
  validFrom: string | null;
  validTo: string | null;
  warnings: Warning[];
  morning: { date: string | null; trips: number } | null;
  // 内部用（代表日の判定に使う）。report には出さない。
  _cal?: Calendar;
}

export interface Calendar {
  weekly: { id: string; days: boolean[]; start: string; end: string }[];
  exceptions: Map<string, { id: string; type: string }[]>; // date -> 例外
  from: string | null;
  to: string | null;
}

export interface ValidateOptions {
  today: string; // YYYYMMDD
  bounds?: Bounds;
  /** 範囲外の警告に出す県の名前（既定は群馬県。県を足すときは prefectures.json の name を渡す） */
  boundsLabel?: string;
}

const warn = (list: Warning[], code: string, severity: Severity, count: number, message: string) => {
  if (count > 0) list.push({ code, severity, count, message });
};

function haversineM(aLat: number, aLon: number, bLat: number, bLon: number): number {
  const R = 6371008.8;
  const rad = Math.PI / 180;
  const dLat = (bLat - aLat) * rad;
  const dLon = (bLon - aLon) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(aLat * rad) * Math.cos(bLat * rad) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

export function serviceActiveOn(cal: Calendar, serviceId: string, date: string): boolean {
  const exc = (cal.exceptions.get(date) ?? []).find((e) => e.id === serviceId);
  if (exc) return exc.type === "1";
  const w = cal.weekly.find((x) => x.id === serviceId);
  return !!w && date >= w.start && date <= w.end && w.days[weekday(date)];
}

export function validateFeed(
  id: string,
  rawFiles: Map<string, Buffer>,
  opts: ValidateOptions,
): FeedInfo {
  const bounds = opts.bounds ?? GUNMA_BOUNDS;
  const warnings: Warning[] = [];
  // 入れ子のフォルダに入っている zip も、ファイル名だけで引く
  const files = new Map<string, Buffer>();
  let nested = 0;
  for (const [k, v] of rawFiles) {
    if (k.includes("/")) nested++;
    files.set(basename(k), v);
  }
  warn(warnings, "nested_directory", "info", nested, "zip の中のファイルがフォルダに入っている");
  const table = (name: string): Record<string, string>[] => {
    const b = files.get(name);
    return b ? parseCsv(b.toString("utf8")) : [];
  };

  const missing = REQUIRED_FILES.filter((f) => !files.has(f));
  warn(warnings, "missing_required_file", "error", missing.length, `必須ファイルが無い: ${missing.join(", ")}`);
  if (!files.has("calendar.txt") && !files.has("calendar_dates.txt")) {
    warn(warnings, "missing_calendar", "error", 1, "calendar.txt も calendar_dates.txt も無い");
  }

  const agencies = table("agency.txt");
  const stops = table("stops.txt");
  const routes = table("routes.txt");
  const trips = table("trips.txt");
  const stopTimes = table("stop_times.txt");
  const calRows = table("calendar.txt");
  const excRows = table("calendar_dates.txt");

  // calendar
  const cal: Calendar = { weekly: [], exceptions: new Map(), from: null, to: null };
  let badDates = 0;
  const noteRange = (d: string) => {
    if (!isDate(d)) {
      badDates++;
      return;
    }
    if (cal.from === null || d < cal.from) cal.from = d;
    if (cal.to === null || d > cal.to) cal.to = d;
  };
  for (const r of calRows) {
    noteRange(r.start_date ?? "");
    noteRange(r.end_date ?? "");
    cal.weekly.push({
      id: r.service_id ?? "",
      days: DOW_KEYS.map((k) => r[k] === "1"),
      start: r.start_date ?? "",
      end: r.end_date ?? "",
    });
  }
  for (const r of excRows) {
    const d = r.date ?? "";
    if (!isDate(d)) {
      badDates++;
      continue;
    }
    const list = cal.exceptions.get(d) ?? [];
    list.push({ id: r.service_id ?? "", type: r.exception_type ?? "" });
    cal.exceptions.set(d, list);
  }
  warn(warnings, "bad_date", "error", badDates, "日付の形式（YYYYMMDD）が不正");
  const feedInfo = table("feed_info.txt")[0];
  let validFrom = cal.from;
  let validTo = cal.to;
  if (calRows.length === 0 && excRows.length > 0) {
    const ds = [...cal.exceptions.keys()].sort();
    validFrom = ds[0] ?? null;
    validTo = ds[ds.length - 1] ?? null;
  }
  const fiEnd = feedInfo?.feed_end_date;
  const fiStart = feedInfo?.feed_start_date;
  if (fiEnd && isDate(fiEnd) && (validTo === null || fiEnd > validTo)) validTo = fiEnd;
  if (fiStart && isDate(fiStart) && (validFrom === null || fiStart < validFrom)) validFrom = fiStart;
  if (validTo !== null) {
    if (validTo < opts.today) {
      warn(warnings, "expired", "error", 1, `有効期間が終わっている（終了 ${validTo}）`);
    } else if (validTo <= addDays(opts.today, EXPIRING_SOON_DAYS)) {
      warn(warnings, "expiring_soon", "warn", 1, `有効期間が ${EXPIRING_SOON_DAYS} 日以内に終わる（終了 ${validTo}）`);
    }
  }
  if (validFrom !== null && validFrom > opts.today) {
    warn(warnings, "not_yet_valid", "warn", 1, `有効期間がまだ始まっていない（開始 ${validFrom}）`);
  }
  const badRange = cal.weekly.filter((w) => isDate(w.start) && isDate(w.end) && w.start > w.end).length;
  warn(warnings, "calendar_range_inverted", "error", badRange, "calendar の開始日が終了日より後");

  const serviceIds = new Set<string>([...cal.weekly.map((w) => w.id)]);
  for (const list of cal.exceptions.values()) for (const e of list) serviceIds.add(e.id);

  // 停留所
  const stopIds = new Set<string>();
  let dupId = 0;
  let badCoord = 0;
  let outOfRange = 0;
  const stopPos = new Map<string, { name: string; lat: number; lon: number; type: string }>();
  for (const s of stops) {
    const sid = s.stop_id ?? "";
    if (stopIds.has(sid)) dupId++;
    stopIds.add(sid);
    const lat = Number(s.stop_lat);
    const lon = Number(s.stop_lon);
    const type = s.location_type ?? "";
    if (s.stop_lat === "" || s.stop_lon === "" || !Number.isFinite(lat) || !Number.isFinite(lon)) {
      if (type === "" || type === "0") badCoord++;
      continue;
    }
    if (lat < bounds.latMin || lat > bounds.latMax || lon < bounds.lonMin || lon > bounds.lonMax) outOfRange++;
    stopPos.set(sid, { name: s.stop_name ?? "", lat, lon, type });
  }
  warn(warnings, "duplicate_stop_id", "error", dupId, "stop_id が重複している");
  warn(warnings, "stop_coord_missing", "error", badCoord, "座標が無い・数値でない停留所");
  warn(warnings, "stop_out_of_range", "error", outOfRange, `座標が${opts.boundsLabel ?? "群馬県"}の範囲の外にある停留所`);
  // 同名で 10 m 以内の別 stop_id（重複の疑い）。親子（location_type 1 の親）は除く。
  const byName = new Map<string, { id: string; lat: number; lon: number }[]>();
  for (const [sid, p] of stopPos) {
    if (p.type === "1" || p.name === "") continue;
    const arr = byName.get(p.name) ?? [];
    arr.push({ id: sid, lat: p.lat, lon: p.lon });
    byName.set(p.name, arr);
  }
  let dupStops = 0;
  for (const arr of byName.values()) {
    for (let i = 0; i < arr.length; i++) {
      for (let j = i + 1; j < arr.length; j++) {
        if (haversineM(arr[i].lat, arr[i].lon, arr[j].lat, arr[j].lon) <= 10) dupStops++;
      }
    }
  }
  warn(warnings, "duplicate_stop_nearby", "warn", dupStops, "同じ名前で 10 m 以内にある別の停留所の組");

  // 参照
  const routeIds = new Set(routes.map((r) => r.route_id ?? ""));
  const tripIds = new Set<string>();
  let dupTrip = 0;
  let tripNoRoute = 0;
  let tripNoService = 0;
  const tripService = new Map<string, string>();
  for (const t of trips) {
    const tid = t.trip_id ?? "";
    if (tripIds.has(tid)) dupTrip++;
    tripIds.add(tid);
    tripService.set(tid, t.service_id ?? "");
    if (!routeIds.has(t.route_id ?? "")) tripNoRoute++;
    if (!serviceIds.has(t.service_id ?? "")) tripNoService++;
  }
  warn(warnings, "duplicate_trip_id", "error", dupTrip, "trip_id が重複している");
  warn(warnings, "trip_route_missing", "error", tripNoRoute, "trips が存在しない route_id を指している");
  warn(warnings, "trip_service_missing", "error", tripNoService, "trips が calendar に無い service_id を指している");

  // stop_times
  let stNoTrip = 0;
  let stNoStop = 0;
  let badTime = 0;
  const perTrip = new Map<string, { seq: number; arr: number | null; dep: number | null }[]>();
  for (const r of stopTimes) {
    const tid = r.trip_id ?? "";
    if (!tripIds.has(tid)) stNoTrip++;
    if (!stopIds.has(r.stop_id ?? "")) stNoStop++;
    const arr = r.arrival_time ? parseTime(r.arrival_time) : null;
    const dep = r.departure_time ? parseTime(r.departure_time) : null;
    if ((r.arrival_time && arr === null) || (r.departure_time && dep === null)) badTime++;
    const seq = Number(r.stop_sequence);
    const list = perTrip.get(tid) ?? [];
    list.push({ seq: Number.isFinite(seq) ? seq : -1, arr, dep });
    perTrip.set(tid, list);
  }
  warn(warnings, "stop_time_trip_missing", "error", stNoTrip, "stop_times が存在しない trip_id を指している");
  warn(warnings, "stop_time_stop_missing", "error", stNoStop, "stop_times が存在しない stop_id を指している");
  warn(warnings, "bad_time_format", "error", badTime, "時刻の形式（H:MM:SS）が不正");
  let tripsNoTimes = 0;
  for (const tid of tripIds) if (!perTrip.has(tid)) tripsNoTimes++;
  warn(warnings, "trip_without_stop_times", "warn", tripsNoTimes, "stop_times が 1 行も無い便");

  let shortTrip = 0;
  let backwards = 0;
  let arrAfterDep = 0;
  let endsMissing = 0;
  for (const list of perTrip.values()) {
    list.sort((a, b) => a.seq - b.seq);
    if (list.length < 2) shortTrip++;
    const first = list[0];
    const last = list[list.length - 1];
    if (first && (first.dep ?? first.arr) === null) endsMissing++;
    else if (last && (last.arr ?? last.dep) === null) endsMissing++;
    let prev: number | null = null;
    let went = false;
    for (const e of list) {
      if (e.arr !== null && e.dep !== null && e.arr > e.dep) arrAfterDep++;
      const cur = e.arr ?? e.dep;
      if (prev !== null && cur !== null && cur < prev) went = true;
      prev = e.dep ?? e.arr ?? prev;
    }
    if (went) backwards++;
  }
  warn(warnings, "trip_single_stop", "warn", shortTrip, "停車が 1 つだけの便");
  warn(warnings, "stop_time_order", "error", backwards, "便の中で時刻が逆戻りしている");
  warn(warnings, "arrival_after_departure", "error", arrAfterDep, "到着時刻が出発時刻より後の行");
  warn(warnings, "trip_end_time_missing", "error", endsMissing, "始発か終点の時刻が空の便");

  // 朝便: 代表日が決まってから computeMorning で埋める
  const info: FeedInfo = {
    id,
    files: [...files.keys()].sort(),
    counts: {
      agencies: agencies.length,
      stops: stops.length,
      routes: routes.length,
      trips: trips.length,
      stopTimes: stopTimes.length,
      services: serviceIds.size,
    },
    validFrom,
    validTo,
    warnings,
    morning: null,
    _cal: cal,
  };
  morningCache.set(info, { trips, perTrip, tripService });
  return info;
}

// 朝便の数え直し用（FeedInfo に重い表を持たせないための裏口）
const morningCache = new WeakMap<
  FeedInfo,
  {
    trips: Record<string, string>[];
    perTrip: Map<string, { seq: number; arr: number | null; dep: number | null }[]>;
    tripService: Map<string, string>;
  }
>();

// 代表日に動く便のうち、6:30〜8:30 のどこかの停留所を出る便の数。
export function countMorningTrips(feed: FeedInfo, date: string): number {
  const c = morningCache.get(feed);
  const cal = feed._cal;
  if (!c || !cal) return 0;
  let n = 0;
  for (const [tid, list] of c.perTrip) {
    const sid = c.tripService.get(tid);
    if (sid === undefined || !serviceActiveOn(cal, sid, date)) continue;
    if (list.some((e) => (e.dep ?? e.arr) !== null && (e.dep ?? e.arr)! >= MORNING_FROM && (e.dep ?? e.arr)! <= MORNING_TO)) n++;
  }
  return n;
}

// ---- 代表日 ----
export interface DayCheck {
  ok: boolean;
  reasons: string[]; // ok でない理由（日本語）
}

/** 祝日かどうかを引くもの。既定は法律の決まりから計算した祝日。Set<string> もそのまま渡せる（テストで祝日を差し替えるとき） */
export interface HolidayLookup {
  has(date: string): boolean;
}
const LAW_HOLIDAYS: HolidayLookup = { has: isJapaneseHoliday };

export function dayExclusion(date: string, holidays: HolidayLookup = LAW_HOLIDAYS): string | null {
  const dow = weekday(date);
  if (!PICK_WEEKDAYS.has(dow)) return dow === 0 || dow === 6 ? "土日" : "月曜・金曜は選ばない";
  if (holidays.has(date)) return "祝日";
  const v = vacationOf(date);
  if (v) return v;
  return null;
}

export function feedUsableOn(feed: FeedInfo, date: string): boolean {
  const cal = feed._cal;
  if (!cal) return false;
  if (feed.validFrom && date < feed.validFrom) return false;
  if (feed.validTo && date > feed.validTo) return false;
  // 平日のダイヤが例外で変えられている日（平日の service の除外、または土日祝用の service の追加）は選ばない。
  // 平日に便を足すだけの例外（calendar に無い service の追加）は、平日ダイヤを変えないので許す。
  const dow = weekday(date);
  for (const e of cal.exceptions.get(date) ?? []) {
    const w = cal.weekly.find((x) => x.id === e.id);
    if (!w) continue;
    const patternRuns = date >= w.start && date <= w.end && w.days[dow];
    if (e.type === "2" && patternRuns) return false;
    if (e.type === "1" && !patternRuns) return false;
  }
  return cal.weekly.some((w) => w.days[dow] && serviceActiveOn(cal, w.id, date));
}

export interface Representative {
  date: string | null;
  weekday: string | null;
  scope: "all-feeds" | "none";
  searchedFrom: string;
  searchedTo: string;
  rule: string;
  checks: string[];
  perFeedFirst: Record<string, string | null>;
  /** 法律の決まりから計算した祝日を探索で使った年のうち、内閣府の一覧と突き合わせていない年（昇順）。祝日の一覧を渡したときは空 */
  unconfirmedHolidayYears: number[];
  /** unconfirmedHolidayYears があるときの警告 1 行（月次の実行の記録に出す。止めはしない）。無ければ null */
  holidayWarning: string | null;
}

export interface RepresentativeConfig {
  /** 祝日の一覧を渡すと、計算した祝日の代わりに使う（テスト用） */
  holidays?: Set<string>;
  /** 探す最後の日（YYYYMMDD）。既定はフィードの有効期間の終わり */
  until?: string;
  /** 内閣府の一覧と突き合わせた最後の年。既定は HOLIDAYS_CONFIRMED_THROUGH（テストで差し替える） */
  holidaysConfirmedThrough?: number;
}

export function chooseRepresentativeDate(feeds: FeedInfo[], today: string, cfg: RepresentativeConfig = {}): Representative {
  const confirmedThrough = cfg.holidaysConfirmedThrough ?? HOLIDAYS_CONFIRMED_THROUGH;
  // 計算した祝日を引くたびに年を数え、突き合わせていない年を使ったかを記録する
  const unconfirmed = new Set<number>();
  const holidays: HolidayLookup = cfg.holidays ?? {
    has(date: string) {
      const year = Number(date.slice(0, 4));
      if (year > confirmedThrough) unconfirmed.add(year);
      return isJapaneseHoliday(date);
    },
  };
  const usable = feeds.filter((f) => f._cal && f.validTo !== null && f.validTo >= today);
  const from = today;
  // 探す範囲: 今日から、フィードの有効期間の終わり（いちばん遅い validTo）まで。spec-reach 2.1 の「フィードの有効期間の中で
  // 最初に見つかる」と同じ範囲で、有効期間の外の日は feedUsableOn がもともと選ばない。祝日を計算できる最後の年の 12/31 は超えない。
  // （FIX-14 までは手書きの祝日表の終わり 2027-12-31 で打ち切っていた）
  const lastValid = usable.map((f) => f.validTo as string).sort().pop() ?? today;
  const holidayEnd = `${HOLIDAY_YEAR_MAX}1231`;
  const to = cfg.until ?? (lastValid < holidayEnd ? lastValid : holidayEnd);
  const rule =
    "検索の始まりは今日。火・水・木のいずれかで、祝日・年末年始・お盆・夏冬春休みでなく、" +
    "全フィードの有効期間の中にあり、全フィードで平日の service が動き、平日ダイヤが calendar_dates の例外（平日の除外・土日祝用の追加）で変えられていない最初の日。";
  const perFeedFirst: Record<string, string | null> = {};
  for (const f of usable) {
    perFeedFirst[f.id] = null;
    for (let d = from; d <= to; d = addDays(d, 1)) {
      if (dayExclusion(d, holidays) === null && feedUsableOn(f, d)) {
        perFeedFirst[f.id] = d;
        break;
      }
    }
  }
  let found: string | null = null;
  if (usable.length > 0) {
    for (let d = from; d <= to; d = addDays(d, 1)) {
      if (dayExclusion(d, holidays) !== null) continue;
      if (usable.every((f) => feedUsableOn(f, d))) {
        found = d;
        break;
      }
    }
  }
  const checks: string[] = [];
  if (found) {
    checks.push(
      `曜日: ${DOW_JA[weekday(found)]}（月・金を避けて火〜木）`,
      cfg.holidays
        ? "祝日・年末年始・お盆ではない（渡された祝日の一覧）"
        : `祝日・年末年始・お盆ではない（祝日は法律の決まりから計算。内閣府の一覧と突き合わせ済みは ${confirmedThrough} 年まで）`,
      "長期休み（夏 7/21〜8/31・冬 12/25〜1/7・春 3/25〜4/5）の外",
      "全フィードの有効期間の内側で、平日の service が動き、平日ダイヤを変える calendar_dates の例外が無い",
    );
  }
  return {
    date: found,
    weekday: found ? DOW_JA[weekday(found)] : null,
    scope: found ? "all-feeds" : "none",
    searchedFrom: from,
    searchedTo: to,
    rule,
    checks,
    perFeedFirst,
    unconfirmedHolidayYears: [...unconfirmed].sort((a, b) => a - b),
    holidayWarning: unconfirmedHolidayWarning([...unconfirmed], confirmedThrough),
  };
}
const DOW_JA = ["日", "月", "火", "水", "木", "金", "土"];

// ---- 全体 ----
export interface Report {
  generatedAt: string;
  today: string;
  feeds: Omit<FeedInfo, "_cal">[];
  representativeDate: Representative;
  summary: { feeds: number; withErrors: number; withWarnings: number };
}

export function buildReport(
  inputs: { id: string; files: Map<string, Buffer> }[],
  opts: ValidateOptions & RepresentativeConfig,
  now: Date,
): Report {
  const feeds = inputs.map((i) => validateFeed(i.id, i.files, opts));
  const rep = chooseRepresentativeDate(feeds, opts.today, {
    holidays: opts.holidays,
    until: opts.until,
    holidaysConfirmedThrough: opts.holidaysConfirmedThrough,
  });
  for (const f of feeds) {
    const date = rep.date ?? rep.perFeedFirst[f.id] ?? null;
    if (date === null) {
      f.morning = { date: null, trips: 0 };
      if (f.validTo !== null && f.validTo >= opts.today) {
        warn(f.warnings, "no_representative_day", "warn", 1, "代表日の条件を満たす日が見つからない");
      }
      continue;
    }
    const trips = countMorningTrips(f, date);
    f.morning = { date, trips };
    if (trips === 0) warn(f.warnings, "no_morning_trips", "warn", 1, `代表日 ${date} の 6:30〜8:30 に出る便が 0`);
  }
  const strip = (f: FeedInfo): Omit<FeedInfo, "_cal"> => {
    const { _cal, ...rest } = f;
    void _cal;
    return rest;
  };
  return {
    generatedAt: now.toISOString(),
    today: opts.today,
    feeds: feeds.map(strip),
    representativeDate: rep,
    summary: {
      feeds: feeds.length,
      withErrors: feeds.filter((f) => f.warnings.some((w) => w.severity === "error")).length,
      withWarnings: feeds.filter((f) => f.warnings.length > 0).length,
    },
  };
}

export function jstToday(now: Date): string {
  return fmtDate(new Date(now.getTime() + 9 * 3600 * 1000));
}

function main(argv: string[]): void {
  let input: string | undefined;
  let today: string | undefined;
  let prefecture = "gunma";
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--input") input = argv[++i];
    else if (argv[i] === "--prefecture") prefecture = argv[++i] ?? "";
    else if (argv[i] === "--today") today = (argv[++i] ?? "").replaceAll("-", "");
    else throw new Error(`知らない引数です: ${argv[i]}`);
  }
  if (!input) throw new Error("--input <フォルダ> を渡してください");
  const dir = isAbsolute(input) ? input : resolve(process.cwd(), input);
  if (!existsSync(dir)) throw new Error(`フォルダがありません: ${dir}`);
  const now = new Date();
  const t = today ?? jstToday(now);
  if (!isDate(t)) throw new Error("--today は YYYY-MM-DD で渡してください");
  const zips = readdirSync(dir).filter((f) => f.endsWith(".zip")).sort();
  if (zips.length === 0) throw new Error("zip がありません");
  const inputs = zips.map((z) => ({
    id: z.replace(/\.zip$/, ""),
    files: readZip(readFileSync(join(dir, z))),
  }));
  const pref = findPrefecture(loadRegistry(), prefecture);
  const report = buildReport(inputs, { today: t, bounds: pref.bounds, boundsLabel: pref.name }, now);
  writeFileSync(join(dir, "validation-report.json"), `${JSON.stringify(report, null, 2)}\n`);
  const mp = join(dir, "run-manifest.json");
  if (existsSync(mp)) {
    const m = JSON.parse(readFileSync(mp, "utf8")) as Record<string, unknown>;
    m.representativeDate = report.representativeDate;
    writeFileSync(mp, `${JSON.stringify(m, null, 2)}\n`);
  }
  for (const f of report.feeds) {
    const e = f.warnings.filter((w) => w.severity === "error").length;
    console.log(
      `${f.id}: 便 ${f.counts.trips} 停留所 ${f.counts.stops} 期間 ${f.validFrom}〜${f.validTo} 朝便 ${f.morning?.trips ?? "-"} error ${e} 全 warnings ${f.warnings.length}`,
    );
  }
  console.log(`代表日: ${report.representativeDate.date ?? "見つからない"}`);
  if (report.representativeDate.holidayWarning) console.log(report.representativeDate.holidayWarning);
  console.log(`report: ${join(dir, "validation-report.json")}`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    main(process.argv.slice(2));
  } catch (e) {
    console.error(e instanceof Error ? e.message : String(e));
    process.exit(1);
  }
}
