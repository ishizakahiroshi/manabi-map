// validate-gtfs の検査。合成データだけを使う（実データは使わない）。
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import { deflateRawSync } from "node:zlib";
import { HOLIDAYS_CONFIRMED_THROUGH } from "./jp-holidays.ts";
import { COORD_BOUNDS, FIXTURE_DIR } from "./make-synthetic-gtfs.ts";
import {
  addDays,
  buildReport,
  chooseRepresentativeDate,
  dayExclusion,
  parseCsv,
  parseTime,
  readZip,
  validateFeed,
  weekday,
  type FeedInfo,
} from "./validate-gtfs.ts";

const NOW = new Date("2030-01-01T00:00:00Z");

function fixtureFiles(): Map<string, Buffer> {
  const m = new Map<string, Buffer>();
  for (const f of readdirSync(FIXTURE_DIR).filter((x) => x.endsWith(".txt"))) {
    m.set(f, readFileSync(join(FIXTURE_DIR, f)));
  }
  return m;
}

function text(files: Record<string, string>): Map<string, Buffer> {
  return new Map(Object.entries(files).map(([k, v]) => [k, Buffer.from(v, "utf8")]));
}

// 小さな zip を作る（stored と deflate の両方）
function makeZip(entries: { name: string; data: Buffer; deflate: boolean }[]): Buffer {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const e of entries) {
    const name = Buffer.from(e.name, "utf8");
    const body = e.deflate ? deflateRawSync(e.data) : e.data;
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(e.deflate ? 8 : 0, 8);
    local.writeUInt32LE(body.length, 18);
    local.writeUInt32LE(e.data.length, 22);
    local.writeUInt16LE(name.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(e.deflate ? 8 : 0, 10);
    central.writeUInt32LE(body.length, 20);
    central.writeUInt32LE(e.data.length, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt32LE(offset, 42);
    locals.push(local, name, body);
    centrals.push(central, name);
    offset += 30 + name.length + body.length;
  }
  const cd = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(cd.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, cd, end]);
}

const codes = (f: FeedInfo) => f.warnings.map((w) => w.code);
const countOf = (f: FeedInfo, code: string) => f.warnings.find((w) => w.code === code)?.count ?? 0;

describe("読み込み", () => {
  it("CSV: BOM・引用符・改行・空欄を読む", () => {
    const rows = parseCsv('﻿a,b,c\r\n1,"x,y",\r\n2,"he said ""hi""",z\r\n');
    assert.deepEqual(rows, [
      { a: "1", b: "x,y", c: "" },
      { a: "2", b: 'he said "hi"', c: "z" },
    ]);
  });

  it("時刻: 24 時超えも秒にする。形式違いは null", () => {
    assert.equal(parseTime("07:30:00"), 27000);
    assert.equal(parseTime("25:10:00"), 90600);
    assert.equal(parseTime("7:30"), null);
    assert.equal(parseTime("aa:bb:cc"), null);
  });

  it("zip: 無圧縮・deflate・フォルダ入りを組み込みの zlib だけで読む", () => {
    const zip = makeZip([
      { name: "a.txt", data: Buffer.from("plain"), deflate: false },
      { name: "dir/b.txt", data: Buffer.from("deflated ".repeat(50)), deflate: true },
    ]);
    const files = readZip(zip);
    assert.equal(files.get("a.txt")?.toString(), "plain");
    assert.equal(files.get("dir/b.txt")?.toString(), "deflated ".repeat(50));
    assert.throws(() => readZip(Buffer.from("not a zip")));
  });
});

describe("検証: 合成フィード", () => {
  it("正常な合成フィードは error も warn も無い（座標の範囲を合成の外洋にしたとき）", () => {
    const f = validateFeed("syn", fixtureFiles(), { today: "20300102", bounds: COORD_BOUNDS });
    assert.deepEqual(f.warnings, []);
    assert.equal(f.counts.stops, 10);
    assert.equal(f.counts.routes, 3);
    assert.equal(f.validFrom, "20300101");
    assert.equal(f.validTo, "20301231");
  });

  it("既定の範囲（群馬）では、外洋の停留所 10 件が範囲外になる", () => {
    const f = validateFeed("syn", fixtureFiles(), { today: "20291215" });
    assert.equal(countOf(f, "stop_out_of_range"), 10);
  });

  it("期限切れと期限間近を区別する", () => {
    const expired = validateFeed("syn", fixtureFiles(), { today: "20310101", bounds: COORD_BOUNDS });
    assert.deepEqual(codes(expired), ["expired"]);
    const soon = validateFeed("syn", fixtureFiles(), { today: "20301215", bounds: COORD_BOUNDS });
    assert.deepEqual(codes(soon), ["expiring_soon"]);
    const early = validateFeed("syn", fixtureFiles(), { today: "20291215", bounds: COORD_BOUNDS });
    assert.ok(!codes(early).includes("expired"));
  });
});

