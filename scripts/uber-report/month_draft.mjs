/**
 * 配達の「月まとめ」記事の下書きを実データから作る（公開はユーザーの確認の後だけ）。
 *
 * 使い方（hrun.sh 経由。作業フォルダはブログのリポジトリ）:
 *   node scripts/uber-report/month_draft.mjs                 次に作る月を選んで下書きを作る
 *   node scripts/uber-report/month_draft.mjs 2026-04         月を指定して下書きを作る
 *   node scripts/uber-report/month_draft.mjs --notify        作ったら Discord に知らせる（定期実行用）
 *   node scripts/uber-report/month_draft.mjs 2026-04 --out-dir <フォルダ>   試し（下書きの置き場を変える。知らせない）
 *   node scripts/uber-report/month_draft.mjs --status        月ごとの状態だけ表示する
 *   node scripts/uber-report/month_draft.mjs --publish 2026-04   下書きを記事へ移す（確認の後だけ）
 *
 * 次に作る月: 月まとめ（公開済み・下書き）がまだ無い一番古い月のうち、その月の最終日を含む週の
 * 週まとめ（*_uber_weekly_summary_w*.html）が公開済みのもの。週まとめの後追いの順に合わせるため。
 * 数字は month_calc.py（GP の docs/uber/image_analysis_log.csv）から。考察はデータから言えることだけ書く。
 */
import { spawnSync } from "child_process";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from "fs";
import { dirname, join, resolve } from "path";
import { fileURLToPath } from "url";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, "..", "..");
const CSV =
  process.env.UBER_CSV ||
  "H:/gravity/projects/gravity-portal/docs/uber/image_analysis_log.csv";
const DRAFT_DIR = join(ROOT, "drafts", "uber-monthly");
const ARTICLES = join(ROOT, "src", "articles");
const IMAGES = join(ROOT, "src", "images");
const NOTIFY_PS1 = "H:/gravity/.agent/scripts/routine-notify.ps1";
const NOTIFY_DIR = "H:/gravity/.agent/tmp/routines";
const DOW = "月火水木金土日";

const log = (...a) => console.log("[uber-monthly]", ...a);

// ---------- 数字の形 ----------
const yen = (n) => `${Number(n || 0).toLocaleString("ja-JP")} 円`;
const yenS = (n) => `¥${Number(n || 0).toLocaleString("ja-JP")}`;
const signed = (n) =>
  `${n >= 0 ? "＋" : "−"}${Math.abs(n).toLocaleString("ja-JP")}`;
/** 0.5 を切り上げて整数（calc.py の r() と同じ） */
const r = (x) => Math.floor(x + 0.5 + 1e-9);
const hm = (min) => `${Math.floor(min / 60)} 時間 ${min % 60} 分`;
const hmShort = (min) =>
  `${Math.floor(min / 60)}h ${String(min % 60).padStart(2, "0")}m`;
const pct = (a, b) => (b ? ((a / b) * 100).toFixed(1) : "0.0");
const md = (iso) => `${Number(iso.slice(5, 7))}/${Number(iso.slice(8, 10))}`;
const ymOf = (iso) => iso.slice(0, 7);
const compact = (s) => s.replace(/-/g, "");

