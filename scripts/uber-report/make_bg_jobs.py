"""Uber稼働レポート日次用の文字なし背景プロンプト（gemini_image.py / image-generator 共通）を生成する。

ルール（2026-12-06 ユーザー決定）:
  - 日次背景（週替りスタイル）: 偶数週（W10, W12...）= real（リアル写真調） / 奇数週（W11, W13...）= anime（アニメ背景調）
  - 車両構成: 軽貨物バン（パールホワイト・黒ナンバー）を主軸にしつつ、たまにバイク・自転車を混ぜる
  - 日次統一構図: 4/15 ベース（右側に車両を 3/4 アングルで配置、左側はテキスト合成用の暗い余白）
  - 週次まとめ画像: 背景AI生成は使わず、render_card.mjs の W5×W6 ハイブリッド専用テンプレートで実データから直接描画する
  - 文字なし厳守: 日次背景画像内にタイトル・数値・UI枠・ロゴ・透かしを描かない（render_card.mjs が後から合成）

使い方:
  python -I -X utf8 scripts/uber-report/make_bg_jobs.py --spec week_spec.json --out jobs.json [--lang en|ja]
"""

import argparse
import json
import os
import sys

STYLES = {
    "real": {
        "en": (
            "Cinematic photo-realistic Japanese urban street photography, "
            "natural dramatic lighting, realistic asphalt reflections, shallow depth of field, "
            "35mm lens look, rich filmic color grading."
        ),
        "ja": (
            "映画のようなシネマティックで写実的な日本の都市写真調、自然なドラマティックライティング、"
            "リアルな路面の光の反射と被写界深度、高品質な実写ルック。"
        ),
    },
    "anime": {
        "en": (
            "High-budget Japanese theatrical anime background art style, "
            "crisp detailed urban scenery, vibrant glowing neon and atmospheric lighting, "
            "clean cel-shaded vehicle art (Makoto Shinkai / modern anime film aesthetic)."
        ),
        "ja": (
            "高品質な日本の劇場アニメ映画の背景美術調、緻密な日本の都市風景と鮮やかなネオン、"
            "美しい大気光とクリーンなセル画調の車両描写。"
        ),
    },
}

VEHICLES = {
    "keivan": {
        "en": (
            "a clean, glossy pearl-white Japanese boxy kei-cargo commercial delivery van "
            "(Suzuki Every / Daihatsu Hijet Cargo style: tall boxy one-box microvan silhouette, "
            "flat short hood, sliding side doors — strictly NOT a sedan, NOT an SUV, NOT a big truck) "
            "with a clearly visible Japanese commercial black license plate on the front bumper "
            "(matte black plate background with crisp bright yellow Japanese characters and yellow numbers)"
        ),
        "ja": (
            "清潔感のあるパールホワイトの日本の箱型軽貨物バン（スズキ・エブリイ／ダイハツ・ハイゼットカーゴ風の"
            "背の高い四角いワンボックス軽商用バン、セダンやSUVではない）で、フロントバンパーに明確に見える"
            "日本の事業用黒ナンバー（マットブラックのプレート地に鮮やかな黄色の文字と数字）を装着した車両"
        ),
    },
    "bike": {
        "en": (
            "a sleek dark-gray Japanese urban delivery scooter equipped with a matte-black insulated "
            "square delivery box on the rear rack, ridden by a courier in a dark riding jacket and full-face helmet"
        ),
        "ja": (
            "後部キャリアにマットブラックの配達用保冷バッグを積載したスタイリッシュなダークグレーの配達スクーターと、"
            "ダークカラーのジャケット・フルフェイスヘルメットを着用した配達員"
        ),
    },
    "bicycle": {
        "en": (
            "a sleek modern matte-black urban electric-assist cross-bike bicycle, ridden by a courier "
            "wearing a cycling helmet, dark technical jacket, and a black square insulated delivery backpack"
        ),
        "ja": (
            "黒いスクエア型の配達用保冷バックパックを背負い、ヘルメットとダークジャケットを着用した配達員が乗る"
            "スタイリッシュな都会的電動アシストクロスバイク"
        ),
    },
}

