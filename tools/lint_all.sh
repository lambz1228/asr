#!/usr/bin/env bash
# 一键代码规范门禁：lint -> 格式 -> 静态自检 -> 单元测试
# 用法：bash tools/lint_all.sh
set -euo pipefail
cd "$(dirname "$0")/.."

PY="asr-server/.venv/Scripts/python.exe"
[ -x "$PY" ] || PY="asr-server/.venv/bin/python"
if [ ! -x "$PY" ]; then
  echo "[FAIL] 找不到虚拟环境解释器（asr-server/.venv）"
  exit 1
fi

echo "[1/5] ruff check"
"$PY" -m ruff check .

echo "[2/5] prettier --check"
node node_modules/prettier/bin/prettier.cjs --check \
  "asr-miniprogram/**/*.{ts,js,json}" "tools/**/*.js"

echo "[3/5] 小程序静态自检"
node tools/check_miniprogram.js

echo "[4/5] 缓存层单测"
node tools/test_cache.js

echo "[5/5] tabBar 单测"
node tools/test_tabbar.js

echo
echo "ALL CHECKS PASSED"