// ---------- 月の状態 ----------
function lastDay(ym) {
  const [y, m] = ym.split("-").map(Number);
  return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
}
function nextYm(ym) {
  const [y, m] = ym.split("-").map(Number);
  return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, "0")}`;
}
/** その月の最終日を含む週（月曜始まり）の日曜日 */
function lastWeekSunday(ym) {
  const d = new Date(`${lastDay(ym)}T00:00:00Z`);
  const dow = (d.getUTCDay() + 6) % 7; // 月=0
  d.setUTCDate(d.getUTCDate() + (6 - dow));
  return d.toISOString().slice(0, 10);
}
function publishedPath(ym) {
  const dir = join(ARTICLES, compact(ym));
  if (!existsSync(dir)) return null;
  const f = readdirSync(dir).find((n) =>
    n.endsWith("_uber_monthly_summary.html"),
  );
  return f ? join(dir, f) : null;
}
const draftHtmlPath = (ym, dir = DRAFT_DIR) =>
  join(dir, `${compact(lastDay(ym))}_uber_monthly_summary.html`);
const imageName = (ym) => `Uber_Monthly_${compact(ym)}.webp`;

/** 公開済みの週まとめの一番新しい日付（ファイル名の YYYYMMDD） */
function latestWeeklyDate() {
  let latest = "";
  for (const ym of readdirSync(ARTICLES)) {
    const dir = join(ARTICLES, ym);
    if (!/^\d{6}$/.test(ym)) continue;
    for (const n of readdirSync(dir)) {
      const m = /^(\d{4})(\d{2})(\d{2})_uber_weekly_summary_w\d+\.html$/.exec(
        n,
      );
      if (m) {
        const iso = `${m[1]}-${m[2]}-${m[3]}`;
        if (iso > latest) latest = iso;
      }
    }
  }
  return latest;
}
/** CSV に記録がある月（古い順）と、Uber の配達（日別・週計の件数）がある月 */
function csvMonths() {
  const set = new Set();
  const withUber = new Set();
  for (const line of readFileSync(CSV, "utf8").split(/\r?\n/).slice(1)) {
    // 列: OriginalName,Date,Type,ODO,TRIP,AVG,Sales,Net,Promo,Tip,Deliveries,...（Notes は 15 列目なので前の列は分けてよい）
    const c = line.split(",");
    const m = /^(\d{4}-\d{2})-\d{2}/.exec(c[1] || "");
    if (!m) continue;
    set.add(m[1]);
    if ((c[2] === "Uber" || c[2] === "Uber_Weekly") && Number(c[10]) > 0) {
      withUber.add(m[1]);
    }
  }
  return { months: [...set].sort(), withUber };
}
function monthStatuses() {
  const now = new Date();
  const thisYm = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
  const latestWeekly = latestWeeklyDate();
  const { months, withUber } = csvMonths();
  return months
    .filter((ym) => ym < thisYm) // 終わった月だけ
    .map((ym) => {
      const sunday = lastWeekSunday(ym);
      let state;
      if (!withUber.has(ym)) state = "Uber の配達なし（作らない）";
      else if (publishedPath(ym)) state = "公開済み";
      else if (existsSync(draftHtmlPath(ym))) state = "下書きあり";
      else if (latestWeekly >= sunday) state = "作れる";
      else state = `週まとめ待ち（${md(sunday)} の週まで）`;
      return { ym, state };
    });
}

// ---------- 集計（month_calc.py） ----------
function calc(ym) {
  const res = spawnSync(
    "python",
    // -B: calc.py を読み込むときに __pycache__ を作らない
    ["-I", "-B", "-X", "utf8", join(HERE, "month_calc.py"), CSV, ym],
    { encoding: "utf8", env: { ...process.env, PYTHONIOENCODING: "utf-8" } },
  );
  if (res.status !== 0) {
    throw new Error(
      `month_calc.py が失敗しました: ${res.stderr || res.stdout}`,
    );
  }
  return JSON.parse(res.stdout);
}

// ---------- 記事の組み立て ----------
const th = (cells) =>
  `<tr>\n${cells.map((c) => `      <th align="left">${c}</th>`).join("\n")}\n    </tr>`;
const tr = (cells) =>
  `    <tr>\n${cells.map((c) => `      <td align="left">${c}</td>`).join("\n")}\n    </tr>`;
const table = (head, rows) =>
  `<table>\n  <thead>\n    ${th(head)}\n  </thead>\n  <tbody>\n${rows.join("\n")}\n  </tbody>\n</table>`;

function buildArticle(d) {
  const [y, m] = d.month.split("-").map(Number);
  const u = d.uber;
  const h = u.minutes / 60;
  const next = Number(nextYm(d.month).slice(5));
  const best = d.best_day;
  const prev = d.prev?.uber || null;
  const pm = prev ? Number(d.prev.month.slice(5)) : null;

  const title = `📅 ${m}月の配達まとめ：${u.days}日・${u.count}件で${yenS(u.sales)}、時給${yenS(u.hourly)}（${y}年${m}月）`;
  const excerpt = `${y}年${m}月のフードデリバリー配達の月まとめ。Uber ${u.days}日・${u.count}件・${hm(u.minutes).replace(/ /g, "")}で${yenS(u.sales)}（時給${yenS(u.hourly)}）。週ごと・曜日ごとの実績、クエストの内訳、出前館とガソリン代を引いた手取りの目安まで実データでふり返ります。`;

  const parts = [];
  parts.push(`<!--
