# scripts/check.ps1
# SAMCS Web — 语法与编码验证脚本
# 用法: pwsh -File scripts/check.ps1  或  .\scripts\check.ps1
#
# 验证内容:
#   1. Python 语法 (py_compile) — Backend/**/*.py
#   2. JavaScript 语法 (node --check) — Frontend/js/**/*.js
#   3. UTF-8 BOM 检查 — 全部源码文件
#
# 退出码: 0 = 全部通过, 1 = 存在失败

$ErrorActionPreference = "Stop"
$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$ProjectRoot = Resolve-Path "$ScriptDir\.."

$PyFiles = Get-ChildItem -Path "$ProjectRoot\Backend" -Filter *.py -Recurse
$JsFiles = Get-ChildItem -Path "$ProjectRoot\Frontend\js" -Filter *.js

$Failures = @()

Write-Host "=== SAMCS Web Syntax Check ===" -ForegroundColor Cyan
Write-Host "Project: $ProjectRoot`n"

# --- Python ---
Write-Host "[1/3] Python ($($PyFiles.Count) files)..." -ForegroundColor Yellow
foreach ($f in $PyFiles) {
    $result = python -m py_compile $f.FullName 2>&1
    if ($LASTEXITCODE -ne 0) {
        $Failures += "PY: $($f.Name) — $result"
        Write-Host "  FAIL  $($f.Name)" -ForegroundColor Red
    } else {
        Write-Host "  OK    $($f.Name)"
    }
}

# --- JavaScript ---
Write-Host "`n[2/3] JavaScript ($($JsFiles.Count) files)..." -ForegroundColor Yellow
foreach ($f in $JsFiles) {
    $result = node --check $f.FullName 2>&1
    if ($LASTEXITCODE -ne 0) {
        $Failures += "JS: $($f.Name) — $result"
        Write-Host "  FAIL  $($f.Name)" -ForegroundColor Red
    } else {
        Write-Host "  OK    $($f.Name)"
    }
}

# --- UTF-8 / no BOM ---
Write-Host "`n[3/3] UTF-8 BOM check..." -ForegroundColor Yellow
$SrcFiles = $PyFiles + $JsFiles + `
    (Get-ChildItem -Path "$ProjectRoot\Frontend\css" -Filter *.css) + `
    (Get-ChildItem -Path "$ProjectRoot\Frontend" -Filter *.html)
foreach ($f in $SrcFiles) {
    $bytes = [System.IO.File]::ReadAllBytes($f.FullName)
    if ($bytes.Length -ge 3 -and $bytes[0] -eq 0xEF -and $bytes[1] -eq 0xBB -and $bytes[2] -eq 0xBF) {
        $Failures += "BOM: $($f.Name) has UTF-8 BOM (should be BOM-less)"
        Write-Host "  WARN  $($f.Name)" -ForegroundColor Yellow
    } else {
        Write-Host "  OK    $($f.Name)"
    }
}

# --- Report ---
Write-Host "`n========================================" -ForegroundColor Cyan
if ($Failures.Count -eq 0) {
    Write-Host "ALL CHECKS PASSED" -ForegroundColor Green
    exit 0
} else {
    Write-Host "FAILURES: $($Failures.Count)" -ForegroundColor Red
    foreach ($f in $Failures) { Write-Host "  $f" -ForegroundColor Red }
    exit 1
}
