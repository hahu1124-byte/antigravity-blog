"""Gemini のウェブ画面（gemini.google.com）を Playwright で動かして、記事のアイキャッチの絵を作る

Gemini の API は画像生成に無料枠が無く課金になるので使わない（課金なしの方針）。
ユーザーの Google アカウント（Pro）で、左上のメニューの「画像」（画像を作成・Nano Banana）から頼み、
「画像をダウンロード」で保存する。

使い方（hrun.sh 経由）:
    初回だけ（窓が開く。ユーザーが自分で Google にログインし、Gemini の画面が出たら窓を閉じる）:
        python scripts/gemini_image.py --login
    以後（画面を出さずに裏で作る）:
        python scripts/gemini_image.py --jobs 頼む内容.json --out 保存先フォルダ
    うまくいかないとき（窓を出して同じことをする）:
        python scripts/gemini_image.py --show --jobs 頼む内容.json --out 保存先フォルダ

頼む内容.json は [{"name": "Gemini_Uber_331_Tuesday", "prompt": "絵の説明", "aspect": "1:1"}] の形。
prompt はそのまま送る。aspect は「画像を作成」のアスペクト比の項目名（省くと 1:1）。
保存先に <name>.png（または .jpg）ができる。もうあるものは飛ばす。

- ログインの状態はこの作業専用のブラウザの保存場所（data/gemini-profile・git 管理外）に残る。
  普段使いの Chrome とは別なので、普段の Chrome を開いたままでも動く。パスワードはスクリプトに書かない。
- 1 枚ごとに「画像」を開き直して頼む。1 枚ずつ 20 秒空けて、続けて負荷をかけない。
- 上限（「… limit resets」）に当たったら止める。上限は https://gemini.google.com/usage で見られる（5 時間の枠で約 70 枚）。
- 断られた（絵が出ずに文字だけの返事）ときは 3 回まで頼み直す。
- ログイン画面に飛ばされたら止まって --login を案内する。確認の画面（ロボットでないか等）はスクリプトで突破しない。
- 失敗したときは保存先に <name>_debug.png（画面）と <name>_debug.html を残す。
"""

import argparse
import json
import os
import sys
import time

SCRIPTS_DIR = os.path.dirname(os.path.abspath(__file__))
PROFILE_DIR = os.path.join(os.path.dirname(SCRIPTS_DIR), "data", "gemini-profile")
GEMINI_URL = "https://gemini.google.com/app"
WAIT_BETWEEN_SEC = 20
BACKDROP_SELECTOR = "div.cdk-overlay-backdrop-showing"
# 生成した絵（gemini-batch.js と同じ目印）
IMAGE_SELECTOR = 'img[alt="（AI 生成）"]'
# 送る直前の画面を残す場所（--out と同じ。generate で入れる）
DEBUG_DIR = ""


class LimitReached(Exception):
    pass


def open_context(p, show):
    """ブラウザを開く。headless（画面なしのモード）では「画像を作成」が
    「I encountered an error doing what you asked」になる（2026-12-03）ので、普通の窓を開いて画面の外に置く
    （2026-10 に 408 枚作ったときと同じ）。show のときだけ画面の中に出す"""
    os.makedirs(PROFILE_DIR, exist_ok=True)
    args = ["--disable-blink-features=AutomationControlled"]
    if not show:
        args += ["--window-position=-4000,0", "--window-size=1400,1000"]
    return p.chromium.launch_persistent_context(
        PROFILE_DIR,
        channel="chrome",
        headless=False,
        accept_downloads=True,
        locale="ja-JP",
        viewport={"width": 1400, "height": 1000},
        # 「自動で動いているブラウザ」の表示を出さない（出ていると Google のログインを受け付けないことがある）
        ignore_default_args=["--enable-automation"],
        args=args,
    )


def login():
    from playwright.sync_api import sync_playwright

    with sync_playwright() as p:
        ctx = open_context(p, show=True)
        page = ctx.pages[0] if ctx.pages else ctx.new_page()
        page.goto(GEMINI_URL, wait_until="domcontentloaded")
        print(
            "開いた窓で Google にログインしてください。Gemini の入力欄が出たら窓を閉じると終わります。",
            flush=True,
        )
        try:
            page.wait_for_event("close", timeout=0)
        except Exception:
            pass
        ctx.close()
    print("ログインの状態を保存しました。次からは --jobs で絵を頼めます。")


def save_debug(page, out_dir, name):
    try:
        page.screenshot(path=os.path.join(out_dir, f"{name}_debug.png"), full_page=True)
        with open(
            os.path.join(out_dir, f"{name}_debug.html"), "w", encoding="utf-8"
        ) as f:
            f.write(page.content())
    except Exception as e:
        print(f"  （画面の控えを残せませんでした: {e}）", flush=True)


