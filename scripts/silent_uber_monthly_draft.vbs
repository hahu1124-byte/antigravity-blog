' Silent launcher for scripts/uber-report/month_draft.mjs --notify
' (makes the next monthly delivery summary draft and tells Discord; publishing waits for the user).
' Called by Task Scheduler "AntigravityBlog_UberMonthlyDraft" (Mondays 9:00, StartWhenAvailable).
' VBS must stay ASCII only (windows-toolchain SKILL section 2). Window style 0 = hidden.
' Log: H:\gravity\.agent\tmp\uber-monthly-draft.log

Set WshShell = CreateObject("WScript.Shell")
strCmd = "cmd.exe /c """"C:\Program Files\Git\bin\bash.exe"" H:\gravity\.agent\scripts\hrun.sh H:/gravity/projects/antigravity-blog 300 node scripts/uber-report/month_draft.mjs --notify >> H:\gravity\.agent\tmp\uber-monthly-draft.log 2>&1"""
WshShell.Run strCmd, 0, True
