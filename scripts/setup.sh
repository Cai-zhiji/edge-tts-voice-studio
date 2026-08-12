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

echo "依赖安装完成。运行 ./scripts/dev.sh 启动声笺。"