def close_overlays(page):
    """お知らせ（「Gem は [設定] に移動しました」等）の重ね表示を閉じる。
    Esc は押さない（2026-12-03、押したあと生成した絵の返事ごと消えた）。背景の左上を押して閉じる"""
    for _ in range(3):
        if not page.locator(BACKDROP_SELECTOR).count():
            return
        try:
            page.locator(BACKDROP_SELECTOR).last.click(
                position={"x": 5, "y": 5}, timeout=3000
            )
        except Exception:
            pass
        time.sleep(0.7)


def open_image_page(page):
    """左上のメニュー（チャットを新規作成・ライブラリ・画像）の「画像」を押して「画像を作成」を開く"""
    page.goto(GEMINI_URL, wait_until="domcontentloaded")
    if "accounts.google.com" in page.url:
        raise SystemExit(
            "Google のログインが切れています。先に --login でログインしてください。"
        )
    close_overlays(page)
    # 同じ目印が 2 つある（1 つ目はメニューを畳んだとき用で見えない）。見えている方を押す
    entry = page.locator('[data-test-id="images-side-nav-entry-button"]:visible')
    if not entry.count():
        entry = page.get_by_role("link", name="画像", exact=True)
    entry.first.click(timeout=30000)
    # 「画像を作成」の画面が出るまで待つ。続けて使うとこの画面にもモデル選び（Hydrogen）が出るが、
    # そのまま頼んでよい（2026-12-03）。
    # 2026-12-09 に画面が変わり「Nano Banana を使用して作成します」の文が消えた（「アイデアや写真から作成」・
    # 入力欄の案内「画像の説明を入力」）。どちらの画面でも進めるように、入力欄の案内も目印にする
    page.locator('[data-placeholder="画像の説明を入力"]').or_(
        page.get_by_text("Nano Banana を使用して")
    ).first.wait_for(timeout=30000)
    close_overlays(page)


def choose_aspect(page, aspect):
    ar = page.get_by_role("button", name="アスペクト比")
    if not ar.count():
        return
    ar.first.click()
    time.sleep(0.4)
    try:
        page.get_by_role("menuitemradio", name=aspect).first.click(timeout=5000)
    except Exception:
        page.get_by_text(aspect, exact=True).first.click(timeout=5000)
    time.sleep(0.4)


def ask_once(page, prompt, aspect):
    """「画像」から 1 回頼む。絵の要素を返す。断られたら None、上限なら LimitReached"""
    open_image_page(page)
    box = page.get_by_role("textbox", name="Gemini へのプロンプトを入力")
    if not box.count():
        box = page.locator("div.ql-editor[contenteditable='true']")
    box = box.first
    box.wait_for(timeout=30000)
    choose_aspect(page, aspect)
    box.fill(prompt)
    if DEBUG_DIR:
        # 送る直前の画面（「画像を作成」で頼んでいるかを後で確かめる）
        page.screenshot(path=os.path.join(DEBUG_DIR, "before_send.png"))
    box.press("Enter")

    img = page.locator(IMAGE_SELECTOR).last
    limit = page.get_by_text("limit resets").first
    stop = page.locator("button[aria-label*='停止']")
    deadline = time.time() + 180
    idle_since = None
    while time.time() < deadline:
        if img.count() and img.is_visible():
            return img
        if limit.count():
            note = ""
            try:
                note = page.get_by_text("リセットされます").first.text_content() or ""
            except Exception:
                pass
            raise LimitReached(note.strip())
        # 返事（model-response）が文字だけで止まって 30 秒たったら断られたとみなす
        answered = page.locator("model-response").count() > 0
        if answered and not stop.count():
            idle_since = idle_since or time.time()
            if time.time() - idle_since > 30:
                return None
        else:
            idle_since = None
        time.sleep(1)
    return None


def download(page, img, out_dir, name):
    """絵にカーソルを乗せて「画像をダウンロード」を押し、保存先を返す。まれに保存が始まらないので 1 回押し直す"""
    time.sleep(1.5)
    for attempt in range(2):
        close_overlays(page)
        img.hover()
        btn = page.get_by_role("button", name="画像をダウンロード").last
        try:
            with page.expect_download(timeout=60000) as dl:
                btn.click(timeout=15000)
            suffix = os.path.splitext(dl.value.suggested_filename)[1] or ".png"
            dest = os.path.join(out_dir, name + suffix)
            dl.value.save_as(dest)
            return dest
        except Exception as e:
            first_line = str(e).splitlines()[0] if str(e) else type(e).__name__
            print(
                f"  ダウンロードできませんでした（{attempt + 1} 回目・{first_line}）",
                flush=True,
            )
    return None


