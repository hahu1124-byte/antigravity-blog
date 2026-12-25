import {
  readFileSync,
  writeFileSync,
  mkdirSync,
  existsSync,
  readdirSync,
} from "fs";
import { join, dirname, resolve } from "path";
import { fileURLToPath } from "url";
import dotenv from "dotenv";
import {
  initBuildCache,
  sha,
  shaFile,
  syncDirIncremental,
  writeIfChanged,
} from "./cache.mjs";
import { serializeBlogData, sortBlogPosts } from "../lib/blog-data.mjs";
import { insertPageColors, PAGE_COLORS_PLACEHOLDER } from "./gp-header.mjs";

dotenv.config();

export const PROJECT_DIR = dirname(
  dirname(dirname(fileURLToPath(import.meta.url))),
);

// 日付文字列（YYYYMMDD）— 機種ページの更新日フォールバックや stats.json 用
export const BUILD_DATE_STAMP = new Date()
  .toISOString()
  .split("T")[0]
  .replace(/-/g, "");

function computeAssetStamp() {
  const parts = [];
  const cssSrc = join(PROJECT_DIR, "src", "styles.css");
  if (existsSync(cssSrc)) {
    const manifest = readFileSync(cssSrc, "utf-8");
    parts.push(sha(manifest));
    for (const m of manifest.matchAll(/@import\s+url\(["']([^"']+)["']\);/g)) {
      parts.push(shaFile(resolve(dirname(cssSrc), m[1])));
    }
  }
  parts.push(shaFile(join(PROJECT_DIR, "src", "scripts", "hero-bg.js")));
  parts.push(shaFile(join(PROJECT_DIR, "src", "machine-db", "machine-db.css")));
  parts.push(shaFile(join(PROJECT_DIR, "src", "machine-db", "machine-db.js")));
  // machine-db.js に埋め込む部品と絵の対応表。変えたのに番号が同じだと、古い版が最長 4 時間残る
  parts.push(
    shaFile(join(PROJECT_DIR, "scripts", "build", "machine-hit.mjs")),
    shaFile(join(PROJECT_DIR, "assets", "machine-art", "index.json")),
  );
  return sha(parts.join(":")).slice(0, 8);
}

// キャッシュバスター用スタンプ（アセット内容が変わった時のみ変化し、日付跨ぎで全HTMLを無効化しない）
export const BUILD_STAMP = computeAssetStamp();

import { parseFrontmatter } from "../lib/frontmatter.mjs";

// ソースパス
const BLOG_DATA_PATH = join(PROJECT_DIR, "src", "blog-data.json");
const ARTICLES_DIR = join(PROJECT_DIR, "src", "articles");
export const OUTPUT_DIR = resolve(
  PROJECT_DIR,
  process.env.BLOG_BUILD_OUTPUT_DIR || "dist",
);
initBuildCache(OUTPUT_DIR);

// 前回ビルドの統計情報（差分表示用）
export const BUILD_STATS_PATH = join(OUTPUT_DIR, ".build-stats.json");
function loadBuildStats() {
  if (existsSync(BUILD_STATS_PATH)) {
    try {
      return JSON.parse(readFileSync(BUILD_STATS_PATH, "utf-8"));
    } catch {
      return {};
    }
  }
  return {};
}
export const prevStats = loadBuildStats();
export const curStats = {};

