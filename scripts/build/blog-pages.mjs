import { existsSync } from "fs";
import { join } from "path";
import {
  IS_FULL_BUILD,
  getSectionHash,
  preserveRawHash,
  preserveRawHashesWithPrefix,
  setSectionHash,
  sha,
  shaFile,
  writeIfChanged,
} from "./cache.mjs";
import {
  BUILD_STAMP,
  META_FINGERPRINT,
  OUTPUT_DIR,
  POSTS_FINGERPRINT,
  PROJECT_DIR,
  curStats,
  metaOnly,
  posts,
  prevStats,
} from "./context.mjs";
import { getUpdatesDataHash } from "./gp-header.mjs";
import {
  DEFAULT_OG_IMAGE,
  SITE_URL,
  TODAY_JST,
  collectTags,
  escapeHtml,
  formatDateTime,
  getAdVisibilityScript,
  getAmazonAdsHtml,
  getDateModifiedBadge,
  getDateModifiedText,
  getNinjaAdHtml,
  getNoteBannerHtml,
  htmlHead,
} from "./html.mjs";
import { findRelated, getRelatedPostsHtml } from "../lib/related.mjs";
import { buildThumbnails, thumbRel } from "./thumbs.mjs";

// ==========================================
// 記事一覧ページ生成 (/blog/index.html)
// ==========================================

/** 一覧に出す絵の、images フォルダからの相対パス */
function getThumbnailRel(post) {
  // 1. 本文からヒーロー画像（最初のimg）を抽出
  if (post.content) {
    const heroMatch = post.content.match(
      /src="(?:\/blog\/images\/|\.\.\/images\/|\.\/images\/)([^"]+)"/,
    );
    if (heroMatch) {
      return heroMatch[1].replace(/\.(png|jpe?g)$/i, ".webp");
    }
  }

  // 2. post.ogImage、3. デフォルト画像
  return post.ogImage || "ai_dev_day1.webp";
}

let thumbnails = new Map();

/** 一覧を作る前に呼ぶ。HTML に寸法を書くため、小さい版を先に作る */
export async function prepareThumbnails() {
  const rels = new Set();
  for (const post of posts) {
    rels.add(getThumbnailRel(post));
    if (post.ogImage) rels.add(post.ogImage);
    // GP のトップは og/ の絵を使うので、一覧が本文の絵の記事でも作る
    const ogRel = `og/${post.slug}.webp`;
    if (existsSync(join(PROJECT_DIR, "src", "images", ogRel))) rels.add(ogRel);
  }
  thumbnails = await buildThumbnails(rels);
}

// .article-grid の 1 列の幅（blog-index.css の列数と site-parts.css の左右の余白）
const THUMBNAIL_SIZES = [
  "(min-width: 1240px) 382px",
  "(min-width: 1024px) calc((100vw - 96px) / 3)",
  "(min-width: 769px) calc((100vw - 72px) / 2)",
  "(min-width: 641px) calc((100vw - 64px) / 2)",
  "calc(100vw - 40px)",
].join(", ");

function getThumbnailAttrs(post, activeTag) {
  const prefix = activeTag ? "../../images/" : "./images/";
  const rel = getThumbnailRel(post);
  const src = `src="${prefix}${rel}"`;
  const info = thumbnails.get(rel);
  if (!info) return src;

  const size = ` width="${info.width}" height="${info.height}"`;
  if (info.widths.length === 0) return src + size;

  // srcset は空白とカンマが区切りなので、住所の中のものは符号化する
  const url = (path) =>
    `${prefix}${path}`.replace(/ /g, "%20").replace(/,/g, "%2C");
  const srcset = [
    ...info.widths.map((w) => `${url(thumbRel(rel, w))} ${w}w`),
    `${url(rel)} ${info.width}w`,
  ].join(", ");
  return `${src} srcset="${srcset}" sizes="${THUMBNAIL_SIZES}"${size}`;
}

