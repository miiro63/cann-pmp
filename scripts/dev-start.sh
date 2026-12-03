#!/usr/bin/env bash
# Codespaces 每次连上容器时会执行；已在运行就不再重复启动，避免 EADDRINUSE。
set -e
if command -v ss >/dev/null 2>&1 && ss -ltn 2>/dev/null | grep -q ':3000 '; then
  echo "[dev-start] 3000 端口已有服务在运行，跳过启动"
  exit 0
fi
if curl -sf -o /dev/null --max-time 2 http://127.0.0.1:3000/ 2>/dev/null; then
  echo "[dev-start] 检测到已有服务响应，跳过启动"
  exit 0
fi
exec npm start
