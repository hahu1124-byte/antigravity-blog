// ==========================================
// ブログ・GAME・LAB・機種ページの共通の枠（上の帯・下のバー・メニュー）
// このファイルを公開 HTML へ注入する唯一の正本とする。
// 見た目は src/styles/site-shell.css（GP の src/app/site-shell.css と同じファイル）、
// 並び・絵・保存の名前は GP の src/components/SiteNav.tsx とそろえる
// ==========================================

import { readFileSync } from "fs";
import { createHash } from "crypto";
import { resolve, dirname } from "path";
import { fileURLToPath } from "url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const UPDATES_DATA_PATH = resolve(
  __dirname,
  "../../src/static-pages/updates/updates-data.json",
);
const SHELL_CSS_PATH = resolve(__dirname, "../../src/styles/site-shell.css");

let cachedVersion = null;
let cachedHeaderBlock = null;
let cachedUpdatesHash = null;
let cachedShellCss = null;

/** 更新履歴（版）と枠の見た目のハッシュ。どちらかが変わったら、枠を入れるページを作り直す */
export function getUpdatesDataHash() {
  if (cachedUpdatesHash !== null) return cachedUpdatesHash;
  try {
    cachedUpdatesHash = createHash("sha256")
      .update(readFileSync(UPDATES_DATA_PATH, "utf-8"))
      .update(shellCss())
      .digest("hex")
      .slice(0, 12);
  } catch {
    cachedUpdatesHash = "";
  }
  return cachedUpdatesHash;
}

function getLatestVersion() {
  if (cachedVersion !== null) return cachedVersion;
  try {
    const raw = readFileSync(UPDATES_DATA_PATH, "utf-8");
    const data = JSON.parse(raw);
    if (Array.isArray(data) && data.length > 0) {
      if (
        data[0].sections &&
        data[0].sections[0] &&
        data[0].sections[0].version
      ) {
        cachedVersion = data[0].sections[0].version;
        return cachedVersion;
      }
      const match = data[0].title?.match(/v\d+\.\d+(\.\d+)?/);
      if (match) {
        cachedVersion = match[0];
        return cachedVersion;
      }
    }
  } catch (e) {
    console.warn("updates-data.json の読み取りに失敗しました:", e);
  }
  cachedVersion = "v0.11.1";
  return cachedVersion;
}

/** 色の決まりと枠の CSS。機種 DB の一覧（iframe の中）にも同じ色を渡すために使う */
export function shellCss() {
  cachedShellCss ??= readFileSync(SHELL_CSS_PATH, "utf-8");
  return cachedShellCss;
}

/** 枠の無いページ（iframe の道具・静的ページ）が <head> に書く目印。ビルドで pageColorsBlock() に替わる */
export const PAGE_COLORS_PLACEHOLDER = "<!-- gp-page:colors -->";
const SHELL_FRAME_MARKER = "/* --- 上の帯 --- */";

/** 色の決まり（枠の見た目は除く）と、選ばれている明るさに合わせるスクリプト。
 *  GP のページの中（iframe）で開いていても、GP 側で切り替えた明るさに storage の知らせで付いていく */
export function pageColorsBlock() {
  const end = shellCss().indexOf(SHELL_FRAME_MARKER);
  if (end === -1)
    throw new Error(
      `site-shell.css に「${SHELL_FRAME_MARKER}」がありません（色と枠の境目）`,
    );
  return `<style>${shellCss().slice(0, end).trim()}</style>
<script>(function(){function set(){var light=false;try{light=localStorage.getItem('gp-theme')==='light'&&localStorage.getItem('gp-ui-preference')!=='space'}catch(e){}document.documentElement.setAttribute('data-theme',light?'light':'dark')}set();addEventListener('storage',set)})()</script>`;
}

/** 目印のあるページに色を入れる。目印が無ければそのまま返す */
export function insertPageColors(html) {
  return html.replace(PAGE_COLORS_PLACEHOLDER, () => pageColorsBlock());
}

const NAV_LINKS = [
  { href: "/tools/machine-db/", label: "機種" },
  { href: "/tools/", label: "ツール" },
  { href: "/game/", label: "GAME" },
  { href: "/lab/", label: "LAB" },
  { href: "/blog/", label: "ブログ" },
];

