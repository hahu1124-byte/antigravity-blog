#!/usr/bin/env node
/**
 * LAB（AI開発ツール比較・AI開発者ピックアップ・AI開発トレンド＋まとめ記事）の
 * 毎週の更新で、人手（AI）が忘れやすい機械的な部分を受け持つ。
 *
 *   node scripts/lab-weekly.mjs plan
 *       次の版数・前回の日付・まとめ記事のスラッグを JSON で出す
 *   node scripts/lab-weekly.mjs register --meta <meta.json>
 *       3 つの一覧ページの先頭に新しいカードを足し（前の「最新」を外す）、
 *       LAB ハブの「全N回」を更新する。同じ版が既にあれば何もしない
 *   node scripts/lab-weekly.mjs check --n <N>
 *       公開前の点検。問題があれば一覧を出して終了コード 1
 *
 * meta.json の形:
 * {
 *   "n": 12, "date": "2026-12-06",
 *   "tools":      { "subtitle": "...", "desc": "...", "badges": ["...", "..."] },
 *   "developers": { "subtitle": "...", "desc": "...", "badges": ["..."] },
 *   "trends":     { "subtitle": "...", "desc": "...", "badges": ["..."] }
 * }
 *
 * 手順書: .agent/workflows/lab-page-creation.md（毎週の自動実行は
 * H:/gravity/.agent/workflows/routine-lab-weekly.md）
 */
import { existsSync, readFileSync, readdirSync, writeFileSync } from "fs";
import { dirname, join } from "path";
import { fileURLToPath } from "url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const LAB_DIR = join(ROOT, "src", "lab");
const ARTICLES_DIR = join(ROOT, "src", "articles");
const CATEGORIES = ["ai-tools", "ai-developers", "ai-trends"];
const HOT_BADGE = '<span class="badge badge-hot">🔥 最新</span>';
const BACKNUMBER = "<h2>📚 バックナンバー</h2>";

function parseArgs(argv) {
  const args = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith("--")) {
      const key = a.slice(2);
      const next = argv[i + 1];
      if (next === undefined || next.startsWith("--")) {
        args[key] = true;
      } else {
        args[key] = next;
        i++;
      }
    } else {
      args._.push(a);
    }
  }
  return args;
}

