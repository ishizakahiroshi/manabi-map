// qa-reach の検査（合成データだけ。外部へ通信しない。座標は太平洋上の架空の地点）。
// 見るもの: 正常なデータは通る／包含の破れ・学校セルの区分の誤り・飛び地・遠すぎるセル・索引との食い違いをそれぞれ検出する／
//   従来推計との乖離の分類（データ範囲の外・計算の誤りの疑い）／県全体の実行と JSON の形。
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import {
  QA_FORMAT,
  checkInclusion,
  connectedComponents,
  qaRun,
  qaSchool,
  withinSets,
  type SchoolQaInput,
  type StopPoint,
} from "./qa-reach.ts";
import { cellCenter, decodeReachGrid, latLngToCell, type ReachClass } from "./reach-grid.ts";
import { encodeReachGrid, type ReachCell } from "./reach-grid-encode.ts";

const GEN = 20300101;
const SCHOOL = { lat: 30.0, lng: 140.0 }; // 太平洋上の架空の地点
const sc = latLngToCell(SCHOOL.lat, SCHOOL.lng)!;

/** 学校のセルの周りに半径 r セル（正方形の近似）の塊を作る。区分は中心から 30 / 45 / 60 の同心の枠 */
function blob(ci: number, cj: number, r: number, schoolCls: ReachClass = 30): ReachCell[] {
  const out: ReachCell[] = [];
  for (let di = -r; di <= r; di++) {
    for (let dj = -r; dj <= r; dj++) {
      const d = Math.max(Math.abs(di), Math.abs(dj));
      const cls: ReachClass = d <= r / 3 ? 30 : d <= (2 * r) / 3 ? 45 : 60;
      out.push({ i: ci + di, j: cj + dj, cls: di === 0 && dj === 0 ? schoolCls : cls });
    }
  }
  return out;
}

function inputOf(cells: ReachCell[], over: Partial<SchoolQaInput> = {}): SchoolQaInput {
  const bytes = encodeReachGrid(cells, GEN);
  const g = decodeReachGrid(bytes);
  return {
    id: "s1",
    name: "合成校",
    lat: SCHOOL.lat,
    lng: SCHOOL.lng,
    bytes,
    indexEntry: { lat: SCHOOL.lat, lng: SCHOOL.lng, i0: g.i0, j0: g.j0, h: g.h, w: g.w, cells: cells.length },
    generation: GEN,
    stops: null,
    ...over,
  };
}

const codes = (r: ReturnType<typeof qaSchool>) => r.reasons.map((x) => x.code);

describe("正常なデータ", () => {
  it("包含・学校のセル・飛び地すべて問題なしなら合格（公開対象・フォールバックなし）", () => {
    const r = qaSchool(inputOf(blob(sc.i, sc.j, 9)));
    assert.deepEqual(r.reasons, []);
    assert.equal(r.verdict, "pass");
    assert.equal(r.publish, true);
    assert.equal(r.fallback, null);
    assert.equal(r.metrics?.components, 1);
    assert.equal(r.metrics?.enclaves, 0);
  });

  it("停留所を渡さないと飛び地の検査は未実施と注意に出る（fail にはしない）", () => {
    const r = qaSchool(inputOf(blob(sc.i, sc.j, 9)));
    assert.ok(r.warnings.some((w) => w.code === "ENCLAVE_CHECK_SKIPPED"));
    const r2 = qaSchool(inputOf(blob(sc.i, sc.j, 9), { stops: [] }));
    assert.ok(!r2.warnings.some((w) => w.code === "ENCLAVE_CHECK_SKIPPED"));
  });
});

describe("包含 30 ⊂ 45 ⊂ 60", () => {
  it("書き出した格子から作った集合は包含が成り立つ（形式が 1 セル 1 区分の最小値だから）", () => {
    const g = decodeReachGrid(encodeReachGrid(blob(sc.i, sc.j, 9), GEN));
    assert.deepEqual(checkInclusion(withinSets(g)), []);
  });

  it("30 分にあって 45 分に無いセル・45 分にあって 60 分に無いセルをそれぞれ検出する", () => {
    const v = checkInclusion({
      m30: new Set([1, 2, 3, 4]),
      m45: new Set([1, 2, 5]), // 3, 4 が欠けている
      m60: new Set([1, 5]), //  2 が欠けている
    });
    assert.equal(v.length, 2);
    assert.deepEqual(v.map((x) => [x.rule, x.count]), [["30⊄45", 2], ["45⊄60", 1]]);
    assert.deepEqual(v[0].sample, [3, 4]);
  });
});

