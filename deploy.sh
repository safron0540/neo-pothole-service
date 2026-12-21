#!/usr/bin/env bash
set -euo pipefail

echo "=== [DEPLOY] Запуск обновления стенда ==="
cd /workspace

if [[ -f docker-compose.yml ]]; then
  echo "Перезапуск контейнеров Docker Compose..."
  docker compose pull || true
  docker compose up -d --build --remove-orphans

  echo "Очистка неиспользуемых образов Docker..."
  docker image prune -f || true
else
  echo "docker-compose.yml ещё не добавлен в репозиторий. Пропуск запуска контейнеров."
fi

echo "=== [DEPLOY] Обновление успешно завершено ==="
