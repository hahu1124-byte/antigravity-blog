#!/usr/bin/env node
/**
 * blog-data.json → 静的HTML生成スクリプト
 * GitHub Pages用のブログサイトを生成する
 */
import { existsSync, writeFileSync } from "fs";
import { acquireBuildLock } from "./scripts/build/lock.mjs";

const buildStartMs = Date.now();
const buildLock = await acquireBuildLock();

try {
  // 評価順序を保ってロック取得後にビルドコンテキストを読み込む
  const { IS_FULL_BUILD, saveBuildCache } = await import(
    "./scripts/build/cache.mjs"
  );
  const { BUILD_STATS_PATH, OUTPUT_DIR, curStats, prevStats } = await import(
    "./scripts/build/context.mjs"
  );
  const [
    {
      buildArticlePages,
      buildIndexPage,
      buildRssFeed,
      buildTagPages,
      prepareThumbnails,
    },
    { buildMachinePages },
    { buildNovelsPages, buildSettingsPages },
    { buildBlogNovelPages },
    { minifyAssets },
    { checkInternalLinks },
    { checkDuplicateArticles },
    { enhanceStaticShellPages },
  ] = await Promise.all([
    import("./scripts/build/blog-pages.mjs"),
    import("./scripts/build/machine-pages.mjs"),
    import("./scripts/build/novels-pages.mjs"),
    import("./scripts/build/blog-novels.mjs"),
    import("./scripts/build/minify.mjs"),
    import("./scripts/build/check-links.mjs"),
    import("./scripts/build/check-duplicates.mjs"),
    import("./scripts/build/static-shell.mjs"),
  ]);

  // ブログ・カテゴリ・記事・RSS・機種ページ
  await prepareThumbnails();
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
  console.log(
    `✅ ビルド完了！ [${modeLabel} ${elapsedSec}s] ${outputLabel} に出力されました`,
  );
} finally {
  buildLock.release();
}
