#!/usr/bin/env node
/**
 * 機種ページのバナー（1200×630・OG 画像と兼用）を作る。
 *
 * 使い方:
 *   node scripts/generate-machine-banners.mjs                  # 変わった機種だけ作る
 *   node scripts/generate-machine-banners.mjs --only 175652    # 収集元の番号で 1 機種だけ（確認用）
 *   node scripts/generate-machine-banners.mjs --force          # 全部作り直す
 *
 * - 対象は 2024 年以降に導入の機種と、それより古いがよく見られる機種（assets/machine-art/index.json の extra）
 * - 絵を付けるのは有名シリーズだけ（同 series。[機種名の正規表現, 絵の名前] を上から見て最初に合ったもの）。
 *   ほかの機種と、絵のファイルがまだ無いシリーズは、模様だけにする
 * - 出力は src/images/machine-banner/<収集元の番号>.webp。値や絵が変わった機種だけ作り直す（manifest.json に控える）
 * - 機種 DB の一覧のカードで使う、絵だけの小さい画像も src/images/machine-art/<絵の名前>.webp に作る
 * - メーカーの画像・既存キャラに似せた絵は使わない。背景の絵はオリジナルだけを assets/machine-art に置く
 * - 日本語フォントのある PC で動かしてコミットする（GitHub Actions のビルドではフォントが無く作れない）
 */
import { createHash } from "crypto";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from "fs";
import { dirname, join } from "path";
import { fileURLToPath } from "url";
import sharp from "sharp";
import {
  TYPE_COLORS,
  denomText,
  entryRate,
  machineId,
  probabilityOf,
  refineDenom,
  rushRows,
  splitKind,
} from "./build/machine-hit.mjs";
import { assertCjkFont } from "./lib/og-image.mjs";

const PROJECT_DIR = join(dirname(fileURLToPath(import.meta.url)), "..");
const OUT_DIR = join(PROJECT_DIR, "src", "images", "machine-banner");
const ART_DIR = join(PROJECT_DIR, "assets", "machine-art");
const CARD_ART_DIR = join(PROJECT_DIR, "src", "images", "machine-art");
const MANIFEST = join(ART_DIR, "banner-manifest.json");
const SINCE = "2024-01-01";
// 見た目を変えたら上げる（全部作り直される）
const DESIGN_VERSION = 1;
const WORKERS = 4;

const W = 1200;
const H = 630;
const FONT =
  "Noto Sans CJK JP, Noto Sans JP, Hiragino Sans, Meiryo, Yu Gothic, sans-serif";

