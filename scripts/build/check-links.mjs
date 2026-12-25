import { existsSync, readFileSync, statSync, writeFileSync } from "fs";
import { extname, join, posix, relative } from "path";
import { IS_FULL_BUILD, sha } from "./cache.mjs";
import { OUTPUT_DIR } from "./context.mjs";
import { collectDistAssets } from "./minify.mjs";

const LINKS_CACHE_PATH = join(OUTPUT_DIR, ".links-cache.json");
const LINKS_CACHE_VERSION = 2;

function loadLinksCache() {
  if (!IS_FULL_BUILD && existsSync(LINKS_CACHE_PATH)) {
    try {
      const parsed = JSON.parse(readFileSync(LINKS_CACHE_PATH, "utf-8"));
      if (parsed && parsed.__cacheVersion === LINKS_CACHE_VERSION) {
        return {
          ok: parsed.ok === true,
          allRelHash: parsed.allRelHash || "",
          files: parsed.files || {},
        };
      }
    } catch {
      /* ignore */
    }
  }
  return null;
}

/** 符号化した住所（日本語の機種ページなど）を、dist のファイル名と同じ文字に戻す */
function decodePath(path) {
  try {
    return decodeURIComponent(path);
  } catch {
    return path; // 「99%」のように、符号化していない % を含む住所
  }
}

/**
 * dist内の全HTMLから内部リンク(href="/...")を抽出し、リンク先ファイルの実在を検証する。
 * writeFileSync漏れ等でリンクだけ残り実体が無い状態(2026-07-22 timeline/index.html404)を
 * デプロイ前に検出するための安全網。リンク切れがあればビルドを失敗扱いにする。
 */
export function checkInternalLinks(distInventory = null) {
  const inventory = distInventory || collectDistAssets(OUTPUT_DIR);
  const { htmlFiles, htmlSigs, allRelSet, rootDirs } = inventory;
  // GP(gravity-portal)等、このビルドの管轄外パス(/tools/, /guide/, /favicon.ico等)を
  // 誤検知しないよう、dist直下に実在するトップレベルディレクトリのみ検証対象にする
  const managedRoots = new Set(rootDirs);
  const allRelHash = sha([...allRelSet].sort().join("\n"));
  const prevCache = loadLinksCache();

  const relList = htmlFiles.map((file) =>
    relative(OUTPUT_DIR, file).replace(/\\/g, "/"),
  );
  const getSig = (file, rel) => {
    const cachedSig = htmlSigs?.get(rel);
    if (cachedSig !== undefined) return cachedSig;
    const st = statSync(file);
    return `${Math.trunc(st.mtimeMs)}:${st.size}`;
  };

  if (
    !IS_FULL_BUILD &&
    prevCache &&
    prevCache.ok &&
    prevCache.allRelHash === allRelHash &&
    Object.keys(prevCache.files).length === htmlFiles.length
  ) {
    let allUnchanged = true;
    for (let i = 0; i < htmlFiles.length; i++) {
      const sig = getSig(htmlFiles[i], relList[i]);
      if (prevCache.files[relList[i]]?.sig !== sig) {
        allUnchanged = false;
        break;
      }
    }
    if (allUnchanged) {
      console.log(
        `🔗 内部リンクチェックOK（${htmlFiles.length}ファイルキャッシュ済スキップ）`,
      );
      return;
    }
  }

  const broken = [];
  const prevFiles = prevCache ? prevCache.files : {};
  const nextCache = {};
  const existCache = new Map();

  const checkTargetExists = (targetRel) => {
    if (allRelSet.has(targetRel)) return true;
    let ok = existCache.get(targetRel);
    if (ok === undefined) {
      ok = existsSync(join(OUTPUT_DIR, targetRel));
      existCache.set(targetRel, ok);
    }
    return ok;
  };

  for (let i = 0; i < htmlFiles.length; i++) {
    const file = htmlFiles[i];
    const rel = relList[i];
    const sig = getSig(file, rel);
    let hrefs;
    const cached = prevFiles[rel];
    if (!IS_FULL_BUILD && cached && cached.sig === sig) {
      hrefs = cached.hrefs;
    } else {
      const html = readFileSync(file, "utf-8");
      hrefs = [
        ...new Set([...html.matchAll(/href="(\/[^"]*)"/g)].map((m) => m[1])),
      ];
    }
    nextCache[rel] = { sig, hrefs };

    for (const href of hrefs) {
      if (href.startsWith("//")) continue; // プロトコル相対の外部リンク

      const cleanPath = decodePath(href.split("?")[0].split("#")[0]);
      if (!cleanPath || cleanPath === "/") continue;

      const firstSegment = cleanPath.split("/").filter(Boolean)[0];
      if (!managedRoots.has(firstSegment)) continue; // 他プロジェクト管轄のパスはスキップ

      const normalized = posix.normalize(cleanPath.replace(/^\/+/, ""));
      const targetRel = cleanPath.endsWith("/")
        ? posix.join(normalized, "index.html")
        : extname(normalized)
          ? normalized
          : posix.join(normalized, "index.html");

      if (!checkTargetExists(targetRel)) {
        broken.push(`${rel} → ${href}`);
      }
    }
  }

  writeFileSync(
    LINKS_CACHE_PATH,
    JSON.stringify({
      __cacheVersion: LINKS_CACHE_VERSION,
      ok: broken.length === 0,
      allRelHash,
      files: nextCache,
    }),
    "utf-8",
  );

  if (broken.length > 0) {
    const unique = [...new Set(broken)];
    console.error(
      `❌ 内部リンク切れを${unique.length}件検出（ビルド失敗扱い）:`,
    );
    for (const b of unique.slice(0, 30)) console.error(`   ${b}`);
    if (unique.length > 30) console.error(`   ...他${unique.length - 30}件`);
    process.exitCode = 1;
  } else {
    console.log(
      `🔗 内部リンクチェックOK（${htmlFiles.length}ファイル走査、リンク切れなし）`,
    );
  }
}
