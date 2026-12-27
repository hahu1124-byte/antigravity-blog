#!/usr/bin/env python3
"""
経産省 石油製品価格調査の最新xlsxをダウンロードする。

results.html 自体がAWS WAFの人間検証対象のため、TLS fingerprintを
Chromeに偽装する curl_cffi で取得する。素のrequests/curlは403・202で弾かれる。

リンクは「12月23日（水）結果詳細版」という文面で探す。2026-12-17 ごろから URL が
/xlsx/261216.xlsx から /files/000008123.xlsx（番号だけ）に変わり、URL の形では選べない。

保存先ディレクトリを引数で受け取り、公表日のファイル名（例: 261223.xlsx）で
そのディレクトリに保存する。実際に保存したフルパスを標準出力に1行だけ出力する。

Usage:
    python3 scripts/fetch-gas-price.py <output_dir>
"""
import html
import os
import re
import sys
import time
from datetime import date, datetime, timedelta, timezone
from urllib.parse import urljoin

# Windows環境のデフォルトコンソールエンコーディング(cp932)だと
# 日本語ログ出力でUnicodeEncodeErrorが起き非ゼロ終了してしまうため、明示的にUTF-8化する
sys.stdout.reconfigure(encoding="utf-8")
sys.stderr.reconfigure(encoding="utf-8")

from curl_cffi import requests

RESULTS_URL = "https://www.enecho.meti.go.jp/statistics/petroleum_and_lpgas/pl007/results.html"
IMPERSONATE = "chrome120"
MAX_RETRIES = 3
RETRY_WAIT_SECONDS = 10
JST = timezone(timedelta(hours=9))


def fetch_with_retry(url, headers, expect_binary=False):
    last_status = None
    for attempt in range(MAX_RETRIES):
        resp = requests.get(url, impersonate=IMPERSONATE, headers=headers)
        last_status = resp.status_code
        ct = resp.headers.get("content-type", "")
        # xlsx は zip なので先頭の PK で見る（置き場所が変わり、content-type が同じとは限らない）
        ok = resp.status_code == 200 and (
            resp.content.startswith(b"PK") if expect_binary else "html" in ct
        )
        if ok:
            return resp
        print(f"[fetch-gas-price]  リトライ {attempt + 1}/{MAX_RETRIES}（status={last_status}）", file=sys.stderr)
        time.sleep(RETRY_WAIT_SECONDS)
    raise RuntimeError(f"取得失敗（最終ステータス: {last_status}）: {url}")


def find_detail_link(page, today):
    """「○月○日（水）結果詳細版」のリンクの (URL, 公表日) を返す。"""
    for href, inner in re.findall(r'<a\b[^>]*?href="([^"]+\.xlsx)"[^>]*>(.*?)</a>', page, re.S | re.I):
        text = html.unescape(re.sub(r"<[^>]+>", "", inner))
        if "結果詳細版" not in text:
            continue
        m = re.search(r"(\d{1,2})\s*月\s*(\d{1,2})\s*日", text)
        if not m:
            raise RuntimeError(f"結果詳細版のリンクに日付がありません: {text.strip()}")
        published = date(today.year, int(m.group(1)), int(m.group(2)))
        # ページに年は書かれていない。先の日付になるのは年をまたいだとき（1 月に見る 12 月の公表分）
        if published > today:
            published = published.replace(year=today.year - 1)
        return urljoin(RESULTS_URL, html.unescape(href)), published
    raise RuntimeError("「結果詳細版」の xlsx リンクが見つかりません（ページの作りが変わった可能性）")


def main():
    if len(sys.argv) < 2:
        print("Usage: python3 fetch-gas-price.py <output_dir>", file=sys.stderr)
        sys.exit(1)

    output_dir = sys.argv[1]
    os.makedirs(output_dir, exist_ok=True)

    print(f"[fetch-gas-price] results.html を取得中: {RESULTS_URL}", file=sys.stderr)
    page = fetch_with_retry(RESULTS_URL, headers={})

    xlsx_url, published = find_detail_link(page.text, datetime.now(JST).date())
    print(f"[fetch-gas-price] 最新xlsx URL: {xlsx_url}（公表日 {published}）", file=sys.stderr)

    xlsx_resp = fetch_with_retry(
        xlsx_url,
        headers={"Referer": RESULTS_URL},
        expect_binary=True,
    )

    output_path = os.path.join(output_dir, f"{published:%y%m%d}.xlsx")
    with open(output_path, "wb") as f:
        f.write(xlsx_resp.content)

    print(f"[fetch-gas-price] 保存完了: {output_path} ({len(xlsx_resp.content)} bytes)", file=sys.stderr)
    # update-gas-price.cjs がパースするファイルを特定できるよう、フルパスをstdoutに1行出力
    print(os.path.abspath(output_path))


if __name__ == "__main__":
    try:
        main()
    except Exception as e:
        print(f"[fetch-gas-price] エラー: {e}", file=sys.stderr)
        sys.exit(1)
