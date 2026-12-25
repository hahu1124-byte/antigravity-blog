// 機種ページの「特殊な状態だけの期待値」（例: 牙狼13 の玖千ノ宴モード 40 回転）。
// 公式と照合済みで、RUSH 1 回の平均実出玉（rushNet）が分かっている機種だけに出す。
// 値は GP の scripts/lib/machine-collector/hit-spec-official.json の specials（state・rushNet）から来る。
// 式と確かめ方 → gravity の docs/knowledge/reference/gp-fixes.md 2026-12-25「特殊な状態だけのボーダーの式」
import { escapeHtml } from "./machine-hit.mjs";

// 出玉の基準。15 賞球 × 10 カウントの払出 150 個から、入賞の 10 玉を引いた 1R の実出玉
const BASE_RB = 140;

/**
 * 1 回転あたりの平均実出玉（1R 140 玉のとき）。出せない状態は null
 * ＝ 実質確率 ×（当たり 1 回の平均実出玉 ＋ RUSH へ進む率 × RUSH 1 回の平均実出玉）
 */
export function zoneOf(spec) {
  if (spec?.status !== "confirmed") return null;
  const s = spec.specials?.find(
    (x) => x.rushNet > 0 && x.hits && x.denom > 1 && x.spins > 0,
  );
  if (!s) return null;
  const sum = (read) => s.hits.reduce((acc, h) => acc + read(h), 0);
  const perHit = sum((h) => (h.net * h.share) / 100);
  const toRush = sum((h) => h.rush) / 100;
  return {
    name: s.name,
    denom: s.denom,
    spins: s.spins,
    value: (perHit + toRush * s.rushNet) / s.denom,
  };
}

export const zoneBorder = (zone) => 250 / zone.value;

/**
 * 単価の計算。GP の EV 計算ツール（src/lib/ev-engine.ts）の持玉単価・現金単価と同じ式。
 * ページの中でも同じものを動かす（下の script に文字にして埋め込む）ので、この関数だけで完結させる
 * @param {{ value: number, denom: number, spins: number }} zone
 * @param {{ now: number, rate: number, rb: number }} input 今の回転数・250 玉あたりの回転数・1R の実出玉
 */
export function zoneCalc(zone, input) {
  // [表示, 1 玉の円]。EV 計算ツールの選択肢と同じ
  const exchanges = [
    ["等価（25玉）", 4],
    ["27.5玉", 1000 / 275.4820937],
    ["28玉", 1000 / 280.1120448],
    ["30玉", 1000 / 300.3003003],
    ["33玉", 1000 / 330.0330033],
  ];
  const value = (zone.value * input.rb) / 140;
  const left = Math.max(0, zone.spins - input.now);
  const miss = 1 - 1 / zone.denom;
  // 残りを打ち切るまでの平均の回転数。当たったあとに入り直した分も打ち切る
  const played = ((1 - miss ** left) * zone.denom) / miss ** zone.spins;
  const gain = (value - 250 / input.rate) * 4;
  return {
    border: 250 / value,
    left,
    rows: exchanges.map(([label, yen]) => {
      const ball = gain >= 0 ? (gain * yen) / 4 : (gain * 4) / yen;
      return {
        label,
        cash: value * yen - 1000 / input.rate,
        ball,
        total: ball * played,
      };
    }),
  };
}

