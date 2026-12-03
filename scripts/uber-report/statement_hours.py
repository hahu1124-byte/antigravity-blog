"""Uber の週の明細 PDF から、取引ごとの日・時刻・種類・金額を取り出し、日×時間帯で集計する一時スクリプト。
読み方は gravity-portal/scripts/uber_statement_parse.py の parse_pdf と同じ（朝 4 時で日を切り替える）。"""

import re
import sys
from collections import defaultdict
from datetime import date, timedelta

import pypdf

head_re = re.compile(r"^(\d{1,2}) 月 (\d{1,2}) 日[月火水木金土日]$")
amt_re = re.compile(r"^(-?)￥ ([\d,]+)\s+(-?)￥ ([\d,]+)$")
range_re = re.compile(
    r"(\d{4}) 年 (\d{1,2}) 月 (\d{1,2}) 日 .*?- (\d{4}) 年 (\d{1,2}) 月 (\d{1,2}) 日"
)


def hour24(ap, hh):
    if ap == "前":
        return 0 if hh == 12 else hh
    return 12 if hh == 12 else hh + 12


def band(h):
    if 4 <= h < 11:
        return "朝(4-11時)"
    if 11 <= h < 14:
        return "昼(11-14時)"
    if 14 <= h < 17:
        return "午後(14-17時)"
    if 17 <= h < 21:
        return "夕方〜夜(17-21時)"
    return "深夜(21-4時)"


text = "".join(p.extract_text() + "\n" for p in pypdf.PdfReader(sys.argv[1]).pages)
lines = [s.strip() for s in text.split("\n")]
r = range_re.search(text)
we = date(int(r.group(4)), int(r.group(5)), int(r.group(6)))
rows = []
i = 0
while i < len(lines):
    if not head_re.match(lines[i]):
        i += 1
        continue
    j = i + 2
    kind_lines = []
    while j < len(lines) and not amt_re.match(lines[j]) and not head_re.match(lines[j]):
        kind_lines.append(lines[j])
        j += 1
    if j >= len(lines) or not amt_re.match(lines[j]):
        i += 1
        continue
    kt = " ".join(kind_lines)
    if "振込" in kt or "銀行口座" in kt:
        i = j + 1
        continue
    dm = re.findall(
        r"(\d{1,2}) 月 (\d{1,2}) 日\s+午([前後])\s*(\d{1,2}) 時(?:\s*(\d{1,2}) 分)?", kt
    )
    if dm:
        mo, d, ap, hh = int(dm[-1][0]), int(dm[-1][1]), dm[-1][2], int(dm[-1][3])
    else:
        hm = head_re.match(lines[i])
        mo, d, ap, hh = int(hm.group(1)), int(hm.group(2)), "後", 12
    h = hour24(ap, hh)
    y = we.year - 1 if mo > we.month else we.year
    day = date(y, mo, d)
    if h < 4:
        day -= timedelta(days=1)
    a = amt_re.match(lines[j])
    amt = int(a.group(2).replace(",", "")) * (-1 if a.group(1) else 1)
    kind = lines[i + 1] if i + 1 < len(lines) else ""
    rows.append((day, h, kind, kt[:60], amt))
    i = j + 1

print("取引数", len(rows), "合計", sum(x[4] for x in rows))
cat = defaultdict(int)
for x in rows:
    c = (
        "配達"
        if x[3].startswith("Delivery")
        else "クエスト"
        if x[3].startswith("クエスト")
        else "その他:" + x[3][:20]
    )
    cat[c] += x[4]
print("種類別の金額", dict(cat))
# 配達だけを時間帯別に（件数・金額）
dl = defaultdict(lambda: defaultdict(lambda: [0, 0]))
for day, h, kind, kt, amt in rows:
    if kt.startswith("Delivery"):
        b = dl[day][band(h)]
        b[0] += 1
        b[1] += amt
for day in sorted(dl):
    tot_n = sum(v[0] for v in dl[day].values())
    tot_a = sum(v[1] for v in dl[day].values())
    print(
        day,
        "配達の時間帯別 [件,円]",
        {k: v for k, v in sorted(dl[day].items(), key=lambda kv: kv[0])},
        "計",
        tot_n,
        tot_a,
    )
wk = defaultdict(lambda: [0, 0])
for day in dl:
    for k, v in dl[day].items():
        wk[k][0] += v[0]
        wk[k][1] += v[1]
print("週の配達の時間帯別", dict(wk))
kinds = defaultdict(int)
for x in rows:
    kinds[x[2]] += 1
print("種類", dict(kinds))
by_day = defaultdict(lambda: defaultdict(lambda: [0, 0]))
for day, h, kind, kt, amt in rows:
    b = by_day[day][band(h)]
    b[1] += amt
    if "Delivery" in kind or "配達" in kind:
        b[0] += 1
for day in sorted(by_day):
    print(
        day,
        {k: v for k, v in sorted(by_day[day].items())},
        "日計",
        sum(v[1] for v in by_day[day].values()),
    )
hours = defaultdict(lambda: defaultdict(int))
for day, h, kind, kt, amt in rows:
    hours[day][h] += amt
for day in sorted(hours):
    print(day, "時刻別", dict(sorted(hours[day].items())))
print("--- 最初の 12 件 ---")
for x in rows[:12]:
    print(x)
