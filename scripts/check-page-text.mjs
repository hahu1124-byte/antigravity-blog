#!/usr/bin/env node
/**
 * 見た目を変えたときに、題名・説明・canonical・robots・構造化データ・リンク・本文の文章が
 * 変わっていないかを、前のビルドと今のビルドで比べる（絵文字・共通の枠・スクリプトは除く）。
 *   node scripts/check-page-text.mjs <前の dist> [今の dist]
 *
 * GP（Next.js）のページは、手元のサーバーから取って控え、直したあとに比べる:
 *   node scripts/check-page-text.mjs --save 控え.json http://localhost:3000 / /tools/ /guide/
 *   node scripts/check-page-text.mjs --compare 控え.json http://localhost:3000
 */
import {
  existsSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from "fs";
import { join, relative, resolve } from "path";

const EMOJI =
  /[\p{Extended_Pictographic}\u{FE0F}\u{200D}\u{20E3}\u{1F1E6}-\u{1F1FF}←→✓✕☗▲▼]/gu;
const first = (html, re) =>
  (html.match(re)?.[1] ?? "").replace(/\s+/g, " ").trim();

function readPage(html) {
  const body = html
    .slice(html.indexOf("<body"))
    .replace(
      /<(script|style|header|nav|noscript|template)\b[\s\S]*?<\/\1>/g,
      " ",
    );
  return {
    title: first(html, /<title>([\s\S]*?)<\/title>/),
    description: first(
      html,
      /<meta\s+name="?description"?\s+content="([^"]*)"/,
    ),
    canonical: first(html, /<link\s+rel="?canonical"?\s+href="?([^">\s]*)/),
    robots: first(html, /<meta\s+name="?robots"?\s+content="([^"]*)"/),
    jsonLd: [
      ...html.matchAll(
        /<script type="?application\/ld\+json"?>([\s\S]*?)<\/script>/g,
      ),
    ]
      .map((m) => m[1].replace(/\s+/g, ""))
      .join("|"),
    links: [
      ...new Set(
        [...body.matchAll(/<a\b[^>]*href="([^"]*)"/g)].map((m) => m[1]),
      ),
    ].sort(),
    text: body
      .replace(/<!--[\s\S]*?-->|<[^>]+>/g, "")
      .replace(EMOJI, "")
      .replace(/\s+/g, ""),
  };
}

const sentences = (text) => new Set(text.match(/[^。、！？!?]+/g) ?? []);

/** 違いを出して、違ったら 1・同じなら 0 を返す */
function comparePage(name, before, after) {
  const found = [];
  for (const key of ["title", "description", "canonical", "robots", "jsonLd"])
    if (before[key] !== after[key])
      found.push(
        `${key}: ${before[key].slice(0, 70)} → ${after[key].slice(0, 70)}`,
      );
  const lost = before.links.filter((link) => !after.links.includes(link));
  if (lost.length) found.push(`消えたリンク: ${lost.slice(0, 5).join(" ")}`);
  const gone = [...sentences(before.text)].filter(
    (s) => !after.text.includes(s),
  );
  const added = [...sentences(after.text)].filter(
    (s) => !before.text.includes(s),
  );
  const show = (list) =>
    list
      .slice(0, 3)
      .map((s) => `「${s.slice(0, 40)}」`)
      .join("");
  if (gone.length || added.length)
    found.push(`文章: 消えた${show(gone)} 増えた${show(added)}`);
  for (const line of found) console.log(`${name} ${line}`);
  return found.length > 0 ? 1 : 0;
}

function listHtml(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) listHtml(path, out);
    else if (name.endsWith(".html")) out.push(path);
  }
  return out;
}

const fetchPage = async (origin, path) =>
  readPage(await (await fetch(origin + path)).text());

const [mode, ...rest] = process.argv.slice(2);
let pages = 0;
let changed = 0;
if (mode === "--save") {
  const [file, origin, ...paths] = rest;
  const saved = {};
  for (const path of paths) saved[path] = await fetchPage(origin, path);
  writeFileSync(file, JSON.stringify(saved));
  console.log(`${paths.length} ページを控えた`);
  process.exit(0);
} else if (mode === "--compare") {
  const [file, origin] = rest;
  const saved = JSON.parse(readFileSync(file, "utf-8"));
  for (const [path, before] of Object.entries(saved)) {
    pages++;
    changed += comparePage(path, before, await fetchPage(origin, path));
  }
} else if (mode) {
  const oldDir = resolve(mode);
  const newDir = resolve(rest[0] ?? "dist");
  for (const path of listHtml(oldDir)) {
    const name = relative(oldDir, path).replace(/\\/g, "/");
    const now = join(newDir, name);
    pages++;
    if (!existsSync(now)) {
      console.log(`${name} 今のビルドに無い`);
      changed++;
      continue;
    }
    const [a, b] = [readFileSync(path, "utf-8"), readFileSync(now, "utf-8")];
    if (a !== b) changed += comparePage(name, readPage(a), readPage(b));
  }
} else {
  console.error("使い方はファイルの先頭にあります");
  process.exit(2);
}
console.log(`${pages} ページ・違い ${changed}`);
process.exit(changed > 0 ? 1 : 0);
