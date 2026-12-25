import { existsSync, readFileSync, readdirSync } from "fs";
import { extname, join } from "path";
import {
  IS_FULL_BUILD,
  getSectionHash,
  hasMutationsUnderPrefixes,
  preserveRawHashesWithPrefix,
  setSectionHash,
  sha,
  shaFile,
  writeIfChanged,
} from "./cache.mjs";
import { BUILD_STAMP, OUTPUT_DIR, PROJECT_DIR } from "./context.mjs";
import {
  getUpdatesDataHash,
  gpHeaderBlock,
  insertIcons,
} from "./gp-header.mjs";

// src の GAME・LAB・static-pages の静的ページは、共通ヘッダーの位置にこの 1 行だけを書く。
// ビルドがここへ正本のヘッダー（gp-header.mjs）を入れ、背景の部品も足す。
export const HEADER_PLACEHOLDER = "<!-- gp-shell:header -->";
// 昔の複製（ヘッダー＋style＋script）が残るページも受け付ける（新しく書かない）
const LEGACY_HEADER_OPEN = '<header class="gp-blog-header">';
const CANONICAL_HEADER_MARKER = "data-gp-canonical-header";
const HERO_SCRIPT_PATH = "/blog/scripts/hero-bg.js";
/** 見出し・カードなどの部品（src/styles/site-parts.css）。入口と静的ページが <head> で読む */
const PARTS_CSS_PATH = "/blog/site-parts.css";
/** 枠を入れるページを探すフォルダ（dist の中） */
const SHELL_ROOTS = ["game", "lab", "static-pages"];

function listHtmlFiles(directory) {
  if (!existsSync(directory)) return [];
  const files = [];
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) files.push(...listHtmlFiles(path));
    else if (extname(entry.name).toLowerCase() === ".html") files.push(path);
  }
  return files;
}

function skipWhitespace(html, start) {
  let cursor = start;
  while (/\s/.test(html[cursor] || "")) cursor += 1;
  return cursor;
}

function consumeLegacyCompanion(html, start, tagName, requiredText) {
  const cursor = skipWhitespace(html, start);
  if (!html.startsWith(`<${tagName}`, cursor)) return start;
  const close = `</${tagName}>`;
  const end = html.indexOf(close, cursor);
  if (end === -1) return start;
  const blockEnd = end + close.length;
  const block = html.slice(cursor, blockEnd);
  return block.includes(requiredText) ? blockEnd : start;
}

/** 昔のヘッダー複製の範囲 [start, end) を返す（無ければ null） */
export function findLegacyHeaderRange(html) {
  const start = html.indexOf(LEGACY_HEADER_OPEN);
  if (start === -1) return null;
  const headerEnd = html.indexOf("</header>", start);
  if (headerEnd === -1) {
    throw new Error("共通ヘッダーの終了タグが見つかりません");
  }
  let end = headerEnd + "</header>".length;
  end = consumeLegacyCompanion(html, end, "style", ".gp-bh-inner");
  end = consumeLegacyCompanion(html, end, "script", "gpBhThemeToggle");
  return { start, end };
}

/** 絵の目印を線の絵に替え、部品の CSS に版の番号を付ける（番号が無いと、直しても古い CSS が残る） */
function insertParts(html) {
  return insertIcons(html).replaceAll(
    `href="${PARTS_CSS_PATH}"`,
    `href="${PARTS_CSS_PATH}?v=${BUILD_STAMP}"`,
  );
}

/** 目印か昔の複製を正本のヘッダーに置き換える */
function insertCanonicalHeader(html) {
  const at = html.indexOf(HEADER_PLACEHOLDER);
  if (at !== -1) {
    return (
      html.slice(0, at) +
      gpHeaderBlock() +
      html.slice(at + HEADER_PLACEHOLDER.length)
    );
  }
  const range = findLegacyHeaderRange(html);
  if (!range) return html;
  return html.slice(0, range.start) + gpHeaderBlock() + html.slice(range.end);
}

function ensureBackground(html) {
  let output = html;
  if (!output.includes('id="gp-hero-bg"')) {
    let headerStart = output.indexOf("<!-- gp-canonical-header:start -->");
    if (headerStart === -1) {
      // minify で目印のコメントが消えた出力でも、正本ヘッダーの直前に入れる
      const marker = output.indexOf(CANONICAL_HEADER_MARKER);
      if (marker !== -1) headerStart = output.lastIndexOf("<header", marker);
    }
    if (headerStart === -1) throw new Error("背景の注入先が見つかりません");
    output =
      output.slice(0, headerStart) +
      '<div id="gp-hero-bg"></div>\n' +
      output.slice(headerStart);
  }
  if (!output.includes(HERO_SCRIPT_PATH)) {
    const headEnd = output.indexOf("</head>");
    if (headEnd === -1)
      throw new Error("背景スクリプトの注入先が見つかりません");
    output =
      output.slice(0, headEnd) +
      `  <script defer src="${HERO_SCRIPT_PATH}?v=${BUILD_STAMP}"></script>\n` +
      output.slice(headEnd);
  }
  return output;
}

