// 機種ページの「最初の当たり 100 回のうち、RUSH に入るのは何回か」を点で見せる図。
//
// hitSpec の突入率は、どの機種も「図柄揃い 1 回あたり」の率（GP の hit-spec.mjs の calcCondition）。
// 最初の当たり（図柄揃い＋チャージ）100 回に直すため、図柄揃いの割合（total ÷ zugara）を掛ける
import { entryRate, isDirectOnly } from "./machine-hit.mjs";

/** 合計がちょうど 100 になるように丸める（端数の大きい順に 1 を足す） */
function roundTo100(values) {
  const counts = values.map(Math.floor);
  const order = values
    .map((v, i) => [v - counts[i], i])
    .sort((a, b) => b[0] - a[0]);
  let rest = 100 - counts.reduce((acc, n) => acc + n, 0);
  for (const [, i] of order) {
    if (rest <= 0) break;
    counts[i] += 1;
    rest -= 1;
  }
  return counts;
}

/**
 * 100 回の行き先。図にできない機種は null
 * （確認中・CZ 経由など率で表せない・当たりなしで RUSH に入る・行き先が 1 つだけ）
 * @returns {{ rush: number, parts: { key: string, label: string, count: number }[] } | null}
 */
export function flowOf(spec) {
  if (!spec?.total || !spec.zugara || spec.rushText) return null;
  if (entryRate(spec) === null || spec.rush.sudden || spec.suddenRush)
    return null;
  const share = spec.total / spec.zugara;
  if (share > 1.001) return null;
  const z = Math.min(1, share);
  const { rush, jitan, charge } = spec;
  const breaksThrough = jitan?.kind === "突破";
  const gain = z * (jitan?.gain ?? 0);
  const parts = [
    // チャージから RUSH に入る分はここに入れ、下のチャージから引く（二重に数えない）
    {
      key: "rush",
      label: breaksThrough ? "そのままRUSHへ" : "RUSHへ",
      value: z * (rush.zugara + rush.charge),
    },
    {
      key: "jitan",
      label: breaksThrough ? "時短を突破してRUSHへ" : "時短で引き戻し",
      value: gain,
    },
    {
      key: "miss",
      label: charge ? "RUSHに入らない図柄揃い" : "RUSHに入らない当たり",
      value: z * (100 - rush.zugara) - gain,
    },
    {
      key: "charge",
      label: "チャージ",
      value: (1 - z) * 100 - z * rush.charge,
    },
  ];
  // 四捨五入の誤差を超えて負になるのは、内訳がかみ合っていない機種
  if (parts.some((p) => p.value < -0.5)) return null;
  const shown = parts.filter((p) => p.value > 0.05);
  if (shown.length < 2) return null;
  const counts = roundTo100(shown.map((p) => p.value));
  const result = shown.map(({ key, label }, i) => ({
    key,
    label,
    count: counts[i],
  }));
  // 見出しは、公表の突入率と同じ数え方にそろえる（突破型は時短の突破も足す）
  const counted =
    breaksThrough && !isDirectOnly(spec) ? ["rush", "jitan"] : ["rush"];
  return {
    rush: result
      .filter((p) => counted.includes(p.key))
      .reduce((acc, p) => acc + p.count, 0),
    parts: result,
  };
}

const COLUMNS = 20;

/** 点を、先の丸い長さ 0 の線で描く（円を 100 個並べるより短い） */
function dotsPath(from, count) {
  let d = "";
  for (let i = from; i < from + count; i++)
    d += `M${1 + 2 * (i % COLUMNS)} ${1 + 2 * Math.floor(i / COLUMNS)}h0`;
  return d;
}

export function flowSectionHtml(m) {
  const flow = flowOf(m.hitSpec);
  if (!flow) return "";
  let at = 0;
  const paths = flow.parts.map((p) => {
    const path = `<path class="f-${p.key}" d="${dotsPath(at, p.count)}"/>`;
    at += p.count;
    return path;
  });
  const text = flow.parts.map((p) => `${p.label} ${p.count}回`).join("、");
  // PC では、図が画面に入ったときに点が落ちてくる（.wait → .drop）。スクリプトが動かなければ、はじめから見える
  return `<section class="flow"><h2><span>最初の当たり100回のうち、</span><span>RUSHに入るのは<b>${flow.rush}</b>回</span></h2>
<svg viewBox="0 0 40 10" role="img" aria-label="${text}">${paths.join("")}</svg>
<ul>${flow.parts.map((p) => `<li class="f-${p.key}"><b>${p.count > 0 ? `${p.count}<small>回</small>` : "1<small>回未満</small>"}</b>${p.label}</li>`).join("")}</ul></section>
<script>(()=>{const el=document.querySelector(".flow");if(!window.IntersectionObserver)return;el.classList.add("wait");new IntersectionObserver((seen,io)=>{if(!seen[0].isIntersecting)return;el.classList.replace("wait","drop");io.disconnect()},{threshold:.5}).observe(el)})()</script>`;
}

export const FLOW_CSS = `.flow{--f-rush:var(--gp-accent);--f-jitan:#5f8fc9;--f-miss:#79818d;--f-charge:#3d444e;padding:26px 0;border-top:1px solid var(--gp-line)}
[data-theme="light"] .flow{--f-jitan:#7fb0ea;--f-miss:#8b939e;--f-charge:#c6ccd3}
.flow h2{font-size:18px;line-height:1.5;font-weight:700}.flow h2 span{display:inline-block}.flow h2 b{font-family:var(--gp-num);font-size:1.5em;color:var(--gp-accent);padding:0 .1em}
.flow svg{display:block;width:100%;max-width:560px;margin:16px 0}.flow path{fill:none;stroke-width:1.62;stroke-linecap:round}
.flow .f-rush{stroke:var(--f-rush);--c:var(--f-rush)}.flow .f-jitan{stroke:var(--f-jitan);--c:var(--f-jitan)}.flow .f-miss{stroke:var(--f-miss);--c:var(--f-miss)}.flow .f-charge{stroke:var(--f-charge);--c:var(--f-charge)}
.flow ul{display:grid;grid-template-columns:repeat(auto-fit,minmax(92px,1fr));gap:12px;list-style:none;max-width:560px}.flow li{padding-top:8px;border-top:4px solid var(--c);font-size:14px;line-height:1.45;color:var(--gp-ink2)}.flow li b{display:block;font:600 28px/1.15 var(--gp-num);color:var(--gp-ink)}.flow li small{font:600 14px var(--gp-sans);margin-left:2px}
@media(min-width:1024px){.flow.wait path{opacity:0}.flow.drop path{animation:flow-drop 1s var(--gp-bounce) both}.flow.drop path:nth-child(2){animation-delay:.12s}.flow.drop path:nth-child(3){animation-delay:.24s}.flow.drop path:nth-child(4){animation-delay:.36s}}
@keyframes flow-drop{from{translate:0 -11px}}`;
