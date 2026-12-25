/**
 * 点の図（最初の当たり 100 回の行き先）と、回転率の判定の試験。
 *   node --test scripts/build/machine-flow.test.mjs
 * 値は公開中の機種データ（src/data/machines.json）と同じ形の写し
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { flowOf, flowSectionHtml } from "./machine-flow.mjs";
import { createSimilarFinder, judgeRate } from "./machine-side.mjs";

const spec = (rest) => ({ status: "calculated", specials: [], ...rest });
const rush = (zugara, charge = 0) => ({
  zugara,
  charge,
  total: Math.round((zugara + charge) * 100) / 100,
});
const counts = (s) =>
  Object.fromEntries(flowOf(s).parts.map((p) => [p.key, p.count]));

test("チャージあり（北斗の拳11）: RUSH・図柄揃いだけ・チャージに分ける", () => {
  const s = spec({
    total: 348.6,
    zugara: 399.77,
    charge: 2723.44,
    rush: rush(61.01),
    jitan: null,
  });
  assert.deepEqual(counts(s), { rush: 53, miss: 34, charge: 13 });
  assert.equal(flowOf(s).rush, 53);
});

test("チャージからの昇格（牙狼13）: RUSH に入れて、チャージから引く", () => {
  const s = spec({
    status: "confirmed",
    total: 349.99,
    zugara: 437.49,
    charge: 1749.95,
    rush: rush(49.38, 0.66),
    jitan: null,
  });
  // 図柄揃い 80 回 × 50.04% ＝ 40.03 回、チャージ 20 回 − 昇格 0.53 回
  assert.deepEqual(counts(s), { rush: 40, miss: 41, charge: 19 });
});

test("チャージなし（まどか3）: 2 つに分ける", () => {
  const s = spec({
    total: 319.98,
    zugara: 319.98,
    charge: null,
    rush: rush(70),
    jitan: null,
  });
  assert.deepEqual(counts(s), { rush: 70, miss: 30 });
});

test("時短を突破して入る（エヴァ はじまりの記憶）: 見出しは両方の合計", () => {
  const s = spec({
    total: 349.99,
    zugara: 399.91,
    charge: 2803.78,
    rush: rush(50.5),
    jitan: { kind: "突破", share: 49.5, rate: 22.14, gain: 10.96, total: 61.46 },
  });
  const flow = flowOf(s);
  assert.deepEqual(counts(s), { rush: 44, jitan: 10, miss: 34, charge: 12 });
  assert.equal(flow.rush, 54);
});

test("引き戻し（大海5SP）: 見出しは直行だけ", () => {
  const s = spec({
    total: 319.69,
    zugara: 319.69,
    charge: null,
    rush: rush(54),
    jitan: {
      kind: "引き戻し",
      share: 46,
      rate: 26.9,
      gain: 12.37,
      total: 66.37,
    },
  });
  assert.equal(flowOf(s).rush, 54);
  assert.deepEqual(counts(s), { rush: 54, jitan: 12, miss: 34 });
});

test("図にしない機種", () => {
  const base = { total: 319.69, zugara: 319.69, charge: null, jitan: null };
  const none = [
    { ...base, status: "review", rush: null },
    { ...base, rush: rush(50), rushText: { value: "CZ から" } },
    { ...base, rush: { ...rush(50), sudden: 5 } },
    { ...base, rush: rush(50), suddenRush: 900 },
    { ...base, rush: rush(100) },
    // 内訳がかみ合わない（図柄揃いが当たり全体より軽い）
    { ...base, zugara: 200, rush: rush(50) },
  ];
  for (const s of none) assert.equal(flowOf(spec(s)), null);
  assert.equal(flowSectionHtml({ hitSpec: undefined }), "");
});

test("合計は必ず 100", () => {
  for (let i = 0; i < 400; i++) {
    const z = 0.7 + (i % 31) / 100;
    const s = spec({
      total: 300,
      zugara: 300 / z,
      charge: 300 / (1 - z || 1),
      rush: rush((i * 7) % 90),
      jitan: { kind: "突破", gain: (i * 3) % 10, total: 0 },
    });
    const sum = flowOf(s).parts.reduce((acc, p) => acc + p.count, 0);
    assert.equal(sum, 100);
  }
});

test("回転率の判定", () => {
  assert.deepEqual(judgeRate(18, 17), ["good", "ボーダーより 1.0回転 多く回る"]);
  assert.deepEqual(judgeRate(16.5, 16.86), [
    "bad",
    "ボーダーに 0.36回転 足りない",
  ]);
  assert.deepEqual(judgeRate(17, 17), ["even", "ちょうどボーダー"]);
});

test("近いスペック: 同じタイプだけ・確認中は選ばない", () => {
  const machine = (name, type, total, rate, status = "calculated") => ({
    name,
    type,
    releaseDate: "2026-01-01",
    hitSpec: spec({ status, total, zugara: total, rush: rush(rate) }),
  });
  const me = machine("自分", "ハイミドル", 350, 50);
  const list = [
    me,
    machine("近い", "ハイミドル", 349, 51),
    machine("遠い", "ハイミドル", 200, 90),
    machine("別のタイプ", "ミドル", 350, 50),
    machine("確認中", "ハイミドル", 350, 50, "review"),
  ];
  assert.deepEqual(
    createSimilarFinder(list)(me).map((m) => m.name),
    ["近い"],
  );
});