const GOOD = {
  "agency.txt": "agency_id,agency_name\nA,合成\n",
  "routes.txt": "route_id,agency_id\nR,A\n",
  "calendar.txt":
    "service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,start_date,end_date\nWD,1,1,1,1,1,0,0,20300101,20301231\n",
};

describe("検証: 壊れた合成フィード", () => {
  it("必須ファイルの欠落を見つける", () => {
    const f = validateFeed("x", text({ ...GOOD }), { today: "20300102", bounds: COORD_BOUNDS });
    assert.equal(countOf(f, "missing_required_file"), 3); // stops / trips / stop_times
  });

  it("座標・重複・参照切れ・時刻の逆戻りを数える", () => {
    const files = text({
      ...GOOD,
      "stops.txt": [
        "stop_id,stop_name,stop_lat,stop_lon",
        "S1,甲,30.0,165.0",
        "S2,乙,30.0,165.001",
        "S2,乙,30.0,165.002", // stop_id 重複
        "S3,丙,50.0,165.0", // 範囲外
        "S4,丙,30.0,", // 座標なし
        "S5,丁,30.5,165.5", // 丁が S6 と同名同位置（重複の疑い）
        "S6,丁,30.5,165.5",
        "",
      ].join("\n"),
      "trips.txt": [
        "route_id,service_id,trip_id",
        "R,WD,T1",
        "R,WD,T2",
        "X,WD,T3", // route 切れ
        "R,NOPE,T4", // service 切れ
        "R,WD,T1", // trip_id 重複
        "",
      ].join("\n"),
      "stop_times.txt": [
        "trip_id,arrival_time,departure_time,stop_id,stop_sequence",
        "T1,07:00:00,07:00:00,S1,1",
        "T1,07:10:00,07:10:00,S2,2",
        "T2,07:30:00,07:30:00,S1,1",
        "T2,07:20:00,07:20:00,S2,2", // 逆戻り
        "T3,07:00:00,07:00:00,S1,1",
        "T3,07:05:00,07:04:00,S2,2", // 到着が出発より後
        "T9,07:00:00,07:00:00,S1,1", // trip 切れ
        "T9,07:10:00,07:10:00,SX,2", // stop 切れ
        "T4,xx,xx,S1,1", // 形式不正
        "",
      ].join("\n"),
    });
    const f = validateFeed("bad", files, { today: "20300102", bounds: COORD_BOUNDS });
    assert.equal(countOf(f, "duplicate_stop_id"), 1);
    assert.equal(countOf(f, "stop_out_of_range"), 1);
    assert.equal(countOf(f, "stop_coord_missing"), 1);
    assert.equal(countOf(f, "duplicate_stop_nearby"), 1);
    assert.equal(countOf(f, "duplicate_trip_id"), 1);
    assert.equal(countOf(f, "trip_route_missing"), 1);
    assert.equal(countOf(f, "trip_service_missing"), 1);
    assert.equal(countOf(f, "stop_time_trip_missing"), 2);
    assert.equal(countOf(f, "stop_time_stop_missing"), 1);
    assert.equal(countOf(f, "stop_time_order"), 1);
    assert.equal(countOf(f, "arrival_after_departure"), 1);
    assert.equal(countOf(f, "bad_time_format"), 1);
    assert.ok(f.warnings.every((w) => w.count > 0));
  });
});

