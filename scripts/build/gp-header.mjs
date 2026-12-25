// ==========================================
// ブログ・GAME・LAB・機種ページの共通の枠（上の帯・下のバー・メニュー）
// このファイルを公開 HTML へ注入する唯一の正本とする。
// 見た目は src/styles/site-shell.css、並び・文字・絵は src/styles/site-shell.json
// （どちらも GP の src/app/ と同じファイル。直すのは GP の方で、check-site-shell.mjs --copy で写す）。
// 保存の名前と動きは GP の src/components/SiteNav.tsx とそろえる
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
const shellJson = readFileSync(
  resolve(__dirname, "../../src/styles/site-shell.json"),
  "utf-8",
);
const SHELL = JSON.parse(shellJson);
/** PC の背景（回り続ける粒の渦）。GP の src/app/site-vortex.js と同じファイル。中身が変わったら住所の番号も変わる */
const vortexVersion = createHash("sha256")
  .update(readFileSync(resolve(__dirname, "../../src/scripts/site-vortex.js")))
  .digest("hex")
  .slice(0, 8);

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
      .update(shellJson)
      .update(vortexVersion)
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
<script>(function(){function set(){var light=false,still=false;try{light=localStorage.getItem('gp-theme')==='light'&&localStorage.getItem('gp-ui-preference')!=='space';still=localStorage.getItem('gp-motion')==='off'}catch(e){}document.documentElement.setAttribute('data-theme',light?'light':'dark');document.documentElement.setAttribute('data-gp-motion',still?'off':'on')}set();addEventListener('storage',set)})()</script>`;
}

/** 目印のあるページに色を入れる。目印が無ければそのまま返す */
export function insertPageColors(html) {
  return html.replace(PAGE_COLORS_PLACEHOLDER, () => pageColorsBlock());
}

/** ブログ側のページの住所は、最後に / を付けてそろえる（付けないと転送が 1 回入る） */
const pageHref = (href) =>
  href.startsWith("/") && !href.endsWith("/") ? `${href}/` : href;

const iconSvg = (name) => {
  const path = SHELL.icons[name];
  if (!path) throw new Error(`site-shell.json に絵「${name}」がありません`);
  return `<svg class="gp-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="${path}"/></svg>`;
};

/** ページに書いた絵の目印（gp-icon:名前）を、線の絵に替える */
export function insertIcons(html) {
  return html.replace(/<!-- gp-icon:([a-z]+) -->/g, (_, name) => iconSvg(name));
}

const navLink = ({ href, label, icon }) =>
  `<a href="${pageHref(href)}" data-gp-nav>${icon ? iconSvg(icon) : ""}${label}</a>`;

const menuLink = ({ href, label, phoneOnly }) =>
  `<a href="${pageHref(href)}"${phoneOnly ? ' class="gp-only-phone"' : ""}${
    href.startsWith("/") ? "" : ' target="_blank" rel="noopener noreferrer"'
  }>${label}</a>`;

const segment = (label, name, options, className = "") =>
  `<div${className ? ` class="${className}"` : ""}><p>${label}</p><div class="gp-seg">${options
    .map(
      ([value, text]) =>
        `<button type="button" data-gp-${name}="${value}" aria-pressed="false">${text}</button>`,
    )
    .join("")}</div></div>`;

/** 枠の HTML・スタイル・切り替えのスクリプトをまとめて返す（1 ビルド内メモ化） */
export function gpHeaderBlock() {
  if (cachedHeaderBlock !== null) return cachedHeaderBlock;
  cachedHeaderBlock = `<!-- gp-canonical-header:start -->
<header class="gp-head gp-blog-header" data-gp-canonical-header>
  <div class="gp-head-in">
    <a href="/" class="gp-logo">Gravity Portal<small>${getLatestVersion()}</small></a>
    <nav class="gp-nav" aria-label="主なページ">${SHELL.nav.map(navLink).join("")}</nav>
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
        ${segment(
          "動き",
          "motion",
          [
            ["on", "あり"],
            ["off", "なし"],
          ],
          "gp-only-pc",
        )}
        <div class="gp-menu-links">${SHELL.menu.map(menuLink).join("")}<a href="/admin/" id="gpAdminLink" hidden>管理ページ</a></div>
      </div>
      <nav class="gp-bar" aria-label="主なページ（下のバー）">${SHELL.bar.map(navLink).join("")}<button type="button" data-gp-menu-button aria-expanded="false" aria-controls="gpMenuPanel">${iconSvg("menu")}メニュー</button></nav>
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
    try{if(localStorage.getItem('gp-motion')==='off')root.setAttribute('data-gp-motion','off')}catch(e){}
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
    press('motion',root.getAttribute('data-gp-motion')==='off'?'off':'on');
    panel.addEventListener('click',function(e){
        var button=e.target.closest('button');
        if(!button)return;
        var theme=button.getAttribute('data-gp-theme');
        var nextUi=button.getAttribute('data-gp-ui');
        var motion=button.getAttribute('data-gp-motion');
        if(motion){root.setAttribute('data-gp-motion',motion);save('gp-motion',motion);press('motion',motion)}
        if(theme){root.setAttribute('data-theme',theme);save('gp-theme',theme);press('theme',theme)}
        if(nextUi){ui=nextUi;save('gp-ui-preference',nextUi);press('ui',nextUi);window.dispatchEvent(new CustomEvent('gp-ui-change',{detail:nextUi}));setVortex()}
    });
    // 本文や表を読むページの印。後ろの渦を薄くする（site-shell.css の data-gp-read）
    if(/^\\/(machine-db\\/|blog\\/\\d{6}\\/|lab\\/[^/]+\\/v|privacy|tokushoho)/.test(path))root.setAttribute('data-gp-read','');
    // 標準の背景（回り続ける粒の渦）。PC の幅だけが読み込む。
    // Space の星（hero-bg.js）を選んだ人と、GAME の中・小説・将棋（自分の画面を持つページ）には出さない
    var wide=matchMedia('(min-width:1024px)'),stopVortex=null,wanted=false;
    var ownScreen=/^\\/(game\\/(?!quiz\\/$).|blog\\/novels\\/|lab\\/(novels|shogi)\\/)/.test(path);
    function setVortex(){
        wanted=ui!=='space'&&wide.matches&&!ownScreen;
        if(!wanted&&stopVortex){stopVortex();stopVortex=null}
        if(wanted&&!stopVortex)import('/blog/scripts/site-vortex.js?v=${vortexVersion}').then(function(m){if(wanted&&!stopVortex)stopVortex=m.startVortex()}).catch(function(){});
    }
    wide.addEventListener('change',setVortex);
    setVortex();
})()
</script>
<!-- gp-canonical-header:end -->`;
  return cachedHeaderBlock;
}
