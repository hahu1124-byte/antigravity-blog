"""1 か月分の配達の実績（Uber・出前館・RocketNow・給油・燃費・経費）をまとめて JSON で出す。
月まとめの記事の下書き（month_draft.mjs）が読む。時給・単価は calc.py と同じく 0.5 切り上げ。

使い方: python -I -X utf8 month_calc.py <image_analysis_log.csv> YYYY-MM [--out 出力.json]

- Uber の数字は日別の行（Type=Uber）を足したもの。時間は、月の中に丸ごと入る週は週の画面の値
  （週の画面にだけ出る「注文が鳴らなかった時間」も入れる。週まとめと同じ）、月をまたぐ週は日別の合計。
- 日別の行が 1 つも無い週は、その週の週計の行（Type=Uber_Weekly・日付は週の始まりの月曜）が
  この月に始まっていれば、それで補う（weeks[].from_weekly = true）。
- クエストは Notes の「[種類]…計¥X」を種類ごとに足す（計が無い区切りは中の ¥ を全部足す）。
  プロモの合計との差は「その他」（Notes に無いプロモ。例: ピック・パック・ペイ初回配達）。
"""

import calendar
import json
import os
import re
import sys
from collections import defaultdict
from datetime import date, timedelta

# -I（隔離モード）だとスクリプトのフォルダが import の探し先に入らないので足す
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from calc import hours, load_rows, num, r  # noqa: E402

DOW = "月火水木金土日"
YEN_RE = re.compile(r"¥([\d,]+)")


def month_range(ym):
    y, m = (int(v) for v in ym.split("-"))
    last = calendar.monthrange(y, m)[1]
    return date(y, m, 1), date(y, m, last)


def prev_month(ym):
    first, _ = month_range(ym)
    p = first - timedelta(days=1)
    return f"{p.year:04d}-{p.month:02d}"


def rates(sales, net, promo, tip, count, minutes):
    """時給・正味時給・件数単価・正味単価・プロモ率。時間か件数が 0 なら None。"""
    h = minutes / 60
    return {
        "hourly": r(sales / h) if h else None,
        "net_hourly": r(net / h) if h else None,
        "unit": r(sales / count) if count else None,
        "net_unit": r(net / count) if count else None,
        "promo_rate": round(promo / sales * 100, 1) if sales else None,
    }


def sum_rows(rows):
    t = {
        "sales": sum(num(x, "Sales") for x in rows),
        "net": sum(num(x, "Net") for x in rows),
        "promo": sum(num(x, "Promo") for x in rows),
        "tip": sum(num(x, "Tip") for x in rows),
        "count": sum(num(x, "Deliveries") for x in rows),
        "minutes": sum(round(hours(x["OnlineTime"]) * 60) for x in rows),
    }
    t.update(
        rates(t["sales"], t["net"], t["promo"], t["tip"], t["count"], t["minutes"])
    )
    return t


def parse_quests(notes):
    """Notes から {種類: 金額}。"""
    out = defaultdict(int)
    for seg in (notes or "").split("|"):
        m = re.match(r"\s*\[(.+?)\]", seg)
        if not m:
            continue
        total = re.search(r"計¥([\d,]+)", seg)
        if total:
            amount = int(total.group(1).replace(",", ""))
        else:
            amount = sum(int(v.replace(",", "")) for v in YEN_RE.findall(seg))
        out[m.group(1)] += amount
    return out


def fuel_avg(row):
    v = (row.get("AVG") or "").strip()
    if not v:
        m = re.search(r"AVG\s*([\d.]+)", row.get("Notes") or "")
        v = m.group(1) if m else ""
    try:
        return float(v)
    except ValueError:
        return None