function countMatches(text, search) {
  return text.split(search).length - 1;
}

function verifyEnhancedHtml(html, path) {
  const errors = [];
  if (countMatches(html, CANONICAL_HEADER_MARKER) !== 1) {
    errors.push("正本ヘッダーが1件ではありません");
  }
  if (countMatches(html, 'id="gpMenuPanel"') !== 1) {
    errors.push("共通のメニューが重複または欠落しています");
  }
  if (countMatches(html, 'id="gp-hero-bg"') !== 1) {
    errors.push("背景コンテナが重複または欠落しています");
  }
  if (countMatches(html, HERO_SCRIPT_PATH) !== 1) {
    errors.push("背景スクリプトが重複または欠落しています");
  }
  if (html.includes("gpBhThemeToggle")) {
    errors.push("2026-12 より前のヘッダーが残っています");
  }
  if (html.includes("<!-- gp-icon:")) {
    errors.push("絵の目印（gp-icon）が未置換です");
  }
  if (html.includes(LEGACY_HEADER_OPEN) || html.includes(HEADER_PLACEHOLDER)) {
    errors.push("共通ヘッダーの目印・旧ヘッダーが未置換です");
  }
  if (errors.length) throw new Error(`${path}: ${errors.join(" / ")}`);
}

/**
 * dist の GAME・LAB・静的ページ（問い合わせ・更新履歴など）へ正本の共通ヘッダーと背景を入れる。
 * 対象は「目印」「昔の複製」「正本入り（前回までに処理済み）」のどれかを持つページだけ。
 * ヘッダーがないゲーム画面は意図的な全画面表示として対象外にする。
 * 置き換えたページも含め、対象の全ページを verifyEnhancedHtml で点検する
 * （旧ヘッダー・目印の残りもここで見るので、別に読み直さない）。
 */
export function enhanceStaticShellPages() {
  const shellFingerprint = sha(
    [
      BUILD_STAMP,
      shaFile(join(PROJECT_DIR, "scripts", "build", "static-shell.mjs")),
      shaFile(join(PROJECT_DIR, "scripts", "build", "gp-header.mjs")),
      getUpdatesDataHash(),
    ].join(":"),
  );
  if (
    !IS_FULL_BUILD &&
    getSectionHash("static-shell") === shellFingerprint &&
    !hasMutationsUnderPrefixes(SHELL_ROOTS.map((root) => `${root}/`)) &&
    existsSync(join(OUTPUT_DIR, "game", "index.html"))
  ) {
    for (const root of SHELL_ROOTS) preserveRawHashesWithPrefix(`${root}/`);
    setSectionHash("static-shell", shellFingerprint);
    console.log("🧭 共通シェル: キャッシュ済スキップ");
    return;
  }

  const htmlFiles = SHELL_ROOTS.flatMap((root) =>
    listHtmlFiles(join(OUTPUT_DIR, root)),
  );
  let eligibleCount = 0;
  let replacedCount = 0;
  let skippedCount = 0;

  for (const path of htmlFiles) {
    const source = readFileSync(path, "utf-8");
    const hasPlaceholder = source.includes(HEADER_PLACEHOLDER);
    const hasLegacy = source.includes(LEGACY_HEADER_OPEN);
    if (
      !hasPlaceholder &&
      !hasLegacy &&
      !source.includes(CANONICAL_HEADER_MARKER)
    ) {
      continue;
    }
    eligibleCount += 1;

    const needsHeader = hasPlaceholder || hasLegacy;
    if (
      !needsHeader &&
      source.includes('id="gp-hero-bg"') &&
      source.includes(HERO_SCRIPT_PATH)
    ) {
      verifyEnhancedHtml(source, path);
      skippedCount += 1;
      continue;
    }

    const output = ensureBackground(
      needsHeader ? insertParts(insertCanonicalHeader(source)) : source,
    );
    verifyEnhancedHtml(output, path);
    writeIfChanged(path, output);
    if (needsHeader) replacedCount += 1;
  }

  setSectionHash("static-shell", shellFingerprint);
  const cacheNote =
    skippedCount > 0 ? ` / 未変更スキップ ${skippedCount}件` : "";
  console.log(
    `🧭 共通シェル ${eligibleCount}ページ（ヘッダー差し込み ${replacedCount}件${cacheNote}）`,
  );
}
