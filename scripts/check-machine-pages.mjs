#!/usr/bin/env node
/**
 * 機種ページの作りを変えたとき、数字と検索向けの項目が変わっていないかを確かめる。
 *
 * 使い方:
 *   node scripts/check-machine-pages.mjs --save <控え.json>      # いまの dist から取り出して控える
 *   node scripts/check-machine-pages.mjs --compare <控え.json>   # いまの dist と控えを突き合わせる
 *
 * - 数字は、ページの本文に出ている「1/○○・○%・○回転・○玉・○連」を集めたもの。
 *   新しい部品が数字を足すのは構わないが、前に出ていた数字が消えたら知らせる
 * - 題名・説明・canonical・robots・構造化データ・h1・OG 画像は、1 文字でも違えば知らせる
 */
import { readFileSync, readdirSync, writeFileSync } from "fs";
import { dirname, join } from "path";
import { fileURLToPath } from "url";

const DIST = join(
  dirname(fileURLToPath(import.meta.url)),
  "..",
  "dist",
  "machine-db",
);
const [mode, path] = process.argv.slice(2);
if (!["--save", "--compare"].includes(mode) || !path) {
  console.error("--save か --compare に、控えのファイルを渡す");
  process.exit(1);
}

const first = (html, re) => html.match(re)?.[1]?.trim() ?? "";
const NUMBER = /1\/[\d.]+|[\d,]+(?:\.\d+)?\s*(?:%|回転|玉|連)/g;

/** @returns {object | null} 転送ページなど、機種ページでないものは null */
function readPage(slug) {
  let html;
  try {
    html = readFileSync(join(DIST, slug, "index.html"), "utf-8");
  } catch {
    return null;
  }
  if (/http-equiv="?refresh/.test(html)) return null;
  const body = html
    .slice(html.indexOf("<body"))
    .replace(/<(script|style|header|nav|footer)\b[\s\S]*?<\/\1>/g, " ")
    .replace(/<[^>]+>/g, "")
    .replace(/\s+/g, " ");
  return {
    title: first(html, /<title>([\s\S]*?)<\/title>/),
    description: first(html, /<meta name="?description"? content="([^"]*)"/),
    canonical: first(html, /<link rel="?canonical"? href="?([^">\s]*)/),
    robots: first(html, /<meta name="?robots"? content="([^"]*)"/),
    ogImage: first(html, /<meta property="?og:image"? content="?([^">\s]*)/),
    jsonLd: first(
      html,
      /<script type="?application\/ld\+json"?>([\s\S]*?)<\/script>/,
    ),
    h1: first(html, /<h1[^>]*>([\s\S]*?)<\/h1>/).replace(/<[^>]+>/g, ""),
    numbers: [
      ...new Set((body.match(NUMBER) ?? []).map((n) => n.replace(/\s/g, ""))),
    ].sort(),
  };
}

const pages = {};
for (const entry of readdirSync(DIST, { withFileTypes: true })) {
  const page = entry.isDirectory() && readPage(entry.name);
  if (page) pages[entry.name] = page;
}
const count = Object.keys(pages).length;

if (mode === "--save") {
  writeFileSync(path, JSON.stringify(pages));
  console.log(`控えた: ${count} ページ`);
  process.exit(0);
}

const before = JSON.parse(readFileSync(path, "utf-8"));
const problems = {};
const note = (kind, slug, detail) =>
  (problems[kind] ??= []).push(`${slug}: ${detail}`);
for (const [slug, old] of Object.entries(before)) {
  const now = pages[slug];
  if (!now) {
    note("ページが無い", slug, "");
    continue;
  }
  for (const key of Object.keys(old)) {
    if (key === "numbers") continue;
    if (old[key] !== now[key])
      note(key, slug, `${old[key].slice(0, 80)} → ${now[key].slice(0, 80)}`);
  }
  const lost = old.numbers.filter((n) => !now.numbers.includes(n));
  if (lost.length > 0) note("消えた数字", slug, lost.join(" "));
}
for (const [kind, list] of Object.entries(problems))
  console.log(
    `${kind}: ${list.length} ページ\n  ${list.slice(0, 6).join("\n  ")}`,
  );
const isOk = Object.keys(problems).length === 0;
console.log(
  `前 ${Object.keys(before).length}・今 ${count} ページ: ${isOk ? "変わっていない" : "違いあり"}`,
);
process.exit(isOk ? 0 : 1);
