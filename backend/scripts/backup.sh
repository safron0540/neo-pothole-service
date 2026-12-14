#!/usr/bin/env sh
# Резервная копия базы и фото: запускать на сервере из корня репозитория (cron, раз в сутки).
#   ./backend/scripts/backup.sh [папка]        по умолчанию ./backups (в Git не идёт)
# Хранятся два последних полных комплекта backup-*/: db.dump и photos.tar.gz.
#
# Восстановление на чистой машине:
#   docker compose up -d db
#   COPY=backups/backup-ДАТА
#   docker compose exec -T db sh -c 'pg_restore -U "$POSTGRES_USER" -d "$POSTGRES_DB" --clean --if-exists --no-owner' < "$COPY/db.dump"
#   docker compose run --rm -T --no-deps backend tar -xzf - -C /data/photos < "$COPY/photos.tar.gz"
#   docker compose up -d
set -eu
export LC_ALL=C

DIR="${1:-./backups}"
STAMP="$(date -u +%Y%m%d-%H%M%S%N)"
mkdir -p "$DIR"
umask 077
exec 9>"$DIR/.backup.lock"
flock -n 9 || { echo "Резервное копирование уже выполняется" >&2; exit 1; }

TMP="$(mktemp -d "$DIR/.backup-$STAMP.XXXXXX")"
trap 'rm -rf -- "$TMP"' EXIT
trap 'exit 1' HUP INT TERM

# Имя базы и роль берём из окружения запущенного контейнера, а не cron.
docker compose exec -T db sh -eu -c 'pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Fc' > "$TMP/db.dump"
docker compose exec -T backend sh -eu -c 'tar -czf - -C "${PHOTOS_DIR:-/data/photos}" .' > "$TMP/photos.tar.gz"
docker compose exec -T db pg_restore --list < "$TMP/db.dump" > /dev/null
tar -tzf "$TMP/photos.tar.gz" > /dev/null

# Пара появляется в хранилище только после успешной записи обоих файлов.
NAME="${TMP##*/}"
FINAL="$DIR/${NAME#.}"
mv -- "$TMP" "$FINAL"
trap - EXIT

set --
for copy in "$DIR"/backup-[0-9][0-9][0-9][0-9]*; do
    if [ ! -L "$copy" ] && [ -d "$copy" ] && [ -s "$copy/db.dump" ] && [ -s "$copy/photos.tar.gz" ]; then
        set -- "$@" "$copy"
    fi
done
while [ "$#" -gt 2 ]; do
    rm -- "$1/db.dump" "$1/photos.tar.gz"
    rmdir -- "$1"
    shift
done
echo "Копия: $FINAL"