/** 本文の絵は画面に近づいてから読む。skipFirst は開いてすぐ見える 1 枚目を残すため */
function addLazyLoading(content, skipFirst) {
  let count = 0;
  return content.replace(
    /<!--[\s\S]*?-->|<script\b[\s\S]*?<\/script>|<img\b(?:"[^"]*"|'[^']*'|[^>"'])*>/gi,
    (tag) => {
      if (!/^<img/i.test(tag)) return tag;
      if (count++ === 0 && skipFirst) return tag;
      if (/\sloading\s*=/i.test(tag)) return tag;
      const decoding = /\sdecoding\s*=/i.test(tag) ? "" : ' decoding="async"';
      return `<img loading="lazy"${decoding}${tag.slice("<img".length)}`;
    },
  );
}

export function buildArticleListHtml(
  postList,
  title,
  description,
  cssRelPath,
  baseUrl,
  ogType,
  breadcrumbHtml,
  activeTag,
  precomputedTagEntries = null,
) {
  const tagEntries = precomputedTagEntries || collectTags(posts); // 全記事からタグ収集（全体カウント表示用）

  const cards = postList
    .map(
      (post, i) => `
        <a href="${activeTag ? `../../${post.slug}/` : `${post.slug}/`}" class="article-card" data-tags="${post.tags.map((t) => escapeHtml(t)).join(",")}" data-index="${i}">
            <div class="card-header">
                <time class="date">${formatDateTime(post.date)}</time>
                ${getDateModifiedBadge(post)}
                <div class="tags">
                    ${post.tags
                      .slice(0, 1)
                      .map(
                        (tag) => `<span class="tag">${escapeHtml(tag)}</span>`,
                      )
                      .join("")}
                </div>
            </div>
            <h2 class="card-title">${escapeHtml(post.title)}</h2>
            <div class="card-thumbnail">
                <img ${getThumbnailAttrs(post, activeTag)} alt="${escapeHtml(post.title)}" loading="lazy">
            </div>
            <p class="card-excerpt">${escapeHtml(post.excerpt)}</p>
        </a>`,
    )
    .join("\n");

  const tagLinks = tagEntries
    .map(([tag, count]) => {
      const isActive = tag === activeTag;
      const href = activeTag
        ? `../${encodeURIComponent(tag)}/`
        : `tag/${encodeURIComponent(tag)}/`;
      return `<a href="${href}" class="tag${isActive ? " tag-active" : ""}">${escapeHtml(tag)} (${count})</a>`;
    })
    .join("\n            ");

  const allHref = activeTag ? "../../" : "./";
  const isAll = !activeTag;

  return `${htmlHead(title, description, cssRelPath, {
    url: baseUrl,
    image: DEFAULT_OG_IMAGE,
    type: ogType,
  })}
    <div class="gp-page">
        ${breadcrumbHtml}
        <header class="gp-page-head">
            <a href="https://antigravity-portal.com/" class="gp-back">← トップに戻る</a>
            <h1 class="gp-h1">${escapeHtml(title)}</h1>
            <p class="gp-lead">${escapeHtml(description)}</p>
        </header>

        <div class="tag-filter-shell">
            <div class="tag-filter" id="blogTagFilter">
                <a href="${allHref}" class="tag${isAll ? " tag-active" : ""}">すべて (${posts.length})</a>
                ${tagLinks}
            </div>
            <button type="button" class="tag-filter-toggle" id="blogTagToggle" aria-expanded="false" aria-controls="blogTagFilter" hidden>さらに表示</button>
        </div>

        <section class="article-grid">
            ${cards}
        </section>

        <div class="pagination" id="pagination"></div>
    </div>
    <script>
    (function() {
        var PER_PAGE = 12;
        var STORAGE_KEY = 'blog-page:' + location.pathname;
        var storedPage = parseInt(sessionStorage.getItem(STORAGE_KEY), 10);
        var currentPage = storedPage > 0 ? storedPage : 1;
        var cards = Array.from(document.querySelectorAll('.article-card'));
        var pagination = document.getElementById('pagination');
        var tagFilter = document.getElementById('blogTagFilter');
        var tagToggle = document.getElementById('blogTagToggle');

        function updateTagToggle() {
            if (!tagFilter || !tagToggle || tagFilter.classList.contains('tag-filter-expanded')) return;
            tagToggle.hidden = tagFilter.scrollHeight <= tagFilter.clientHeight + 1;
        }

        if (tagFilter && tagToggle) {
            tagToggle.addEventListener('click', function() {
                var expanded = tagFilter.classList.toggle('tag-filter-expanded');
                tagToggle.setAttribute('aria-expanded', expanded ? 'true' : 'false');
                tagToggle.textContent = expanded ? '閉じる' : 'さらに表示';
            });
            window.addEventListener('resize', updateTagToggle);
            requestAnimationFrame(updateTagToggle);
        }

        function render(scrollTop) {
            var totalPages = Math.ceil(cards.length / PER_PAGE);
            if (totalPages <= 0) totalPages = 1;
            if (currentPage > totalPages) currentPage = totalPages;
            sessionStorage.setItem(STORAGE_KEY, String(currentPage));
            var start = (currentPage - 1) * PER_PAGE;
            var end = start + PER_PAGE;

            cards.forEach(function(c, i) {
                c.style.display = (i >= start && i < end) ? '' : 'none';
            });

            if (scrollTop) window.scrollTo({ top: 0, behavior: 'smooth' });

            if (totalPages <= 1) {
                pagination.innerHTML = '';
                return;
            }

            var opts = '';
            for (var p = 1; p <= totalPages; p++) {
                opts += '<option value="' + p + '"' + (p === currentPage ? ' selected' : '') + '>' + p + ' / ' + totalPages + '</option>';
            }
            pagination.innerHTML =
                '<button class="page-btn page-arrow" id="pg-prev" ' + (currentPage <= 1 ? 'disabled' : '') + '>&#8249;</button>' +
                '<select class="page-select" id="pg-select">' + opts + '</select>' +
                '<button class="page-btn page-arrow" id="pg-next" ' + (currentPage >= totalPages ? 'disabled' : '') + '>&#8250;</button>';

            document.getElementById('pg-prev').addEventListener('click', function() {
                if (currentPage > 1) { currentPage--; render(true); }
            });
            document.getElementById('pg-next').addEventListener('click', function() {
                if (currentPage < totalPages) { currentPage++; render(true); }
            });
            document.getElementById('pg-select').addEventListener('change', function() {
                currentPage = parseInt(this.value);
                render(true);
            });
        }

        render(false);
    })();
    </script>
</body>
</html>`;
}

