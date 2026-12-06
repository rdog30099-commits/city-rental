#!/usr/bin/env bash
# Выкладка и откат на одном хосте. Ничего не требует, кроме node и bash.
#   scripts/deploy.sh <commit-id> [каталог-источник]   — выложить версию
#   scripts/deploy.sh --rollback                       — вернуться к предыдущей версии
# Порядок: копия релиза → миграции БД (совместимы со старой версией) → переключение → запуск → smoke → при провале откат.
set -euo pipefail
ROOT="${DEPLOY_ROOT:-/tmp/rental-staging}"
PORT="${PORT:-4100}"
REPO="$(cd "$(dirname "$0")/.." && pwd)"
mkdir -p "$ROOT/releases" "$ROOT/shared/data"

stop_server() {
  if [ -f "$ROOT/server.pid" ]; then kill "$(cat "$ROOT/server.pid")" 2>/dev/null || true; rm -f "$ROOT/server.pid"; fi
  # ждём, пока порт освободится (иначе новая версия не сможет занять его)
  for _ in $(seq 1 40); do curl -fs "http://127.0.0.1:$PORT/healthz" >/dev/null 2>&1 || return 0; sleep 0.25; done
  echo "!! порт $PORT всё ещё занят" >&2; return 1
}
start_server() {
  local sha="$2"
  cd "$ROOT/current"
  # одна простая команда в фоне: $! — это pid самого Node, а не подоболочки
  DATABASE_PATH="$ROOT/shared/data/rental.db" PORT="$PORT" COMMIT_SHA="$sha" nohup node --import tsx server/src/main.ts >"$ROOT/server.log" 2>&1 &
  echo $! >"$ROOT/server.pid"
  cd "$REPO"
  for _ in $(seq 1 40); do curl -fs "http://127.0.0.1:$PORT/healthz" >/dev/null 2>&1 && return 0; sleep 0.25; done
  return 1
}
smoke() { BASE_URL="http://127.0.0.1:$PORT" EXPECT_COMMIT="$1" node --import tsx "$REPO/scripts/smoke.ts"; }
current_sha() { [ -L "$ROOT/current" ] && basename "$(readlink "$ROOT/current")" || true; }

switch_to() { ln -sfn "$ROOT/releases/$1" "$ROOT/current.tmp" && mv -Tf "$ROOT/current.tmp" "$ROOT/current"; }

if [ "${1:-}" = "--rollback" ]; then
  prev="$(cat "$ROOT/previous" 2>/dev/null || true)"
  [ -n "$prev" ] || { echo "Нет предыдущей версии для отката"; exit 2; }
  echo "Откат: $(current_sha) → $prev"
  from="$(current_sha)"
  stop_server; switch_to "$prev"; start_server "$ROOT/current" "$prev"; smoke "$prev"
  echo "$from" >"$ROOT/previous"   # чтобы можно было накатить обратно
  echo "$prev" >"$ROOT/active"; echo "Откат выполнен, активна $prev"; exit 0
fi

SHA="${1:?укажите идентификатор коммита}"
SRC="${2:-$REPO}"
OLD="$(current_sha)"
PREV_BEFORE="$(cat "$ROOT/previous" 2>/dev/null || true)"
echo "== 1. Копирую релиз $SHA"
rm -rf "$ROOT/releases/$SHA"; mkdir -p "$ROOT/releases/$SHA"
( cd "$SRC" && tar --exclude=node_modules --exclude=data --exclude=.git -cf - . ) | ( cd "$ROOT/releases/$SHA" && tar -xf - )
ln -s "$REPO/node_modules" "$ROOT/releases/$SHA/node_modules"
echo "== 2. Миграции БД до переключения (идемпотентны, схема обратно совместима с предыдущей версией)"
( cd "$ROOT/releases/$SHA" && DATABASE_PATH="$ROOT/shared/data/rental.db" node --import tsx -e "
import('./server/src/db.ts').then(({openDb})=>{const db=openDb(process.env.DATABASE_PATH);console.log('user_version=',db.prepare('PRAGMA user_version').get().user_version)})")
echo "== 3. Переключаю current → $SHA"
stop_server; [ -n "$OLD" ] && echo "$OLD" >"$ROOT/previous"; switch_to "$SHA"
echo "== 4. Запускаю и проверяю"
if start_server "$ROOT/current" "$SHA" && smoke "$SHA"; then
  echo "$SHA" >"$ROOT/active"; echo "Выложено: $SHA (предыдущая: ${OLD:-нет})"
else
  echo "!! Проверка не пройдена — автоматический откат"
  if [ -n "$OLD" ]; then
    stop_server; switch_to "$OLD"; start_server "$ROOT/current" "$OLD" && smoke "$OLD" && echo "$OLD" >"$ROOT/active"
    [ -n "$PREV_BEFORE" ] && echo "$PREV_BEFORE" >"$ROOT/previous"   # неудавшаяся выкладка не должна затирать историю
    echo "Возврат на $OLD выполнен"
  fi
  exit 1
fi
