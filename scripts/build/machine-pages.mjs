import { existsSync, readFileSync, readdirSync } from "fs";
import { join } from "path";
import {
  IS_FULL_BUILD,
  getSectionHash,
  preserveRawHashesWithPrefix,
  setSectionHash,
  sha,
  shaFile,
  writeIfChanged,
} from "./cache.mjs";
import { BUILD_DATE_STAMP, OUTPUT_DIR, PROJECT_DIR } from "./context.mjs";
import { SITE_URL, escapeHtml } from "./html.mjs";
import { getUpdatesDataHash, gpHeaderBlock } from "./gp-header.mjs";
import { assignSlugs, planRedirects } from "./machine-slugs.mjs";
import {
  CLIENT_HELPERS,
  MACHINE_HIT_CSS,
  bannerHtml,
  denomText,
  entryRate,
  hitSectionHtml,
  machineId,
  probabilityOf,
  pvSectionHtml,
  rateText,
  refineDenom,
  specialSectionHtml,
} from "./machine-hit.mjs";

import { machineListJson } from "./machine-list.mjs";
import { ZONE_CSS, zoneOf, zoneSectionHtml } from "./machine-zone.mjs";

const BANNER_DIR = join(PROJECT_DIR, "src", "images", "machine-banner");
const CARD_ART_DIR = join(PROJECT_DIR, "src", "images", "machine-art");
const ART_INDEX = join(PROJECT_DIR, "assets", "machine-art", "index.json");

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

  // 入力・テンプレート・環境変数に変化がなければ 1,690 ページ生成を丸ごとスキップ
  const machinesFingerprint = sha(
    [
      shaFile(MACHINES_PATH),
      shaFile(join(PROJECT_DIR, "scripts", "build", "machine-pages.mjs")),
      shaFile(join(PROJECT_DIR, "scripts", "build", "machine-slugs.mjs")),
      shaFile(join(PROJECT_DIR, "scripts", "build", "machine-hit.mjs")),
      shaFile(join(PROJECT_DIR, "scripts", "build", "machine-list.mjs")),
      shaFile(join(PROJECT_DIR, "scripts", "build", "machine-zone.mjs")),
      sha([...bannerIds].sort().join(",")),
      sha(JSON.stringify(artSeries)),
      shaFile(join(PROJECT_DIR, "scripts", "build", "gp-header.mjs")),
      shaFile(join(PROJECT_DIR, "scripts", "build", "html.mjs")),
      shaFile(join(PROJECT_DIR, "src", "machine-db", "machine-db.js")),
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

  function mTypeBadge(type) {
    const map = {
      ハイミドル: ["highmid", "ハイミドル"],
      ミドル: ["mid", "ミドル"],
      ライトミドル: ["lightmid", "ライトミドル"],
      "ライト(甘デジ)": ["ama", "甘デジ"],
    };
    const [cls, lbl] = map[type] || ["other", type || "不明"];
    return `<span class="type-badge type-${cls}">${lbl}</span>`;
  }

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
    });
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
    const banner = bannerPath(m);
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
*{margin:0;padding:0;box-sizing:border-box}
body{font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;background:#0a0b10;color:#e0e0e8;min-height:100vh;line-height:1.7}
.wrap{max-width:820px;margin:0 auto;padding:1rem 1rem 2rem}
.bc{font-size:.78rem;color:#6b6f80;margin-bottom:1.2rem}.bc a{color:#7c7ff2;text-decoration:none}.bc a:hover{text-decoration:underline}
.hdr{margin-bottom:1.4rem}.hdr h1{font-size:1.45rem;font-weight:800;color:#f0f0f8;line-height:1.4;margin-bottom:.5rem}
.meta{display:flex;gap:.7rem;align-items:center;flex-wrap:wrap}
.type-badge{display:inline-block;padding:.18rem .6rem;border-radius:5px;font-size:.74rem;font-weight:700}
.type-highmid{background:rgba(239,68,68,.12);color:#f87171;border:1px solid rgba(239,68,68,.2)}
.type-mid{background:rgba(234,179,8,.12);color:#facc15;border:1px solid rgba(234,179,8,.2)}
.type-lightmid{background:rgba(34,197,94,.12);color:#4ade80;border:1px solid rgba(34,197,94,.2)}
.type-ama{background:rgba(96,165,250,.12);color:#93c5fd;border:1px solid rgba(96,165,250,.2)}
.type-other{background:rgba(148,163,184,.12);color:#94a3b8;border:1px solid rgba(148,163,184,.2)}
.maker{font-size:.8rem;color:#8b8fa0}.rel{font-size:.78rem;color:#6b6f80}
.hero{background:linear-gradient(135deg,rgba(30,32,48,.95),rgba(20,22,36,.95));border:1px solid rgba(99,102,241,.25);border-radius:16px;padding:1.5rem;margin-bottom:1.5rem}
.hero-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:1.2rem}
.hero-item{text-align:center}.hero-lbl{font-size:.72rem;font-weight:700;color:#8b8fa0;text-transform:uppercase;letter-spacing:.07em;margin-bottom:.3rem}
.hero-val{font-family:'SF Mono',Consolas,monospace;font-size:1.75rem;font-weight:800}.hero-unit{font-size:.8rem;color:#6b6f80;font-weight:400}
.clr-easy{color:#22c55e}.clr-normal{color:#eab308}.clr-hard{color:#ef4444}.clr-prob{color:#a78bfa}.clr-chain{color:#c084fc}.clr-entry{color:#facc15}
.notice{background:rgba(234,179,8,.08);border:1px solid rgba(234,179,8,.25);border-radius:10px;padding:.85rem 1rem;margin-bottom:1.5rem;font-size:.85rem;color:#fbbf24;line-height:1.6}
.notice a{color:#fde68a;text-decoration:underline}
.cta-primary{display:block;text-align:center;padding:1rem 2rem;background:linear-gradient(135deg,#6366f1,#7c3aed);color:#fff;font-size:1rem;font-weight:700;border-radius:12px;text-decoration:none;transition:transform .2s,box-shadow .2s;box-shadow:0 4px 20px rgba(99,102,241,.3);margin-bottom:.4rem}
.cta-primary:hover{transform:translateY(-2px);box-shadow:0 6px 30px rgba(99,102,241,.45)}
.cta-sub{text-align:center;font-size:.78rem;color:#6b6f80;margin-bottom:1.8rem}
.cta-secondary{display:block;text-align:center;padding:.8rem 1.5rem;background:rgba(99,102,241,.1);border:1px solid rgba(99,102,241,.25);color:#a78bfa;font-size:.9rem;font-weight:700;border-radius:10px;text-decoration:none;margin-bottom:1.8rem;transition:all .2s}
.cta-secondary:hover{background:rgba(99,102,241,.2);border-color:#7c7ff2}
.sec{margin-bottom:1.8rem}.sec h2{font-size:1.08rem;font-weight:700;color:#e0e0e8;margin-bottom:.7rem;padding-bottom:.4rem;border-bottom:1px solid rgba(99,102,241,.15)}
.t-card{background:rgba(18,19,26,.9);border:1px solid rgba(99,102,241,.12);border-radius:12px;overflow:hidden}
.spec{width:100%;border-collapse:collapse}
.spec th{text-align:left;padding:.65rem .8rem;font-size:.82rem;font-weight:600;color:#8b8fa0;background:rgba(30,32,48,.6);border-bottom:1px solid rgba(255,255,255,.05);width:40%;white-space:nowrap}
.spec td{padding:.65rem .8rem;font-size:.9rem;color:#e0e0e8;border-bottom:1px solid rgba(255,255,255,.04);font-family:'SF Mono',Consolas,monospace}
.accent{color:#a78bfa;font-weight:600}.dim{color:#3a3d4e}.na{color:#4a4d5e;font-style:italic}
.hero-val .na{color:#a5a9b8;font-size:1.1rem;font-style:normal;font-family:inherit}
.link-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:.8rem}
.link-card{display:block;padding:.8rem 1rem;background:rgba(30,32,48,.6);border:1px solid rgba(99,102,241,.12);border-radius:10px;color:#a78bfa;text-decoration:none;font-size:.85rem;font-weight:600;transition:all .2s}
.link-card:hover{background:rgba(99,102,241,.1);border-color:rgba(99,102,241,.3)}
.ft{padding:2rem 0;border-top:1px solid rgba(255,255,255,.05);text-align:center;font-size:.75rem;color:#3a3d4e;margin-top:2rem}.ft a{color:#7c7ff2;text-decoration:none}
@media(max-width:600px){.hero-val{font-size:1.35rem}.hdr h1{font-size:1.15rem}.hero-grid{grid-template-columns:repeat(2,1fr)}}
${MACHINE_HIT_CSS}${zoneOf(m.hitSpec) ? `\n${ZONE_CSS}` : ""}
</style>
</head>
<body>
${gpHeaderBlock()}
<div class="wrap">
<nav class="bc"><a href="/">トップ</a> &gt; <a href="/machine-db/">機種データベース</a> &gt; ${escapeHtml(m.name)}</nav>
${bannerHtml(m, banner)}
<header class="hdr">
<h1>${escapeHtml(title)}</h1>
<div class="meta">${mTypeBadge(m.type)}${m.maker ? ` <span class="maker">${escapeHtml(m.maker)}</span>` : ""}${m.releaseDate ? ` <span class="rel">導入日: ${m.releaseDate}</span>` : ""}</div>
</header>
${incomplete ? `<div class="notice">⚠️ この機種はボーダー・出玉データが未取得のため、一部情報が表示できません。${m.sourceUrl ? `<br>詳細スペックは <a href="${m.sourceUrl}" target="_blank" rel="noopener">データ元サイト</a> でご確認ください。` : ""}</div>` : ""}
${hitSection}
<section class="hero"><div class="hero-grid">
${!incomplete ? `<div class="hero-item"><div class="hero-lbl">等価ボーダー</div><div class="hero-val ${bdrClass(border)}">${border}<span class="hero-unit"> 回転</span></div><div class="hero-sub">4円パチンコ・250玉あたり</div></div>` : ""}
<div class="hero-item"><div class="hero-lbl">トータル確率</div><div class="hero-val clr-prob">1/<span>${prob}</span></div></div>
${!incomplete ? `<div class="hero-item"><div class="hero-lbl">平均連荘（目安）</div><div class="hero-val clr-chain">${underReview ? reviewing : `${chainText}<span class="hero-unit"> 連</span>`}</div></div>` : ""}
${entry > 0 && !hitSection ? `<div class="hero-item"><div class="hero-lbl">RUSH突入率</div><div class="hero-val clr-entry">${underReview ? reviewing : `${entry}<span class="hero-unit"> %</span>`}</div></div>` : ""}
</div></section>
${
  !incomplete
    ? `<a href="/tools/ev-calculator/" class="cta-primary">📊 この機種の正確な期待値を計算する</a>
<p class="cta-sub">店舗の換金率・実出玉に合わせた正確な期待値を算出できます</p>`
    : ""
}
${specialSectionHtml(m)}
${zoneSectionHtml(m)}
${pvSectionHtml(m)}
<section class="sec"><h2>📋 基本スペック</h2><div class="t-card"><table class="spec">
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
    ? `<section class="sec"><h2>⏱ 遊タイム</h2><div class="t-card"><table class="spec">
<tr><th>遊タイム</th><td>${fmtYt(m)}</td></tr>
${m.yutimeTrigger > 0 ? `<tr><th>発動回転数</th><td>${m.yutimeTrigger} 回転</td></tr><tr><th>時短回転数</th><td>${m.yutimeSpins || 0} 回転</td></tr>${m.holdOver > 0 ? `<tr><th>残保留</th><td>${m.holdOver} 個</td></tr>` : ""}` : ""}
</table></div></section>
<a href="/tools/ev-calculator/" class="cta-secondary">🔧 EV計算ツールで ${escapeHtml(m.name)} を分析する →</a>`
    : ""
}
<section class="sec"><h2>🔗 関連ツール</h2><div class="link-grid">
<a href="/machine-db/?q=${encodeURIComponent(m.name)}" class="link-card">🔍 機種DBで ${escapeHtml(m.name)} を検索</a>
<a href="/machine-db/" class="link-card">📖 機種データベース一覧</a>
<a href="/tools/ev-calculator/" class="link-card">📊 期待値計算ツール</a>
<a href="/tools/" class="link-card">🛠 ツール一覧</a>
<a href="/guide/" class="link-card">📚 パチンコ初心者ガイド</a>
</div></section>
<footer class="ft"><p>&copy; ${new Date().getFullYear()} <a href="/">Gravity Portal</a></p></footer>
</div>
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
  machines.forEach((m, i) => {
    const slug = slugs[i];
    slugMap.set(slug, m.name);
    m.slug = slug; // 機種データにスラッグを直接追加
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
