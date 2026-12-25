import { existsSync, readFileSync, readdirSync } from "fs";
import { join } from "path";
import {
  IS_FULL_BUILD,
  getSectionHash,
  preserveRawHashesWithPrefix,
  setSectionHash,
  sha,
  shaFile,
  syncDirIncremental,
  writeIfChanged,
} from "./cache.mjs";
import { BUILD_DATE_STAMP, OUTPUT_DIR, PROJECT_DIR } from "./context.mjs";
import { SITE_URL, escapeHtml } from "./html.mjs";
import { getUpdatesDataHash, gpHeaderBlock, shellCss } from "./gp-header.mjs";
import { assignSlugs, planRedirects } from "./machine-slugs.mjs";
import { FLOW_CSS, flowSectionHtml } from "./machine-flow.mjs";
import {
  CLIENT_HELPERS,
  MACHINE_HIT_CSS,
  TYPE_COLORS,
  denomText,
  entryRate,
  hitSectionHtml,
  machineId,
  probabilityOf,
  pvSectionHtml,
  rateText,
  refineDenom,
  specialSectionHtml,
  splitKind,
} from "./machine-hit.mjs";
import {
  SIDE_CSS,
  borderSectionHtml,
  createSimilarFinder,
  similarSectionHtml,
} from "./machine-side.mjs";
import { machineListJson } from "./machine-list.mjs";
import { ZONE_CSS, zoneOf, zoneSectionHtml } from "./machine-zone.mjs";

const BANNER_DIR = join(PROJECT_DIR, "src", "images", "machine-banner");
const CARD_ART_DIR = join(PROJECT_DIR, "src", "images", "machine-art");
const MACHINE_DB_CSS = join(PROJECT_DIR, "src", "machine-db", "machine-db.css");
const ART_DIR = join(PROJECT_DIR, "assets", "machine-art");
const ART_INDEX = join(ART_DIR, "index.json");
/** JSON の中での「<」の書き方（バックスラッシュ＋u003c） */
const JSON_LT = `${String.fromCharCode(92)}u003c`;

