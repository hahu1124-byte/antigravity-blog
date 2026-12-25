import { existsSync, readFileSync, statSync, writeFileSync } from "fs";
import { readFile, writeFile } from "fs/promises";
import { extname, join, relative } from "path";
import { createHash } from "crypto";
import { readdirSync } from "fs";
import { IS_FULL_BUILD } from "./cache.mjs";
import { OUTPUT_DIR } from "./context.mjs";

let _esbuildTransform = null;
async function getEsbuildTransform() {
  if (!_esbuildTransform) {
    _esbuildTransform = (await import("esbuild")).transform;
  }
  return _esbuildTransform;
}

// ==========================================
// CSS / JS / HTML Minify（ビルド後処理）
// ==========================================

const MINIFY_CACHE_PATH = join(OUTPUT_DIR, ".minify-cache.json");
const MINIFY_CACHE_VERSION = 4;
const MINIFY_CONCURRENCY = 12;

function getFileSig(filePath) {
  const st = statSync(filePath);
  return `${Math.trunc(st.mtimeMs)}:${st.size}`;
}

export function sha(content) {
  return createHash("sha256").update(content).digest("hex").slice(0, 12);
}

/** 並列度制限付きの非同期ワーカープール */
async function runPool(items, concurrency, worker) {
  let nextIdx = 0;
  const workerCount = Math.min(concurrency, items.length);
  const runners = Array.from({ length: workerCount }, async () => {
    while (true) {
      const idx = nextIdx++;
      if (idx >= items.length) break;
      await worker(items[idx]);
    }
  });
  await Promise.all(runners);
}

export function loadMinifyCache() {
  if (!IS_FULL_BUILD && existsSync(MINIFY_CACHE_PATH)) {
    try {
      const parsed = JSON.parse(readFileSync(MINIFY_CACHE_PATH, "utf-8"));
      if (parsed && parsed.__cacheVersion === MINIFY_CACHE_VERSION) {
        return parsed;
      }
      return null;
    } catch {
      return null;
    }
  }
  return null;
}

const INTERNAL_CACHE_NAMES = new Set([
  ".build-cache.json",
  ".minify-cache.json",
  ".links-cache.json",
  ".build-stats.json",
]);

/** dist内の全ファイル・拡張子別一覧を1パスで収集 */
export function collectDistAssets(dir) {
  const cssFiles = [];
  const jsFiles = [];
  const htmlFiles = [];
  const allRelSet = new Set();
  const rootDirs = [];
  if (!existsSync(dir)) {
    return { cssFiles, jsFiles, htmlFiles, allRelSet, rootDirs };
  }

  function walk(curDir, isRoot) {
    for (const entry of readdirSync(curDir, { withFileTypes: true })) {
      const fullPath = join(curDir, entry.name);
      if (entry.isDirectory()) {
        if (isRoot) rootDirs.push(entry.name);
        walk(fullPath, false);
        continue;
      }
      if (isRoot && INTERNAL_CACHE_NAMES.has(entry.name)) continue;
      const rel = relative(dir, fullPath).replace(/\\/g, "/");
      allRelSet.add(rel);
      const ext = extname(entry.name).toLowerCase();
      if (ext === ".css") cssFiles.push(fullPath);
      else if (ext === ".js") jsFiles.push(fullPath);
      else if (ext === ".html") htmlFiles.push(fullPath);
    }
  }

  walk(dir, true);
  return { cssFiles, jsFiles, htmlFiles, allRelSet, rootDirs };
}

/** dist内の全ファイルを再帰的に取得（後方互換用） */
export function collectFiles(dir, exts) {
  const results = [];
  if (!existsSync(dir)) return results;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const fullPath = join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectFiles(fullPath, exts));
    } else if (exts.includes(extname(entry.name).toLowerCase())) {
      results.push(fullPath);
    }
  }
  return results;
}