describe("代表日", () => {
  it("曜日・祝日・長期休みの除外", () => {
    assert.equal(dayExclusion("20261201"), null); // 火
    assert.equal(dayExclusion("20261130"), "月曜・金曜は選ばない");
    assert.equal(dayExclusion("20261204"), "月曜・金曜は選ばない");
    assert.equal(dayExclusion("20261205"), "土日");
    assert.equal(dayExclusion("20260923"), "祝日"); // 水・秋分の日
    assert.equal(dayExclusion("20260922"), "祝日"); // 国民の休日
    assert.equal(dayExclusion("20261229"), "冬休み");
    assert.equal(dayExclusion("20270105"), "冬休み");
    assert.equal(dayExclusion("20260729"), "夏休み");
    assert.equal(dayExclusion("20270330"), "春休み");
    assert.equal(weekday("20261201"), 2);
    assert.equal(addDays("20261231", 1), "20270101");
  });

  it("合成フィード: 元日の例外・冬休み・月曜を飛ばして最初の火〜木を選ぶ", () => {
    const f = validateFeed("syn", fixtureFiles(), { today: "20300101", bounds: COORD_BOUNDS });
    const none = new Set<string>();
    const rep = chooseRepresentativeDate([f], "20300101", { holidays: none, until: "20301231" });
    assert.equal(rep.date, "20300108"); // 1/1 は例外と冬休み、1/2〜1/4 は冬休み、1/7 は月曜
    assert.equal(rep.weekday, "火");
    const rep2 = chooseRepresentativeDate([f], "20300101", { holidays: new Set(["20300108"]), until: "20301231" });
    assert.equal(rep2.date, "20300109");
  });

  it("朝便を数え、無ければ warning にする", () => {
    const r = buildReport([{ id: "syn", files: fixtureFiles() }], { today: "20300101", bounds: COORD_BOUNDS, holidays: new Set(), until: "20301231" }, NOW);
    assert.equal(r.representativeDate.date, "20300108");
    // 6:30〜8:30 に出る便: R1 は 06:40・07:10・07:40・08:10 始発の 4 本 + 06:10 始発も 06:30 以降に途中停留所を出る、
    // R2 は 06:20・07:00・07:40、R3 は 07:15。数え方の正解は fixtures/synthetic-gtfs/README.md の表に合わせて、下限だけ見る。
    assert.ok((r.feeds[0].morning?.trips ?? 0) >= 5);
    // 平日の便が無い小さなフィードでは no_morning_trips が出る
    const noMorning = text({
      ...GOOD,
      "stops.txt": "stop_id,stop_name,stop_lat,stop_lon\nS1,甲,30.0,165.0\nS2,乙,30.0,165.1\n",
      "trips.txt": "route_id,service_id,trip_id\nR,WD,T1\n",
      "stop_times.txt":
        "trip_id,arrival_time,departure_time,stop_id,stop_sequence\nT1,15:00:00,15:00:00,S1,1\nT1,15:10:00,15:10:00,S2,2\n",
    });
    const r2 = buildReport([{ id: "n", files: noMorning }], { today: "20300101", bounds: COORD_BOUNDS, holidays: new Set(), until: "20301231" }, NOW);
    assert.ok(r2.feeds[0].warnings.some((w) => w.code === "no_morning_trips"));
  });

  it("平日に便を足すだけの例外は許し、平日の除外・土日祝ダイヤの追加は許さない", () => {
    const base = {
      ...GOOD,
      "stops.txt": "stop_id,stop_name,stop_lat,stop_lon\nS1,甲,30.0,165.0\n",
      "trips.txt": "route_id,service_id,trip_id\nR,WD,T1\n",
      "stop_times.txt": "trip_id,arrival_time,departure_time,stop_id,stop_sequence\nT1,07:00:00,07:00:00,S1,1\n",
    };
    const files = text({
      ...base,
      "calendar.txt":
        "service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,start_date,end_date\n" +
        "WD,1,1,1,1,1,0,0,20300101,20301231\nHD,0,0,0,0,0,1,1,20300101,20301231\n",
      "calendar_dates.txt":
        "service_id,date,exception_type\nEXTRA,20300108,1\nWD,20300109,2\nHD,20300109,1\n",
    });
    const f = validateFeed("e", files, { today: "20300101", bounds: COORD_BOUNDS });
    const rep = chooseRepresentativeDate([f], "20300108", { holidays: new Set(), until: "20300131" });
    assert.equal(rep.date, "20300108"); // EXTRA の追加だけなので 1/8 は選べる
    const rep2 = chooseRepresentativeDate([f], "20300109", { holidays: new Set(), until: "20300131" });
    assert.equal(rep2.date, "20300110"); // 1/9 は平日の除外と休日ダイヤの追加
  });

  // 年度の形の合成の時刻表（2027-04-01〜2028-03-31 の平日ダイヤ。座標は合成の外洋）
  const fiscal2027 = () =>
    validateFeed(
      "fy2027",
      text({
        ...GOOD,
        "calendar.txt":
          "service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,start_date,end_date\nWD,1,1,1,1,1,0,0,20270401,20280331\n",
        "stops.txt": "stop_id,stop_name,stop_lat,stop_lon\nS1,甲,30.0,165.0\nS2,乙,30.0,165.1\n",
        "trips.txt": "route_id,service_id,trip_id\nR,WD,T1\n",
        "stop_times.txt":
          "trip_id,arrival_time,departure_time,stop_id,stop_sequence\nT1,07:00:00,07:00:00,S1,1\nT1,07:10:00,07:10:00,S2,2\n",
      }),
      { today: "20271201", bounds: COORD_BOUNDS },
    );

  it("2028 年 1 月にも代表日を選べる（探索を 2027-12-31 で打ち切らない）", () => {
    // 月次の実行日（毎月 2 日）。1/2〜1/7 は冬休み、1/8・1/9 は土日、1/10 は月曜（成人の日）なので、最初の火〜木は 1/11
    const rep = chooseRepresentativeDate([fiscal2027()], "20280102");
    assert.equal(rep.date, "20280111");
    assert.equal(rep.weekday, "火");
  });

  it("2028 年の祝日も避ける: 2/23（水・天皇誕生日）は選ばず 2/24 を選ぶ", () => {
    const rep = chooseRepresentativeDate([fiscal2027()], "20280223", { until: "20280331" });
    assert.equal(rep.date, "20280224");
  });

  it("内閣府の一覧と突き合わせていない年の祝日を使ったら、警告を 1 行付ける（選定は止めない）", () => {
    const f = fiscal2027();
    // 2027 年の中で決まる（12/1・水）: 突き合わせ済みの年の祝日だけを使う
    const in2027 = chooseRepresentativeDate([f], "20271201", { holidaysConfirmedThrough: 2027 });
    assert.equal(in2027.date, "20271201");
    assert.deepEqual(in2027.unconfirmedHolidayYears, []);
    assert.equal(in2027.holidayWarning, null);
    // 2028 年に入る: 日は選び、2028 年の祝日は計算した値だと警告する
    const in2028 = chooseRepresentativeDate([f], "20280102", { holidaysConfirmedThrough: 2027 });
    assert.equal(in2028.date, "20280111");
    assert.deepEqual(in2028.unconfirmedHolidayYears, [2028]);
    assert.match(in2028.holidayWarning ?? "", /^警告: 2028 年の祝日は法律の決まりから計算した値で、内閣府の公表とはまだ突き合わせていない/);
    // 上限を 2028 年に上げれば警告しない。祝日の一覧を渡したとき（テスト用）も警告しない
    assert.equal(chooseRepresentativeDate([f], "20280102", { holidaysConfirmedThrough: 2028 }).holidayWarning, null);
    assert.equal(chooseRepresentativeDate([f], "20280102", { holidays: new Set() }).holidayWarning, null);
    // 既定の上限は HOLIDAYS_CONFIRMED_THROUGH
    assert.deepEqual(chooseRepresentativeDate([f], "20280102").unconfirmedHolidayYears, 2028 > HOLIDAYS_CONFIRMED_THROUGH ? [2028] : []);
  });

  it("探す範囲の既定は、フィードの有効期間の終わりまで", () => {
    assert.equal(chooseRepresentativeDate([fiscal2027()], "20280102").searchedTo, "20280331");
    // 3/25〜 は春休みで、有効期間は 3/31 で終わる: 期間の終わりまで探して見つからない
    const late = chooseRepresentativeDate([fiscal2027()], "20280325");
    assert.equal(late.date, null);
    assert.equal(late.searchedTo, "20280331");
  });
});