const esc = (s) =>
  String(s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

/** 文字の幅（全角 = 1）。大文字の英字は半角でも広い */
const charWidth = (ch) => {
  if (ch.charCodeAt(0) > 0xff) return 1;
  if (/[MWmw]/.test(ch)) return 0.95;
  if (/[A-Z@&%]/.test(ch)) return 0.7;
  return ch === " " ? 0.28 : 0.6;
};
const widthOf = (s) => Array.from(s).reduce((w, ch) => w + charWidth(ch), 0);

/** 文字の種類（題名を折る所を探すため） */
const scriptOf = (ch) => {
  if (/[ァ-ヶー・]/.test(ch)) return "カタカナ";
  if (/[ぁ-ん]/.test(ch)) return "ひらがな";
  if (/[一-龠々]/.test(ch)) return "漢字";
  return /[A-Za-z0-9.]/.test(ch) ? "英数" : "記号";
};

/**
 * 題名を 1〜2 行に分け、幅に収まるいちばん大きい文字の大きさを決める。
 * 区切り（空白・～・-）があればそこで、無ければ幅の半分で折る
 */
export function layoutTitle(title, maxWidth, maxSize) {
  const sizeFor = (text, limit) =>
    Math.min(limit, Math.floor(maxWidth / Math.max(1, widthOf(text))));
  const single = sizeFor(title, maxSize);
  if (single >= maxSize * 0.72)
    return [{ text: title, size: single, main: true }];

  const total = widthOf(title);
  // 長い方の行が全体の何割になるか（0.5 がちょうど半分）
  const balance = (i) => {
    const left = widthOf(title.slice(0, i)) / total;
    return Math.max(left, 1 - left);
  };
  const nearest = (list) =>
    list.sort((a, b) => balance(a) - balance(b))[0] ?? null;
  // 行の頭に来てはいけない文字（、！など）、行の終わりに来てはいけない文字（開きかっこ）では折らない
  const inner = (i) =>
    i > 1 &&
    i < title.length - 1 &&
    !/[､、｡。!！?？)）」｣・ー]/.test(title[i]) &&
    !/[(（「｢✕×]/.test(title[i - 1]);
  const byMark = nearest(
    [...title.matchAll(/[\s～〜]+|(?<=[^\s])\s?-/g)]
      .map((m) => m.index)
      .filter(inner),
  );
  // 区切りで折ると片方だけ長くなるときは、文字の幅の半分で折る（英単語の途中では折らない）
  const byWidth = nearest(
    Array.from({ length: title.length }, (_, i) => i).filter(
      (i) => inner(i) && !/[A-Za-z0-9.]{2}/.test(title.slice(i - 1, i + 1)),
    ),
  );
  // 次に、決まった冠の後と、文字の種類が変わる所（機動戦士｜ガンダム）。送りがなの前（始｜める）では折らない
  const brand =
    title.match(/^(フィーバー|デジハネ|ハネモノ|ぱちんこ)/)?.[0].length ?? 0;
  const byScript = nearest(
    Array.from({ length: title.length }, (_, i) => i).filter((i) => {
      if (!inner(i)) return false;
      if (i === brand) return true;
      const [before, after] = [scriptOf(title[i - 1]), scriptOf(title[i])];
      return before !== after && !(before === "漢字" && after === "ひらがな");
    }),
  );
  const limit = Math.floor(maxSize * 0.72);
  // 区切りで折っても、長い方の行がいちばん大きい文字のまま入るか
  const fitsAtMark =
    byMark !== null &&
    (balance(byMark) <= 0.66 || balance(byMark) * total * limit <= maxWidth);
  const byWord =
    byScript !== null && balance(byScript) <= 0.78 ? byScript : byWidth;
  const at = fitsAtMark
    ? byMark
    : (byWord ?? byMark ?? Math.ceil(title.length / 2));
  // 折り目の「～」「-」は落とす。対になる閉じ側（「-アリシゼーション- 夜空」の後ろの -）も空白にする
  const opener = title.slice(at).match(/^\s*([～〜-])/)?.[1];
  const tail = title.slice(at).replace(/^[\s～〜-]+/, "");
  const lines = [title.slice(0, at), opener ? tail.replace(opener, " ") : tail]
    .map((s) => s.replace(/^[\s～〜-]+|[\s～〜-]+$/g, ""))
    .map((s) => s.replace(/\s+/g, " "));
  const size = Math.min(sizeFor(lines[0], limit), sizeFor(lines[1], limit));
  return lines.map((text, i) => ({ text, size, main: i === 0 }));
}

/** 下の 2 枠に出す数字。突入率が決まっていない機種は、確率と等価ボーダーを出す */
function statsOf(m) {
  const spec = m.hitSpec;
  const denom = denomText;
  const rate = (n) => `${Number(n).toFixed(2)}%`;
  const total = spec?.total || refineDenom(m.baseProbability || 0);
  const stats = [];
  if (total > 0) {
    const { value, rows } = probabilityOf(spec) ?? { value: total, rows: [] };
    stats.push({
      label: "大当り確率",
      value: denom(value),
      rows: rows.map(([k, v]) => [k, denom(v)]),
    });
  }
  const entry = entryRate(spec);
  if (spec?.status !== "review" && spec?.rushText)
    stats.push({
      label: "RUSH への入り方",
      value: spec.rushText.value,
      rows: [],
    });
  else if (entry !== null)
    stats.push({
      label: "RUSH突入率",
      value: rate(entry),
      // 枠に入るのは 2 行まで
      rows: rushRows(spec)
        .slice(0, 2)
        .map(([k, v]) => [k, rate(v)]),
    });
  else if (m.borderEquiv > 0)
    stats.push({
      label: "等価ボーダー",
      value: `${m.borderEquiv.toFixed(2)}`,
      rows: [["4円パチンコ", "250玉あたり"]],
    });
  return stats;
}

/** 背景の模様（絵の無い機種）。盤面を思わせる輪と釘 */
function patternSvg(ac) {
  let pins = "";
  for (let r = 0; r < 6; r++)
    for (let c = 0; c < 8; c++)
      pins += `<circle cx="${760 + c * 62 + (r % 2) * 31}" cy="${40 + r * 54}" r="4" fill="${ac}" opacity="0.26"/>`;
  return `${pins}<circle cx="1050" cy="180" r="150" fill="none" stroke="${ac}" stroke-width="10" opacity="0.32"/><circle cx="1050" cy="180" r="112" fill="none" stroke="${ac}" stroke-width="3" opacity="0.45"/>`;
}

function bannerSvg(m, hasArt) {
  const { bg1, bg2, ac } = TYPE_COLORS[m.type] ?? TYPE_COLORS["その他"];
  const { kind, title } = splitKind(m.name);
  const lines = layoutTitle(title, W - 128, 124);
  const stats = statsOf(m);
  const boxTop = stats.some((s) => s.rows.length > 1) ? 362 : 400;
  const boxHeight = 584 - boxTop;
  const boxWidth = stats.length > 1 ? 526 : 1072;

  const boxes = stats
    .map(({ label, value, rows }, i) => {
      const right = boxWidth - 24;
      // 文の枠は小さめに。100.00% は「RUSH突入率」の文字に近づきすぎるので少し小さくする
      const size = !/^[\d/.%]+$/.test(value)
        ? 58
        : value === "100.00%"
          ? 66
          : 74;
      const sub = rows
        .map(
          ([k, v], j) =>
            `<text x="24" y="${158 + j * 44}" font-size="30" font-weight="700" fill="${ac}">${esc(k)}</text><text x="${right}" y="${158 + j * 44}" font-size="35" font-weight="800" fill="#fff" text-anchor="end">${esc(v)}</text>`,
        )
        .join("");
      return `<g transform="translate(${64 + i * 546} ${boxTop})"><rect width="${boxWidth}" height="${boxHeight}" rx="18" fill="#000" fill-opacity="0.6" stroke="${ac}" stroke-opacity="0.45" stroke-width="2"/><text x="24" y="40" font-size="28" font-weight="700" fill="${ac}">${esc(label)}</text><text x="${right}" y="104" font-size="${size}" font-weight="900" fill="#fff" text-anchor="end">${esc(value)}</text>${rows.length > 0 ? `<line x1="24" y1="120" x2="${right}" y2="120" stroke="${ac}" stroke-opacity="0.35" stroke-width="2"/>` : ""}${sub}</g>`;
    })
    .join("");

  // 札（規格・タイプ・メーカー・導入月）
  let x = 64;
  const tags = [];
  if (kind) {
    const w = 34 + widthOf(kind) * 36;
    tags.push(
      `<rect x="${x}" y="44" width="${w}" height="52" rx="11" fill="${ac}"/><text x="${x + w / 2}" y="82" font-size="36" font-weight="900" fill="${bg1}" text-anchor="middle">${esc(kind)}</text>`,
    );
    x += w + 14;
  }
  const typeLabel = m.type === "ライト(甘デジ)" ? "甘デジ" : m.type;
  if (typeLabel) {
    const w = 38 + widthOf(typeLabel) * 30;
    tags.push(
      `<rect x="${x}" y="44" width="${w}" height="52" rx="11" fill="#000" fill-opacity="0.55" stroke="${ac}" stroke-width="2"/><text x="${x + w / 2}" y="80" font-size="30" font-weight="700" fill="${ac}" text-anchor="middle">${esc(typeLabel)}</text>`,
    );
    x += w + 18;
  }
  const month = (m.releaseDate || "").match(/^(\d{4})-(\d{2})/);
  const info = [m.maker, month && `${month[1]}年${Number(month[2])}月`]
    .filter(Boolean)
    .join("　");
  tags.push(
    `<text x="${x}" y="80" font-size="28" font-weight="700" fill="#e2e8f0" filter="url(#sh)">${esc(info)}</text>`,
  );

  // 題名は、札と枠の間の真ん中に置く
  const blockHeight = lines.reduce((sum, l) => sum + l.size * 1.16, 0);
  let y = 96 + (boxTop - 96 - blockHeight) / 2;
  const names = lines
    .map((l) => {
      y += l.size * 1.16;
      return `<text x="64" y="${Math.round(y - l.size * 0.22)}" font-size="${l.size}" font-weight="900" fill="${l.main ? "url(#tx)" : "#fff"}" filter="url(#sh)">${esc(l.text)}</text>`;
    })
    .join("");

  const background = hasArt
    ? `<rect width="${W}" height="${H}" fill="url(#shade)"/><rect width="${W}" height="${H}" fill="url(#foot)"/>`
    : `<rect width="${W}" height="${H}" fill="url(#bg)"/>${patternSvg(ac)}`;
  return `<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" xmlns="http://www.w3.org/2000/svg" font-family="${FONT}">
<defs>
<linearGradient id="bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${bg1}"/><stop offset="1" stop-color="${bg2}"/></linearGradient>
<linearGradient id="shade" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="${bg1}" stop-opacity="0.86"/><stop offset="0.55" stop-color="${bg1}" stop-opacity="0.4"/><stop offset="1" stop-color="${bg1}" stop-opacity="0.05"/></linearGradient>
<linearGradient id="foot" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#000" stop-opacity="0.35"/><stop offset="0.25" stop-color="#000" stop-opacity="0"/><stop offset="0.6" stop-color="#000" stop-opacity="0.1"/><stop offset="1" stop-color="#000" stop-opacity="0.6"/></linearGradient>
<linearGradient id="tx" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff"/><stop offset="1" stop-color="${ac}"/></linearGradient>
<filter id="sh" x="-10%" y="-20%" width="120%" height="150%"><feDropShadow dx="0" dy="4" stdDeviation="6" flood-color="#000" flood-opacity="0.9"/></filter>
</defs>
${background}
${tags.join("")}
${names}
${boxes}
<text x="${W - 64}" y="614" font-size="18" font-weight="700" fill="#cbd5e1" fill-opacity="0.8" text-anchor="end" letter-spacing="3">GRAVITY PORTAL</text>
</svg>`;
}

/** 機種 DB の一覧のカードに敷く、絵だけの小さい画像を作る（元の絵が新しいものだけ） */
async function exportCardArt() {
  mkdirSync(CARD_ART_DIR, { recursive: true });
  for (const f of readdirSync(ART_DIR).filter((f) => f.endsWith(".webp"))) {
    const out = join(CARD_ART_DIR, f);
    const source = join(ART_DIR, f);
    if (existsSync(out) && statSync(out).mtimeMs >= statSync(source).mtimeMs)
      continue;
    writeFileSync(
      out,
      await sharp(source).resize(720, 378).webp({ quality: 72 }).toBuffer(),
    );
  }
}

async function main() {
  const args = process.argv.slice(2);
  const force = args.includes("--force");
  const only =
    args.indexOf("--only") >= 0 ? args[args.indexOf("--only") + 1] : null;
  if (!(await assertCjkFont({ font: { family: FONT } }))) {
    console.error("❌ 日本語フォントが無いので作れない");
    process.exit(1);
  }

  const { machines } = JSON.parse(
    readFileSync(join(PROJECT_DIR, "src", "data", "machines.json"), "utf-8"),
  );
  const readJson = (path) =>
    existsSync(path) ? JSON.parse(readFileSync(path, "utf-8")) : {};
  const { series = [], extra = [] } = readJson(join(ART_DIR, "index.json"));
  const seriesList = series.map(([pattern, art]) => [new RegExp(pattern), art]);
  const extraIds = new Set(extra);
  /** その機種に使う絵のパス。シリーズに入らない・絵がまだ無いときは null */
  const artPathOf = (m) => {
    const art = seriesList.find(([re]) => re.test(m.name))?.[1];
    const path = art ? join(ART_DIR, `${art}.webp`) : null;
    return path && existsSync(path) ? path : null;
  };
  const manifest = readJson(MANIFEST);
  mkdirSync(OUT_DIR, { recursive: true });
  mkdirSync(ART_DIR, { recursive: true });

  const saveManifest = () => {
    const sorted = Object.fromEntries(
      Object.entries(manifest).sort(([a], [b]) => Number(a) - Number(b)),
    );
    writeFileSync(MANIFEST, `${JSON.stringify(sorted, null, 1)}\n`);
  };

  const startedAt = Date.now();
  const live = new Set();
  const queue = [];
  for (const m of machines) {
    const id = machineId(m);
    if (!id || !(m.prob > 0)) continue;
    if (!extraIds.has(id) && (m.releaseDate || "") < SINCE) continue;
    live.add(id);
    if (!only || id === only) queue.push({ m, id });
  }

  let made = 0;
  const renderOne = async ({ m, id }) => {
    const artPath = artPathOf(m);
    const svg = bannerSvg(m, Boolean(artPath));
    const hash = createHash("sha256")
      .update(`${DESIGN_VERSION}\n${svg}\n`)
      .update(artPath ? readFileSync(artPath) : "")
      .digest("hex")
      .slice(0, 16);
    const out = join(OUT_DIR, `${id}.webp`);
    if (!force && manifest[id] === hash && existsSync(out)) return;

    const image = artPath
      ? sharp(artPath)
          .resize(W, H, { fit: "cover" })
          .composite([{ input: Buffer.from(svg), top: 0, left: 0 }])
      : sharp(Buffer.from(svg));
    writeFileSync(
      out,
      await image
        .webp({ quality: artPath ? 80 : 74, smartSubsample: true })
        .toBuffer(),
    );
    manifest[id] = hash;
    // 途中で止めても、できた分は次に作り直さない
    if (++made % 25 === 0) saveManifest();
  };
  // CPU を使い切らないよう、1 枚 1 スレッドで 4 枚ずつ
  sharp.concurrency(1);
  await exportCardArt();
  let next = 0;
  await Promise.all(
    Array.from({ length: WORKERS }, async () => {
      while (next < queue.length) await renderOne(queue[next++]);
    }),
  );

  // 対象から外れた機種の画像を片付ける
  let removed = 0;
  if (!only)
    for (const f of readdirSync(OUT_DIR)) {
      const id = f.replace(/\.webp$/, "");
      if (live.has(id)) continue;
      unlinkSync(join(OUT_DIR, f));
      delete manifest[id];
      removed++;
    }
  saveManifest();
  console.log(
    `🖼️  機種バナー: 対象 ${live.size}・作成 ${made}・削除 ${removed}（${((Date.now() - startedAt) / 1000).toFixed(1)} 秒）`,
  );
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await main();
