@echo off
REM One-shot code-quality gate: lint -> format -> static check -> unit tests.
REM Usage: tools\lint_all.bat
setlocal
cd /d "%~dp0.."

set PY=asr-server\.venv\Scripts\python.exe
if not exist "%PY%" (
  echo [FAIL] venv not found: %PY%
  exit /b 1
)

echo [1/5] ruff check
"%PY%" -m ruff check .
if errorlevel 1 goto fail

echo [2/5] prettier --check
node node_modules\prettier\bin\prettier.cjs --check "asr-miniprogram/**/*.{ts,js,json}" "tools/**/*.js"
if errorlevel 1 goto fail

echo [3/5] miniprogram static check
node tools\check_miniprogram.js
if errorlevel 1 goto fail

echo [4/5] cache unit test
node tools\test_cache.js
if errorlevel 1 goto fail

echo [5/5] tabbar unit test
node tools\test_tabbar.js
if errorlevel 1 goto fail

echo.
echo ALL CHECKS PASSED
exit /b 0

:fail
echo.
echo CHECK FAILED
exit /b 1