let cachedBlogListFingerprint = "";
function getBlogListFingerprint() {
  if (!cachedBlogListFingerprint) {
    cachedBlogListFingerprint = sha(
      [
        BUILD_STAMP,
        TODAY_JST,
        POSTS_FINGERPRINT,
        shaFile(join(PROJECT_DIR, "scripts", "build", "blog-pages.mjs")),
        shaFile(join(PROJECT_DIR, "scripts", "build", "html.mjs")),
        shaFile(join(PROJECT_DIR, "scripts", "build", "gp-header.mjs")),
        shaFile(join(PROJECT_DIR, "scripts", "build", "thumbs.mjs")),
        // 絵だけを差し替えても、一覧の寸法を書き直すため
        sha(JSON.stringify([...thumbnails])),
        getUpdatesDataHash(),
      ].join(":"),
    );
  }
  return cachedBlogListFingerprint;
}

export function buildIndexPage() {
  const fp = getBlogListFingerprint();
  const indexPath = join(OUTPUT_DIR, "blog", "index.html");
  if (
    !IS_FULL_BUILD &&
    getSectionHash("blog-index") === fp &&
    existsSync(indexPath)
  ) {
    preserveRawHash("blog/index.html");
    setSectionHash("blog-index", fp);
    return;
  }

  const html = buildArticleListHtml(
    posts,
    "ブログ",
    "日記・レポート・技術記事の一覧",
    "styles.css",
    `${SITE_URL}/blog/`,
    "website",
    "",
    null,
  );
  writeIfChanged(indexPath, html);
  setSectionHash("blog-index", fp);
}

// ==========================================
// 個別記事ページ生成 (/blog/<slug>/index.html)
// ==========================================