const ICONS = {
  home: "M4 11.5 12 5l8 6.5V20h-5.5v-5h-5v5H4z",
  machine:
    "M7.5 3.5h9A2.5 2.5 0 0 1 19 6v12a2.5 2.5 0 0 1-2.5 2.5h-9A2.5 2.5 0 0 1 5 18V6a2.5 2.5 0 0 1 2.5-2.5zM12 7a3 3 0 1 0 0 6 3 3 0 0 0 0-6zM9 17h6",
  tools:
    "M4 4h6.5v6.5H4zM13.5 4H20v6.5h-6.5zM4 13.5h6.5V20H4zM13.5 13.5H20V20h-6.5z",
  blog: "M5 4h14v16H5zM8.5 8.5h7M8.5 12h7M8.5 15.5h4",
  menu: "M5 7h14M5 12h14M5 17h14",
  view: "M4 7h9M17 7h3M4 17h3M11 17h9M15 4.8v4.4M9 14.8v4.4",
};

const iconSvg = (name) =>
  `<svg class="gp-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="${ICONS[name]}"/></svg>`;

const barLink = (href, label, icon) =>
  `<a href="${href}" data-gp-nav>${iconSvg(icon)}${label}</a>`;

const segment = (label, name, options) =>
  `<p>${label}</p><div class="gp-seg">${options
    .map(
      ([value, text]) =>
        `<button type="button" data-gp-${name}="${value}" aria-pressed="false">${text}</button>`,
    )
    .join("")}</div>`;

