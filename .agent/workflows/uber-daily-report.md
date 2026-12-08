---
description: Uber配達デイリーレポートの手動生成・ガソリン価格更新・トラブルシュート手順
---
// turbo-all

# Uber配達デイリーレポート ワークフロー

## 自動実行

- **毎朝 JST 6:00 に手元の PC のタスクスケジューラ `AntigravityBlog_UberDailyDispatch` が `uber-daily-report.yml` を起動する**（2026-11-09 から）
  - 中身: `wscript //B silent_uber_dispatch.vbs` → `hrun.sh ... node scripts/local-uber-dispatch.cjs`。その日の記事がリモートにあれば何もせず、無ければ `gh workflow run`。ネットワークが無ければ 60 秒おきに 5 回まで
  - `StartWhenAvailable`: 6:00 に PC が止まっていたら次に起動したときに動く
  - ログ: `H:/gravity/.agent/tmp/uber-daily-dispatch.log`。判定だけ試す: `node scripts/local-uber-dispatch.cjs --dry-run`
  - 登録し直す: `pwsh -NoProfile -File H:\gravity\.agent\scripts\register_uber_dispatch_task.ps1`（管理者不要）
- Actions の schedule（cron `0 21 * * *` = JST 6:00）は**保険**として残してある。check ジョブがその日の記事がもうあれば generate を飛ばす（手で Run workflow したときは常に作り直す）
  - （2026-11-09 追記）cron は 6:00 だが、GitHub の schedule は混んでいると遅れる。実際の開始は 9/30〜11/8 で JST 7:39〜11:42（10/15〜10/25 は 7〜8 時台、10/27 以降は 9〜11 時台）。cron の設定ではなく GitHub 側の待ちなので、手元から起動する形にした
- `main` ブランチに push → `deploy.yml` が GitHub Pages にデプロイ
- 日本語フォント（fonts-noto-cjk・-extra・ipafont-gothic）は Actions のキャッシュ（キー `fonts-noto-cjk-sans-ipag-v1`、中身は NotoSansCJK-*.ttc と ipag*.ttf）から戻す。キャッシュが無い日だけ apt で入れ、太さ（extra）まで入ったら保存する（2026-11-09 から。前は毎回 apt で 61MB を落とし、10/26・11/7 は 5 分の時間切れで記事が作られなかった）

---

## 手動で記事を生成する場合

1. デイリーレポートを生成
```bash
bash h:/gravity/.agent/scripts/hrun.sh h:/gravity/projects/antigravity-blog node scripts/generate-uber-daily.mjs
```

- 失敗して抜けた日を後から作る（天気予報・ニュースなし、「後から作成」と書く。ガソリン価格はその日時点の値を git の履歴から書き出して渡す）
```bash
bash h:/gravity/.agent/scripts/hgit.sh h:/gravity/projects/antigravity-blog log --format="%h %ad %s" --date=iso -3 --until=YYYY-MM-DDT06:00+09:00 -- scripts/gas-price-cache.json
# → 一番上のコミットの gas-price-cache.json を scratch に保存（hgit.sh の表示行が混ざるので中身だけ書く）
bash h:/gravity/.agent/scripts/hrun.sh h:/gravity/projects/antigravity-blog node scripts/generate-uber-daily.mjs --date YYYYMMDD --gas-cache ../../archive/scratch/uber-backfill/gas-YYYYMMDD.json
```
- 時刻はその日の 6:00、タイトル・アイキャッチの見出しは「曜日の傾向と需要」、需要予測は曜日の条件だけ。背景は前後 30 日に使った絵を避ける（`og-bg.mjs` の `pickBackground`）。天気の履歴（`weather-history.json`）には何も足さない
- 2026-11-09 に 10/26・11/7 をこれで作った

2. dry-run で内容確認（ファイル出力なし）
```bash
bash h:/gravity/.agent/scripts/hrun.sh h:/gravity/projects/antigravity-blog node scripts/generate-uber-daily.mjs --dry-run
```

