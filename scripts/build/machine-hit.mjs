// 機種ページの「大当り確率・突入率の内訳」「特殊な状態」「公式 PV」「バナー」を描く部品。
// machine-pages.mjs から使う純粋関数だけ（ファイルの有無の確認は呼び出し側から渡す）。
// 値（m.hitSpec）は GP の scripts/lib/machine-collector/hit-spec.mjs が作り、sync-blog-machines.mjs が運んでくる。
//   status: confirmed（公式資料と照合済み）/ calculated（計算値）/ review（確かめている途中 → 突入率は「確認中」）
// html.mjs は import しない（context.mjs が動いて記事の一覧まで作り直すため。バナー作成からも使う）
export const escapeHtml = (s) =>
  String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");

const round2 = (n) => Math.round(n * 100) / 100;

/** 分母を「range ÷ 整数」で表し、第 1 位まで同じになる値を第 2 位まで返す。無ければ null */
function divideRange(range, denom) {
  const near = Math.round(range / denom);
  // 99.9 は 65536 ÷ 656 = 99.902。末尾の 0 を省いて書いた値なので、99.90 のままが正しい
  if (Math.abs(range / near - denom) < 0.005) return denom;
  const values = [near, near + 1, near - 1]
    .filter((hits) => hits > 0)
    .map((hits) => range / hits);
  const tenths = Math.round(denom * 10);
  const cut = values.find((v) => Math.floor(v * 10 + 1e-6) === tenths);
  if (cut) {
    // 98.997 を 99.00 にすると第 1 位が変わるので、そのときは切り捨てて 98.99 にする
    const rounded = round2(cut);
    return Math.floor(rounded * 10 + 1e-6) === tenths
      ? rounded
      : Math.floor(cut * 100) / 100;
  }
  if (Number.isInteger(denom)) return null;
  const near10 = values.find((v) => Math.round(v * 10) === tenths);
  return near10 ? round2(near10) : null;
}

/**
 * 小数第 1 位までしか無い分母を、抽選の乱数（65536、合う割り方が無ければ 131072）から計算し直す。
 * 内訳（hitSpec）の値は GP で計算し直してあるので使わない。内訳の無い機種の確率にだけ使う。
 * GP の scripts/lib/machine-collector/hit-spec.mjs の refineDenom と同じ（直すときは両方直す）
 */
export function refineDenom(denom) {
  if (!(denom >= 30) || Math.round(denom * 100) % 10 !== 0) return denom;
  return divideRange(65536, denom) ?? divideRange(131072, denom) ?? denom;
}

export const denomText = (n) => `1/${Number(n).toFixed(2)}`;
export const rateText = (n) => `${Number(n).toFixed(2)}%`;

/** 突破型の時短の分を、公表の突入率に足していない機種か（例: 必殺仕事人Ⅵ 必殺ループ） */
const isDirectOnly = (spec) =>
  spec.jitan?.kind === "突破" && spec.entryBasis === "direct";

/**
 * 見出しに出す突入率（%）。確変機は確変に直行する率、突破型は時短の突破を足した率。未確定なら null。
 * GP の scripts/lib/machine-collector/hit-spec.mjs の entryRateOf と同じ（直すときは両方直す）
 */
export function entryRate(spec) {
  if (!spec?.rush || spec.status === "review") return null;
  return spec.jitan?.kind === "突破" && !isDirectOnly(spec)
    ? spec.jitan.total
    : spec.rush.total;
}

/** 収集元の URL の番号（バナーの画像名に使う） */
export function machineId(m) {
  return (m.sourceUrl || "").match(/\/spec\/(\d+)/)?.[1] ?? null;
}

const row = (label, value) =>
  `<div class="hit-row"><span>${label}</span><b>${value}</b></div>`;

/**
 * 見出しに出す大当り確率と、その内訳。
 * 見出しは公表値に合わせる。ふつうはチャージ込み、チャージを除いた値を公表している機種
 * （spec.published === "zugara"。例: 花の慶次 雲のかなたに）は図柄揃いの方を出す
 */
export function probabilityOf(spec) {
  if (!spec?.total) return null;
  // 当たりなしで RUSH に入る抽選を足して公表している機種（例: 必殺仕事人Ⅵ 必殺ループ）
  if (spec.status !== "review" && spec.rush?.sudden && spec.suddenRush)
    return {
      value: spec.zugara,
      rows: [
        ["図柄揃い", spec.total],
        ["当たりなしで RUSH", spec.suddenRush],
      ],
    };
  if (spec.status === "review" || !spec.charge || !spec.zugara)
    return { value: spec.total, rows: [] };
  return spec.published === "zugara"
    ? {
        value: spec.zugara,
        rows: [
          ["チャージ", spec.charge],
          ["チャージ込み", spec.total],
        ],
      }
    : {
        value: spec.total,
        rows: [
          ["図柄揃い", spec.zugara],
          ["チャージ", spec.charge],
        ],
      };
}