title: ${title}
date: ${d.last} 23:50
excerpt: ${excerpt}
tags: ["月報","Uber"]
-->`);
  parts.push(`<img
  src="/blog/images/${imageName(d.month)}"
  alt="${y}年${m}月 配達の月まとめ"
  style="width: 100%; border-radius: 8px; margin-bottom: 1em"
/>`);
  let intro = `${y}年${m}月（${m}/1〜${md(d.last)}）の配達の月まとめです。Uberは${u.days}日・${u.count}件・${hm(u.minutes).replace(/ /g, "")}を走り、売上は${yenS(u.sales)}（時給${yenS(u.hourly)}）でした。`;
  if (prev)
    intro += `前の月（${pm}月・${yenS(prev.sales)}）と比べると${signed(u.sales - prev.sales)}円です。`;
  if (best)
    intro += `いちばん売上が多かったのは${md(best.date)}（${best.dow}）の${yenS(best.sales)}でした。`;
  parts.push(
    `<p>\n  ${intro}\n</p>\n<p>※この記事はAI（Claude）を活用して作成しています。</p>\n<hr />`,
  );

  // 月の実績
  const ph = (v) => (h ? yen(r(v / h)) : "-");
  const pc = (v) => (u.count ? yen(r(v / u.count)) : "-");
  parts.push(`<h2>📊 ${m}月の稼働実績</h2>
${table(
  ["項目", "合計（Total）", "正味（Net）", "プロモ（Promo）", "チップ（Tip）"],
  [
    tr([
      "<strong>売上</strong>",
      `<strong>${yen(u.sales)}</strong>`,
      yen(u.net),
      yen(u.promo),
      yen(u.tip),
    ]),
    tr(["<strong>配達件数</strong>", `${u.count} 件`, "-", "-", "-"]),
    tr(["<strong>稼働日数</strong>", `${u.days} 日`, "-", "-", "-"]),
    tr(["<strong>オンライン時間</strong>", hm(u.minutes), "-", "-", "-"]),
    tr([
      "<strong>時給換算</strong>",
      `<strong>${ph(u.sales)}</strong>`,
      ph(u.net),
      ph(u.promo),
      ph(u.tip),
    ]),
    tr([
      "<strong>件数単価</strong>",
      `<strong>${pc(u.sales)}</strong>`,
      pc(u.net),
      pc(u.promo),
      pc(u.tip),
    ]),
  ],
)}
<p>
  ※時間は、${m}月の中に丸ごと入る週はアプリの週の画面の値（オンラインにしたが注文が鳴らなかった時間も含みます）、月をまたぐ週は日別の画面の合計です。${u.weeks_from_weekly ? `日別の記録が無い週（${u.weeks_from_weekly}週）は週の画面の値で補っています。` : ""}
</p>`);

  // 週ごと
  const weekRows = d.weeks.map((w) => {
    const s = w.start < d.first ? d.first : w.start;
    const e = w.end > d.last ? d.last : w.end;
    const label = `${md(s)}〜${md(e)}${w.from_weekly ? "（週の画面）" : ""}`;
    return tr([
      label,
      yen(w.sales),
      yen(w.net),
      yen(w.promo),
      `${w.count} 件`,
      hm(w.minutes),
      w.hourly ? yen(w.hourly) : "-",
    ]);
  });
  const clipped = d.weeks.some((w) => w.start < d.first || w.end > d.last);
  parts.push(`<h2>📅 週ごとの実績</h2>
${table(["週（月曜始まり）", "売上", "正味", "プロモ", "件数", "時間", "時給"], weekRows)}${clipped ? `\n<p>※月をまたぐ週は、${m}月の日の分だけを数えています。</p>` : ""}`);

  // 曜日ごと
  const dowRows = d.by_dow.map((x) =>
    x.days
      ? tr([
          `${x.dow}曜日`,
          `${x.days} 日`,
          yen(x.sales),
          `${x.count} 件`,
          hm(x.minutes),
          x.hourly ? yen(x.hourly) : "-",
        ])
      : tr([`${x.dow}曜日`, "-", "-", "-", "-", "Uberは配達なし"]),
  );
  parts.push(`<h2>🗓️ 曜日ごとの実績</h2>