3. ビルドして確認用 URL を提示（見た目の確認はユーザーが行う）
```bash
bash h:/gravity/.agent/scripts/hrun.sh h:/gravity/projects/antigravity-blog node build.mjs
```
```bash
bash h:/gravity/.agent/scripts/hrun.sh h:/gravity/projects/antigravity-blog --bg npx serve dist/blog -l 3456
# → http://localhost:3456/YYYYMM/YYYYMMDD_uber_daily/
```
ユーザーの確認が済んだら、`hrun.sh --list` で名前を確かめて `--stop` で止める。

4. コミット＆プッシュ（`dist/` は git 管理外なので `src/` だけを add する）
```bash
bash h:/gravity/.agent/scripts/hgit.sh h:/gravity/projects/antigravity-blog add src/
```
```bash
bash h:/gravity/.agent/scripts/hgit.sh h:/gravity/projects/antigravity-blog commit -m "🚴 Uber daily: YYYYMMDD"
```
```bash
bash h:/gravity/.agent/scripts/hgit.sh h:/gravity/projects/antigravity-blog push
```

---

## ガソリン価格の更新（独立した週次ワークフロー・自動）

- 独立したGitHub Actionsワークフロー `.github/workflows/update-gas-price.yml` が**毎週水・木 JST 18:00**（UTC 9:00。経産省の公表は原則水曜14:00で、木曜にずれる週のために木曜も再実行する。前週と同じならコミットはスキップ）に自動実行され、**`gas-price-cache.json`（価格データ）のみ**更新してcommit/pushする
  - `generate-uber-daily.mjs`（日次記事生成）は `scripts/gas-price-cache.json` を読むだけで、外部の経産省サイトへは一切アクセスしない（日次実行のたびにWAF/レート制限にかかる危険を増やさないため）
  - **xlsx実体のアーカイブはこのワークフローでは機能しない**（後述）。GitHub Actionsのクラウドランナーには `G:\マイドライブ` が存在せず、`update-gas-price.cjs` 側のアーカイブ先判定（`G:/マイドライブ/gas` への書き込み試行）がLinux上では単なる文字列パスとしてランナーの一時ディレクトリ内に作成されて「成功」してしまうため、ジョブ終了と同時に消える。xlsxのアーカイブはローカル側が担う
- 実体: `scripts/fetch-gas-price.py`
  - 経産省の結果ページ（results.html）を `curl_cffi`（TLS fingerprintをChromeに偽装）で取得 → 最新xlsxのURLを抽出 → xlsxをダウンロード
    （素のcurl/node fetch/PlaywrightヘッドレスはAWS WAFのボット判定で弾かれるが、TLS fingerprint偽装は通過する）
  - `update-gas-price.cjs` がxlsxをパースしてキャッシュ更新し、`update-gas-price.yml` ワークフロー内で git commit/push される
- **前提**: 実行環境にPython 3 + `curl_cffi`（`pip install curl_cffi`）が必要。`update-gas-price.yml` ワークフローには `actions/setup-python` + インストールステップ済み。ローカルWindows環境は導入済み確認済み
- 取得失敗時（WAF強化・ネットワークエラー等）は既存キャッシュを使い続ける。8日以上更新が無いとログに警告が出る
- 手動で即時更新したい場合:
```bash
bash h:/gravity/.agent/scripts/hrun.sh h:/gravity/projects/antigravity-blog node scripts/update-gas-price.cjs
```

### xlsx実体のアーカイブ（ローカルWindowsタスクスケジューラ・独立系統）