def summarize(src, ym, with_detail=True):
    first, last = month_range(ym)
    # 週計の行は前の月の末に始まる週もあるので、少し前から読む
    rows = load_rows(src, (first - timedelta(days=6)).isoformat(), last.isoformat())
    in_month = [
        x for x in rows if first.isoformat() <= x["Date"][:10] <= last.isoformat()
    ]

    days = [x for x in in_month if x["Type"] == "Uber"]
    weekly_rows = [x for x in in_month if x["Type"] == "Uber_Weekly"]

    # 週（月曜始まり）ごとにまとめる
    weeks = {}
    for x in days:
        d = date.fromisoformat(x["Date"][:10])
        mon = d - timedelta(days=d.weekday())
        weeks.setdefault(mon, []).append(x)
    weekly_by_mon = {date.fromisoformat(x["Date"][:10]): x for x in weekly_rows}
    week_list = []
    for mon in sorted(weeks):
        t = sum_rows(weeks[mon])
        # 月の中に丸ごと入る週は、時間を週の画面の値にする（注文が鳴らなかった時間も入れる。
        # 週まとめと同じ決まり → antigravity-blog-updates.md W9）。月をまたぐ週は日別の合計
        wk = weekly_by_mon.get(mon)
        whole = mon >= first and mon + timedelta(days=6) <= last
        if wk is not None and whole:
            wm = round(hours(wk["OnlineTime"]) * 60)
            if wm > t["minutes"]:
                t["minutes"] = wm
                t.update(
                    rates(t["sales"], t["net"], t["promo"], t["tip"], t["count"], wm)
                )
        t.update(
            {
                "start": mon.isoformat(),
                "end": (mon + timedelta(days=6)).isoformat(),
                "days": len([x for x in weeks[mon] if num(x, "Deliveries") > 0]),
                "from_weekly": False,
                "time_from_weekly": wk is not None and whole,
            }
        )
        week_list.append(t)
    filled = []
    for x in weekly_rows:
        mon = date.fromisoformat(x["Date"][:10])
        if mon in weeks:
            continue
        t = sum_rows([x])
        t.update(
            {
                "start": mon.isoformat(),
                "end": (mon + timedelta(days=6)).isoformat(),
                "days": None,
                "from_weekly": True,
            }
        )
        week_list.append(t)
        filled.append(x)
    week_list.sort(key=lambda w: w["start"])

    total = sum_rows(days + filled)
    # 時間は週ごとの時間（週の画面の値を含む）の合計にそろえる
    total["minutes"] = sum(w["minutes"] for w in week_list)
    total.update(
        rates(
            total["sales"],
            total["net"],
            total["promo"],
            total["tip"],
            total["count"],
            total["minutes"],
        )
    )
    # 配達した日だけ数える（配達なしでプロモだけ入った日は入れない）
    total["days"] = len([x for x in days if num(x, "Deliveries") > 0])
    total["weeks_from_weekly"] = len(filled)

    result = {
        "month": ym,
        "first": first.isoformat(),
        "last": last.isoformat(),
        "uber": total,
    }
    if not with_detail:
        return result

    result["weeks"] = week_list
    result["days"] = []
    for x in days:
        d = date.fromisoformat(x["Date"][:10])
        t = sum_rows([x])
        t.update(
            {
                "date": d.isoformat(),
                "dow": DOW[d.weekday()],
                "notes": x.get("Notes") or "",
            }
        )
        result["days"].append(t)
    worked = [d for d in result["days"] if d["count"] > 0]
    result["best_day"] = max(worked, key=lambda d: d["sales"]) if worked else None

    by_dow = []
    for i, name in enumerate(DOW):
        rs = [x for x in days if date.fromisoformat(x["Date"][:10]).weekday() == i]
        t = sum_rows(rs)
        t.update(
            {"dow": name, "days": len([x for x in rs if num(x, "Deliveries") > 0])}
        )
        by_dow.append(t)
    result["by_dow"] = by_dow

    quests = defaultdict(int)
    for x in days:
        for k, v in parse_quests(x.get("Notes")).items():
            quests[k] += v
    qsum = sum(quests.values())
    result["quests"] = [
        {"name": k, "amount": v}
        for k, v in sorted(quests.items(), key=lambda kv: -kv[1])
    ]
    result["quest_other"] = total["promo"] - qsum if not filled else None

    def platform(type_name):
        rs = [x for x in in_month if x["Type"] == type_name]
        return {
            "days": len(rs),
            "count": sum(num(x, "Deliveries") for x in rs),
            "sales": sum(num(x, "Sales") for x in rs),
        }

    result["demaecan"] = platform("Demaecan_Daily")
    result["rocketnow"] = platform("RocketNow_Daily")

    fuel = [x for x in in_month if x["Type"] == "Fuel"]
    avgs = [a for a in (fuel_avg(x) for x in in_month if x["Type"] == "Odometer") if a]
    result["fuel"] = {
        "times": len(fuel),
        "liters": round(sum(float(x["Fuel_L"] or 0) for x in fuel), 2),
        "yen": sum(num(x, "Sales") for x in fuel),
        "kmpl_min": min(avgs) if avgs else None,
        "kmpl_max": max(avgs) if avgs else None,
        "kmpl_avg": round(sum(avgs) / len(avgs), 1) if avgs else None,
    }
    result["expenses"] = [
        {"date": x["Date"][:10], "yen": num(x, "Sales"), "notes": x.get("Notes") or ""}
        for x in in_month
        if x["Type"] == "Expense"
    ]

    gross = total["sales"] + result["demaecan"]["sales"] + result["rocketnow"]["sales"]
    result["gross"] = gross
    result["after_fuel"] = gross - result["fuel"]["yen"]

    prev = summarize(src, prev_month(ym), with_detail=False)
    result["prev"] = prev if prev["uber"]["count"] > 0 else None
    return result


def main():
    sys.stdout.reconfigure(encoding="utf-8")
    args = sys.argv[1:]
    out = None
    if "--out" in args:
        i = args.index("--out")
        out = args[i + 1]
        del args[i : i + 2]
    src, ym = args[0], args[1]
    if not re.fullmatch(r"\d{4}-\d{2}", ym):
        raise SystemExit(f"月は YYYY-MM で指定してください: {ym}")
    data = summarize(src, ym)
    text = json.dumps(data, ensure_ascii=False, indent=2)
    if out:
        with open(out, "w", encoding="utf-8") as f:
            f.write(text + "\n")
        print(f"✅ {ym} の集計を書き出しました: {out}")
    else:
        print(text)


if __name__ == "__main__":
    main()
