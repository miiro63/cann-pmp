#!/usr/bin/env bash
# 容器首次创建后的环境准备：中文字体 + weasyprint（周报 PDF 依赖）。
# 刻意不做任何「失败即中断」的操作：这里抛错会让整个 Codespace 创建失败，
# 变成几乎无法自救的 recovery 状态。缺什么由 `npm run doctor` 事后提示。
set -u

echo "[setup-pdf] 安装中文字体…"
if ! fc-list :lang=zh 2>/dev/null | grep -q .; then
  sudo apt-get update -y || true
  sudo apt-get install -y fonts-noto-cjk || echo "[setup-pdf] 中文字体安装失败，PDF 中文会显示为方块"
else
  echo "[setup-pdf] 已有中文字体，跳过"
fi

echo "[setup-pdf] 安装 weasyprint…"
# Python feature 把解释器放在 /usr/local/python/<ver>/bin，该目录不在 sudo 的 secure_path 里，
# 所以这里显式定位 python，而不是依赖 PATH 里的 pip3（曾导致 onCreateCommand 失败）。
PY=""
for cand in "$(command -v python3 2>/dev/null)" \
            /usr/local/python/current/bin/python3 \
            /usr/local/python/*/bin/python3 \
            /usr/bin/python3; do
  if [ -n "${cand:-}" ] && [ -x "$cand" ]; then PY="$cand"; break; fi
done

if [ -z "$PY" ]; then
  echo "[setup-pdf] 没找到 python3，跳过 weasyprint（周报 PDF 将无法导出）"
elif "$PY" -c 'import weasyprint' >/dev/null 2>&1; then
  echo "[setup-pdf] weasyprint 已就绪：$("$PY" -c 'import weasyprint,sys;print(weasyprint.__version__)')"
else
  "$PY" -m pip install --quiet --break-system-packages weasyprint \
    || "$PY" -m pip install --quiet weasyprint \
    || echo "[setup-pdf] weasyprint 安装失败，周报 PDF 将无法导出（可稍后手动安装）"
fi

echo "[setup-pdf] 完成。如需检查：npm run doctor"
exit 0