/** 突入率の内訳（ラベルと %）。0% の行と、見出しと同じ値だけになる内訳は出さない */
export function rushRows(spec) {
  const { rush, jitan, charge } = spec;
  if (jitan?.kind === "引き戻し")
    return [
      ["引き戻し込み", jitan.total],
      ["時短で引き戻す率", jitan.rate],
    ];
  const rows = [
    [charge || rush.sudden ? "図柄揃いから" : "RUSH に直行", rush.zugara],
    ["チャージから", rush.charge],
    ["当たりなしの突入", rush.sudden ?? 0],
    // 公表の率に入っていない分は、内訳ではなく、足した率として添える
    isDirectOnly(spec)
      ? ["時短の突破も足すと", jitan.total]
      : ["時短を突破", jitan?.gain ?? 0],
  ].filter(([, v]) => v > 0);
  if (isDirectOnly(spec)) return rows.filter(([, v]) => v !== rush.total);
  return rows.length > 1 ? rows : [];
}

// バナーと機種 DB のカードの色。機種ページのタイプの札と同じ系統
export const TYPE_COLORS = {
  ハイミドル: { bg1: "#1a0508", bg2: "#7f1d1d", ac: "#fca5a5" },
  ミドル: { bg1: "#1c1003", bg2: "#854d0e", ac: "#fde047" },
  ライトミドル: { bg1: "#03170d", bg2: "#166534", ac: "#86efac" },
  "ライト(甘デジ)": { bg1: "#06122b", bg2: "#1d4ed8", ac: "#93c5fd" },
  その他: { bg1: "#0f1020", bg2: "#4338ca", ac: "#c4b5fd" },
};

/** 先頭の規格（e・P・PA・デカスタ など）と題名に分ける */
export function splitKind(name) {
  const m = name.match(/^(デカスタ|激デジ)?\s*(eA|e|PA|PH|P)\s*(?=[^a-z])/);
  if (!m) return { kind: "", title: name.trim() };
  return {
    kind: `${m[1] ?? ""}${m[2]}`,
    title: name.slice(m[0].length).trim(),
  };
}

/**
 * 機種 DB の一覧（src/machine-db/machine-db.js）でも使う部品を、ブラウザに渡す形にしたもの。
 * machine-pages.mjs がビルドのときに埋め込む（同じ計算を 2 か所に書かないため）
 */
export const CLIENT_HELPERS = [
  `const round2 = ${round2};`,
  divideRange,
  refineDenom,
  `const denomText = ${denomText};`,
  `const rateText = ${rateText};`,
  `const isDirectOnly = ${isDirectOnly};`,
  entryRate,
  probabilityOf,
  rushRows,
  `const TYPE_COLORS = ${JSON.stringify(TYPE_COLORS)};`,
  splitKind,
].join("\n");

function probabilityCard(spec) {
  const { value, rows } = probabilityOf(spec);
  const lines = rows.map(([label, v]) => row(label, denomText(v)));
  if (spec.suddenRush && !spec.rush?.sudden)
    lines.push(row("当たりなしで RUSH", denomText(spec.suddenRush)));
  return `<div class="hit-card"><div class="hit-lbl">大当り確率</div><div class="hit-val">${denomText(value)}</div>${lines.join("")}</div>`;
}

function rushCard(spec) {
  // 突入率で表せない機種（CZ 経由など）は、公式の説明を短い文で出す
  if (spec.status !== "review" && spec.rushText)
    return `<div class="hit-card"><div class="hit-lbl">RUSH への入り方</div><div class="hit-val hit-text">${escapeHtml(spec.rushText.value)}</div><p class="hit-note">${escapeHtml(spec.rushText.note)}</p></div>`;
  const rate = entryRate(spec);
  if (rate === null)
    return `<div class="hit-card"><div class="hit-lbl">RUSH突入率</div><div class="hit-val hit-wait">確認中</div><p class="hit-note">内訳を確かめています</p></div>`;
  const rows = rushRows(spec);
  const isSum = rows.length > 1 && spec.jitan?.kind !== "引き戻し";
  return `<div class="hit-card"><div class="hit-lbl">RUSH突入率${isSum ? "（計）" : ""}</div><div class="hit-val hit-rush">${rateText(rate)}</div>${rows.map(([label, v]) => row(label, rateText(v))).join("")}</div>`;
}

