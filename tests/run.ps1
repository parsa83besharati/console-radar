# Console Radar headless verification harness.
# Builds a temp HTML wrapper per case (mock chrome + real page + test script),
# runs headless Chrome, and parses the <pre id="testout"> result.
# No node/npm required — PowerShell 5.1 + Chrome only.
$ErrorActionPreference = "Stop"
$chrome = "C:\Program Files\Google\Chrome\Application\chrome.exe"
if (-not (Test-Path $chrome)) { $chrome = (Get-Command chrome -ErrorAction SilentlyContinue).Source }
if (-not $chrome) { Write-Error "Chrome not found"; exit 1 }
$dir = Split-Path -Parent $PSScriptRoot          # repo root
$tmp = Join-Path $env:TEMP "cr-test-out.txt"
$cases = 0; $failed = 0

function Run-Case($name, $htmlPath, $query, $budget) {
  $script:cases++
  $uri = "file:///" + (($htmlPath -replace '\\', '/')) + $query
  $prof = Join-Path $env:TEMP "cr-prof-$name"
  $p = Start-Process -FilePath $chrome -Wait -PassThru -WindowStyle Hidden `
    -RedirectStandardOutput $tmp -RedirectStandardError "$tmp.err" `
    -ArgumentList @('--headless=new', '--disable-gpu', '--allow-file-access-from-files', "--user-data-dir=$prof", '--no-first-run', "--virtual-time-budget=$budget", '--dump-dom', $uri)
  $dom = Get-Content -Raw $tmp -ErrorAction SilentlyContinue
  $m = [regex]::Match([string]$dom, '<pre id="testout">([^<]*)</pre>')
  if (-not $m.Success) { $script:failed++; Write-Output "[$name] NO_OUTPUT (boot failed)"; return }
  $results = $m.Groups[1].Value -split ' \| '
  $bad = @($results | Where-Object { $_ -like 'FAIL*' })
  if ($bad.Count -gt 0) { $script:failed++; Write-Output "[$name] FAIL"; $bad | ForEach-Object { Write-Output "       $_" } }
  else { Write-Output "[$name] ok ($($results.Count) checks)" }
}

# Wrappers are written next to the real page HTML so that relative
# asset/import paths (../../icons, ../shared/...) resolve identically.
$MOCK = '../../tests/mock-chrome.js'

# --- panel (standalone mode needs ?tab=) ---
$h = Get-Content -Raw (Join-Path $dir 'src\panel\panel.html')
$h = $h -replace '<script src="panel.js" type="module"></script>', ('<script src="' + $MOCK + '"></script><script src="panel.js" type="module"></script>')
$h = $h -replace '</body>', '<script src="../../tests/cases/panel.test.js"></script></body>'
$syn = Join-Path $dir 'src\panel\.syn-panel.html'
Set-Content -Path $syn -Value $h
Run-Case 'panel' $syn '?tab=123' 30000

# --- popup ---
$h = Get-Content -Raw (Join-Path $dir 'src\popup\popup.html')
$h = $h -replace '<script src="popup.js" type="module"></script>', ('<script src="' + $MOCK + '"></script><script src="popup.js" type="module"></script>')
$h = $h -replace '</body>', '<script src="../../tests/cases/popup.test.js"></script></body>'
$syn = Join-Path $dir 'src\popup\.syn-popup.html'
Set-Content -Path $syn -Value $h
Run-Case 'popup' $syn '' 30000

# --- options ---
$h = Get-Content -Raw (Join-Path $dir 'src\options\options.html')
$h = $h -replace '<script src="options.js" type="module"></script>', ('<script src="' + $MOCK + '"></script><script src="options.js" type="module"></script>')
$h = $h -replace '</body>', '<script src="../../tests/cases/options.test.js"></script></body>'
$syn = Join-Path $dir 'src\options\.syn-options.html'
Set-Content -Path $syn -Value $h
Run-Case 'options' $syn '' 15000