function escapeHtml(s) {
  return String(s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function jpDate(iso) {
  const [y, m, d] = iso.split("-").map(Number);
  return `${y}年${m}月${d}日`;
}

function latestVersion() {
  const dir = join(LAB_DIR, "ai-tools");
  let max = 0;
  for (const name of readdirSync(dir)) {
    const m = /^v(\d+)$/.exec(name);
    if (m) max = Math.max(max, Number(m[1]));
  }
  return max;
}

function findSummaryArticles() {
  const found = [];
  for (const month of readdirSync(ARTICLES_DIR)) {
    if (!/^\d{6}$/.test(month)) continue;
    for (const file of readdirSync(join(ARTICLES_DIR, month))) {
      const m = /^(\d{8})_ai_lab_update_v(\d+)\.html$/.exec(file);
      if (m) {
        found.push({
          slug: `${month}/${file.replace(/\.html$/, "")}`,
          ymd: m[1],
          round: Number(m[2]),
        });
      }
    }
  }
  return found.sort((a, b) => a.round - b.round);
}

function todayJst() {
  const now = new Date(Date.now() + 9 * 3600 * 1000);
  return now.toISOString().slice(0, 10);
}

function summarySlug(n, isoDate) {
  const ymd = isoDate.replace(/-/g, "");
  return `${ymd.slice(0, 6)}/${ymd}_ai_lab_update_v${n + 1}`;
}

function cmdPlan(args) {
  const prevN = latestVersion();
  const n = prevN + 1;
  const date = typeof args.date === "string" ? args.date : todayJst();
  const summaries = findSummaryArticles();
  const prev = summaries[summaries.length - 1] || null;
  const prevDate = prev
    ? `${prev.ymd.slice(0, 4)}-${prev.ymd.slice(4, 6)}-${prev.ymd.slice(6, 8)}`
    : null;
  const out = {
    n,
    round: n + 1,
    date,
    prevN,
    prevDate,
    prevSummarySlug: prev ? prev.slug : null,
    summarySlug: summarySlug(n, date),
    files: [
      ...CATEGORIES.map((c) => `src/lab/${c}/v${n}/index.html`),
      `src/articles/${summarySlug(n, date)}.html`,
    ],
    alreadyExists: existsSync(join(LAB_DIR, "ai-tools", `v${n}`)),
  };
  console.log(JSON.stringify(out, null, 2));
}

function badgesHtml(badges, indent) {
  return (badges || [])
    .map(
      (b) => `${indent}<span class="badge badge-type">${escapeHtml(b)}</span>`,
    )
    .join("\n");
}

function cardHtml(category, n, isoDate, info) {
  const sub = escapeHtml(info.subtitle);
  const desc = escapeHtml(info.desc);
  const date = jpDate(isoDate);
  const href = `/lab/${category}/v${n}/`;
  const badges = badgesHtml(info.badges, "            ");
  if (category === "ai-tools") {
    return `        <a
          href="${href}"
          class="tool-card"
          style="text-decoration: none; display: block"
        >
          <div class="tool-card-header">
            <span class="tool-card-icon">🆕</span>
            <div class="tool-card-info">
              <h3>第${n}回 — ${sub}</h3>
              <span class="tool-maker">${date}</span>
            </div>
          </div>
          <div class="tool-card-body">
            <p>
              ${desc}
            </p>
          </div>
          <div class="tool-card-badges">
            ${HOT_BADGE}
${badges}
          </div>
        </a>
`;
  }
  if (category === "ai-developers") {
    return `        <a
          href="${href}"
          class="dev-card"
          style="text-decoration: none; display: block"
        >
          <div class="dev-card-header">
            <div class="dev-avatar">🆕</div>
            <div class="dev-info">
              <h3>第${n}回 — ${sub}</h3>
              <span class="dev-role">${date}</span>
            </div>
          </div>
          <p style="font-size: 0.88rem; color: var(--lab-text-muted)">
            ${desc}
          </p>
          <div class="tool-card-badges" style="margin-top: 0.75rem">
            ${HOT_BADGE}
${badges}
          </div>
        </a>
`;
  }
  const num = String(n).padStart(2, "0");
  return `        <a
          href="${href}"
          class="trend-card"
          style="text-decoration: none; display: block"
        >
          <div class="trend-card-header">
            <span class="trend-number">${num}</span>
            <div class="trend-info">
              <h3>第${n}回 — ${sub}</h3>
              <span class="trend-subtitle">${date}</span>
            </div>
          </div>
          <div class="trend-card-body">
            <p>
              ${desc}
            </p>
          </div>
          <div class="tool-card-badges" style="margin-top: 0.75rem">
            ${HOT_BADGE}
${badges}
          </div>
        </a>
`;
}

function demoteOld(html) {
  let out = html.replace(
    /[ \t]*<span class="badge badge-hot">🔥 最新<\/span>\r?\n/g,
    "",
  );
  out = out.replace(
    /<span class="tool-card-icon">🆕<\/span>/g,
    '<span class="tool-card-icon">📋</span>',
  );
  out = out.replace(
    /<div class="dev-avatar">🆕<\/div>/g,
    '<div class="dev-avatar">📋</div>',
  );
  return out;
}

function cmdRegister(args) {
  if (typeof args.meta !== "string") {
    throw new Error("--meta <meta.json> を指定してください");
  }
  const meta = JSON.parse(readFileSync(args.meta, "utf-8"));
  const n = Number(meta.n);
  if (!Number.isInteger(n) || n < 1) throw new Error("meta.n が不正です");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(meta.date || "")) {
    throw new Error("meta.date は YYYY-MM-DD で指定してください");
  }
  for (const c of CATEGORIES) {
    const key = c.replace("ai-", "");
    const info = meta[key];
    if (!info || !info.subtitle || !info.desc) {
      throw new Error(`meta.${key} の subtitle / desc がありません`);
    }
    const path = join(LAB_DIR, c, "index.html");
    const html = readFileSync(path, "utf-8");
    if (html.includes(`href="/lab/${c}/v${n}/"`)) {
      console.log(`- ${c}/index.html: 第${n}回は登録済み（変更なし）`);
      continue;
    }
    const at = html.indexOf(BACKNUMBER);
    if (at < 0)
      throw new Error(`${c}/index.html に「${BACKNUMBER}」が見つかりません`);
    const insertAt = html.indexOf("\n", at) + 1;
    const head = html.slice(0, insertAt);
    const tail = demoteOld(html.slice(insertAt));
    const card = cardHtml(c, n, meta.date, info);
    writeFileSync(
      path,
      `${head}\n${card}${tail.replace(/^\r?\n/, "\n")}`,
      "utf-8",
    );
    console.log(
      `✅ ${c}/index.html: 第${n}回のカードを先頭に追加し、前回の「最新」を外しました`,
    );
  }

  const hubPath = join(LAB_DIR, "index.html");
  const hub = readFileSync(hubPath, "utf-8");
  const re = /📚 全(\d+)回/g;
  let changed = 0;
  const nextHub = hub.replace(re, (m, num) => {
    if (Number(num) < n) {
      changed++;
      return `📚 全${n}回`;
    }
    return m;
  });
  if (changed > 0) {
    writeFileSync(hubPath, nextHub, "utf-8");
    console.log(
      `✅ lab/index.html: 「全N回」を 全${n}回 に更新（${changed} か所）`,
    );
  } else {
    console.log("- lab/index.html: 「全N回」は更新済み（変更なし）");
  }
}

function parseFrontmatterLoose(raw) {
  const m = /^<!--\s*\r?\n([\s\S]*?)\r?\n-->/.exec(raw);
  if (!m) return null;
  const meta = {};
  for (const line of m[1].split(/\r?\n/)) {
    const kv = /^(\w+):\s*(.*)$/.exec(line.trim());
    if (kv) meta[kv[1]] = kv[2];
  }
  return meta;
}

function cmdCheck(args) {
  const n = Number(args.n);
  if (!Number.isInteger(n) || n < 1)
    throw new Error("--n <版数> を指定してください");
  const problems = [];
  const summaries = findSummaryArticles().filter((s) => s.round === n + 1);
  if (summaries.length !== 1) {
    problems.push(
      `まとめ記事 *_ai_lab_update_v${n + 1}.html が ${summaries.length} 件（1 件のはず）`,
    );
  }
  const summary = summaries[0];
  const summaryHref = summary ? `/blog/${summary.slug}/` : null;

  for (const c of CATEGORIES) {
    const page = join(LAB_DIR, c, `v${n}`, "index.html");
    if (!existsSync(page)) {
      problems.push(`src/lab/${c}/v${n}/index.html がない`);
      continue;
    }
    const html = readFileSync(page, "utf-8");
    if (!html.includes('href="../../styles.css"')) {
      problems.push(
        `${c}/v${n}: styles.css を相対パス ../../styles.css で読んでいない`,
      );
    }
    if (html.split("<!-- gp-shell:header -->").length - 1 !== 1) {
      problems.push(
        `${c}/v${n}: 共通ヘッダーの目印 <!-- gp-shell:header --> が 1 か所ではない（ヘッダーはビルドが入れる）`,
      );
    }
    if (html.includes('class="gp-blog-header"')) {
      problems.push(
        `${c}/v${n}: 共通ヘッダーを書き写している（目印 1 行だけにする）`,
      );
    }
    if (html.includes('getElementById("themeToggle")')) {
      problems.push(
        `${c}/v${n}: 不要な古いテーマ切替スクリプトがある（テーマ切替は共通ヘッダー側）`,
      );
    }
    if (!html.includes(`https://antigravity-portal.com/lab/${c}/v${n}/"`)) {
      problems.push(`${c}/v${n}: canonical / og:url に自分の URL がない`);
    }
    if (summaryHref) {
      const count = html.split(`href="${summaryHref}"`).length - 1;
      if (count < 2) {
        problems.push(
          `${c}/v${n}: まとめ記事へのリンクが ${count} か所（本文末尾とフッターの 2 か所のはず）`,
        );
      }
    }
    for (const other of CATEGORIES.filter((o) => o !== c)) {
      if (!html.includes(`href="/lab/${other}/v${n}/"`)) {
        problems.push(
          `${c}/v${n}: フッターに /lab/${other}/v${n}/ へのリンクがない`,
        );
      }
    }
    if (!html.includes(`/lab/${c}/v${n - 1}/`) && c === "ai-tools") {
      problems.push(`${c}/v${n}: 前回（第${n - 1}回）へのリンクがない`);
    }
    if (/[A-Za-z]:[\\/](gravity|Users|マイドライブ)/i.test(html)) {
      problems.push(`${c}/v${n}: ローカルのパスが本文に残っている`);
    }
    if (/TODO|\{N\}|\{サブタイトル\}/.test(html)) {
      problems.push(`${c}/v${n}: 書きかけの印（TODO・{N} 等）が残っている`);
    }

    const index = readFileSync(join(LAB_DIR, c, "index.html"), "utf-8");
    const back = index.indexOf(BACKNUMBER);
    const first = back < 0 ? -1 : index.indexOf(`href="/lab/${c}/v`, back);
    if (first < 0 || !index.startsWith(`href="/lab/${c}/v${n}/"`, first)) {
      problems.push(`${c}/index.html: 先頭のカードが第${n}回になっていない`);
    }
    const hot = index.split(HOT_BADGE).length - 1;
    if (hot !== 1)
      problems.push(`${c}/index.html: 「🔥 最新」が ${hot} 個（1 個のはず）`);
  }

  const hub = readFileSync(join(LAB_DIR, "index.html"), "utf-8");
  const totals = [...hub.matchAll(/📚 全(\d+)回/g)].map((m) => Number(m[1]));
  if (totals.length !== 3 || totals.some((t) => t !== n)) {
    problems.push(
      `lab/index.html: 「全N回」が ${totals.join(",") || "なし"}（全て ${n} のはず）`,
    );
  }

  if (summary) {
    const raw = readFileSync(
      join(ARTICLES_DIR, `${summary.slug}.html`),
      "utf-8",
    );
    const fm = parseFrontmatterLoose(raw);
    if (!fm) {
      problems.push("まとめ記事の先頭に Frontmatter コメントがない");
    } else {
      for (const key of ["title", "date", "excerpt", "tags"]) {
        if (!fm[key])
          problems.push(`まとめ記事の Frontmatter に ${key} がない`);
      }
      if (fm.title && !fm.title.includes(`LAB第${n + 1}回`)) {
        problems.push(`まとめ記事の title に「LAB第${n + 1}回」がない`);
      }
      if (fm.tags && !fm.tags.includes("LAB"))
        problems.push("まとめ記事の tags に LAB がない");
      if (!fm.ogImage)
        problems.push(
          "まとめ記事に ogImage がない（generate-og-images.mjs --slug を実行）",
        );
      else if (!existsSync(join(ROOT, "src", "images", fm.ogImage))) {
        problems.push(
          `まとめ記事の ogImage の画像がない: src/images/${fm.ogImage}`,
        );
      }
    }
    for (const c of CATEGORIES) {
      if (!raw.includes(`href="/lab/${c}/v${n}/"`)) {
        problems.push(`まとめ記事に /lab/${c}/v${n}/ へのリンクがない`);
      }
    }
    if (/<html|<head|<body/i.test(raw))
      problems.push(
        "まとめ記事に <html>/<head>/<body> が入っている（本文だけにする）",
      );
    if (/[A-Za-z]:[\\/](gravity|Users|マイドライブ)/i.test(raw)) {
      problems.push("まとめ記事にローカルのパスが残っている");
    }
    if (/TODO|\{N\}/.test(raw))
      problems.push("まとめ記事に書きかけの印が残っている");
  }

  if (problems.length > 0) {
    console.log(`❌ LAB 第${n}回の点検: 問題 ${problems.length} 件`);
    for (const p of problems) console.log(`  - ${p}`);
    process.exitCode = 1;
  } else {
    console.log(
      `✅ LAB 第${n}回の点検: 問題なし（3 ページ・まとめ記事・一覧 3 つ・ハブ）`,
    );
  }
}

const args = parseArgs(process.argv.slice(2));
const cmd = args._[0];
try {
  if (cmd === "plan") cmdPlan(args);
  else if (cmd === "register") cmdRegister(args);
  else if (cmd === "check") cmdCheck(args);
  else {
    console.log(
      "使い方: node scripts/lab-weekly.mjs plan | register --meta <meta.json> | check --n <N>",
    );
    process.exitCode = 1;
  }
} catch (e) {
  console.error(`❌ ${e.message}`);
  process.exitCode = 1;
}
