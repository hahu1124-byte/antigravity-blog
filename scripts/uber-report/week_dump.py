"""指定期間の稼働記録（image_analysis_log.csv）を見やすく書き出す一時スクリプト。"""

import csv
import sys

src = sys.argv[1]
start = sys.argv[2]
end = sys.argv[3]

with open(src, encoding="utf-8-sig", newline="") as f:
    rows = [r for r in csv.DictReader(f) if start <= r["Date"][:10] <= end]

rows.sort(key=lambda r: (r["Date"], r["Type"]))
for r in rows:
    vals = {
        k: v
        for k, v in r.items()
        if v and k not in ("Date", "Type", "OriginalName", "NewName")
    }
    print(r["Date"], r["Type"], vals)