describe("学校のセル自身が最小の区分", () => {
  it("学校のセルが 45 なら不合格", () => {
    const r = qaSchool(inputOf(blob(sc.i, sc.j, 9, 45)));
    assert.deepEqual(codes(r), ["SCHOOL_CELL_NOT_MIN"]);
    assert.equal(r.verdict, "fail");
    assert.equal(r.publish, false);
    assert.equal(r.fallback, "legacy");
  });

  it("学校のセルに区分が無い（穴）なら不合格", () => {
    const cells = blob(sc.i, sc.j, 9).filter((c) => !(c.i === sc.i && c.j === sc.j));
    const r = qaSchool(inputOf(cells));
    assert.deepEqual(codes(r), ["SCHOOL_CELL_NOT_MIN"]);
  });

  it("学校の座標が格子の範囲外なら不合格", () => {
    const r = qaSchool(inputOf(blob(sc.i, sc.j, 9), { lat: 10, indexEntry: null }));
    assert.ok(codes(r).includes("NOT_IN_INDEX"));
    const bytes = encodeReachGrid(blob(sc.i, sc.j, 9), GEN);
    const g = decodeReachGrid(bytes);
    const r2 = qaSchool({
      ...inputOf(blob(sc.i, sc.j, 9)),
      lat: 10,
      indexEntry: { lat: 10, lng: SCHOOL.lng, i0: g.i0, j0: g.j0, h: g.h, w: g.w, cells: 361 },
    });
    assert.ok(codes(r2).includes("SCHOOL_OUT_OF_GRID"));
  });
});

describe("飛び地", () => {
  const far = { i: sc.i + 60, j: sc.j }; // 学校から約 15 km 北の別の塊
  const cells = [...blob(sc.i, sc.j, 9), ...blob(far.i, far.j, 3, 60)];
  const centerOf = (c: { i: number; j: number }): StopPoint => cellCenter(c.i, c.j);

  it("連結成分: 学校の塊と別の塊の 2 つになり、学校のセルを含む方に印が付く", () => {
    const g = decodeReachGrid(encodeReachGrid(cells, GEN));
    const comps = connectedComponents(g, sc);
    assert.equal(comps.length, 2);
    assert.equal(comps.filter((c) => c.hasSchoolCell).length, 1);
    assert.equal(comps.find((c) => !c.hasSchoolCell)?.ids.length, 49);
  });

  it("8 近傍でつながる斜めのセルは同じ塊", () => {
    const g = decodeReachGrid(encodeReachGrid([
      { i: sc.i, j: sc.j, cls: 30 },
      { i: sc.i + 1, j: sc.j + 1, cls: 30 },
    ], GEN));
    assert.equal(connectedComponents(g, sc).length, 1);
  });

  it("停留所から離れた飛び地は不合格", () => {
    const r = qaSchool(inputOf(cells, { stops: [centerOf(sc)] }));
    assert.deepEqual(codes(r), ["ENCLAVE_NO_STOP"]);
    assert.equal(r.publish, false);
  });

  it("同じ飛び地でも停留所が近くにあれば合格（バスで着く塊は学校とつながらないのが普通）", () => {
    const r = qaSchool(inputOf(cells, { stops: [centerOf(sc), centerOf(far)] }));
    assert.deepEqual(r.reasons, []);
    assert.equal(r.metrics?.enclaves, 1);
    assert.equal(r.verdict, "pass");
  });

  it("停留所の近くの 1〜2 セルの飛び地は注意だけ（fail にしない）", () => {
    const tiny = [...blob(sc.i, sc.j, 9), { i: far.i, j: far.j, cls: 60 as ReachClass }];
    const r = qaSchool(inputOf(tiny, { stops: [centerOf(far)] }));
    assert.deepEqual(r.reasons, []);
    assert.ok(r.warnings.some((w) => w.code === "TINY_ENCLAVE"));
  });

  it("停留所を渡さない場合は飛び地で落とさない（未実施）", () => {
    const r = qaSchool(inputOf(cells));
    assert.deepEqual(r.reasons, []);
  });
});

