#!/usr/bin/env node
/**
 * blog-data.json → 静的HTML生成スクリプト
 * GitHub Pages用のブログサイトを生成する
 */
import { existsSync, writeFileSync } from "fs";
import { IS_FULL_BUILD, saveBuildCache } from "./scripts/build/cache.mjs";
import {
  BUILD_STATS_PATH,
  OUTPUT_DIR,
  curStats,
  prevStats,
} from "./scripts/build/context.mjs";
import {
  buildArticlePages,
  buildIndexPage,
  buildRssFeed,
  buildTagPages,
} from "./scripts/build/blog-pages.mjs";
import { buildMachinePages } from "./scripts/build/machine-pages.mjs";
import {
  buildNovelsPages,
  buildSettingsPages,
} from "./scripts/build/novels-pages.mjs";
import { buildBlogNovelPages } from "./scripts/build/blog-novels.mjs";
import { minifyAssets } from "./scripts/build/minify.mjs";
import { checkInternalLinks } from "./scripts/build/check-links.mjs";
import { checkDuplicateArticles } from "./scripts/build/check-duplicates.mjs";
import { enhanceStaticShellPages } from "./scripts/build/static-shell.mjs";

const buildStartMs = Date.now();

// ブログ・カテゴリ・記事・RSS・機種ページ
buildIndexPage();
buildTagPages();
buildArticlePages();
buildRssFeed();
buildMachinePages();

// LAB小説・設定ページ
await buildNovelsPages();
await buildSettingsPages();

// 小説本文ページ（/blog/novels/）
await buildBlogNovelPages();

// 静的GAME/LABもビルド時に共通ヘッダー・背景へ統一
enhanceStaticShellPages();

// ビルド後処理
const distInventory = await minifyAssets();
checkInternalLinks(distInventory);
checkDuplicateArticles();

// 今回のビルド統計と差分キャッシュを保存（変化時のみ書込）
if (
  IS_FULL_BUILD ||
  !existsSync(BUILD_STATS_PATH) ||
  JSON.stringify(prevStats) !== JSON.stringify(curStats)
) {
  writeFileSync(BUILD_STATS_PATH, JSON.stringify(curStats), "utf-8");
}
saveBuildCache();

const elapsedSec = ((Date.now() - buildStartMs) / 1000).toFixed(1);
const modeLabel = IS_FULL_BUILD ? "フルビルド" : "差分ビルド";
const outputLabel =
  OUTPUT_DIR.endsWith("\\dist") || OUTPUT_DIR.endsWith("/dist")
    ? "dist/"
    : OUTPUT_DIR;
console.log(`✅ ビルド完了！ [${modeLabel} ${elapsedSec}s] ${outputLabel} に出力されました`);