# --- background (service worker logic, exercised as a module) ---
$body = '<!DOCTYPE html><html><head><meta charset="utf-8"></head><body>'
$body += ('<script src="' + $MOCK + '"></script>')
$body += '<script type="module" src="background.js"></script>'
$body += '<script src="../../tests/cases/background.test.js"></script>'
$body += '</body></html>'
$syn = Join-Path $dir 'src\background\.syn-background.html'
Set-Content -Path $syn -Value $body
Run-Case 'background' $syn '' 15000

# --- module import smoke (injected + report) ---
# This wrapper lives at the package root, so its script paths are root-relative.
$body = '<!DOCTYPE html><html><head><meta charset="utf-8"></head><body>'
$body += '<script src="tests/mock-chrome.js"></script>'
$body += '<script type="module" src="tests/cases/imports.test.js"></script>'
$body += '</body></html>'
$syn = Join-Path $dir '.syn-imports.html'
Set-Content -Path $syn -Value $body
Run-Case 'imports' $syn '' 8000

# --- HAR export (pure builder) ---
$body = '<!DOCTYPE html><html><head><meta charset="utf-8"></head><body>'
$body += '<script type="module" src="tests/cases/har.test.js"></script>'
$body += '</body></html>'
$syn = Join-Path $dir '.syn-har.html'
Set-Content -Path $syn -Value $body
Run-Case 'har' $syn '' 8000

# --- DOM reconciliation + row-grid geometry ---
# stylesheets are required: the geometry checks measure real layout
$body = '<!DOCTYPE html><html><head><meta charset="utf-8" />'
$body += '<link rel="stylesheet" href="assets/styles/tokens.css" />'
$body += '<link rel="stylesheet" href="assets/styles/base.css" />'
$body += '<link rel="stylesheet" href="assets/styles/layout.css" />'
$body += '<link rel="stylesheet" href="assets/styles/components.css" />'
$body += '</head><body>'
$body += '<script type="module" src="tests/cases/dom.test.js"></script>'
$body += '</body></html>'
$syn = Join-Path $dir '.syn-dom.html'
Set-Content -Path $syn -Value $body
Run-Case 'dom' $syn '' 8000

# --- rendered UI audit (overflow / focus / hit targets / a11y) ---
$h = Get-Content -Raw (Join-Path $dir 'src\panel\panel.html')
$h = $h -replace '<script src="panel.js" type="module"></script>', '<script src="tests/mock-chrome.js"></script><script src="panel.js" type="module"></script>'
$h = $h -replace '</body>', '<script src="../../tests/cases/audit.test.js"></script></body>'
$syn = Join-Path $dir 'src\panel\.syn-audit.html'
Set-Content -Path $syn -Value $h
Run-Case 'audit' $syn '?tab=123' 60000
Remove-Item $syn -Force -ErrorAction SilentlyContinue

# --- contrast audit (isolated, one theme at a time) ---
$body = '<!DOCTYPE html><html><head><meta charset="utf-8" />'
$body += '<link rel="stylesheet" href="assets/styles/tokens.css" />'
$body += '<link rel="stylesheet" href="assets/styles/base.css" />'
$body += '</head><body><script src="tests/cases/contrast.test.js"></script></body></html>'
$syn = Join-Path $dir '.syn-contrast.html'
Set-Content -Path $syn -Value $body
Run-Case 'contrast' $syn '' 10000
Remove-Item $syn -Force -ErrorAction SilentlyContinue

# cleanup temp wrappers
Remove-Item (Join-Path $dir 'src\panel\.syn-panel.html'), (Join-Path $dir 'src\popup\.syn-popup.html'), (Join-Path $dir 'src\options\.syn-options.html'), (Join-Path $dir 'src\background\.syn-background.html'), (Join-Path $dir '.syn-imports.html'), (Join-Path $dir '.syn-har.html'), (Join-Path $dir '.syn-dom.html') -Force -ErrorAction SilentlyContinue

Write-Output "----"
if ($failed -gt 0) { Write-Output "FAILED: $failed / $cases cases"; exit 1 }
Write-Output "ALL GREEN: $cases cases"