// src/articles/**/*.html から全記事を自動スキャン
function scanArticles() {
  const articlePosts = [];
  if (!existsSync(ARTICLES_DIR)) return articlePosts;

  const yearMonths = readdirSync(ARTICLES_DIR, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => d.name);

  for (const ym of yearMonths) {
    const ymDir = join(ARTICLES_DIR, ym);
    const files = readdirSync(ymDir).filter((f) => f.endsWith(".html"));

    for (const file of files) {
      const slug = `${ym}/${file.replace(/\.html$/, "")}`;
      const filePath = join(ymDir, file);
      const rawHtml = readFileSync(filePath, "utf-8");
      const { metadata, content } = parseFrontmatter(rawHtml);

      articlePosts.push({
        slug,
        title: metadata.title || slug,
        date: metadata.date || ym.replace(/^(\d{4})(\d{2})$/, "$1-$2-01"),
        excerpt: metadata.excerpt || "",
        tags: metadata.tags || [],
        ...(metadata.ogImage ? { ogImage: metadata.ogImage } : {}),
        ...(metadata.gear ? { gear: metadata.gear } : {}),
        ...(metadata.dateModified
          ? { dateModified: metadata.dateModified }
          : {}),
        ...(metadata.related !== undefined
          ? {
              related:
                metadata.related !== "false" && metadata.related !== false,
            }
          : {}),
        content,
      });
    }
  }

  // 日付降順（最新順）、同日ならslug降順でソート
  return sortBlogPosts(articlePosts);
}

export const posts = scanArticles();

const contentCount = posts.filter((p) => p.content).length;
curStats.articleCount = contentCount;
if (prevStats.articleCount !== contentCount) {
  const diff =
    prevStats.articleCount != null
      ? ` (${contentCount > prevStats.articleCount ? "+" : ""}${contentCount - prevStats.articleCount})`
      : "";
  console.log(`📝 記事 ${contentCount}件${diff}`);
}

// 出力ディレクトリ作成
mkdirSync(OUTPUT_DIR, { recursive: true });
mkdirSync(join(OUTPUT_DIR, "blog"), { recursive: true });

// .nojekyll — GitHub PagesのJekyll処理を無効化
writeIfChanged(join(OUTPUT_DIR, ".nojekyll"), "");

// blog-data.json（メタデータのみ版）をdistに出力（Vercel側からfetch用）およびsrcに同期
export const metaOnly = posts.map(
  ({ slug, title, date, excerpt, tags, ogImage, dateModified }) => ({
    slug,
    title,
    date,
    excerpt,
    tags,
    ...(ogImage ? { ogImage } : {}),
    ...(dateModified ? { dateModified } : {}),
  }),
);
const metaJson = serializeBlogData(metaOnly);
export const META_FINGERPRINT = sha(metaJson);
export const POSTS_FINGERPRINT = sha(JSON.stringify(posts));
writeIfChanged(join(OUTPUT_DIR, "blog-data.json"), metaJson);
if (
  !existsSync(BLOG_DATA_PATH) ||
  readFileSync(BLOG_DATA_PATH, "utf-8") !== metaJson
) {
  writeFileSync(BLOG_DATA_PATH, metaJson, "utf-8");
}

// 画像をコピー（差分のみ）
const imgSrc = join(PROJECT_DIR, "src", "images");
const imgDst = join(OUTPUT_DIR, "blog", "images");
if (existsSync(imgSrc)) {
  mkdirSync(imgDst, { recursive: true });
  syncDirIncremental(imgSrc, imgDst);
}

// CSSパーシャルを記載順に結合し、公開物は従来どおり1ファイルにする
const cssSrc = join(PROJECT_DIR, "src", "styles.css");
const cssDst = join(OUTPUT_DIR, "blog", "styles.css");
if (existsSync(cssSrc)) {
  const cssManifest = readFileSync(cssSrc, "utf-8");
  const cssImports = [
    ...cssManifest.matchAll(/@import\s+url\(["']([^"']+)["']\);/g),
  ].map((match) => match[1]);

  if (cssImports.length === 0) {
    writeIfChanged(cssDst, cssManifest);
  } else {
    const bundledCss = cssImports
      .map((relativePath) =>
        readFileSync(resolve(dirname(cssSrc), relativePath), "utf-8"),
      )
      .join("");
    writeIfChanged(cssDst, bundledCss);
  }
}

