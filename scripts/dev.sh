#!/bin/zsh
set -eu

PROJECT_ROOT=${0:A:h:h}

if [[ ! -x "$PROJECT_ROOT/.venv/bin/uvicorn" ]]; then
  echo "缺少后端依赖，请先运行 ./scripts/setup.sh"
  exit 1
fi

if [[ ! -d "$PROJECT_ROOT/app/web/node_modules" ]]; then
  echo "缺少前端依赖，请先运行 ./scripts/setup.sh"
  exit 1
fi

cleanup() {
  kill "$SERVER_PID" "$WEB_PID" 2>/dev/null || true
}

trap cleanup EXIT INT TERM

cd "$PROJECT_ROOT"
"$PROJECT_ROOT/.venv/bin/uvicorn" voice_studio.main:app \
  --app-dir "$PROJECT_ROOT/app/server/src" \
  --host 127.0.0.1 \
  --port 8000 \
  --reload &
SERVER_PID=$!

cd "$PROJECT_ROOT/app/web"
npm run dev &
WEB_PID=$!

echo "声笺已启动：http://127.0.0.1:5173"
wait