SCENES = {
    "cloudy_day": {
        "en": (
            "Overcast to partly cloudy late afternoon on a wide Japanese city avenue (Nagoya-like modern buildings), "
            "soft diffused daylight breaking through gentle clouds, dry clean asphalt road."
        ),
        "ja": (
            "曇り時々晴れの午後の日本の広い大通り（名古屋風の近代的な街並み）、"
            "雲間から差し込む柔らかな午後の光、乾いた綺麗なアスファルト路面。"
        ),
    },
    "rain_night": {
        "en": (
            "Dramatic rainy night in a Japanese neon-lit city street (Nagoya-like downtown), "
            "visible falling rain streaks, bright cyan and emerald-green neon reflections shimmering on wet dark asphalt."
        ),
        "ja": (
            "ドラマティックな雨の夜の日本のネオン街（名古屋風の繁華街）、"
            "降りしきる雨の筋と、濡れた暗いアスファルトに煌めくシアンとエメラルドグリーンのネオン反射。"
        ),
    },
    "dusk_clear": {
        "en": (
            "Clear twilight-to-night Friday evening on a Japanese urban boulevard, "
            "deep cobalt dusk sky, warm streetlamps and glowing city neon lights beginning to shine on dry pavement."
        ),
        "ja": (
            "晴れた日の夕暮れから夜へ移る日本の大通り、"
            "深い群青色のトワイライトの空と灯り始めた街灯・都市のネオン、乾いた路面。"
        ),
    },
    "clear_night": {
        "en": (
            "Crisp clear Saturday night in a lively Japanese downtown commercial district, "
            "bright shopfronts and glowing cyan-emerald city lights under a dark starry night sky, dry clean asphalt."
        ),
        "ja": (
            "澄んだ晴れの土曜夜の賑わう日本の市街地・商業エリア、"
            "暗い夜空の下で明るく輝く店舗の灯りとシアン〜エメラルド系の街並み、乾いた路面。"
        ),
    },
    "golden_hour": {
        "en": (
            "Dramatic clear golden-hour sunset transitioning into vibrant night city lights on a grand Japanese boulevard, "
            "warm golden sunlight mixed with glowing emerald and amber street reflections."
        ),
        "ja": (
            "晴れた日のドラマティックな夕暮れゴールデンアワーから夜の街灯りへ切り替わる日本の大通り、"
            "黄金色の夕光とエメラルド・アンバーの街灯が溶け合う光景。"
        ),
    },
    "weekly_skyline": {
        "en": (
            "Grand wide-angle cinematic night cityscape of a modern Japanese metropolitan avenue with illuminated high-rise towers "
            "(Nagoya station skyline vibe), glowing gold and emerald ambient city lights along the wide boulevard."
        ),
        "ja": (
            "近代的な高層ビル群が輝く日本の大都市メインストリートの広角夜景（名古屋駅周辺風の都市スカイライン）、"
            "大通りに沿ってゴールドとエメラルドの光が美しく広がる壮大な雰囲気。"
        ),
    },
}


def style_for_week(week_num: int) -> str:
    """偶数週はリアル系、奇数週はアニメ系を返す。"""
    return "real" if week_num % 2 == 0 else "anime"


def build_prompt(style_key: str, scene_key: str, vehicle_key: str, lang: str) -> str:
    style_desc = STYLES[style_key][lang]
    scene_desc = SCENES[scene_key][lang]
    vehicle_desc = VEHICLES[vehicle_key][lang]

    if lang == "en":
        return (
            f"1:1 square image. {style_desc} "
            f"Setting: {scene_desc} "
            f"Subject & Composition: On the right side of the frame (center-right to right edge), "
            f"show {vehicle_desc} driving toward the front-left at a clean 3/4 angle with headlights illuminated. "
            f"Keep the ENTIRE left half of the image as a darker, calm, uncluttered out-of-focus urban background space "
            f"reserved for adding typography overlay later (no bright signs or vehicles on the left side). "
            f"STRICTLY NO text, NO titles, NO numbers, NO UI boxes, NO watermarks, NO Uber logos anywhere in the image."
        )
    return (
        f"正方形（1:1）の画像。{style_desc} "
        f"背景シーン: {scene_desc} "
        f"被写体と構図: 画面の右側（中央やや右〜右端）に、{vehicle_desc} を斜め前方（3/4アングル）でヘッドライトを点灯させて配置する。"
        f"画面の左半分は後から文字を重ねるため、車両や派手な発光物を置かない暗く落ち着いたボケ感のある都市背景の余白にする。"
        f"画像内にタイトル文字・数字・UI枠・バッジ・ロゴ・透かしは一切描かないこと（背景のみのクリーンな画像）。"
    )


def main():
    sys.stdout.reconfigure(encoding="utf-8")
    ap = argparse.ArgumentParser()
    ap.add_argument("--spec", required=True, help="週の定義 JSON（week, items[{name, scene, vehicle}]）")
    ap.add_argument("--out", required=True, help="出力先 jobs JSON パス")
    ap.add_argument("--lang", choices=("en", "ja"), default="en", help="プロンプト言語")
    args = ap.parse_args()

    with open(args.spec, encoding="utf-8") as f:
        spec = json.load(f)

    week = int(spec["week"])
    style_key = spec.get("style") or style_for_week(week)
    if style_key not in STYLES:
        raise SystemExit(f"未知の style: {style_key}")

    jobs = []
    for item in spec["items"]:
        scene_key = item["scene"]
        vehicle_key = item.get("vehicle", "keivan")
        if scene_key not in SCENES:
            raise SystemExit(f"未知の scene: {scene_key}")
        if vehicle_key not in VEHICLES:
            raise SystemExit(f"未知の vehicle: {vehicle_key}")
        jobs.append(
            {
                "name": item["name"],
                "aspect": "1:1",
                "style": style_key,
                "scene": scene_key,
                "vehicle": vehicle_key,
                "prompt": build_prompt(style_key, scene_key, vehicle_key, args.lang),
            }
        )

    os.makedirs(os.path.dirname(os.path.abspath(args.out)), exist_ok=True)
    with open(args.out, "w", encoding="utf-8") as f:
        json.dump(jobs, f, ensure_ascii=False, indent=2)
        f.write("\n")

    print(f"✅ W{week} ({style_key}) 用ジョブ {len(jobs)} 件を出力しました: {args.out}")


if __name__ == "__main__":
    main()