export function buildArticlePages() {
  const contentPosts = posts.filter((p) => p.content);
  const articlesFingerprint = sha(
    [
      BUILD_STAMP,
      POSTS_FINGERPRINT,
      shaFile(join(PROJECT_DIR, "scripts", "build", "blog-pages.mjs")),
      shaFile(join(PROJECT_DIR, "scripts", "build", "html.mjs")),
      shaFile(join(PROJECT_DIR, "scripts", "build", "gp-header.mjs")),
      shaFile(join(PROJECT_DIR, "scripts", "lib", "related.mjs")),
      getUpdatesDataHash(),
    ].join(":"),
  );
  if (
    !IS_FULL_BUILD &&
    getSectionHash("articles") === articlesFingerprint &&
    contentPosts.length > 0 &&
    existsSync(join(OUTPUT_DIR, "blog", contentPosts[0].slug, "index.html"))
  ) {
    for (const p of contentPosts) {
      preserveRawHash(`blog/${p.slug}/index.html`);
    }
    setSectionHash("articles", articlesFingerprint);
    console.log(`📝 記事HTML: キャッシュ済スキップ (${contentPosts.length}件)`);
    return;
  }

  let written = 0;
  contentPosts.forEach((post, index) => {
    // 前後の記事（contentありのもの同士でナビゲーション）
    const prev = index > 0 ? contentPosts[index - 1] : null;
    const next =
      index < contentPosts.length - 1 ? contentPosts[index + 1] : null;

    // 相対パスのベースを計算（slugの階層分だけ../を重ねる）
    const depth = post.slug.split("/").length;
    const toRoot = "../".repeat(depth); // blog/ ルートへの相対パス

    // 関連記事（候補プールは全記事、前後ナビに出る2件は除外）
    const excludeSlugs = [prev?.slug, next?.slug].filter(Boolean);
    const related = findRelated(post, posts, { excludeSlugs });

    // 前後記事の相対リンクを計算
    const prevNav = next
      ? `
            <a href="${toRoot}${next.slug}/" class="post-nav-link">
                <span class="post-nav-label">← 前の記事</span>
                <span class="post-nav-title">${escapeHtml(next.title)}</span>
            </a>`
      : "";

    const nextNav = prev
      ? `
            <a href="${toRoot}${prev.slug}/" class="post-nav-link">
                <span class="post-nav-label">次の記事 →</span>
                <span class="post-nav-title">${escapeHtml(prev.title)}</span>
            </a>`
      : "";

    const cssRelPath = toRoot + "styles.css";

    // OGP用: 記事のヒーロー画像をcontentから抽出
    const heroMatch = post.content.match(/src="\/blog\/images\/([^"]+)"/);
    let ogImageFile = heroMatch ? heroMatch[1] : null;
    // .png → .webp に変換（OGP画像もWebP統一）
    if (ogImageFile)
      ogImageFile = ogImageFile
        .replace(/\.png$/i, ".webp")
        .replace(/\.jpe?g$/i, ".webp");
    const ogImage = ogImageFile
      ? `${SITE_URL}/blog/images/${ogImageFile}`
      : post.ogImage
        ? `${SITE_URL}/blog/images/${post.ogImage}`
        : DEFAULT_OG_IMAGE;
    const ogUrl = `${SITE_URL}/blog/${post.slug}/`;
    // 本文にヒーロー画像がない記事は、自動生成OGP画像をタイトル下にフォールバック表示する
    const showOgHero = !heroMatch && !!post.ogImage;

    // 記事content内の絶対画像パスを相対パスに変換
    let content = post.content.replace(
      /src="\/blog\/images\//g,
      `src="${toRoot}images/`,
    );

    // 画像拡張子を .webp に自動変換（PNG/JPG → WebP）
    content = content.replace(
      /(src="[^"]*\/images\/[^"]+)\.(png|jpe?g)"/gi,
      '$1.webp"',
    );

    // タイトル下に OGP 画像を出す記事は、それが最初の絵
    content = addLazyLoading(content, !showOgHero);

    // テーブルをスクロール可能なラッパーで囲む（スマホ対応）
    content = content.replace(/<table/g, '<div class="table-scroll"><table');
    content = content.replace(/<\/table>/g, "</table></div>");

    // 記事中間に忍者AdMax挿入（最初の<hr>の後）
    const hrIndex = content.indexOf("<hr>");
    if (hrIndex !== -1) {
      const insertPos = hrIndex + "<hr>".length;
      content =
        content.slice(0, insertPos) +
        getNinjaAdHtml() +
        content.slice(insertPos);
    }

    const html = `${htmlHead(post.title, post.excerpt, cssRelPath, {
      url: ogUrl,
      image: ogImage,
      type: "article",
    })}
    <div class="article-page">
        <nav class="breadcrumb">
            <a href="https://antigravity-portal.com/">トップ</a>
            <span class="separator">/</span>
            <a href="${toRoot}">ブログ</a>
            <span class="separator">/</span>
            <span class="current">${escapeHtml(post.title)}</span>
        </nav>

        <article class="article">
            <header class="article-header">
                <div class="meta">
                    <time class="date">${formatDateTime(post.date)}</time>
                    ${getDateModifiedText(post)}
                    <div class="tags">
                        ${post.tags.map((tag) => `<a href="${toRoot}tag/${encodeURIComponent(tag)}/" class="tag">${escapeHtml(tag)}</a>`).join("")}
                    </div>
                </div>
                <h1 class="title">${escapeHtml(post.title)}</h1>
            </header>

            ${showOgHero ? `<div class="article-og-hero"><img src="${toRoot}images/${post.ogImage}" alt="${escapeHtml(post.title)}" loading="lazy" width="1200" height="630"></div>` : ""}

            <div class="content">
                ${content}
            </div>

            ${getNoteBannerHtml(post)}
            ${getNinjaAdHtml()}
            ${getAmazonAdsHtml(post)}
        </article>
        ${post.related === false ? "" : getRelatedPostsHtml(related, toRoot)}

        <nav class="post-nav">
            <div class="post-nav-prev">${prevNav}</div>
            <div class="post-nav-next">${nextNav}</div>
        </nav>

        <nav class="back-nav">
            <a href="https://antigravity-portal.com/" class="gp-back">TOPに戻る</a>
            <a href="${toRoot}" class="gp-back">← 記事一覧に戻る</a>
        </nav>
    </div>
    ${getAdVisibilityScript()}
</body>
</html>`;

    // slug にはパス区切りがある (例: 202602/20260210_uber_first_day)
    const articleDir = join(OUTPUT_DIR, "blog", post.slug);
    if (writeIfChanged(join(articleDir, "index.html"), html)) {
      written++;
    }
  });
  setSectionHash("articles", articlesFingerprint);
  if (written < contentPosts.length) {
    console.log(
      `📝 記事HTML差分: ${written}件更新 (未変更 ${contentPosts.length - written}件スキップ)`,
    );
  }
}

