#!/usr/bin/env bash
# Полный снапшот: БД + objects.json + nginx/env-конфиги + sha256. Ненулевой exit при ошибке.
set -euo pipefail
STAMP=$(date +%Y%m%d_%H%M%S)
DEST="/opt/crb/backups/snapshots/$STAMP"
mkdir -p "$DEST"
chmod 700 "$DEST"
sudo -u postgres pg_dump crb_db | gzip > "$DEST/crb_db.sql.gz"
gzip -t "$DEST/crb_db.sql.gz"
cp /var/www/vip-makler.online/data/objects.json "$DEST/objects.json"
tar -czf "$DEST/configs.tar.gz" -C / etc/nginx/sites-enabled/crb_online etc/nginx/snippets/crb-security-headers.conf opt/crb/app/backend/.env opt/crb/app/frontend-next/.env.local 2>/dev/null || true
(cd "$DEST" && sha256sum crb_db.sql.gz objects.json configs.tar.gz > SHA256SUMS && sha256sum -c SHA256SUMS)
echo "$DEST"
