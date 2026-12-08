"""指定期間の Uber の日別・週の実績から、時給・件数単価（0.5 切り上げ）を計算して書き出す。
出前館・給油・メーターの合計もまとめて出す。
使い方: python -I -X utf8 calc.py <image_analysis_log.csv> 開始日 終了日"""

import csv
import sys
from decimal import ROUND_HALF_UP, Decimal


def r(x):
    """0.5 を切り上げて整数にする。"""
    return int(Decimal(str(x)).quantize(Decimal("1"), rounding=ROUND_HALF_UP))


def hours(t):
    """'9:17:00' や '26:34' を時間（小数）に。"""
    p = [int(v) for v in t.split(":")]
    return p[0] + p[1] / 60


def num(row, key):
    v = row.get(key) or "0"
    return int(float(v))


def show(label, row):
    s, n, p, t = (num(row, k) for k in ("Sales", "Net", "Promo", "Tip"))
    cnt = num(row, "Deliveries")
    h = hours(row["OnlineTime"])
    hh, mm = divmod(round(h * 60), 60)
    if h == 0 or cnt == 0:
        # 配達なしでプロモだけ入った日（クエストの後払い等）は時給・単価を出さない
        print(
            f"{label} 売上{s:,} 正味{n:,} プロモ{p:,} チップ{t:,} 件数{cnt} 時間{hh}:{mm:02d}"
            " | 時給 - | 単価 - | 配達なし"
        )
        return
    print(
        f"{label} 売上{s:,} 正味{n:,} プロモ{p:,} チップ{t:,} 件数{cnt} 時間{hh}:{mm:02d}"
        f" | 時給 {r(s / h):,}/{r(n / h):,}/{r(p / h):,}/{r(t / h):,}"
        f" | 単価 {r(s / cnt):,}/{r(n / cnt):,}/{r(p / cnt):,}/{r(t / cnt):,}"
        f" | プロモ率 {p / s * 100:.1f}%"
    )


def load_rows(src, start, end):
    """CSV から開始日〜終了日（両端を含む）の行を日付順に読む。"""
    with open(src, encoding="utf-8-sig", newline="") as f:
        rows = [x for x in csv.DictReader(f) if start <= x["Date"][:10] <= end]
    rows.sort(key=lambda x: x["Date"])
    return rows


def main():
    src, start, end = sys.argv[1], sys.argv[2], sys.argv[3]
    rows = load_rows(src, start, end)

    days = [x for x in rows if x["Type"] == "Uber"]
    for x in days:
        show(x["Date"][:10], x)
    if days:
        sh = sum(hours(x["OnlineTime"]) for x in days)
        hh, mm = divmod(round(sh * 60), 60)
        print(f"日別の合計 時間{hh}:{mm:02d}")
    for x in rows:
        if x["Type"] == "Uber_Weekly":
            show("週計(" + x["Date"][:10] + ")", x)

    dm = [x for x in rows if x["Type"] == "Demaecan_Daily"]
    if dm:
        print(
            f"出前館 {len(dm)}日 {sum(num(x, 'Deliveries') for x in dm)}件 "
            f"{sum(num(x, 'Sales') for x in dm):,}円 "
            + " ".join(f"{x['Date'][5:10]}:{num(x, 'Sales'):,}" for x in dm)
        )
    fu = [x for x in rows if x["Type"] == "Fuel"]
    if fu:
        lit = sum(float(x["Fuel_L"]) for x in fu)
        print(
            f"給油 {len(fu)}回 {lit:.2f}L {sum(num(x, 'Sales') for x in fu):,}円 "
            + " ".join(
                f"{x['Date'][5:10]}:{x['Fuel_L']}L@{x['Unit_Price']}={num(x, 'Sales'):,}"
                for x in fu
            )
        )
    for x in rows:
        if x["Type"] == "Odometer" and x.get("AVG"):
            print(f"メーター {x['Date'][:10]} TRIP {x['TRIP']}km AVG {x['AVG']}km/L")


if __name__ == "__main__":
    main()