const STATUS_TEXT = {
  confirmed: "公式資料と照合済み",
  calculated: "振り分けからの計算値",
  review: "突入率は確認中",
};

/** 大当り確率と突入率の 2 枠。内訳のデータが無い機種は空文字 */
export function hitSectionHtml(m) {
  const spec = m.hitSpec;
  if (!spec?.total) return "";
  const links = [];
  if (spec.official?.url)
    links.push(
      `<a href="${escapeHtml(spec.official.url)}" target="_blank" rel="noopener">メーカー公式</a>`,
    );
  for (const ref of [
    ...(spec.refs ?? []),
    ...(m.sourceUrl
      ? [{ name: "パチンコスペック解析", url: m.sourceUrl }]
      : []),
  ])
    links.push(
      `<a href="${escapeHtml(ref.url)}" target="_blank" rel="noopener">${escapeHtml(ref.name)}</a>`,
    );
  const notes = [
    spec.settings?.length > 1
      ? `設定付きの機種。上の数字は${spec.settings[0].setting}`
      : "",
    spec.note,
  ].filter(Boolean);
  return `<section class="hit"><div class="hit-grid">${probabilityCard(spec)}${rushCard(spec)}</div>
<p class="hit-src"><span class="hit-badge hit-${spec.status}">${STATUS_TEXT[spec.status]}</span>${notes.map((note) => ` ${escapeHtml(note)}。`).join("")}${links.length > 0 ? ` 出典: ${links.join("・")}` : ""}</p></section>`;
}

/**
 * 特殊な状態で当たったときの内訳の表。出玉は、入賞に使った玉を引いた実出玉を主に出す（期待値は実出玉で考えるため）。
 * 例: 2R は 15 賞球 × 10C × 2R の払出 300 個から、入賞した 20 玉を引いて 280 玉
 */
function hitsTable(hits) {
  const balls = (n) => Math.round(n).toLocaleString("ja-JP");
  const average = hits.reduce((acc, h) => acc + (h.net * h.share) / 100, 0);
  const rush = hits.reduce((acc, h) => acc + h.rush, 0);
  const rows = hits
    .map(
      (h) =>
        `<tr><td>${balls(h.net)}玉<small>払出${balls(h.payout)}個${h.rounds <= 3 ? `・${h.rounds}R` : ""}</small></td><td>${rateText(h.share)}</td><td>${rateText(h.rush)}</td></tr>`,
    )
    .join("");
  return `<table class="sp-hits"><tr><th>実出玉</th><th>割合</th><th>うちRUSH</th></tr>${rows}<tr class="sp-sum"><td>平均 ${balls(average)}玉</td><td></td><td>計 ${rateText(rush)}</td></tr></table>`;
}

/** 特殊な状態（通常と違う確率で回せる区間など）と、設定ごとの大当り確率 */
export function specialSectionHtml(m) {
  const spec = m.hitSpec;
  const parts = [];
  const specials = spec?.specials ?? [];
  if (specials.length > 0) {
    const rows = specials
      .map((s) => {
        const cells = [
          s.denom > 1 ? `実質 ${denomText(s.denom)}` : "",
          s.spins ? `${s.spins}回転` : "",
        ].filter(Boolean);
        const detail = [s.when, s.effect].filter(Boolean).map(escapeHtml);
        // 数字が無くても、条件や中身の説明があれば「確認中」とは書かない
        const head =
          cells.join("・") ||
          (detail.length > 0 ? "" : '<span class="na">確認中</span>');
        // 内訳（出玉ごとの割合）は、公式と照合できた機種だけに出す
        const extra = [
          detail.length > 0 ? detail.join("。") : "",
          s.denom > 1 && s.spins
            ? `${s.spins}回転のうちに当たる率 <b>${rateText((1 - (1 - 1 / s.denom) ** s.spins) * 100)}</b>`
            : "",
        ].filter(Boolean);
        const hits =
          spec.status === "confirmed" && s.hits ? hitsTable(s.hits) : "";
        return `<tr><th>${escapeHtml(s.name)}</th><td>${head}${extra.map((text) => `<div class="sp-when">${text}</div>`).join("")}${hits}</td></tr>`;
      })
      .join("\n");
    parts.push(
      `<section class="sec"><h2>⚡ 特殊な状態</h2><div class="t-card"><table class="spec spec-wrap">\n${rows}\n</table></div></section>`,
    );
  }
  if (spec?.settings?.length > 1) {
    const rows = spec.settings
      .map(
        (s) =>
          `<tr><th>${escapeHtml(s.setting)}</th><td>${denomText(s.total)}</td></tr>`,
      )
      .join("\n");
    parts.push(
      `<section class="sec"><h2>🎚 設定ごとの大当り確率</h2><div class="t-card"><table class="spec">\n${rows}\n</table></div></section>`,
    );
  }
  return parts.join("\n");
}