// 機種ページの見た目。色と書体は site-shell.css の変数を使う（明るいテーマ・Space でも読める）。
// PC は左に絵と数字、右に「この台、打てる？」を固定。スマホは 絵 → 数字 → 点の図 → 回転率 → 詳しい表
const MACHINE_PAGE_CSS = `*{margin:0;padding:0;box-sizing:border-box}
body{font-family:var(--gp-sans);background:var(--gp-bg);color:var(--gp-ink);min-height:100vh;line-height:1.7}
.mp{max-width:1240px;margin:0 auto;padding:0 24px 40px}
.bc{padding:14px 0;font-size:13px;color:var(--gp-mute);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.bc a{color:var(--gp-ink2);text-decoration:none}.bc a:hover{color:var(--gp-accent)}
.mp-top{position:relative;display:flex;align-items:flex-end;min-height:min(420px,46vw);overflow:hidden;border-radius:24px;background:var(--t2);color:#fff}
.mp-top>img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;object-position:70% 45%}
.mp-top.has-art::after{content:"";position:absolute;inset:0;background:linear-gradient(to top,rgba(8,10,13,.93),rgba(8,10,13,.35) 55%,rgba(8,10,13,0) 85%)}
.mp-top:not(.has-art){min-height:240px;background:radial-gradient(circle at 88% 20%,transparent 0 88px,var(--ta) 89px 94px,transparent 95px 122px,var(--ta) 123px 125px,transparent 126px) var(--t1)}
.mp-top>div{position:relative;z-index:1;max-width:820px;padding:32px 36px}
.mp-type{font-size:15px;font-weight:600;color:var(--ta)}
.mp h1{font-size:16px;font-weight:600;line-height:1.6;color:#dfe3e8}.mp h1 span{display:block;margin:2px 0 6px;font-size:clamp(28px,4.4vw,50px);font-weight:900;line-height:1.2;color:#fff;text-wrap:balance;word-break:auto-phrase;overflow-wrap:anywhere}
.mp-meta{display:flex;flex-wrap:wrap;gap:0 18px;margin-top:4px;font-size:14px;color:#c8ced6}
.mp-grid{display:grid;grid-template-columns:minmax(0,1fr) 372px;gap:0 48px;padding-top:32px}.mp-grid>*{min-width:0}.mp-b{grid-column:1}
.mp-side{grid-column:2;grid-row:1/span 2;position:sticky;top:88px;align-self:start;display:flex;flex-direction:column;gap:18px}
.cta .gp-btn{width:100%;height:auto;min-height:56px;padding:12px 18px;border-radius:28px;font-size:16px;line-height:1.4;white-space:normal;text-align:center}.cta p{margin-top:8px;font-size:13px;line-height:1.6;color:var(--gp-mute);text-align:center}
.keys{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:20px;padding:26px 0;border-top:1px solid var(--gp-line)}.keys span{display:block;font-size:14px;color:var(--gp-mute)}.keys b{font:600 34px/1.2 var(--gp-num)}.keys small{margin-left:3px;font:600 14px var(--gp-sans)}.keys .na{display:inline;font:600 18px var(--gp-sans)}
.clr-easy{color:var(--gp-good)}.clr-normal{color:var(--gp-ink)}.clr-hard{color:var(--gp-bad)}
.notice{padding:14px 16px;margin-bottom:22px;border-radius:14px;background:var(--gp-surface);font-size:14px;color:var(--gp-warn)}.notice a{color:var(--gp-accent)}
.sec{padding:24px 0 8px}.sec h2{margin-bottom:12px;font-size:18px;font-weight:700;line-height:1.5}
.spec{width:100%;border-collapse:collapse}.spec th{width:44%;padding:12px 10px 12px 0;border-bottom:1px solid var(--gp-line);font-size:15px;font-weight:400;line-height:1.6;color:var(--gp-mute);text-align:left;vertical-align:top}.spec td{padding:12px 0;border-bottom:1px solid var(--gp-line);font:600 19px/1.4 var(--gp-num);vertical-align:top}
.accent{color:var(--gp-accent)}.dim,.na{color:var(--gp-mute)}.spec .na{font:400 15px var(--gp-sans)}
.more,.links a{display:flex;align-items:center;min-height:52px;padding:10px 0;border-bottom:1px solid var(--gp-line);font-size:15px;font-weight:600;line-height:1.5;color:var(--gp-accent);text-decoration:none}.links a{color:var(--gp-ink)}.links a:hover,.more:hover{text-decoration:underline}
.ft{margin-top:40px;padding:22px 0;border-top:1px solid var(--gp-line);text-align:center;font-size:13px;color:var(--gp-mute)}.ft a{color:var(--gp-ink2);text-decoration:none}
@media(min-width:1024px){.near>div{grid-template-columns:repeat(4,minmax(0,1fr))}.mp-top>img{animation:mp-settle 1.6s var(--gp-ease)}@view-transition{navigation:auto}.gp-head{view-transition-name:gp-head}}
@keyframes mp-settle{from{scale:1.09}}
@media(max-width:1023px){.mp-grid{grid-template-columns:minmax(0,1fr)}.mp-side{grid-column:1;grid-row:auto;position:static;padding-bottom:26px}.mp-side:empty{display:none}}
@media(max-width:768px){.mp{padding:0 20px 24px}.bc{padding:10px 0;font-size:13px}.mp-top{min-height:400px;margin:0 -20px;border-radius:0}.mp-top.has-art::after{background:linear-gradient(to top,var(--gp-bg) 0,rgba(8,10,13,.72) 34%,rgba(8,10,13,0) 72%)}.mp-top>div{padding:20px}.mp-grid{padding-top:20px}.keys{grid-template-columns:repeat(2,minmax(0,1fr))}}
@media(max-width:768px){[data-theme="light"] .mp-top.has-art::after{background:linear-gradient(to top,rgba(8,10,13,.93),rgba(8,10,13,.4) 50%,rgba(8,10,13,0) 78%)}}`;

// ==========================================
// 機種SEO個別ページ生成 (/machine-db/[slug]/index.html)
// ==========================================

// ボーダー等の詳細データが未取得の機種
function isIncomplete(m) {
  return !(m.rb > 0);
}