${table(["曜日", "日数", "売上", "件数", "時間", "時給"], dowRows)}`);

  // クエスト
  if (d.quests.length || d.quest_other) {
    const qRows = d.quests.map((q) =>
      tr([`${q.name}クエスト`, yen(q.amount), `${pct(q.amount, u.promo)}%`]),
    );
    if (d.quest_other)
      qRows.push(
        tr([
          "その他（明細のメモに無いプロモ）",
          yen(d.quest_other),
          `${pct(d.quest_other, u.promo)}%`,
        ]),
      );
    qRows.push(
      tr([
        "<strong>合計</strong>",
        `<strong>${yen(u.promo)}</strong>`,
        `売上の${pct(u.promo, u.sales)}%`,
      ]),
    );
    parts.push(`<h2>🎯 プロモ（クエスト）の内訳</h2>
${table(["クエスト", "金額", "プロモの中の割合"], qRows)}`);
  }

  // 出前館・RocketNow・ガソリン代
  const f = d.fuel;
  const cRows = [tr(["Uber", yen(u.sales), `${u.days}日・${u.count}件`])];
  if (d.demaecan.days)
    cRows.push(
      tr([
        "出前館",
        yen(d.demaecan.sales),
        `${d.demaecan.days}日・${d.demaecan.count}件`,
      ]),
    );
  if (d.rocketnow.days)
    cRows.push(
      tr([
        "ロケットナウ",
        yen(d.rocketnow.sales),
        `${d.rocketnow.days}日・${d.rocketnow.count}件`,
      ]),
    );
  cRows.push(
    tr([
      "<strong>売上の合計</strong>",
      `<strong>${yen(d.gross)}</strong>`,
      "-",
    ]),
  );
  cRows.push(
    tr([
      "ガソリン代",
      `−${yen(f.yen)}`,
      `${f.times}回・${f.liters}L${f.kmpl_min ? `（燃費${f.kmpl_min}〜${f.kmpl_max}km/L）` : ""}`,
    ]),
  );
  cRows.push(
    tr([
      "<strong>ガソリン代を引いた額</strong>",
      `<strong>${yen(d.after_fuel)}</strong>`,
      "-",
    ]),
  );
  let costNote = "";
  if (d.expenses.length) {
    costNote = `\n<p>（参考）この月のほかの経費: ${d.expenses.map((x) => `${md(x.date)} ${yenS(x.yen)}${x.notes ? `（${x.notes}）` : ""}`).join("、")}。上の表には入れていません。</p>`;
  }
  parts.push(`<h2>🛵 ほかのアプリとガソリン代を合わせると</h2>
${table(["項目", "金額", "メモ"], cRows)}${costNote}`);

  // 前の月
  if (prev) {
    const row = (label, a, b, unit = "円") =>
      tr([
        label,
        unit === "円" ? yen(a) : `${a} ${unit}`,
        unit === "円" ? yen(b) : `${b} ${unit}`,
        `${signed(b - a)} ${unit}`,
      ]);
    parts.push(`<h2>🔁 前の月（${pm}月）との比べ</h2>
