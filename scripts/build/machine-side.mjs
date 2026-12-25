// 機種ページの「この台、打てる？」（今日の回転率とボーダーの差）と「近いスペックの機種」。
import { denomText, entryRate, escapeHtml, rateText } from "./machine-hit.mjs";

const STEP = 0.5;

/**
 * 回転率とボーダーの差を、言葉と印（good / bad / even）にする。
 * ページの中でも同じものを動かす（下の script に文字にして埋め込む）ので、この関数だけで完結させる
 */
export function judgeRate(rate, border) {
  const gap = Math.round((rate - border) * 100) / 100;
  const text = Math.abs(gap).toFixed(2).replace(/0$/, "");
  if (gap === 0) return ["even", "ちょうどボーダー"];
  return gap > 0
    ? ["good", `ボーダーより ${text}回転 多く回る`]
    : ["bad", `ボーダーに ${text}回転 足りない`];
}

/** 最初に見せる回転率は、ボーダーより 1 回転ほど上 */
const startRate = (border) => Math.round(border) + 1;

export function borderSectionHtml(m, bdrClass) {
  const border = m.borderEquiv || 0;
  if (!(border > 0)) return "";
  const rate = startRate(border);
  const [mark, text] = judgeRate(rate, border);
  return `<section class="can" data-border="${border}"><div class="can-head"><h2>この台、打てる？</h2><div><span>等価ボーダー</span><b class="${bdrClass(border)}">${border}</b><small>回転</small></div></div>
<div class="can-in"><button type="button" data-step="-${STEP}" aria-label="回転率を下げる">−</button><label><input type="number" inputmode="decimal" min="1" max="99" step="0.1" value="${rate.toFixed(1)}"><span>今日の回転率</span></label><button type="button" data-step="${STEP}" aria-label="回転率を上げる">＋</button></div>
<output class="can-out is-${mark}">${text}</output><p class="hero-sub">4円パチンコ・250玉あたり</p></section>
<script>(()=>{${judgeRate}
document.querySelectorAll(".can").forEach((el)=>{const border=Number(el.dataset.border),input=el.querySelector("input"),out=el.querySelector("output");
const draw=()=>{const rate=Number(input.value);if(!(rate>0))return;const [mark,text]=judgeRate(rate,border);out.className="can-out is-"+mark;out.textContent=text};
el.addEventListener("click",(e)=>{const step=Number(e.target.closest("[data-step]")?.dataset.step);if(!step)return;input.value=Math.min(99,Math.max(1,Math.round((Number(input.value||0)+step)*10)/10)).toFixed(1);draw()});
input.addEventListener("input",draw)})})()</script>`;
}

const yearsApart = (a, b) =>
  Math.abs(Date.parse(a.releaseDate) - Date.parse(b.releaseDate)) /
  (365 * 86_400_000);

/** 近さ（小さいほど近い）。確率 3%・突入率 5 ポイント・導入 2 年の差を、同じ重さで数える */
function distance(a, b) {
  return (
    Math.abs(Math.log(a.hitSpec.total / b.hitSpec.total)) / 0.03 +
    Math.abs(entryRate(a.hitSpec) - entryRate(b.hitSpec)) / 5 +
    yearsApart(a, b) / 2
  );
}

const MAX_DISTANCE = 6;

/** 同じタイプで、確率と突入率が近い機種。突入率を確かめている途中の機種は選ばない */
export function createSimilarFinder(machines) {
  const ready = machines.filter(
    (m) => m.releaseDate && m.hitSpec?.total && entryRate(m.hitSpec) !== null,
  );
  return (m) => {
    if (!ready.includes(m)) return [];
    return ready
      .filter((x) => x !== m && x.type === m.type)
      .map((x) => ({ x, d: distance(m, x) }))
      .filter(({ d }) => d <= MAX_DISTANCE)
      .sort((a, b) => a.d - b.d)
      .slice(0, 4)
      .map(({ x }) => x);
  };
}

export function similarSectionHtml(list, artUrl) {
  if (list.length < 2) return "";
  const card = (m) => {
    const art = artUrl(m);
    return `<a href="/machine-db/${encodeURIComponent(m.slug)}/">${art ? `<img src="${art}" alt="" width="720" height="378" loading="lazy" decoding="async">` : '<span class="near-plain"></span>'}<b>${escapeHtml(m.name)}</b><span>${denomText(m.hitSpec.total)}　突入 ${rateText(entryRate(m.hitSpec))}</span></a>`;
  };
  // 4 つに満たなければ 2 つにして、段をそろえる
  const shown = list.length >= 4 ? list : list.slice(0, 2);
  return `<section class="near"><h2>近いスペックの機種</h2><div>${shown.map(card).join("")}</div></section>`;
}

export const SIDE_CSS = `.can{padding:20px;background:var(--gp-surface);border-radius:20px}.can h2,.near h2{font-size:17px;font-weight:700;line-height:1.5}
.can-head{display:flex;justify-content:space-between;align-items:baseline;gap:8px;flex-wrap:wrap}.can-head span,.can-head small{font-size:14px;color:var(--gp-mute)}.can-head b{font:600 26px/1 var(--gp-num);margin:0 3px 0 6px}
.can-in{display:flex;justify-content:space-between;align-items:center;gap:10px;margin:14px 0}.can-in button{flex:none;width:56px;height:56px;border:0;border-radius:50%;background:var(--gp-raised);color:var(--gp-ink);font-size:26px;line-height:1;cursor:pointer}.can-in button:hover{background:var(--gp-line)}
.can-in label{display:flex;flex-direction:column;align-items:center;min-width:0;font-size:14px;color:var(--gp-mute)}.can-in input{width:130px;height:58px;border:0;border-bottom:2px solid var(--gp-line);background:none;color:var(--gp-ink);font:600 50px/1 var(--gp-num);text-align:center;appearance:textfield;-moz-appearance:textfield;margin-bottom:6px}.can-in input::-webkit-inner-spin-button{display:none}
.can-out{display:block;padding:12px 10px;border-radius:12px;background:var(--gp-raised);font-weight:700;font-size:16px;line-height:1.5;text-align:center}.can-out.is-good{background:var(--gp-accent);color:var(--gp-on-accent)}.can-out.is-bad{background:var(--gp-warn);color:var(--gp-bg)}.can .hero-sub{margin-top:8px;text-align:center}
.near{padding-top:26px}.near>div{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:18px 12px;margin-top:12px}.near a{display:flex;flex-direction:column;gap:4px;color:var(--gp-ink);text-decoration:none}.near img,.near-plain{display:block;width:100%;height:auto;aspect-ratio:16/9;object-fit:cover;border-radius:14px;background:var(--gp-raised);margin-bottom:4px}.near b{font-size:15px;line-height:1.45;display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;overflow:hidden}.near a>span:last-child{font-size:14px;color:var(--gp-mute)}.near a:hover b{color:var(--gp-accent)}
@media(min-width:1024px){.near a{transition:transform .35s var(--gp-ease)}.near a:hover{transform:translateY(-4px)}}`;
