import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from "fs";
import { createHash } from "crypto";
import { dirname, join, relative } from "path";

export const BUILD_CACHE_VERSION = 1;
export const IS_FULL_BUILD =
  process.argv.includes("--full") || process.env.CI === "true";

let outputDirRef = "";
let cachePath = "";
let prevCache = {
  __cacheVersion: BUILD_CACHE_VERSION,
  rawHashes: {},
  copiedFiles: {},
  sections: {},
};
let curCache = {
  __cacheVersion: BUILD_CACHE_VERSION,
  rawHashes: {},
  copiedFiles: {},
  sections: {},
};
let cacheInitialized = false;
// このビルドの中で既に書き出したファイル（同じビルドで 2 回書かれるページ用）
const writtenThisBuild = new Set();

export function sha(content) {
  return createHash("sha256").update(content).digest("hex").slice(0, 12);
}

export function shaFile(filePath) {
  if (!existsSync(filePath)) return "";
  return sha(readFileSync(filePath));
}

export function normRel(absPath) {
  return relative(outputDirRef, absPath).replace(/\\/g, "/");
}

export function initBuildCache(outputDir) {
  if (cacheInitialized && outputDirRef === outputDir) return;
  outputDirRef = outputDir;
  cachePath = join(outputDir, ".build-cache.json");
  curCache = {
    __cacheVersion: BUILD_CACHE_VERSION,
    rawHashes: {},
    copiedFiles: {},
    sections: {},
  };
  if (!IS_FULL_BUILD && existsSync(cachePath)) {
    try {
      const parsed = JSON.parse(readFileSync(cachePath, "utf-8"));
      if (parsed && parsed.__cacheVersion === BUILD_CACHE_VERSION) {
        prevCache = {
          __cacheVersion: BUILD_CACHE_VERSION,
          rawHashes: parsed.rawHashes || {},
          copiedFiles: parsed.copiedFiles || {},
          sections: parsed.sections || {},
        };
      }
    } catch {
      /* 破損時は空キャッシュで続行 */
    }
  }
  cacheInitialized = true;
}

export function getSectionHash(name) {
  return prevCache.sections[name] || "";
}

export function setSectionHash(name, hash) {
  curCache.sections[name] = hash;
}

export function preserveRawHashesWithPrefix(prefix) {
  for (const [k, v] of Object.entries(prevCache.rawHashes)) {
    if (k.startsWith(prefix) && !(k in curCache.rawHashes)) {
      curCache.rawHashes[k] = v;
    }
  }
}

/**
 * 内容のハッシュが前回から変わっていない場合は書き出さず、
 * dist 上の既存（minify・ビーコン注入済み）ファイルをそのまま維持する。
 *
 * 同じビルドの中で一度書いたファイル（例: 小説 LAB のページは novels-pages が書いた後に
 * static-shell が背景を足して書き直す）は、前回のビルドの値ではなく今回書いた値と比べる。
 * 前回の値と比べると「前回と同じ最終形なので省略」となり、途中の形（背景なし）が残ってしまう。
 */
export function writeIfChanged(filePath, content) {
  const rel = normRel(filePath);
  const h = sha(content);
  if (writtenThisBuild.has(rel)) {
    if (curCache.rawHashes[rel] === h) return false;
  } else if (
    !IS_FULL_BUILD &&
    existsSync(filePath) &&
    prevCache.rawHashes[rel] === h
  ) {
    curCache.rawHashes[rel] = h;
    return false;
  }
  mkdirSync(dirname(filePath), { recursive: true });
  writeFileSync(filePath, content, "utf-8");
  curCache.rawHashes[rel] = h;
  writtenThisBuild.add(rel);
  return true;
}

/**
 * srcDir から dstDir へ、mtime/size に変化があったファイルだけコピーする。
 */
export function syncDirIncremental(srcDir, dstDir, options = {}) {
  const skipRelSet = options.skipRelSet || null;
  let copied = 0;
  let skipped = 0;
  if (!existsSync(srcDir)) return { copied, skipped };

  function walk(curSrc, curDst) {
    for (const entry of readdirSync(curSrc, { withFileTypes: true })) {
      const srcPath = join(curSrc, entry.name);
      const dstPath = join(curDst, entry.name);
      if (entry.isDirectory()) {
        walk(srcPath, dstPath);
        continue;
      }
      const rel = normRel(dstPath);
      if (skipRelSet && skipRelSet.has(rel)) continue;
      const st = statSync(srcPath);
      const sig = `${Math.trunc(st.mtimeMs)}:${st.size}`;
      if (
        !IS_FULL_BUILD &&
        existsSync(dstPath) &&
        prevCache.copiedFiles[rel] === sig
      ) {
        curCache.copiedFiles[rel] = sig;
        skipped++;
      } else {
        mkdirSync(dirname(dstPath), { recursive: true });
        copyFileSync(srcPath, dstPath);
        curCache.copiedFiles[rel] = sig;
        copied++;
      }
    }
  }

  walk(srcDir, dstDir);
  return { copied, skipped };
}

export function saveBuildCache() {
  if (!cacheInitialized) return;
  mkdirSync(dirname(cachePath), { recursive: true });
  writeFileSync(cachePath, JSON.stringify(curCache), "utf-8");
}