describe("遠すぎるセル", () => {
  it("学校から 60 km を超えるセルがあれば不合格", () => {
    const farCell: ReachCell = { i: sc.i + 280, j: sc.j, cls: 60 }; // 約 70 km
    const r = qaSchool(inputOf([...blob(sc.i, sc.j, 9), farCell], { stops: [cellCenter(farCell.i, farCell.j)] }));
    assert.ok(codes(r).includes("TOO_FAR"));
  });
});

describe("読めない・索引と食い違う", () => {
  it(".bin が無い・索引に無い・壊れている・世代が違う・外接や件数が違う", () => {
    const good = inputOf(blob(sc.i, sc.j, 9));
    assert.deepEqual(codes(qaSchool({ ...good, bytes: null })), ["BIN_MISSING"]);
    assert.deepEqual(codes(qaSchool({ ...good, indexEntry: null })), ["NOT_IN_INDEX"]);
    assert.deepEqual(codes(qaSchool({ ...good, bytes: new Uint8Array([1, 2, 3]) })), ["DECODE_FAILED"]);
    assert.deepEqual(codes(qaSchool({ ...good, generation: GEN + 1 })), ["GENERATION_MISMATCH"]);
    assert.deepEqual(codes(qaSchool({ ...good, indexEntry: { ...good.indexEntry!, h: good.indexEntry!.h + 1 } })), ["INDEX_BBOX_MISMATCH"]);
    assert.deepEqual(codes(qaSchool({ ...good, indexEntry: { ...good.indexEntry!, cells: 5 } })), ["INDEX_CELLS_MISMATCH"]);
    assert.deepEqual(codes(qaSchool({ ...good, indexEntry: { ...good.indexEntry!, lat: SCHOOL.lat + 0.01 } })), ["INDEX_COORD_MISMATCH"]);
  });

  it("到達圏が空なら不合格", () => {
    const r = qaSchool(inputOf([], { indexEntry: { lat: SCHOOL.lat, lng: SCHOOL.lng, i0: 0, j0: 0, h: 0, w: 0, cells: 0 } }));
    assert.ok(codes(r).includes("EMPTY"));
  });
});

describe("従来推計との乖離の分類", () => {
  it("近くに停留所が無い学校は「データ範囲の外」、あれば「範囲の中」。乖離が大きくても fail ではない", () => {
    const cells = blob(sc.i, sc.j, 9);
    const out = qaSchool(inputOf(cells, { stops: [{ lat: 30.5, lng: 140.5 }] }));
    assert.equal(out.deviation?.range, "outside-data-range");
    assert.equal(out.deviation?.large, true);
    assert.deepEqual(out.deviation?.suspects, []);
    assert.equal(out.verdict, "pass");
    const inside = qaSchool(inputOf(blob(sc.i, sc.j, 5), { stops: [cellCenter(sc.i + 2, sc.j)] }));
    assert.equal(inside.deviation?.range, "inside-data-range");
    // 半径 5 セル（約 1.3km）の塊は歩きだけの範囲 → 近くに停留所があるのにバスが届かない疑い
    assert.ok(inside.deviation?.suspects.some((s) => s.includes("近くに停留所")));
  });

  it("従来推計（約 28 km = 70 分）より 2 区分以上速いセルは計算の誤りの疑い", () => {
    const fast: ReachCell = { i: sc.i + 112, j: sc.j, cls: 30 }; // 約 28 km 北: 従来は 70 分、新は 30 分
    const r = qaSchool(inputOf([...blob(sc.i, sc.j, 9), fast], { stops: [cellCenter(fast.i, fast.j)] }));
    assert.equal(r.deviation?.fasterThanLegacyCells, 1);
    assert.ok(r.deviation?.suspects.some((s) => s.includes("2 区分以上速い")));
    assert.ok(r.warnings.some((w) => w.code === "LEGACY_SUSPECT"));
  });

  it("従来推計の 60 分以内（約 24 km）のうち届かないセルを数える", () => {
    const r = qaSchool(inputOf(blob(sc.i, sc.j, 9), { stops: [] }));
    assert.equal(r.deviation?.newCells60, 361);
    assert.ok((r.deviation?.legacyCells60 ?? 0) > 20000);
    assert.equal(r.deviation?.unreachedOfLegacy, (r.deviation?.legacyCells60 ?? 0) - 361);
  });
});