- xlsx実体を `G:\マイドライブ\gas\` に保存する処理は、上記GitHub Actionsとは完全に別系統として **ローカルPC側のWindowsタスクスケジューラ**が担う
  - タスク名: `AntigravityBlog_GasPriceArchive`（PowerShellの `Register-ScheduledTask` で登録済み、管理者権限不要）
  - トリガー: 毎週水曜 18:30、現在ユーザー権限で実行。`StartWhenAvailable` 設定済みのため、その時刻にPCが起動していなくても次回起動時に実行される
  - 実行内容: `node scripts/local-gas-archive.cjs`（作業ディレクトリ `H:\gravity\projects\antigravity-blog`）
  - `scripts/local-gas-archive.cjs` は `fetch-gas-price.py` を呼んでxlsxを `G:\マイドライブ\gas\` に保存するだけで、`gas-price-cache.json` の更新は行わない（それはGitHub Actions側の責務のまま）
- **保持期間**: 直近1年分（365日）。それより古いxlsxはアーカイブ時に自動削除される（`local-gas-archive.cjs` / `update-gas-price.cjs` 双方の `pruneOldFiles`）
- 手動実行:
```bash
bash h:/gravity/.agent/scripts/hrun.sh h:/gravity/projects/antigravity-blog node scripts/local-gas-archive.cjs
```

---

## 生成される記事の構成

| セクション | データソース | 自動/手動 |
|-----------|------------|----------|
| 天気予報（名古屋3日分） | weather.tsukumijima.net API | 自動 |
| 需要予測 | 天気＋曜日ルール | 自動 |
| 体感指数・アドバイス | 最高気温ルール | 自動 |
| 曜日別傾向 | uber-daily-config.json | 自動 |
| 道路交通情報 | JARTIC リンク | 固定 |
| ニュース | NHK + Google News RSS | 自動 |
| イベント情報 | Walker Plus リンク | 固定 |
| ガソリン価格 | gas-price-cache.json（週次ワークフローがcurl_cffiで自動取得） | 自動 |
| Amazon アフィリエイト（記事の末尾） | ビルドの `scripts/build/html.mjs` が付ける。品は `scripts/uber-gear-picks.json`、選び方は `scripts/lib/gear-picks.mjs`（その日の天気＝Frontmatter の `gear:` → 季節 → いつもの品。2026-12-09 から） | 自動 |
| アイキャッチ（OGP） | 作り置きの AI の絵（assets/og-bg）＋見出し | 自動 |

---

## アイキャッチ（OGP）（2026-10-18 から）

- 作り置きの背景 408 枚（`assets/og-bg/<季節>/<キー>.webp`、1200×630、元は `E:\create-images\ogbg\gemini-anime\`）から、季節（月）と天気（`getWeatherType()` の 7 種）で選んで見出しを重ねる（`scripts/lib/og-bg.mjs` の `renderAutoPhotoOg` → `og-image.mjs` の `renderOgPhotoCard`）
  - 晴れ・曇り・雨は `{季節}_sunny/_cloudy/_rainy`、猛暑 `summer_hot`、寒さ `winter_cold`、雪 `winter_snow`、荒天は「暴風」なら `any_typhoon`・それ以外 `any_thunder`、雨で降水確率 80% 以上は `any_heavyrain`。週刊テックトレンドは `tech`
  - **直近 30 日（週刊は直近 8 回）に使った絵は選ばない**。群で使い切ったら同じ季節の近い天気 → となりの季節の同じ天気から借りる。同じ日にやり直しても同じ絵になる
  - 使った絵は `src/og-bg-history.json`（`src/blog-data.json` はビルドが作り直すのでそこには残せない）。ログに「🖼️ OGP背景: キー（群）」が出る
- 背景が使えないときは今の文字だけのカード（`renderOgCard`）。文字の太さは見本どおり（見出し 900・副題 800）。`fonts-noto-cjk` は Regular/Bold だけなので、Actions（この日次と GP の `weekly-trend-post.yml`）で `fonts-noto-cjk-extra` を別の手順で入れる（失敗しても止めない。入らなければ 700 で描かれる）。ログの「日本語フォントの太さを追加」に Black が出ていれば入っている
- 見本を出す: `bash h:/gravity/.agent/scripts/hrun.sh h:/gravity/projects/antigravity-blog node scripts/generate-og-images.mjs --preview --bg-sample --out ../../archive/scratch/ogbg/sample`（天気 8 種＋週刊、記録しない）
- 背景を作り直したら `node E:\create-images\scripts\export-ogbg.mjs` で WebP と `index.json` を書き出し直す
- 選び方（`og-bg.mjs`）を変えたら `bash h:/gravity/.agent/scripts/hrun.sh h:/gravity/projects/antigravity-blog node scripts/test-og-bg.mjs` で、架空の日々で 30 日以内の重複・週刊の直近 8 回の重複が 0 か確かめる（記録は一時フォルダ）

---

## 設定を変更する場合

- `scripts/uber-daily-config.json` を編集
  - ニュースキーワード追加/削除
  - ピーク予測ルールの倍率変更
  - 曜日別一言メッセージ変更
  - タイトルテンプレート変更
  - Amazon 検索キーワード変更

---

## トラブルシュート

### GitHub Actions が動かない

- `.github/workflows/uber-daily-report.yml` の cron 設定を確認
- Actions タブ → 「Generate Uber Daily Report」→ 「Run workflow」で手動実行テスト
- 失敗した日の調べ方: `gh -R hahu1124-byte/antigravity-blog run list --workflow uber-daily-report.yml --limit 40` で `failure` を探し、`gh -R hahu1124-byte/antigravity-blog run view <ID> --log-failed` で止まった手順を見る
- 「日本語フォント導入」で `has timed out` → apt のミラーが遅い日。キャッシュが消えた（7 日使われないと消える）か、キーを変えた直後だけ起きる。もう一度 Run workflow すればよい

### 記事が重複した

- `generate-uber-daily.mjs` は同日の記事フラグメント（`src/articles/YYYYMM/YYYYMMDD_uber_daily.html`）を常に上書きし、`src/blog-data.json` の同日エントリも置き換える（冪等）。同日に再実行すれば最新データで更新される
- それでも一覧に重複が出る場合は、`src/articles/` に同日の別名ファイルが残っていないか確認する（`dist/` はビルドのたびに作り直されるので消しても直らない）

### ガソリン価格が表示されない

- `scripts/gas-price-cache.json` が存在するか確認
- `node scripts/update-gas-price.cjs` を単体実行し、標準出力のエラーを確認（`curl_cffi` 未インストールならまずそれを疑う）
- 経産省サイト側のWAF強化で取得できなくなった場合は既存キャッシュのまま表示される（記事生成自体は止まらない）

### xlsxアーカイブがG:\マイドライブ\gas\に保存されていない

- ローカルタスクスケジューラのタスク `AntigravityBlog_GasPriceArchive` が有効か確認（`Get-ScheduledTask -TaskName AntigravityBlog_GasPriceArchive`）
- 水曜18:30にPCが起動していなかった場合は `StartWhenAvailable` により次回起動時に実行される。それでも反映されない場合は `node scripts/local-gas-archive.cjs` を手動実行
- GitHub Actions側（`update-gas-price.yml`）はxlsx実体の保存を担当しないため、Actionsの実行成功はxlsxアーカイブの成功を意味しない

---

## ファイル一覧

| ファイル | 役割 |
|---------|------|
| `scripts/generate-uber-daily.mjs` | メイン生成スクリプト |
| `scripts/uber-daily-config.json` | ルール・キーワード・テンプレート設定 |
| `scripts/gas-price-cache.json` | ガソリン価格キャッシュ |
| `scripts/lib/og-bg.mjs` | アイキャッチの背景選び・見出しの中身・使った絵の記録 |
| `assets/og-bg/` | アイキャッチの背景 408 枚＋`index.json`（公開物にはコピーされない） |
| `src/og-bg-history.json` | 使った背景の記録（40 日分、週刊は直近 8 回分） |
| `scripts/update-gas-price.cjs` | fetch-gas-price.py呼び出し＋xlsxパース→キャッシュ更新（GitHub Actions側） |
| `scripts/local-gas-archive.cjs` | fetch-gas-price.py呼び出し＋xlsx実体をG:\マイドライブ\gas\へ保存（ローカルタスクスケジューラ側、cache.json更新なし） |
| `scripts/fetch-gas-price.py` | curl_cffiでAWS WAFを回避しxlsxを直接取得 |
| `.github/workflows/uber-daily-report.yml` | 毎朝自動実行ワークフロー（記事生成） |
| `scripts/local-uber-dispatch.cjs` | 毎朝 6:00 に手元から上のワークフローを起動（その日の記事があれば何もしない） |
| `scripts/silent_uber_dispatch.vbs` | タスク `AntigravityBlog_UberDailyDispatch` から窓を出さずに上を呼ぶ |
| `H:\gravity\.agent\scripts\register_uber_dispatch_task.ps1` | そのタスクの登録（毎日 6:00・StartWhenAvailable・管理者不要） |
| `.github/workflows/update-gas-price.yml` | 毎週水・木自動実行ワークフロー（ガソリン価格キャッシュ更新のみ。xlsx実体のクラウド保存は機能しない） |
