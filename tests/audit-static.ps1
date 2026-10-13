# console-radar / static UI audit.
# Cross-references CSS class definitions against every place a class
# can be produced (HTML markup, JS template strings, JS classList calls)
# to find dead CSS and broken references. No node required.
$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot

$css = Get-ChildItem (Join-Path $root 'assets\styles') -Filter *.css
$src = Get-ChildItem -Recurse -Path (Join-Path $root 'src') -Include *.js,*.html
$testFiles = Get-ChildItem -Recurse -Path (Join-Path $root 'tests') -Include *.js -ErrorAction SilentlyContinue
$all = $src + $testFiles

$cssText = ($css | ForEach-Object { Get-Content $_.FullName -Raw }) -join "`n"
$srcText = ($all | ForEach-Object { Get-Content $_.FullName -Raw }) -join "`n"

# --- classes defined in CSS ---
$defined = @{}
foreach ($m in [regex]::Matches($cssText, '\.(cs-[a-zA-Z0-9_-]+)')) {
  $defined[$m.Groups[1].Value] = $true
}

# --- classes referenced in markup/JS ---
$used = @{}
foreach ($m in [regex]::Matches($srcText, 'cs-[a-zA-Z0-9_-]+')) {
  $used[$m.Value] = $true
}

Write-Output "== CSS classes defined: $($defined.Count) | referenced: $($used.Count) =="

$dead = @($defined.Keys | Where-Object { -not $used.ContainsKey($_) } | Sort-Object)
$broken = @($used.Keys | Where-Object { -not $defined.ContainsKey($_) } | Sort-Object)

Write-Output ""
Write-Output "== DEAD CSS (defined but never used) =="
if ($dead.Count -eq 0) { Write-Output "  (none)" } else { $dead | ForEach-Object { "  .$_" } }

Write-Output ""
Write-Output "== UNDEFINED CLASSES (used in markup/JS but no CSS) =="
if ($broken.Count -eq 0) { Write-Output "  (none)" } else { $broken | ForEach-Object { "  .$_" } }

# --- duplicate selectors with the same specificity across files ---
Write-Output ""
Write-Output "== SELECTORS DEFINED MORE THAN ONCE =="
$selCount = @{}
foreach ($m in [regex]::Matches($cssText, '(?m)^\s*(\.[a-zA-Z0-9_.-]+(?:[\s,:>+~][^{]*?)?)\s*\{')) {
  $s = ($m.Groups[1].Value -replace '\s+', ' ').Trim()
  if ($s -notmatch '\.') { continue }
  if (-not $selCount.ContainsKey($s)) { $selCount[$s] = 0 }
  $selCount[$s]++
}
$dups = @($selCount.GetEnumerator() | Where-Object { $_.Value -gt 1 } | Sort-Object Name)
if ($dups.Count -eq 0) { Write-Output "  (none)" } else { $dups | ForEach-Object { "  x$($_.Value)  $($_.Name)" } }

# --- raw hex colours outside the token layer (theme-unsafe) ---
Write-Output ""
Write-Output "== RAW HEX IN COMPONENT CSS (should use tokens) =="
$comp = Get-Content (Join-Path $root 'assets\styles\components.css') -Raw
$hex = @([regex]::Matches($comp, '#[0-9a-fA-F]{3,8}\b') | ForEach-Object { $_.Value } | Sort-Object -Unique)
if ($hex.Count -eq 0) { Write-Output "  (none)" } else { $hex | ForEach-Object { "  $_" } }

# --- !important outside the reduced-motion block ---
Write-Output ""
Write-Output "== !important USAGE =="
$imp = @([regex]::Matches($cssText, '!\s*important'))
Write-Output "  count: $($imp.Count)"

# --- unknown CSS custom properties (used but never defined) ---
Write-Output ""
Write-Output "== UNDEFINED CSS VARIABLES =="
$varsDefined = @{}
foreach ($m in [regex]::Matches($cssText, '(--[a-zA-Z0-9_-]+)\s*:')) { $varsDefined[$m.Groups[1].Value] = $true }
$varsUsed = @{}
foreach ($m in [regex]::Matches($cssText, 'var\(\s*(--[a-zA-Z0-9_-]+)')) { $varsUsed[$m.Groups[1].Value] = $true }
$undef = @($varsUsed.Keys | Where-Object { -not $varsDefined.ContainsKey($_) } | Sort-Object)
if ($undef.Count -eq 0) { Write-Output "  (none)" } else { $undef | ForEach-Object { "  $_" } }

# --- arithmetic that may not resolve (calc with var + unit) ---
Write-Output ""
Write-Output "== calc() USING VARS (verify each resolves) =="
foreach ($m in [regex]::Matches($cssText, 'calc\([^)]*var\(--[a-zA-Z0-9_-]+\)[^)]*\)')) {
  "  " + ($m.Value -replace '\s+', ' ')
}