// アクセス解析ビーコン。iframe内（/tools/*ラッパー経由）では二重カウントになるため送信しない。
const TRACK_SNIPPET =
  '<script>(function(){try{if(window.top!==window.self)return;var b=new Blob([JSON.stringify({path:location.pathname,referrer:document.referrer})],{type:"application/json"});navigator.sendBeacon("https://antigravity-portal.com/api/track",b)}catch(e){}})()</script>';

/** インラインCSS/JSをesbuildでminify（同一コードはビルド内キャッシュを再利用） */
async function transformInline(code, loader, transformCache) {
  const key = `${loader}:${sha(code)}`;
  if (transformCache.has(key)) {
    return transformCache.get(key);
  }
  const transform = await getEsbuildTransform();
  const r = await transform(code, { loader, minify: true });
  transformCache.set(key, r.code);
  return r.code;
}

/**
 * HTMLのインラインCSS/JSをesbuildでminify、タグ間余分空白を削除
 * <pre>タグは壊さないよう、src属性付き<script>はスキップ
 */
export async function minifyHtmlContent(html, transformCache = new Map()) {
  // <style>ブロック（属性付きも）をesbuildでminify。属性は目印に使うので残す
  const styleRe = /<style(\s[^>]*)?>([\s\S]*?)<\/style>/g;
  const minifiedStyles = new Map();
  for (const [block, attrs = "", css] of html.matchAll(styleRe)) {
    if (!css.trim()) continue;
    try {
      const code = await transformInline(css, "css", transformCache);
      minifiedStyles.set(block, `<style${attrs}>${code}</style>`);
    } catch {
      /* 元のまま維持 */
    }
  }
  // 関数で返すのは、CSS の中の $& などを置き換えの記号にしないため
  html = html.replace(styleRe, (block) => minifiedStyles.get(block) ?? block);

  // src属性なしの<script>ブロックをesbuildでminify
  const scriptMatches = [
    ...html.matchAll(/<script(?![^>]*\bsrc\b)[^>]*>([\s\S]*?)<\/script>/g),
  ];
  for (const m of scriptMatches) {
    if (!m[1].trim()) continue;
    try {
      const code = await transformInline(m[1], "js", transformCache);
      html = html.replace(m[0], () => m[0].replace(m[1], () => code));
    } catch {
      /* 元のまま維持 */
    }
  }

  // HTMLコメント削除（条件付きコメント <!--[if は除外）
  html = html.replace(/<!--(?!\[if)[\s\S]*?-->/g, "");

  // アクセス解析ビーコン注入（</body>直前。既に入っている場合や</body>が無い場合は何もしない）
  if (
    html.includes("</body>") &&
    !html.includes("antigravity-portal.com/api/track")
  ) {
    html = html.replace("</body>", `${TRACK_SNIPPET}</body>`);
  }

  return html;
}

export async function minifyAssets() {
  const loadedCache = loadMinifyCache();
  const cache = loadedCache || {};
  let cacheDirty = IS_FULL_BUILD || !loadedCache;
  const newCache = { __cacheVersion: MINIFY_CACHE_VERSION };
  const transformCache = new Map();

  const { cssFiles, jsFiles, htmlFiles, allRelSet, rootDirs } =
    collectDistAssets(OUTPUT_DIR);
  const htmlSigs = new Map();

  let totalSaved = 0,
    minified = 0,
    skipped = 0,
    errors = 0;
  const minifiedFiles = [];

  // CSS / JS（並列実行）
  await runPool([...cssFiles, ...jsFiles], MINIFY_CONCURRENCY, async (file) => {
    const ext = extname(file).toLowerCase();
    const sig = getFileSig(file);
    const cached = cache[file];

    if (!IS_FULL_BUILD && cached && cached.sig === sig) {
      newCache[file] = cached;
      skipped++;
      return;
    }

    const original = await readFile(file, "utf-8");
    const hash = sha(original);

    if (!IS_FULL_BUILD && cached && cached.hash === hash) {
      newCache[file] = { hash, sig };
      cacheDirty = true;
      skipped++;
      return;
    }

    const originalSize = Buffer.byteLength(original, "utf-8");
    try {
      const transform = await getEsbuildTransform();
      const result = await transform(original, {
        loader: ext === ".css" ? "css" : "js",
        minify: true,
      });
      const newSize = Buffer.byteLength(result.code, "utf-8");
      if (newSize < originalSize) {
        await writeFile(file, result.code, "utf-8");
        totalSaved += originalSize - newSize;
        minified++;
        minifiedFiles.push(relative(OUTPUT_DIR, file));
        // minify後のハッシュとstatを保存（上書き生成された未minifyファイルと誤一致しないようにする）
        newCache[file] = { hash: sha(result.code), sig: getFileSig(file) };
      } else {
        newCache[file] = { hash, sig };
      }
      cacheDirty = true;
    } catch (e) {
      console.warn(
        `⚠️  minify失敗 [${ext}] ${relative(OUTPUT_DIR, file)}: ${e.message}`,
      );
      errors++;
      newCache[file] = { hash, sig };
      cacheDirty = true;
    }
  });

  // HTML（インラインCSS/JS圧縮 + タグ間空白削減・並列実行）
  await runPool(htmlFiles, MINIFY_CONCURRENCY, async (file) => {
    const rel = relative(OUTPUT_DIR, file).replace(/\\/g, "/");
    const sig = getFileSig(file);
    const cached = cache[file];

    if (!IS_FULL_BUILD && cached && cached.sig === sig) {
      newCache[file] = cached;
      htmlSigs.set(rel, sig);
      skipped++;
      return;
    }

    const original = await readFile(file, "utf-8");
    const hash = sha(original);

    if (!IS_FULL_BUILD && cached && cached.hash === hash) {
      newCache[file] = { hash, sig };
      htmlSigs.set(rel, sig);
      cacheDirty = true;
      skipped++;
      return;
    }

    const originalSize = Buffer.byteLength(original, "utf-8");
    try {
      const minifiedHtml = await minifyHtmlContent(original, transformCache);
      const newSize = Buffer.byteLength(minifiedHtml, "utf-8");
      // アクセス解析ビーコン注入でサイズが増える場合があるため、
      // 「縮んだら書く」ではなく「内容が変わったら書く」で判定する
      if (minifiedHtml !== original) {
        await writeFile(file, minifiedHtml, "utf-8");
        totalSaved += originalSize - newSize;
        minified++;
        minifiedFiles.push(relative(OUTPUT_DIR, file));
        // minify後（ビーコン注入後）のハッシュとstatを保存する
        const nextSig = getFileSig(file);
        newCache[file] = { hash: sha(minifiedHtml), sig: nextSig };
        htmlSigs.set(rel, nextSig);
      } else {
        newCache[file] = { hash, sig };
        htmlSigs.set(rel, sig);
      }
      cacheDirty = true;
    } catch (e) {
      console.warn(
        `⚠️  minify失敗 [html] ${relative(OUTPUT_DIR, file)}: ${e.message}`,
      );
      errors++;
      newCache[file] = { hash, sig };
      htmlSigs.set(rel, sig);
      cacheDirty = true;
    }
  });

  if (
    cacheDirty ||
    Object.keys(newCache).length !== Object.keys(cache).length
  ) {
    writeFileSync(MINIFY_CACHE_PATH, JSON.stringify(newCache), "utf-8");
  }

  const errMsg = errors > 0 ? ` ⚠️ ${errors}件失敗` : "";
  if (minified === 0) {
    console.log(`🗜️  変更なし (${skipped}件キャッシュ済${errMsg})`);
  } else {
    const MAX_SHOW = 5;
    const preview =
      minifiedFiles.length <= MAX_SHOW
        ? minifiedFiles.join(", ")
        : `${minifiedFiles.slice(0, MAX_SHOW).join(", ")} ...他${minifiedFiles.length - MAX_SHOW}件`;
    console.log(
      `🗜️  +${minified}件 minify (${(totalSaved / 1024).toFixed(1)}KB削減): ${preview}${errMsg}`,
    );
  }

  return { minified, htmlFiles, htmlSigs, allRelSet, rootDirs };
}