/** 円の表示（+58.3円 / −1,234円） */
export function zoneYen(n, digits) {
  const text = Math.abs(n).toLocaleString("ja-JP", {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
  return `${n < 0 ? "−" : "+"}${text}円`;
}

const rowHtml = (r) =>
  `<tr><th>${r.label}</th><td>${zoneYen(r.cash, 1)}</td><td>${zoneYen(r.ball, 1)}</td><td>${zoneYen(r.total, 0)}</td></tr>`;

/** 特殊な状態だけのボーダーと、交換率ごとの単価の表。出せない機種は空文字 */
export function zoneSectionHtml(m) {
  const zone = zoneOf(m.hitSpec);
  if (!zone) return "";
  // 最初に見せる回転率は、その機種の通常時のボーダーくらい
  const rate = Math.round(m.borderEquiv) || 17;
  const input = { now: 0, rate, rb: BASE_RB };
  const { border, left, rows } = zoneCalc(zone, input);
  const data = escapeHtml(JSON.stringify(zone));
  const name = escapeHtml(zone.name);
  return `<section class="sec"><h2>${name}の期待値（試算）</h2><div class="t-card zone" data-zone="${data}">
<div class="zone-head"><span>この${zone.spins}回転だけのボーダー<small>4円パチンコ・250玉あたり</small></span><b><i data-out="border">${border.toFixed(2)}</i> 回転</b></div>
<div class="zone-in"><label>今の回転数<input type="number" inputmode="numeric" min="0" max="${zone.spins - 1}" step="1" value="0" data-in="now"></label><label>回転率（250玉）<input type="number" inputmode="decimal" min="1" step="0.1" value="${rate}" data-in="rate"></label><label>1R出玉（実出玉）<input type="number" inputmode="decimal" min="1" step="1" value="${BASE_RB}" data-in="rb"></label></div>
<table class="zone-t"><thead><tr><th>交換率</th><th>現金単価</th><th>持玉単価</th><th>残り<span data-out="left">${left}</span>回転</th></tr></thead><tbody>${rows.map(rowHtml).join("")}</tbody></table>
<p class="zone-note">単価は1回転あたり。残りが何回転でも1回転の価値は同じで、残りが減ると右端の合計だけが下がります。合計は持玉で残りを打ち切る場合で、当たったあとに入り直す${zone.spins}回転も含みます。抜けたあとは通常時のボーダーで考えてください。</p>
</div></section>
<script>(()=>{${zoneCalc}
${zoneYen}
const rowHtml=${rowHtml};
document.querySelectorAll(".zone").forEach((el)=>{const zone=JSON.parse(el.dataset.zone);const inputs=[...el.querySelectorAll("[data-in]")];const out=(k)=>el.querySelector('[data-out="'+k+'"]');
const draw=()=>{const input=Object.fromEntries(inputs.map((i)=>[i.dataset.in,Number(i.value)]));if(!(input.now>=0&&input.rate>0&&input.rb>0))return;const r=zoneCalc(zone,input);out("border").textContent=r.border.toFixed(2);out("left").textContent=r.left;el.querySelector("tbody").innerHTML=r.rows.map(rowHtml).join("")};
el.addEventListener("input",draw);draw()})})()</script>`;
}

export const ZONE_CSS = `.zone{padding:20px;background:var(--gp-surface);border-radius:20px}.zone-head{display:flex;justify-content:space-between;align-items:center;gap:12px;font-size:15px;line-height:1.5}.zone-head small{display:block;font-size:13px;color:var(--gp-mute)}.zone-head b{flex-shrink:0;font-size:16px;color:var(--gp-accent)}.zone-head i{font:600 34px/1 var(--gp-num)}
.zone-in{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:10px;margin:16px 0}.zone-in label{display:flex;flex-direction:column;justify-content:flex-end;gap:5px;font-size:13px;line-height:1.4;color:var(--gp-mute)}.zone-in input{width:100%;height:48px;padding:0 10px;background:var(--gp-raised);border:1px solid var(--gp-line);border-radius:10px;color:var(--gp-ink);font:600 20px var(--gp-num)}
.zone-t{width:100%;border-collapse:collapse}.zone-t th,.zone-t td{padding:9px 4px;border-top:1px solid var(--gp-line);font-size:14px;text-align:right;white-space:nowrap}.zone-t thead th{border-top:0;font-size:13px;font-weight:400;color:var(--gp-mute)}.zone-t tbody th{text-align:left;font-weight:400}.zone-t thead th:first-child{text-align:left}.zone-t td{font:600 18px/1.4 var(--gp-num)}.zone-t td:last-child{color:var(--gp-accent)}
.zone-note{margin-top:14px;font-size:13px;line-height:1.75;color:var(--gp-mute)}@media(max-width:480px){.zone{padding:16px 14px}.zone-t th,.zone-t td{padding:9px 2px;font-size:13px}.zone-t td{font-size:16px}}`;