${table(
  ["項目", `${pm}月`, `${m}月`, "差"],
  [
    row("売上", prev.sales, u.sales),
    row("正味", prev.net, u.net),
    row("プロモ", prev.promo, u.promo),
    row("件数", prev.count, u.count, "件"),
    row("稼働日数", prev.days, u.days, "日"),
    tr([
      "オンライン時間",
      hm(prev.minutes),
      hm(u.minutes),
      `${u.minutes >= prev.minutes ? "＋" : "−"}${hm(Math.abs(u.minutes - prev.minutes))}`,
    ]),
    row("時給", prev.hourly, u.hourly),
    row("正味の時給", prev.net_hourly, u.net_hourly),
    row("件数単価", prev.unit, u.unit),
  ],
)}`);
  }

  // データから言えること
  const notes = [];
  if (best) {
    notes.push([
      `いちばんの日は${md(best.date)}（${best.dow}）`,
      `${md(best.date)}（${best.dow}）の${yenS(best.sales)}（${best.count}件・時給${yenS(best.hourly)}）が${m}月でいちばん売上の多い日で、月の売上の${pct(best.sales, u.sales)}%にあたります。`,
    ]);
  }
  const worked = d.by_dow.filter((x) => x.days && x.hourly);
  if (worked.length >= 2) {
    const top = worked.reduce((a, b) => (b.hourly > a.hourly ? b : a));
    const low = worked.reduce((a, b) => (b.hourly < a.hourly ? b : a));
    notes.push([
      `時給がいちばん高かったのは${top.dow}曜日`,
      `曜日ごとの時給は${top.dow}曜日の${yenS(top.hourly)}（${top.days}日）がいちばん高く、${low.dow}曜日の${yenS(low.hourly)}（${low.days}日）がいちばん低くなりました。`,
    ]);
  }
  if (u.promo && d.quests.length) {
    const q = d.quests[0];
    notes.push([
      `プロモは売上の${pct(u.promo, u.sales)}%`,
      `プロモの合計は${yenS(u.promo)}で、いちばん大きいのは${q.name}クエストの${yenS(q.amount)}（プロモの${pct(q.amount, u.promo)}%）でした。プロモを除いた正味の時給は${yenS(u.net_hourly)}です。`,
    ]);
  }
  if (d.weeks.length >= 2) {
    const tw = d.weeks.reduce((a, b) => (b.sales > a.sales ? b : a));
    notes.push([
      "いちばん売上の多い週",
      `週ごとでは${md(tw.start < d.first ? d.first : tw.start)}〜${md(tw.end > d.last ? d.last : tw.end)}の週が${yenS(tw.sales)}（${tw.count}件）でいちばん多く、月の売上の${pct(tw.sales, u.sales)}%を占めました。`,
    ]);
  }
  if (prev) {
    notes.push([
      `前の月より時給${signed(u.hourly - prev.hourly)}円`,
      `時給は${pm}月の${yenS(prev.hourly)}から${yenS(u.hourly)}へ${signed(u.hourly - prev.hourly)}円、正味の時給は${yenS(prev.net_hourly)}から${yenS(u.net_hourly)}へ${signed(u.net_hourly - prev.net_hourly)}円でした。件数は${signed(u.count - prev.count)}件です。`,
    ]);
  }
  parts.push(`<hr />
<h2>💡 データから見えること</h2>
${notes.map(([h3, p], i) => `<h3>${i + 1}. ${h3}</h3>\n<p>\n  ${p}\n</p>`).join("\n")}
<hr />
<p>
  ${m}月は${u.days}日・${u.count}件で${yenS(u.sales)}、ガソリン代を引いて${yenS(d.after_fuel)}でした。記事の最後に、来月（${next}月）の季節に合わせた配達の装備を載せています。
</p>`);
  return { title, html: parts.join("\n") + "\n" };
}

// ---------- 絵 ----------
function renderImage(d, outPath) {
  const [, m] = d.month.split("-").map(Number);
  const u = d.uber;
  const prev = d.prev?.uber;
  const top2 = d.quests
    .slice(0, 2)
    .map((q) => `${q.name} ${yenS(q.amount)}`)
    .join(" + ");
  const card = {
    out: outPath,
    kind: "monthly",
    weekLabel: `${m}月 月間まとめ`,
    period: `${m}/1 - ${md(d.last)}`,
    activeDays: `${u.days}日稼働`,
    amount: yenS(u.sales),
    diffText: prev
      ? `前月比 ${u.sales >= prev.sales ? "+" : "−"}${yenS(Math.abs(u.sales - prev.sales))}`
      : "",
    deliveries: u.count,
    unitPrice: yenS(u.unit),
    hours: hmShort(u.minutes),
    hourly: yenS(u.hourly),
    netHourly: yenS(u.net_hourly),
    highlight: top2,
    chartTitle: "週ごとの売上（月曜始まり）",
    breakdown: { net: u.net, promo: u.promo, tip: u.tip },
    daily: d.weeks.map((w) => ({
      label: `${md(w.start < d.first ? d.first : w.start)}〜`,
      dow: "",
      total: w.sales,
      net: w.net,
      promo: w.promo,
      tip: w.tip,
      count: w.count,
    })),
  };
  const manifest = join(dirname(outPath), `.cards_${compact(d.month)}.json`);
  writeFileSync(manifest, JSON.stringify([card], null, 2));
  const res = spawnSync(
    process.execPath,
    [join(HERE, "render_card.mjs"), "--manifest", manifest],
    {
      encoding: "utf8",
    },
  );
  unlinkSync(manifest);
  if (res.status !== 0)
    throw new Error(
      `render_card.mjs が失敗しました: ${res.stderr || res.stdout}`,
    );
}

// ---------- 知らせる ----------
function notify(d, draftPath) {
  const [, m] = d.month.split("-").map(Number);
  mkdirSync(NOTIFY_DIR, { recursive: true });
  const bodyPath = join(NOTIFY_DIR, `uber-monthly-${compact(d.month)}.txt`);
  const body = [
    `🚴 ${m}月の配達まとめの下書きができました`,
    `売上 ${yenS(d.uber.sales)}・${d.uber.count}件・時給 ${yenS(d.uber.hourly)}`,
    `下書き: ${draftPath.replace(/\//g, "\\")}`,
    `公開するときは Claude に「${m}月の月まとめを公開して」と頼んでください（見た目を確かめてから公開します）。`,
  ].join("\n");
  writeFileSync(bodyPath, body, "utf8");
  const res = spawnSync(
    "pwsh",
    [
      "-NoProfile",
      "-File",
      NOTIFY_PS1,
      "-BodyFile",
      bodyPath,
      "-NoToast",
      "-NoMail",
    ],
    { encoding: "utf8" },
  );
  log(
    `Discord への知らせ: ${(res.stdout || "").trim().replace(/\r?\n/g, " / ")}`,
  );
  if (res.status !== 0)
    log(`⚠️ 知らせに失敗しました（終了コード ${res.status}）`);
}