// ==========================================
// カテゴリ（タグ別）一覧ページ生成
// ==========================================

export function buildTagPages() {
  const tagEntries = collectTags(posts);
  curStats.tagCount = tagEntries.length;
  if (prevStats.tagCount !== tagEntries.length) {
    const diff =
      prevStats.tagCount != null
        ? ` (${tagEntries.length > prevStats.tagCount ? "+" : ""}${tagEntries.length - prevStats.tagCount})`
        : "";
    console.log(`🏷️  カテゴリ ${tagEntries.length}件${diff}`);
  }

  const fp = getBlogListFingerprint();
  if (
    !IS_FULL_BUILD &&
    getSectionHash("blog-tags") === fp &&
    tagEntries.length > 0 &&
    existsSync(join(OUTPUT_DIR, "blog", "tag", tagEntries[0][0], "index.html"))
  ) {
    preserveRawHashesWithPrefix("blog/tag/");
    setSectionHash("blog-tags", fp);
    return;
  }

  for (const [tag, count] of tagEntries) {
    const tagPosts = posts.filter((p) => p.tags.includes(tag));
    const tagDir = join(OUTPUT_DIR, "blog", "tag", tag);

    const breadcrumbHtml = `
        <nav class="breadcrumb">
            <a href="https://antigravity-portal.com/">トップ</a>
            <span class="separator">/</span>
            <a href="../../">ブログ</a>
            <span class="separator">/</span>
            <span class="current">${escapeHtml(tag)}</span>
        </nav>`;

    const html = buildArticleListHtml(
      tagPosts,
      `${tag} の記事一覧`,
      `「${tag}」タグが付いた記事 ${count}件`,
      "../../styles.css",
      `${SITE_URL}/blog/tag/${encodeURIComponent(tag)}/`,
      "website",
      breadcrumbHtml,
      tag,
      tagEntries,
    );
    writeIfChanged(join(tagDir, "index.html"), html);
  }

  buildLegacyTagRedirects(tagEntries);
  setSectionHash("blog-tags", fp);
}

