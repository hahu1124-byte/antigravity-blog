import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from "fs";
import { extname, join, relative } from "path";
import { IS_FULL_BUILD } from "./cache.mjs";
import { OUTPUT_DIR } from "./context.mjs";
import { collectFiles } from "./minify.mjs";

const LINKS_CACHE_PATH = join(OUTPUT_DIR, ".links-cache.json");
const LINKS_CACHE_VERSION = 1;

function loadLinksCache() {
  if (!IS_FULL_BUILD && existsSync(LINKS_CACHE_PATH)) {
    try {
      const parsed = JSON.parse(readFileSync(LINKS_CACHE_PATH, "utf-8"));
      if (parsed && parsed.__cacheVersion === LINKS_CACHE_VERSION) {
        return parsed.files || {};
      }
    } catch {
      /* ignore */
    }
  }
  return {};
}

/**
 * dist内の全HTMLから内部リンク(href="/...")を抽出し、リンク先ファイルの実在を検証する。
 * writeFileSync漏れ等でリンクだけ残り実体が無い状態(2026-07-22 timeline/index.html404)を
 * デプロイ前に検出するための安全網。リンク切れがあればビルドを失敗扱いにする。
 */
export function checkInternalLinks() {
  const htmlFiles = collectFiles(OUTPUT_DIR, [".html"]);
  // GP(gravity-portal)等、このビルドの管轄外パス(/tools/, /guide/, /favicon.ico等)を
  // 誤検知しないよう、dist直下に実在するトップレベルディレクトリのみ検証対象にする
  const managedRoots = readdirSync(OUTPUT_DIR, { withFileTypes: true })
    .filter((e) => e.isDirectory())
    .map((e) => e.name);
  const broken = [];
  const prevCache = loadLinksCache();
  const nextCache = {};
  const existCache = new Map();

  const checkTargetExists = (targetPath) => {
    let ok = existCache.get(targetPath);
    if (ok === undefined) {
      ok = existsSync(targetPath);
      existCache.set(targetPath, ok);
    }
    return ok;
  };

  for (const file of htmlFiles) {
    const rel = relative(OUTPUT_DIR, file).replace(/\\/g, "/");
    const st = statSync(file);
    const sig = `${Math.trunc(st.mtimeMs)}:${st.size}`;
    let hrefs;
    const cached = prevCache[rel];
    if (!IS_FULL_BUILD && cached && cached.sig === sig) {
      hrefs = cached.hrefs;
    } else {
      const html = readFileSync(file, "utf-8");
      hrefs = [...new Set([...html.matchAll(/href="(\/[^"]*)"/g)].map((m) => m[1]))];
    }
    nextCache[rel] = { sig, hrefs };

    for (const href of hrefs) {
      if (href.startsWith("//")) continue; // プロトコル相対の外部リンク

      const cleanPath = href.split("?")[0].split("#")[0];
      if (!cleanPath || cleanPath === "/") continue;

      const firstSegment = cleanPath.split("/").filter(Boolean)[0];
      if (!managedRoots.includes(firstSegment)) continue; // 他プロジェクト管轄のパスはスキップ

      const targetPath = cleanPath.endsWith("/")
        ? join(OUTPUT_DIR, cleanPath, "index.html")
        : extname(cleanPath)
          ? join(OUTPUT_DIR, cleanPath)
          : join(OUTPUT_DIR, cleanPath, "index.html");

      if (!checkTargetExists(targetPath)) {
        broken.push(`${rel} → ${href}`);
      }
    }
  }

  writeFileSync(
    LINKS_CACHE_PATH,
    JSON.stringify({ __cacheVersion: LINKS_CACHE_VERSION, files: nextCache }),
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