// 部品の CSS は、記事の CSS を読まないページ（GAME・LAB の入口、静的ページ）のために 1 つでも出す
writeIfChanged(
  join(OUTPUT_DIR, "blog", "site-parts.css"),
  readFileSync(join(PROJECT_DIR, "src", "styles", "site-parts.css"), "utf-8"),
);

// 静的ツールをコピー（convergence, simulator, machine-db等）
const staticTools = [
  "convergence",
  "simulator",
  "machine-db",
  "data",
  "idle-game",
  "quiz",
  "general-quiz",
  "game",
  "lab",
  "bgm-maker",
  "static-pages",
  "pachinko-sim",
  "slot-hyena",
  "password-generator",
  "image-tools",
  "pdf-tools",
  "qr-tools",
];
const missingTools = [];
for (const tool of staticTools) {
  const toolSrc = join(PROJECT_DIR, "src", tool);
  const toolDst = join(OUTPUT_DIR, tool);
  if (existsSync(toolSrc)) {
    mkdirSync(toolDst, { recursive: true });
    // machine-db の 3 つのファイルは直後/machine-pages.mjs で置換後に出力する
    const skipRelSet = new Set(
      tool === "machine-db"
        ? ["index.html", "machine-db.js", "machine-db.css"].map(
            (name) => `machine-db/${name}`,
          )
        : [],
    );
    // 色の目印（gp-page:colors）がある道具は、そのまま写さず、サイトの色を入れて出力する
    const toolHtmlSrc = join(toolSrc, "index.html");
    if (existsSync(toolHtmlSrc)) {
      const html = readFileSync(toolHtmlSrc, "utf-8");
      if (html.includes(PAGE_COLORS_PLACEHOLDER)) {
        skipRelSet.add(`${tool}/index.html`);
        writeIfChanged(join(toolDst, "index.html"), insertPageColors(html));
      }
    }
    syncDirIncremental(toolSrc, toolDst, { skipRelSet });
  } else {
    missingTools.push(tool);
  }
}
const toolCount = staticTools.length - missingTools.length;
curStats.toolCount = toolCount;
if (prevStats.toolCount !== toolCount) {
  const diff =
    prevStats.toolCount != null
      ? ` (${toolCount > prevStats.toolCount ? "+" : ""}${toolCount - prevStats.toolCount})`
      : "";
  console.log(`🔧 静的ツール ${toolCount}件${diff}`);
}
if (missingTools.length)
  console.warn(`⚠️  見つからずスキップ: ${missingTools.join(", ")}`);

// machine-db/index.html の CSS/JS バージョン番号をBUILD_STAMPで更新
{
  const machineDbHtmlSrc = join(PROJECT_DIR, "src", "machine-db", "index.html");
  const machineDbHtmlDst = join(OUTPUT_DIR, "machine-db", "index.html");
  if (existsSync(machineDbHtmlSrc)) {
    let html = readFileSync(machineDbHtmlSrc, "utf-8");
    html = html.replace(/(\?v=)\d+/g, `$1${BUILD_STAMP}`);
    writeIfChanged(machineDbHtmlDst, html);
  }
}

// machine-db.js の Supabase 設定は machine-pages.mjs 側で allSlugs と一括埋め込みする
// （未設定ならここで早期エラー終了）
if (existsSync(join(PROJECT_DIR, "src", "machine-db", "machine-db.js"))) {
  if (!process.env.SUPABASE_URL || !process.env.SUPABASE_ANON_KEY) {
    console.error("❌ .env に SUPABASE_URL / SUPABASE_ANON_KEY が未設定です");
    process.exit(1);
  }
}

// スクリプトをコピー（差分のみ）
const scriptsSrc = join(PROJECT_DIR, "src", "scripts");
const scriptsDst = join(OUTPUT_DIR, "blog", "scripts");
if (existsSync(scriptsSrc)) {
  mkdirSync(scriptsDst, { recursive: true });
  syncDirIncremental(scriptsSrc, scriptsDst);
}
