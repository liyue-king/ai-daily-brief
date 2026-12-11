# AI Daily pipeline: fetch x.com Home For You -> import -> AI enrich -> daily digest
$ErrorActionPreference = 'Continue'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$OutputEncoding = [System.Text.Encoding]::UTF8
$WORK = Split-Path -Parent $PSScriptRoot
Set-Location $WORK
$log = Join-Path $WORK 'data\daily.log'
function Log($m) { ('[{0}] {1}' -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'), $m) | Out-File -FilePath $log -Append -Encoding utf8 }
Log '===== START ====='

$NODE = (Get-Command node -ErrorAction SilentlyContinue).Source
if (-not $NODE) { $NODE = 'D:\tools\node.exe' }
$EGO = (Get-Command ego-browser -ErrorAction SilentlyContinue).Source
if (-not $EGO) { $EGO = 'C:\Users\yue\.local\share\ego\active_version_dir\ego-browser.exe' }
Log ('node=' + $NODE)
Log ('ego=' + $EGO)

# 0) ensure dashboard server is running
$l = $null
try { $l = Get-NetTCPConnection -LocalPort 8787 -State Listen -ErrorAction SilentlyContinue } catch { $l = $null }
if (-not $l) {
  Log 'start server'
  Start-Process -FilePath $NODE -ArgumentList 'app/server.mjs' -WorkingDirectory $WORK -WindowStyle Hidden
  Start-Sleep -Seconds 2
}

# 1) fetch Home For You feed (reset ego first for a clean browser)
$fetchPath = Join-Path $WORK 'scripts\fetch_likes.mjs'
$uri = ([System.Uri]$fetchPath).AbsoluteUri
$eval = "await import('$uri')"
try { Get-Process -Name ego -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue } catch {}
Start-Sleep -Seconds 4
Log 'fetch start'
& $EGO nodejs -e $eval 2>&1 | Out-File -FilePath $log -Append -Encoding utf8
Log 'fetch end'

# 2) import newest incoming file
$inc = Join-Path $WORK 'data\incoming'
$latest = Get-ChildItem $inc -Filter *.json -ErrorAction SilentlyContinue | Sort-Object LastWriteTime -Descending | Select-Object -First 1
if ($latest) { Log ('import ' + $latest.Name); & $NODE (Join-Path $WORK 'scripts\import_json.mjs') $latest.FullName 2>&1 | Out-File -FilePath $log -Append -Encoding utf8 }

# 3) AI enrich (pending only)
Log 'enrich start'
& $NODE (Join-Path $WORK 'scripts\enrich_all.mjs') 2>&1 | Out-File -FilePath $log -Append -Encoding utf8
Log 'enrich end'

# 4) digest for yesterday + today (Asia/Shanghai)
$now = (Get-Date).ToUniversalTime().AddHours(8)
$today = $now.ToString('yyyy-MM-dd')
$yesterday = $now.AddDays(-1).ToString('yyyy-MM-dd')
& $NODE (Join-Path $WORK 'scripts\digest_daily.mjs') $yesterday $today 2>&1 | Out-File -FilePath $log -Append -Encoding utf8

Log '===== DONE ====='