/** メーカー公式 YouTube の PV。動画は YouTube のプレーヤーでそのまま流す */
export function pvSectionHtml(m) {
  const pv = m.hitSpec?.pv;
  if (!pv?.id || !/^[\w-]{11}$/.test(pv.id)) return "";
  return `<section class="sec"><h2>🎬 公式PV</h2><div class="pv"><iframe src="https://www.youtube-nocookie.com/embed/${pv.id}" title="${escapeHtml(pv.title || `${m.name} 公式PV`)}" loading="lazy" allow="encrypted-media; picture-in-picture; fullscreen" referrerpolicy="strict-origin-when-cross-origin" allowfullscreen></iframe></div></section>`;
}

/** 上部のバナー。画像は GP の番号で置いてある（src/images/machine-banner/<番号>.webp） */
export function bannerHtml(m, url) {
  if (!url) return "";
  return `<img class="banner" src="${url}" width="1200" height="630" alt="${escapeHtml(m.name)}" fetchpriority="high">`;
}

export const MACHINE_HIT_CSS = `.banner{display:block;width:100%;height:auto;border-radius:16px;margin-bottom:1.2rem}
.hit{margin-bottom:1.5rem}.hit-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:.8rem}
.hit-card{background:linear-gradient(135deg,rgba(30,32,48,.95),rgba(20,22,36,.95));border:1px solid rgba(99,102,241,.25);border-radius:14px;padding:1rem 1.1rem}
.hit-lbl{font-size:.8rem;font-weight:700;color:#a5a9b8}.hit-val{font-family:'SF Mono',Consolas,monospace;font-size:1.9rem;font-weight:800;line-height:1.3;color:#c4b5fd;margin-bottom:.35rem;white-space:nowrap}
.hit-rush{color:#facc15}.hit-wait{color:#a5a9b8;font-family:inherit;font-size:1.4rem}.hit-text{color:#facc15;font-family:inherit;font-size:1.4rem}
.hit-row{display:flex;justify-content:space-between;gap:.6rem;padding:.3rem 0;border-top:1px solid rgba(255,255,255,.07);font-size:.85rem;color:#a5a9b8}.hit-row b{font-family:'SF Mono',Consolas,monospace;color:#f0f0f8;white-space:nowrap}
.hit-note{font-size:.8rem;color:#8b8fa0}.hit-src{margin-top:.6rem;font-size:.78rem;color:#8b8fa0;line-height:1.8}.hit-src a{color:#a5a7ff}
.hit-badge{display:inline-block;padding:.05rem .55rem;border-radius:999px;font-weight:700;border:1px solid currentColor}.hit-confirmed{color:#4ade80}.hit-calculated{color:#93c5fd}.hit-review{color:#facc15}
.hero-sub{font-size:.7rem;color:#8b8fa0}.spec-wrap th{white-space:normal}.sp-when{font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;font-size:.8rem;color:#a5a9b8;line-height:1.6;margin-top:.2rem}.sp-when b{color:#f0f0f8}
.sp-hits{width:100%;margin-top:.5rem;border-collapse:collapse;font-size:.8rem}.spec .sp-hits th,.spec .sp-hits td{width:auto;padding:.3rem .2rem;font-size:.8rem;background:none;text-align:right;border-bottom:1px solid rgba(255,255,255,.06)}.spec .sp-hits th:first-child,.spec .sp-hits td:first-child{text-align:left}.sp-hits small{display:block;font-size:.68rem;color:#8b8fa0}.spec .sp-hits .sp-sum td{color:#facc15;border-bottom:0}
.pv{position:relative;aspect-ratio:16/9;border-radius:12px;overflow:hidden;background:#000}.pv iframe{position:absolute;inset:0;width:100%;height:100%;border:0}
@media(max-width:480px){.hit-grid{gap:.55rem}.hit-card{padding:.75rem .7rem}.hit-val{font-size:1.32rem}.hit-row{font-size:.76rem;flex-wrap:wrap;gap:0 .5rem}}`;