/** 枠の HTML・スタイル・切り替えのスクリプトをまとめて返す（1 ビルド内メモ化） */
export function gpHeaderBlock() {
  if (cachedHeaderBlock !== null) return cachedHeaderBlock;
  cachedHeaderBlock = `<!-- gp-canonical-header:start -->
<header class="gp-head gp-blog-header" data-gp-canonical-header>
  <div class="gp-head-in">
    <a href="/" class="gp-logo">Gravity Portal<small>${getLatestVersion()}</small></a>
    <nav class="gp-nav" aria-label="主なページ">${NAV_LINKS.map((l) => `<a href="${l.href}" data-gp-nav>${l.label}</a>`).join("")}</nav>
    <div class="gp-head-end" id="gpMenuBox">
      <button type="button" class="gp-btn gp-head-menu" data-gp-menu-button aria-expanded="false" aria-controls="gpMenuPanel">${iconSvg("view")}表示</button>
      <div class="gp-menu-back" id="gpMenuBack" hidden></div>
      <div class="gp-menu" id="gpMenuPanel" role="group" aria-label="表示とメニュー" hidden>
        ${segment("明るさ", "theme", [
          ["dark", "暗い"],
          ["light", "明るい"],
        ])}
        ${segment("背景", "ui", [
          ["classic", "標準"],
          ["space", "Space（星）"],
        ])}
        <div class="gp-menu-links"><a href="/game/" class="gp-only-phone">GAME</a><a href="/lab/" class="gp-only-phone">LAB</a><a href="/guide/">初心者ガイド</a><a href="/updates/">更新履歴</a><a href="https://x.com/hahu1124" target="_blank" rel="noopener noreferrer">X</a><a href="https://note.com/hahu1124" target="_blank" rel="noopener noreferrer">Note</a><a href="/admin/" id="gpAdminLink" hidden>管理ページ</a></div>
      </div>
      <nav class="gp-bar" aria-label="主なページ（下のバー）">${barLink("/", "ホーム", "home")}${barLink("/tools/machine-db/", "機種", "machine")}${barLink("/tools/", "ツール", "tools")}${barLink("/blog/", "ブログ", "blog")}<button type="button" data-gp-menu-button aria-expanded="false" aria-controls="gpMenuPanel">${iconSvg("menu")}メニュー</button></nav>
    </div>
  </div>
</header>
<style id="gpCanonicalHeaderStyles">
${shellCss()}
html{overflow-x:clip}
.gp-blog-header{z-index:1000}
body.gp-ui-shell{min-height:100vh;background:var(--gp-bg)!important}
body.gp-ui-shell>#gp-hero-bg{position:fixed;inset:0;width:100vw;height:100vh;z-index:0;pointer-events:none;overflow:hidden;opacity:0;transition:opacity 1s ease-in-out}
body.gp-ui-shell>#gp-hero-bg.visible{opacity:1;background:radial-gradient(circle at 20% 15%,rgba(124,127,242,.14),transparent 38%),radial-gradient(circle at 80% 70%,rgba(56,189,248,.1),transparent 42%),#070911}
.gp-space-canvas{display:block;width:100%;height:100%}
body.gp-ui-shell>:where(:not(#gp-hero-bg)){position:relative;z-index:1}
body.gp-ui-shell>.gp-blog-header{position:sticky;top:0;z-index:1000}
html[data-gp-ui-active="space"] body.gp-ui-shell{--bg-primary:#070911;--bg-secondary:#10131f;--bg-card:#181b2a;--text-primary:#f1f3fc;--text-secondary:#aab3c8;--text-muted:#7f8ba8;--border:rgba(180,190,220,.14);--lab-bg:#070911;--lab-bg-card:#181b2a;--lab-bg-table:#151827;--lab-border:#343a4d;--lab-text:#f1f3fc;--lab-text-muted:#9aa5be;--game-bg:#070911;--game-bg-secondary:#181b2a;--game-border:rgba(180,190,220,.14);--game-text:#f1f3fc;--game-text-secondary:#aab3c8;--game-text-muted:#7f8ba8;background:#070911!important;color:#f1f3fc;color-scheme:dark}
body.gp-ui-shell .tool-card:not(a){background:rgba(24,27,40,.76)!important;backdrop-filter:blur(14px);-webkit-backdrop-filter:blur(14px)}
[data-theme="light"] body.gp-ui-shell .tool-card:not(a){background:rgba(255,255,255,.76)!important}
</style>
<script id="gpCanonicalHeaderScript">
(function(){
    document.body.classList.add('gp-ui-shell');
    var root=document.documentElement;
    // 明るさを選んでいない人は暗い表示。印が無いと、端末の設定が明るい人だけ一部の色が明るくなる
    if(!root.getAttribute('data-theme'))root.setAttribute('data-theme','dark');
    var path=location.pathname;
    // GAME の中（遊ぶ画面）には下のバーを出さない。操作ボタンと重なるため
    if(/^\\/game\\/[^/]+/.test(path))root.setAttribute('data-gp-bar','off');
    // いま見ているページに当たる入口に印を付ける。機種ページは「機種」
    var here=path.indexOf('/machine-db/')===0?'/tools/machine-db/':path;
    document.querySelectorAll('[data-gp-nav]').forEach(function(a){
        var href=a.getAttribute('href');
        var isHere=href==='/'?here==='/':here.indexOf(href)===0&&!(href==='/tools/'&&here.indexOf('/tools/machine-db/')===0);
        if(isHere)a.setAttribute('aria-current','page');
    });
    var box=document.getElementById('gpMenuBox');
    var panel=document.getElementById('gpMenuPanel');
    var back=document.getElementById('gpMenuBack');
    var buttons=box.querySelectorAll('[data-gp-menu-button]');
    function setOpen(open){
        panel.hidden=!open;back.hidden=!open;
        buttons.forEach(function(b){b.setAttribute('aria-expanded',String(open))});
    }
    buttons.forEach(function(b){b.addEventListener('click',function(){setOpen(panel.hidden)})});
    back.addEventListener('click',function(){setOpen(false)});
    document.addEventListener('click',function(e){if(!box.contains(e.target))setOpen(false)});
    document.addEventListener('keydown',function(e){if(e.key==='Escape')setOpen(false)});
    // GP 本体で管理者と判定されたときだけ SiteNav が残す印（リンクを出すだけ。/admin の認証はそのまま）
    try{if(localStorage.getItem('gp-admin-link')==='1')document.getElementById('gpAdminLink').hidden=false}catch(e){}
    function save(key,value){try{localStorage.setItem(key,value)}catch(e){}}
    function press(name,value){panel.querySelectorAll('[data-gp-'+name+']').forEach(function(b){b.setAttribute('aria-pressed',String(b.getAttribute('data-gp-'+name)===value))})}
    var ui='classic';
    try{if(localStorage.getItem('gp-ui-preference')==='space')ui='space'}catch(e){}
    press('ui',ui);
    press('theme',root.getAttribute('data-theme')==='light'?'light':'dark');
    panel.addEventListener('click',function(e){
        var button=e.target.closest('button');
        if(!button)return;
        var theme=button.getAttribute('data-gp-theme');
        var nextUi=button.getAttribute('data-gp-ui');
        if(theme){root.setAttribute('data-theme',theme);save('gp-theme',theme);press('theme',theme)}
        if(nextUi){save('gp-ui-preference',nextUi);press('ui',nextUi);window.dispatchEvent(new CustomEvent('gp-ui-change',{detail:nextUi}))}
    });
})()
</script>
<!-- gp-canonical-header:end -->`;
  return cachedHeaderBlock;
}
