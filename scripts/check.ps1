# SAMCS Web validation script
#
# Checks:
#   1. Python syntax
#   2. JavaScript syntax
#   3. UTF-8 BOM absence for source/docs
#   4. Markdown UTF-8 readability and required truth-source docs
#   5. Pytest scientific baseline

$ErrorActionPreference = "Stop"
$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$ProjectRoot = Resolve-Path "$ScriptDir\.."
$VenvPython = Join-Path "$ProjectRoot" ".venv\Scripts\python.exe"
$PythonExe = if (Test-Path $VenvPython) { $VenvPython } else { "python" }

$PyFiles = Get-ChildItem -Path "$ProjectRoot\backend" -Filter *.py -Recurse
$JsFiles = Get-ChildItem -Path "$ProjectRoot\frontend\js" -Filter *.js
$CssFiles = Get-ChildItem -Path "$ProjectRoot\frontend\css" -Filter *.css
$HtmlFiles = Get-ChildItem -Path "$ProjectRoot\frontend" -Filter *.html
$DocFiles = Get-ChildItem -Path "$ProjectRoot\docs" -Filter *.md
$ExtraTextFiles = @(
    (Join-Path "$ProjectRoot" "requirements.txt"),
    (Join-Path "$ProjectRoot" "pytest.ini")
) | Where-Object { Test-Path $_ } | ForEach-Object { Get-Item $_ }

$Failures = @()

function Add-Failure($Message) {
    $script:Failures += $Message
    Write-Host "  FAIL  $Message" -ForegroundColor Red
}

function Test-NoBom($File) {
    $bytes = [System.IO.File]::ReadAllBytes($File.FullName)
    if ($bytes.Length -ge 3 -and $bytes[0] -eq 0xEF -and $bytes[1] -eq 0xBB -and $bytes[2] -eq 0xBF) {
        Add-Failure "BOM: $($File.FullName)"
    } else {
        Write-Host "  OK    $($File.Name)"
    }
}

function Test-StrictUtf8($File) {
    try {
        $bytes = [System.IO.File]::ReadAllBytes($File.FullName)
        $utf8 = New-Object System.Text.UTF8Encoding($false, $true)
        [void]$utf8.GetString($bytes)
        Write-Host "  OK    $($File.Name)"
    } catch {
        Add-Failure "UTF8: $($File.FullName) is not valid UTF-8"
    }
}

Write-Host "=== SAMCS Web Validation ===" -ForegroundColor Cyan
Write-Host "Project: $ProjectRoot`n"
Write-Host "Python: $PythonExe`n"

Write-Host "[1/5] Python syntax ($($PyFiles.Count) files)..." -ForegroundColor Yellow
foreach ($f in $PyFiles) {
    $result = & $PythonExe -m py_compile $f.FullName 2>&1
    if ($LASTEXITCODE -ne 0) {
        Add-Failure "PY: $($f.Name) $result"
    } else {
        Write-Host "  OK    $($f.Name)"
    }
}

Write-Host "`n[2/5] JavaScript syntax ($($JsFiles.Count) files)..." -ForegroundColor Yellow
foreach ($f in $JsFiles) {
    $result = node --check $f.FullName 2>&1
    if ($LASTEXITCODE -ne 0) {
        Add-Failure "JS: $($f.Name) $result"
    } else {
        Write-Host "  OK    $($f.Name)"
    }
}

Write-Host "`n[3/5] UTF-8 BOM check..." -ForegroundColor Yellow
$BomFiles = @($PyFiles) + @($JsFiles) + @($CssFiles) + @($HtmlFiles) + @($DocFiles) + @($ExtraTextFiles)
foreach ($f in $BomFiles) {
    Test-NoBom $f
}

Write-Host "`n[4/5] Documentation truth-source checks..." -ForegroundColor Yellow
$RequiredDocs = @(
    "docs\coordinate_system.md",
    "docs\slice_labels_design.md",
    "docs\validation_checklist.md",
    "docs\api.md",
    "docs\architecture.md"
)
foreach ($relative in $RequiredDocs) {
    $path = Join-Path "$ProjectRoot" $relative
    if (-not (Test-Path $path)) {
        Add-Failure "DOC: missing $relative"
    }
}
foreach ($f in $DocFiles) {
    Test-StrictUtf8 $f
}

$RequiredHeadings = @{
    "docs\coordinate_system.md" = "Coordinate System"
    "docs\slice_labels_design.md" = "Slice Label"
    "docs\validation_checklist.md" = "Validation"
    "docs\api.md" = "API"
    "docs\architecture.md" = "Architecture"
}
foreach ($entry in $RequiredHeadings.GetEnumerator()) {
    $path = Join-Path "$ProjectRoot" $entry.Key
    if (Test-Path $path) {
        $text = Get-Content -Path $path -Raw -Encoding UTF8
        if ($text -notmatch [regex]::Escape($entry.Value)) {
            Add-Failure "DOC: $($entry.Key) missing heading text '$($entry.Value)'"
        }
    }
}

Write-Host "`n[5/5] Scientific baseline tests..." -ForegroundColor Yellow
$dependencyProbe = & $PythonExe -c "import importlib.util; missing=[m for m in ('numpy',) if importlib.util.find_spec(m) is None]; print(','.join(missing)); raise SystemExit(1 if missing else 0)" 2>$null
if ($LASTEXITCODE -ne 0) {
    Write-Host "  WARN  scientific baseline skipped; missing Python modules: $dependencyProbe" -ForegroundColor Yellow
} else {
    $pytestProbe = & $PythonExe -c "import importlib.util; raise SystemExit(0 if importlib.util.find_spec('pytest') else 1)" 2>$null
    if ($LASTEXITCODE -eq 0) {
        & $PythonExe -m pytest "$ProjectRoot\tests"
        if ($LASTEXITCODE -ne 0) {
            Add-Failure "PYTEST: scientific baseline failed"
        }
    } else {
        Write-Host "  WARN  pytest is not installed; using unittest fallback." -ForegroundColor Yellow
        $env:PYTHONPATH = "$ProjectRoot\backend"
        & $PythonExe -m unittest discover -s "$ProjectRoot\tests"
        if ($LASTEXITCODE -ne 0) {
            Add-Failure "UNITTEST: scientific baseline failed"
        }
    }
}

Write-Host "`n========================================" -ForegroundColor Cyan
if ($Failures.Count -eq 0) {
    Write-Host "ALL CHECKS PASSED" -ForegroundColor Green
    exit 0
}

Write-Host "FAILURES: $($Failures.Count)" -ForegroundColor Red
foreach ($failure in $Failures) {
    Write-Host "  $failure" -ForegroundColor Red
}
exit 1