describe("県全体の実行", () => {
  let dir = "";
  before(() => {
    dir = mkdtempSync(join(tmpdir(), "qa-reach-"));
    mkdirSync(join(dir, "reach"));
    const mk = (id: string, cells: ReachCell[]) => {
      const bytes = encodeReachGrid(cells, GEN);
      writeFileSync(join(dir, "reach", `${id}.bin`), bytes);
      const g = decodeReachGrid(bytes);
      return { id, file: `${id}.bin`, lat: SCHOOL.lat, lng: SCHOOL.lng, i0: g.i0, j0: g.j0, h: g.h, w: g.w, cells: cells.length };
    };
    const index = {
      format: "reach-index-1",
      generation: GEN,
      prefecture: "synthetic",
      schools: [mk("a-ok", blob(sc.i, sc.j, 9)), mk("b-bad", blob(sc.i, sc.j, 9, 45))],
    };
    writeFileSync(join(dir, "reach-index.json"), JSON.stringify(index));
  });
  after(() => rmSync(dir, { recursive: true, force: true }));

  const schools = [
    { id: "a-ok", name: "合成 A", lat: SCHOOL.lat, lng: SCHOOL.lng, city: "架空市" },
    { id: "b-bad", name: "合成 B", lat: SCHOOL.lat, lng: SCHOOL.lng, city: "架空市" },
    { id: "c-nofile", name: "合成 C", lat: SCHOOL.lat, lng: SCHOOL.lng, city: "架空市" },
  ];

  it("合否・理由・excludeIds が決まった形で出る。入力の並びに依存しない", () => {
    const r = qaRun({ outDir: dir, schools, stops: [], generatedAt: "2030-01-01T00:00:00Z" });
    assert.equal(r.format, QA_FORMAT);
    assert.equal(r.generation, GEN);
    assert.equal(r.enclaveCheck, "done");
    assert.deepEqual(r.excludeIds, ["b-bad", "c-nofile"]);
    assert.equal(r.summary.pass, 1);
    assert.equal(r.summary.fail, 2);
    assert.deepEqual(r.summary.reasonCounts, { SCHOOL_CELL_NOT_MIN: 1, NOT_IN_INDEX: 1 });
    const byId = Object.fromEntries(r.schools.map((s) => [s.id, s]));
    assert.equal(byId["a-ok"].publish, true);
    assert.equal(byId["b-bad"].fallback, "legacy");
    const again = qaRun({ outDir: dir, schools: [...schools].reverse(), stops: [], generatedAt: "2030-01-01T00:00:00Z" });
    assert.equal(JSON.stringify(again), JSON.stringify(r));
  });

  it("索引にあって学校データに無い学校は公開対象から外す", () => {
    const r = qaRun({ outDir: dir, schools: schools.filter((s) => s.id !== "b-bad"), stops: null });
    const b = r.schools.find((s) => s.id === "b-bad");
    assert.deepEqual(b?.reasons.map((x) => x.code), ["NOT_IN_SCHOOLS"]);
    assert.equal(r.enclaveCheck, "skipped");
  });

  it("出力フォルダの .bin と索引を書き換えない（読むだけ）", () => {
    const before = readFileSync(join(dir, "reach-index.json"), "utf8");
    qaRun({ outDir: dir, schools, stops: null });
    assert.equal(readFileSync(join(dir, "reach-index.json"), "utf8"), before);
  });
});

