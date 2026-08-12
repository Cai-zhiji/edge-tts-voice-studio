#!/bin/zsh
set -eu

PROJECT_ROOT=${0:A:h:h}
cd "$PROJECT_ROOT"

if [[ ! -d .venv ]]; then
  python3 -m venv .venv
fi

.venv/bin/pip install -r app/server/requirements.lock

cd app/web
npm install

if ! command -v ffmpeg >/dev/null 2>&1; then
  echo "提示：未找到 FFmpeg。分段生成仍可使用；要下载完整 MP3，请先安装 FFmpeg。"
fi

echo "依赖安装完成。运行 ./scripts/dev.sh 启动声笺。"