// リブランディング等でタグ名が変わった旧URLへのリダイレクトスタブ。
// dist/ 直書き時代の被リンク・検索インデックスが指す先を維持するために生成する
// （現行タグとして生きているタグ名は上書きしないよう自動でスキップする）。
const LEGACY_TAG_REDIRECTS = {
  Uber配達: "フードデリバリー",
};

function buildLegacyTagRedirects(tagEntries) {
  const liveTagNames = new Set(tagEntries.map(([tag]) => tag));

  for (const [oldTag, newTag] of Object.entries(LEGACY_TAG_REDIRECTS)) {
    if (liveTagNames.has(oldTag)) continue; // 現行タグとして生きているなら何もしない
    if (!liveTagNames.has(newTag)) continue; // 移行先が存在しないなら何もしない

    const targetPath = `../${encodeURIComponent(newTag)}/`;
    const targetAbsUrl = `${SITE_URL}/blog/tag/${encodeURIComponent(newTag)}/`;
    const tagDir = join(OUTPUT_DIR, "blog", "tag", oldTag);

    const html = `<!DOCTYPE html>
<html lang="ja">
<head>
<meta charset="UTF-8">
<meta http-equiv="refresh" content="0; url=${targetPath}">
<link rel="canonical" href="${targetAbsUrl}">
<title>リダイレクト中... | Gravity Portal</title>
</head>
<body>
<p>このタグは「${escapeHtml(newTag)}」に統合されました。<a href="${targetPath}">こちらへ移動</a>してください。</p>
</body>
</html>`;
    writeIfChanged(join(tagDir, "index.html"), html);
  }
}

// ==========================================
// RSSフィード生成 (dist/blog/feed.xml)
// ==========================================

export function buildRssFeed() {
  const feedPath = join(OUTPUT_DIR, "blog", "feed.xml");
  const rssFingerprint = sha(
    [
      META_FINGERPRINT,
      shaFile(join(PROJECT_DIR, "scripts", "build", "blog-pages.mjs")),
      shaFile(join(PROJECT_DIR, "scripts", "build", "html.mjs")),
    ].join(":"),
  );
  if (
    !IS_FULL_BUILD &&
    getSectionHash("blog-rss") === rssFingerprint &&
    existsSync(feedPath)
  ) {
    preserveRawHash("blog/feed.xml");
    setSectionHash("blog-rss", rssFingerprint);
    return;
  }

  const FEED_TITLE = "Gravity Portal ブログ";
  const FEED_DESC =
    "パチンコ分析・AI開発・Uber配達の個人開発ポータル Gravity Portal の最新記事";

  function escapeXml(str) {
    return str
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&apos;");
  }

  function toRfc822(dateStr) {
    const d = new Date(`${dateStr}T00:00:00+09:00`);
    return d.toUTCString();
  }

  const feedPosts = metaOnly.slice(0, 20);
  const lastBuildDate =
    feedPosts.length > 0
      ? toRfc822(feedPosts[0].date)
      : new Date().toUTCString();

  const items = feedPosts
    .map((post) => {
      const url = `${SITE_URL}/blog/${post.slug}/`;
      const categories = (post.tags || [])
        .map((tag) => `        <category>${escapeXml(tag)}</category>`)
        .join("\n");
      return `    <item>
      <title>${escapeXml(post.title)}</title>
      <link>${url}</link>
      <guid isPermaLink="true">${url}</guid>
      <pubDate>${toRfc822(post.date)}</pubDate>
      <description>${escapeXml(post.excerpt)}</description>
${categories}
    </item>`;
    })
    .join("\n");

  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">
  <channel>
    <title>${escapeXml(FEED_TITLE)}</title>
    <link>${SITE_URL}/blog</link>
    <description>${escapeXml(FEED_DESC)}</description>
    <language>ja</language>
    <lastBuildDate>${lastBuildDate}</lastBuildDate>
    <managingEditor>hahu1124 (Gravity Portal)</managingEditor>
    <atom:link href="${SITE_URL}/blog/feed.xml" rel="self" type="application/rss+xml" />
${items}
  </channel>
</rss>
`;

  writeIfChanged(feedPath, xml);
  setSectionHash("blog-rss", rssFingerprint);
}