// トータル確率しか載せるものが無い機種。Google に「ソフト 404」（中身の無いページ）と見なされるので、
// noindex にしてサイトマップにも載せない（2026-12-11）。データが入れば自動で検索対象に戻る
function isThinPage(m) {
  return (
    isIncomplete(m) &&
    !(m.baseProbability > 0 || m.realContRate > 0 || m.entryRate > 0)
  );
}

// 機種ページの絶対 URL。slug は「99%」のように % を含むことがあり、そのままだと URL として壊れる
// （サイトマップで 400 になった）ので符号化する。ファイルの置き場所（slug そのまま）は変えない
function machineUrl(slug) {
  return `${SITE_URL}/machine-db/${encodeURIComponent(slug)}/`;
}

export function buildMachinePages() {
  const MACHINES_PATH = join(PROJECT_DIR, "src", "data", "machines.json");
  if (!existsSync(MACHINES_PATH)) {
    console.log("⏭️  machines.json なし — 機種ページ生成スキップ");
    return;
  }

  const mData = JSON.parse(readFileSync(MACHINES_PATH, "utf-8"));
  const machines = (mData.machines || []).filter((m) => m.prob > 0 && m.name);

  // バナーのある機種（画像名は GP の収集元の番号）。無い機種は画像なしで出す
  const bannerIds = new Set(
    existsSync(BANNER_DIR)
      ? readdirSync(BANNER_DIR)
          .filter((f) => f.endsWith(".webp"))
          .map((f) => f.replace(/\.webp$/, ""))
      : [],
  );
  const bannerPath = (m) =>
    bannerIds.has(machineId(m))
      ? `/blog/images/machine-banner/${machineId(m)}.webp`
      : null;

  // 一覧のカードに敷く絵。[機種名の正規表現, 絵の名前]（絵のファイルがあるものだけ）
  const artSeries = existsSync(ART_INDEX)
    ? JSON.parse(readFileSync(ART_INDEX, "utf-8")).series.filter(([, art]) =>
        existsSync(join(CARD_ART_DIR, `${art}.webp`)),
      )
    : [];
  // 機種ページの上に敷く大きい絵（dist/data/machine-art/）。一覧のカード用の小さい絵とは別
  syncDirIncremental(ART_DIR, join(OUTPUT_DIR, "data", "machine-art"), {
    skipRelSet: new Set(
      ["index.json", "banner-manifest.json"].map(
        (name) => `data/machine-art/${name}`,
      ),
    ),
  });

  // 入力・テンプレート・環境変数に変化がなければ 1,690 ページ生成を丸ごとスキップ
  const machinesFingerprint = sha(
    [
      shaFile(MACHINES_PATH),
      shaFile(join(PROJECT_DIR, "scripts", "build", "machine-pages.mjs")),
      shaFile(join(PROJECT_DIR, "scripts", "build", "machine-slugs.mjs")),
      shaFile(join(PROJECT_DIR, "scripts", "build", "machine-hit.mjs")),
      shaFile(join(PROJECT_DIR, "scripts", "build", "machine-list.mjs")),
      shaFile(join(PROJECT_DIR, "scripts", "build", "machine-zone.mjs")),
      shaFile(join(PROJECT_DIR, "scripts", "build", "machine-flow.mjs")),
      shaFile(join(PROJECT_DIR, "scripts", "build", "machine-side.mjs")),
      sha([...bannerIds].sort().join(",")),
      sha(JSON.stringify(artSeries)),
      shaFile(join(PROJECT_DIR, "scripts", "build", "gp-header.mjs")),
      shaFile(join(PROJECT_DIR, "scripts", "build", "html.mjs")),
      shaFile(join(PROJECT_DIR, "src", "machine-db", "machine-db.js")),
      shaFile(MACHINE_DB_CSS),
      getUpdatesDataHash(),
      sha(process.env.SUPABASE_URL || ""),
      sha(process.env.SUPABASE_ANON_KEY || ""),
    ].join(":"),
  );
  if (
    !IS_FULL_BUILD &&
    getSectionHash("machines") === machinesFingerprint &&
    existsSync(join(OUTPUT_DIR, "machine-db", "sitemap-machines.txt")) &&
    existsSync(join(OUTPUT_DIR, "machine-db", "machine-db.js")) &&
    existsSync(join(OUTPUT_DIR, "data", "machines.json")) &&
    existsSync(join(OUTPUT_DIR, "data", "stats.json"))
  ) {
    preserveRawHashesWithPrefix("machine-db/");
    preserveRawHashesWithPrefix("data/");
    setSectionHash("machines", machinesFingerprint);
    console.log(`🎰 機種ページ: キャッシュ済スキップ (計${machines.length}件)`);
    return;
  }

  const machineModifiedDate = mData.lastUpdated
    ? mData.lastUpdated.slice(0, 10)
    : BUILD_DATE_STAMP.replace(/(\d{4})(\d{2})(\d{2})/, "$1-$2-$3");

  /** 上の絵に重ねる「スマパチ・ハイミドル」 */
  function typeName(m) {
    const type = m.type === "ライト(甘デジ)" ? "甘デジ" : m.type || "不明";
    const isSmart = /e/.test(splitKind(m.name).kind);
    return escapeHtml(isSmart ? `スマパチ・${type}` : type);
  }

  const similar = createSimilarFinder(machines);

  // 絵の割り当て（一覧のカードと同じ決まり）
  const artRules = artSeries.map(([pattern, art]) => [
    new RegExp(pattern),
    art,
  ]);
  const artOf = (m) => artRules.find(([re]) => re.test(m.name))?.[1] ?? null;
  const cardArt = (m) => {
    const name = artOf(m);
    return name ? `/blog/images/machine-art/${name}.webp` : null;
  };

  function bdrClass(v) {
    return v <= 17 ? "clr-easy" : v <= 20 ? "clr-normal" : "clr-hard";
  }

  function fmtYt(m) {
    // 回転数のデータが無くても、公式の資料に遊タイムの説明がある機種は「なし」にしない
    const special = m.hitSpec?.specials?.find((s) => s.name === "遊タイム");
    if (!m.yutimeTrigger && special)
      return `<span class="accent">あり</span><div class="sp-when">${[special.when, special.effect].filter(Boolean).map(escapeHtml).join("。")}</div>`;
    if (!m.yutimeTrigger) return '<span class="dim">なし</span>';
    let s = `${m.yutimeTrigger}回転 → ${m.yutimeSpins || 0}回転`;
    if (m.holdOver > 0) s += `+${m.holdOver}`;
    return `<span class="accent">${s}</span>`;
  }

  function machineJsonLd(m, border, slug) {
    const incomplete = isIncomplete(m);
    return JSON.stringify({
      "@context": "https://schema.org",
      "@type": "Article",
      headline: incomplete
        ? `${m.name}のスペック情報`
        : `${m.name}のボーダー・期待値・トータル確率完全解析`,
      description: incomplete
        ? `${m.name}のトータル確率は1/${m.prob}。`
        : `${m.name}の等価ボーダー${border}回転（4円パチンコ・250玉あたり）、トータル確率1/${m.prob}を徹底解析。`,
      url: machineUrl(slug),
      publisher: {
        "@type": "Organization",
        name: "Gravity Portal",
        url: SITE_URL,
      },
      datePublished: m.releaseDate || undefined,
      dateModified: machineModifiedDate,
      // 「<」を残すと、機種名などに </script> があったときにページの外へ出られる。JSON の書き方で逃がす
    }).replaceAll("<", JSON_LT);
  }

  function machinePageHtml(m, slug) {
    const border = m.borderEquiv || 0,
      prob = m.prob || 0,
      base = m.baseProbability || 0;
    const chain = m.avgChainCalc || m.avgChain || 0,
      cont = m.realContRate || 0,
      entry = m.entryRate || 0;
    const rush = m.rushRate || 0,
      rb = m.rb || 0,
      avg = m.avgAcquired || 0;
    const incomplete = isIncomplete(m);
    // 突入率の内訳を確かめている途中の機種。突入率と、そこから計算した平均連荘は数字を出さない
    const underReview = m.hitSpec?.status === "review";
    const reviewing = '<span class="na">確認中</span>';
    const chainText = `${Math.round(chain * 100) / 100}`;
    // 内訳の枠（大当り確率・突入率）を出せる機種は、同じ数字を下の枠と表に重ねない
    const hitSection = hitSectionHtml(m);
    // 突入率の内訳を出せる機種では、数え方の違う「RUSH発生率」を並べない
    const showRushRate = !hitSection && rush > 0 && rush <= 100;
    const checkedRate = entryRate(m.hitSpec);
    // 検索や SNS に出る画像は、文字の入ったバナー。ページの上は絵だけにして、文字は HTML で重ねる
    const banner = bannerPath(m);
    const artName = artOf(m);
    const art = artName ? `/data/machine-art/${artName}.webp` : null;
    const colors = TYPE_COLORS[m.type] ?? TYPE_COLORS["その他"];
    const title = incomplete
      ? `${m.name}のスペック情報`
      : `${m.name}のボーダー・期待値・トータル確率完全解析`;
    const desc = incomplete
      ? `${m.name}（${m.maker || ""}）のスペック情報ページ。トータル確率1/${prob}。詳細データは未取得のため、データ元リンクをご確認ください。`
      : `${m.name}の等価ボーダー${border}回転（4円パチンコ・250玉あたり）、トータル確率1/${prob}。スペック・遊タイム情報と期待値計算ツールへのリンクあり。`;

    return `<!DOCTYPE html>
<html lang="ja">
<head>
<meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${escapeHtml(title)}</title>
<meta name="description" content="${escapeHtml(desc)}">
<meta property="og:title" content="${escapeHtml(title)}">
<meta property="og:description" content="${escapeHtml(desc)}">
<meta property="og:type" content="article">
<meta property="og:url" content="${machineUrl(slug)}">${banner ? `\n<meta property="og:image" content="${SITE_URL}${banner}">\n<meta name="twitter:card" content="summary_large_image">` : ""}
<meta name="robots" content="${isThinPage(m) ? "noindex, follow" : "index, follow"}">
<link rel="canonical" href="${machineUrl(slug)}">
<script type="application/ld+json">${machineJsonLd(m, border, slug)}</script>
<style>
${MACHINE_PAGE_CSS}
${MACHINE_HIT_CSS}
${FLOW_CSS}
${SIDE_CSS}${zoneOf(m.hitSpec) ? `\n${ZONE_CSS}` : ""}
</style>
<script>try{var t=localStorage.getItem("gp-theme");if(t)document.documentElement.setAttribute("data-theme",t)}catch(e){}</script>
</head>
<body>
${gpHeaderBlock()}
<main class="mp">
<nav class="bc" aria-label="現在の場所"><a href="/">トップ</a> &gt; <a href="/tools/machine-db/">機種データベース</a> &gt; ${escapeHtml(m.name)}</nav>
<header class="mp-top${art ? " has-art" : ""}" style="--t1:${colors.bg1};--t2:${colors.bg2};--ta:${colors.ac}">
${art ? `<img src="${art}" alt="" width="1200" height="630" fetchpriority="high">` : ""}
<div><p class="mp-type">${typeName(m)}</p>
<h1><span>${escapeHtml(m.name)}</span>${escapeHtml(title.slice(m.name.length))}</h1>
<p class="mp-meta">${m.maker ? `<span>${escapeHtml(m.maker)}</span>` : ""}${m.releaseDate ? `<span>導入日: ${m.releaseDate}</span>` : ""}</p></div>
</header>
<div class="mp-grid">
<div class="mp-a">
${incomplete ? `<div class="notice">この機種はボーダー・出玉データが未取得のため、一部情報が表示できません。${m.sourceUrl ? `<br>詳細スペックは <a href="${m.sourceUrl}" target="_blank" rel="noopener">データ元サイト</a> でご確認ください。` : ""}</div>` : ""}
${hitSection}
${flowSectionHtml(m)}
</div>
<aside class="mp-side">
${borderSectionHtml(m, bdrClass)}
${
  !incomplete
    ? `<div class="cta"><a href="/tools/ev-calculator/" class="gp-btn gp-btn-main">この機種の正確な期待値を計算する</a>
<p>店舗の換金率・実出玉に合わせた正確な期待値を算出できます</p></div>`
    : ""
}
</aside>
<div class="mp-b">
<section class="keys">
${avg > 0 ? `<div><span>平均獲得出玉</span><b>${Math.round(avg).toLocaleString("ja-JP")}<small>玉</small></b></div>` : ""}
${!incomplete ? `<div><span>平均連荘（目安）</span><b>${underReview ? reviewing : `${chainText}<small>連</small>`}</b></div>` : ""}
<div><span>トータル確率</span><b>1/${prob}</b></div>
${rb > 0 ? `<div><span>想定1R出玉</span><b>${rb}<small>玉</small></b></div>` : ""}
${entry > 0 && !hitSection ? `<div><span>RUSH突入率</span><b>${underReview ? reviewing : `${entry}<small>%</small>`}</b></div>` : ""}
</section>
${specialSectionHtml(m)}
${zoneSectionHtml(m)}
${pvSectionHtml(m)}
<section class="sec"><h2>基本スペック</h2><div class="t-card"><table class="spec">
${base > 0 ? `<tr><th>大当り確率（通常時）</th><td>${denomText(probabilityOf(m.hitSpec)?.value || refineDenom(base))}</td></tr>` : ""}
<tr><th>トータル確率</th><td>1/${prob}</td></tr>
<tr><th>等価ボーダー</th><td>${border > 0 ? border + ' 回転<div class="sp-when">4円パチンコ・250玉あたり</div>' : '<span class="na">データなし</span>'}</td></tr>
<tr><th>想定1R出玉</th><td>${rb > 0 ? rb + " 玉" : '<span class="na">データなし</span>'}</td></tr>
${avg > 0 ? `<tr><th>平均獲得出玉</th><td>${avg} 玉</td></tr>` : ""}
${!incomplete ? `<tr><th>平均連荘（目安）</th><td>${underReview ? reviewing : `${chainText} 連`}</td></tr>` : ""}
${cont > 0 ? `<tr><th>実質継続率</th><td>${cont}%</td></tr>` : ""}
${entry > 0 && !m.hitSpec?.rushText ? `<tr><th>RUSH突入率</th><td>${underReview ? reviewing : rateText(checkedRate ?? entry)}</td></tr>` : ""}
${showRushRate ? `<tr><th>RUSH発生率</th><td>${rush}%${m.rushType ? ` (${m.rushType})` : ""}</td></tr>` : ""}
${m.maker ? `<tr><th>メーカー</th><td>${escapeHtml(m.maker)}</td></tr>` : ""}
${m.releaseDate ? `<tr><th>導入日</th><td>${m.releaseDate}</td></tr>` : ""}
</table></div></section>
${
  !incomplete
    ? `<section class="sec"><h2>遊タイム</h2><div class="t-card"><table class="spec">
<tr><th>遊タイム</th><td>${fmtYt(m)}</td></tr>
${m.yutimeTrigger > 0 ? `<tr><th>発動回転数</th><td>${m.yutimeTrigger} 回転</td></tr><tr><th>時短回転数</th><td>${m.yutimeSpins || 0} 回転</td></tr>${m.holdOver > 0 ? `<tr><th>残保留</th><td>${m.holdOver} 個</td></tr>` : ""}` : ""}
</table></div></section>
<a href="/tools/ev-calculator/" class="more">EV計算ツールで ${escapeHtml(m.name)} を分析する</a>`
    : ""
}
${similarSectionHtml(similar(m), cardArt)}
<section class="sec links"><h2>関連ツール</h2>
<a href="/tools/machine-db/?q=${encodeURIComponent(m.name)}">機種DBで ${escapeHtml(m.name)} を検索</a>
<a href="/tools/machine-db/">機種データベース一覧</a>
<a href="/tools/ev-calculator/">期待値計算ツール</a>
<a href="/tools/">ツール一覧</a>
<a href="/guide/">パチンコ初心者ガイド</a>
</section>
</div>
</div>
<footer class="ft"><p>&copy; ${new Date().getFullYear()} <a href="/">Gravity Portal</a></p></footer>
</main>
</body>
</html>`;
  }

  // 改名前の URL に置く転送ページ（新しい URL へ即転送・検索結果には出さない）
  function redirectPageHtml({ from, to, name }) {
    const url = machineUrl(to);
    return `<!DOCTYPE html>
<html lang="ja">
<head>
<meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${escapeHtml(name)} | 機種データベース</title>
<meta name="robots" content="noindex, follow">
<link rel="canonical" href="${url}">
<meta http-equiv="refresh" content="0; url=${url}">
<script>location.replace(${JSON.stringify(`/machine-db/${to}/`)});</script>
</head>
<body>
<p>この機種のページは <a href="${url}">${escapeHtml(name)}</a> に移動しました。</p>
<!-- 旧 URL: /machine-db/${escapeHtml(from)}/ -->
</body>
</html>`;
  }

  // 既存の machine-db ページスラッグを事前収集（差分表示用）
  const machineDbDistDir = join(OUTPUT_DIR, "machine-db");
  const existingMachineSlugs = new Set(
    existsSync(machineDbDistDir)
      ? readdirSync(machineDbDistDir, { withFileTypes: true })
          .filter((e) => e.isDirectory())
          .map((e) => e.name)
      : [],
  );

  // 生成（slug の付番は machine-slugs.mjs。並び順で -1, -2 … が決まる）
  const slugMap = new Map();
  let generated = 0;
  const { slugs, dupes } = assignSlugs(machines);
  // 機種データにスラッグを直接追加（ほかの機種のページからもリンクするので、先に全部付ける）
  machines.forEach((m, i) => {
    m.slug = slugs[i];
  });
  machines.forEach((m) => {
    const slug = m.slug;
    slugMap.set(slug, m.name);
    const dir = join(OUTPUT_DIR, "machine-db", slug);
    writeIfChanged(join(dir, "index.html"), machinePageHtml(m, slug));
    generated++;
  });

  // 改名した機種（formerNames / formerSlugs を持つ機種）の旧 URL に転送ページを置く。
  // 旧 URL は検索エンジン・外部リンクに残っているので、404 にせず新しい URL へ送る。
  // 転送ページは slugMap に入れない（サイトマップ・slug-map.json・allSlugs・件数に出さない）
  const { redirects, skipped } = planRedirects(machines, slugs);
  for (const r of redirects) {
    const dir = join(OUTPUT_DIR, "machine-db", r.from);
    writeIfChanged(join(dir, "index.html"), redirectPageHtml(r));
  }
  if (redirects.length > 0)
    console.log(`↪️  改名した機種の転送ページ: ${redirects.length}件`);
  for (const s of skipped)
    console.log(
      `⚠️  転送しない: ${s.from} → ${s.to}（${s.name}: ${s.reason}）`,
    );

  // machines.json にスラッグ付きで書き戻し（machine-db.js が m.slug を参照）
  const mDataWithSlugs = JSON.parse(readFileSync(MACHINES_PATH, "utf-8"));
  const slugLookup = new Map(machines.map((m) => [m.name, m.slug]));
  for (const m of mDataWithSlugs.machines || []) {
    if (slugLookup.has(m.name)) m.slug = slugLookup.get(m.name);
  }
  writeIfChanged(
    join(OUTPUT_DIR, "data", "machines.json"),
    JSON.stringify(mDataWithSlugs),
  );

  // サイトマップ（noindex のページは載せない。slug-map.json・list.json・件数は全機種のまま）
  const indexable = machines.filter((m) => !isThinPage(m));
  const urls = indexable.map((m) => machineUrl(m.slug));
  console.log(
    `🗺️  機種サイトマップ: ${urls.length}件（データ未取得で検索対象外 ${machines.length - indexable.length}件）`,
  );
  writeIfChanged(
    join(OUTPUT_DIR, "machine-db", "sitemap-machines.txt"),
    urls.join("\n"),
  );

  // スラッグマップ（機種名 → スラッグ）をJSONで出力（サイトマップ用）
  const nameToSlug = {};
  for (const [slug, name] of slugMap) {
    nameToSlug[name] = slug;
  }
  writeIfChanged(
    join(OUTPUT_DIR, "machine-db", "slug-map.json"),
    JSON.stringify(nameToSlug),
  );

  // stats.json — 機種ページ数とビルド時刻の軽量ファイル
  // GP トップのツール・ゲーム・LAB の件数はここでは持たない（GP の page.tsx がカードの枚数から数える）
  const stats = {
    machineCount: generated,
    builtAt: BUILD_DATE_STAMP,
  };
  writeIfChanged(join(OUTPUT_DIR, "data", "stats.json"), JSON.stringify(stats));

  // 一覧が最初に読む軽い控え（DB から全機種を取るのを待たずに描くため）
  const list = machineListJson(machines, mData.dbUpdatedAt);
  const listDir = join(OUTPUT_DIR, "machine-db");
  writeIfChanged(join(listDir, "list-recent.json"), list.recent);
  writeIfChanged(join(listDir, "list-older.json"), list.older);

  // machine-db.js に Supabase 設定と、機種ページと共通の部品を埋め込んで出力
  const machineDbJsSrc = join(
    PROJECT_DIR,
    "src",
    "machine-db",
    "machine-db.js",
  );
  const machineDbJsDst = join(OUTPUT_DIR, "machine-db", "machine-db.js");
  if (existsSync(machineDbJsSrc)) {
    const supabaseUrl = process.env.SUPABASE_URL;
    const supabaseKey = process.env.SUPABASE_ANON_KEY;
    if (!supabaseUrl || !supabaseKey) {
      console.error("❌ .env に SUPABASE_URL / SUPABASE_ANON_KEY が未設定です");
      process.exit(1);
    }
    let jsContent = readFileSync(machineDbJsSrc, "utf-8");
    jsContent = jsContent.replace("__SUPABASE_URL__", supabaseUrl);
    jsContent = jsContent.replace("__SUPABASE_ANON_KEY__", supabaseKey);
    // 一覧のカードは機種ページと同じ部品で描く（確率・突入率の計算と色）。絵はシリーズごと
    jsContent = jsContent.replace(
      "/* __MACHINE_HIT_HELPERS__ */",
      () => CLIENT_HELPERS,
    );
    jsContent = jsContent.replace(
      /const ART_SERIES = \[\];\s*\/\*\s*__ART_SERIES__\s*\*\//,
      () => `const ART_SERIES = ${JSON.stringify(artSeries)};`,
    );
    writeIfChanged(machineDbJsDst, jsContent);
  }

  // 一覧の CSS の先頭に、サイト共通の色の決まりを入れる（GP の画面の iframe の中なので、親の色は届かない）
  writeIfChanged(
    join(OUTPUT_DIR, "machine-db", "machine-db.css"),
    readFileSync(MACHINE_DB_CSS, "utf-8").replace("/* __SITE_SHELL__ */", () =>
      shellCss(),
    ),
  );

  setSectionHash("machines", machinesFingerprint);

  // 新規追加・削除スラッグを計算して差分のみ表示
  const newSlugs = [...slugMap.keys()].filter(
    (s) => !existingMachineSlugs.has(s),
  );
  const redirectSlugs = new Set(redirects.map((r) => r.from));
  const removedSlugs = [...existingMachineSlugs].filter(
    (s) =>
      !slugMap.has(s) && !redirectSlugs.has(s) && s !== "sitemap-machines.txt",
  );
  if (newSlugs.length > 0 || removedSlugs.length > 0) {
    const preview = (arr) =>
      arr.length <= 3
        ? arr.join(", ")
        : `${arr.slice(0, 3).join(", ")} ...他${arr.length - 3}件`;
    if (newSlugs.length > 0)
      console.log(
        `🎰 +${newSlugs.length}件追加: ${preview(newSlugs)}${dupes ? ` (重複回避: ${dupes})` : ""}`,
      );
    if (removedSlugs.length > 0)
      console.log(
        `🗑️  -${removedSlugs.length}件削除: ${preview(removedSlugs)}`,
      );
  } else {
    console.log(`🎰 機種ページ: 変化なし (計${generated}件)`);
  }
}