// ---------- 公開（下書き → 記事） ----------
function publish(ym) {
  const src = draftHtmlPath(ym);
  const img = join(DRAFT_DIR, imageName(ym));
  if (!existsSync(src)) throw new Error(`下書きがありません: ${src}`);
  const destDir = join(ARTICLES, compact(ym));
  mkdirSync(destDir, { recursive: true });
  const dest = join(
    destDir,
    `${compact(lastDay(ym))}_uber_monthly_summary.html`,
  );
  renameSync(src, dest);
  if (existsSync(img)) {
    copyFileSync(img, join(IMAGES, imageName(ym)));
    unlinkSync(img);
  }
  log(
    `✅ 公開の形にしました: ${dest}（絵 src/images/${imageName(ym)}）。node build.mjs で確かめてから push してください`,
  );
}

// ---------- 入口 ----------
function main() {
  const args = process.argv.slice(2);
  const flag = (n) => args.includes(n);
  const opt = (n) => {
    const i = args.indexOf(n);
    return i >= 0 ? args[i + 1] : null;
  };
  const ymArg = args.find(
    (a) => /^\d{4}-\d{2}$/.test(a) && a !== opt("--publish"),
  );
  const t0 = Date.now();
  log(`開始 ${new Date().toLocaleString("ja-JP")}`);

  if (flag("--status")) {
    for (const s of monthStatuses()) log(`${s.ym}: ${s.state}`);
    return;
  }
  if (opt("--publish")) {
    publish(opt("--publish"));
    return;
  }

  const outDir = opt("--out-dir") ? resolve(opt("--out-dir")) : DRAFT_DIR;
  let ym = ymArg;
  if (!ym) {
    const ready = monthStatuses().find((s) => s.state === "作れる");
    if (!ready) {
      log(
        "作れる月はありません（すべて公開済み・下書きあり・週まとめ待ちのどれか）",
      );
      for (const s of monthStatuses()) log(`  ${s.ym}: ${s.state}`);
      return;
    }
    ym = ready.ym;
  }
  log(`${ym} の下書きを作ります`);
  const data = calc(ym);
  if (!data.uber.count) {
    log(`${ym} は Uber の配達の記録がありません。作りません`);
    return;
  }
  mkdirSync(outDir, { recursive: true });
  const { title, html } = buildArticle(data);
  const htmlPath = draftHtmlPath(ym, outDir);
  writeFileSync(htmlPath, html, "utf8");
  renderImage(data, join(outDir, imageName(ym)));
  log(`✅ 下書き: ${htmlPath}`);
  log(`   題名: ${title}`);
  if (flag("--notify") && outDir === DRAFT_DIR) notify(data, htmlPath);
  log(`終了（${((Date.now() - t0) / 1000).toFixed(1)} 秒）`);
}

try {
  main();
} catch (e) {
  console.error("[uber-monthly] ❌", e.message || e);
  process.exit(1);
}