def generate(jobs, out_dir, show):
    from playwright.sync_api import sync_playwright

    global DEBUG_DIR
    DEBUG_DIR = out_dir
    t0 = time.perf_counter()
    done, failed, skipped = [], [], []
    with sync_playwright() as p:
        ctx = open_context(p, show)
        page = ctx.pages[0] if ctx.pages else ctx.new_page()
        for i, job in enumerate(jobs, 1):
            name, prompt = job["name"], job["prompt"]
            tag = f"[{i}/{len(jobs)}] {name}"
            if any(
                os.path.exists(os.path.join(out_dir, name + ext))
                for ext in (".png", ".jpg", ".jpeg", ".webp")
            ):
                skipped.append(name)
                print(f"{tag}: もうあるので飛ばします", flush=True)
                continue
            dest = None
            try:
                img = None
                # 同じ画面・同じ文でも「大規模言語モデルとして…対応できません」と返ることがある。3 回まで頼み直す
                for attempt in range(3):
                    print(f"{tag}: 頼みました（{attempt + 1} 回目）…", flush=True)
                    img = ask_once(page, prompt, job.get("aspect", "1:1"))
                    if img is not None:
                        break
                    print(f"{tag}: 絵が出ず断られました", flush=True)
                    time.sleep(WAIT_BETWEEN_SEC)
                if img is not None:
                    dest = download(page, img, out_dir, name)
            except LimitReached as e:
                save_debug(page, out_dir, name)
                print(
                    f"{tag}: Gemini の画像の上限です（{e}）。ここで止めます", flush=True
                )
                failed.append(name)
                break
            except SystemExit:
                ctx.close()
                raise
            except Exception as e:
                first_line = str(e).splitlines()[0] if str(e) else type(e).__name__
                print(f"{tag}: 途中で止まりました（{first_line}）", flush=True)
            if dest:
                done.append(name)
                print(
                    f"{tag}: 保存 {os.path.basename(dest)}・経過 {time.perf_counter() - t0:.0f}秒",
                    flush=True,
                )
            else:
                save_debug(page, out_dir, name)
                failed.append(name)
                print(
                    f"{tag}: 保存できませんでした（{name}_debug.png を見てください）",
                    flush=True,
                )
            if i < len(jobs):
                time.sleep(WAIT_BETWEEN_SEC)
        ctx.close()
    print(
        f"保存 {len(done)} 枚・失敗 {len(failed)} 枚・飛ばした {len(skipped)} 枚（{time.perf_counter() - t0:.0f}秒）"
    )
    if failed:
        print("失敗: " + ", ".join(failed))
        sys.exit(1)


def usage(out_dir):
    """使用量のページ（設定 →「使用量上限」）を開き、画面を保存して文字を出す"""
    from playwright.sync_api import sync_playwright

    with sync_playwright() as p:
        ctx = open_context(p, show=False)
        page = ctx.pages[0] if ctx.pages else ctx.new_page()
        page.goto("https://gemini.google.com/usage", wait_until="domcontentloaded")
        time.sleep(5)
        path = os.path.join(out_dir, "usage.png")
        page.screenshot(path=path, full_page=True)
        text = page.locator("main").first.inner_text(timeout=10000)
        print(text.strip())
        print(f"（画面: {path}）")
        ctx.close()


def main():
    sys.stdout.reconfigure(encoding="utf-8")
    ap = argparse.ArgumentParser()
    ap.add_argument(
        "--login",
        action="store_true",
        help="窓を開いてユーザーがログインする（初回だけ）",
    )
    ap.add_argument(
        "--show", action="store_true", help="窓を出して作る（うまくいかないとき）"
    )
    ap.add_argument("--jobs", help="頼む内容の JSON（[{name, prompt}]）")
    ap.add_argument("--out", help="絵の保存先フォルダ")
    ap.add_argument(
        "--usage",
        action="store_true",
        help="使用量（上限までの残り・リセット時刻）を見る（--out に画面を保存）",
    )
    args = ap.parse_args()
    if args.login:
        login()
        return
    if args.usage:
        os.makedirs(args.out or ".", exist_ok=True)
        usage(args.out or ".")
        return
    if not args.jobs or not args.out:
        ap.error("--jobs と --out を指定してください（初回は --login）")
    with open(args.jobs, encoding="utf-8") as f:
        jobs = json.load(f)
    os.makedirs(args.out, exist_ok=True)
    generate(jobs, args.out, args.show)


if __name__ == "__main__":
    main()
