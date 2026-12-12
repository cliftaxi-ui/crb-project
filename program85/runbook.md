# Runbook эксплуатации vip-makler.online

## 1. Сайт недоступен / 502
1. Проверить `systemctl is-active nginx crb-api.service` и `pm2 status`.
2. Если Next.js отдаёт ошибки чанков — пересобрать чистой detached-сборкой: `cd /opt/crb/app/frontend-next && rm -rf .next && NODE_OPTIONS=--max-old-space-size=1536 setsid nohup npm run build > /tmp/build.log 2>&1 </dev/null`, дождаться конца, затем `pm2 restart vip-makler-next`.
3. Backend: `journalctl -u crb-api.service -n 50 --no-pager`. Проверить `curl localhost:3001/readyz` (БД) и `/healthz` (процесс).

## 2. БД недоступна
- Проверить `systemctl status postgresql`, `df -h /` и `free -h`.
- Точка восстановления: `/opt/crb/backups/snapshots/<latest>/` (SHA256SUMS). Тест восстановления: `python3 /opt/crb/program85/restore_test.py`.

## 3. Падение импорта / пустой каталог
- Проверить `/opt/crb/app/avito-parser/logs/mass_runner.log`. При HTTP 403/429 runner делает паузу 1 час. Чекпоинт: `mass_state.json`.
- Запрещено публиковать пакет, если новых записей < 30% от предыдущего снапшота без ручного approve.

## 4. Рост 404 или потеря заявок
- Стоп-релиз (P01): массовые 404 или потеря заявок. Откатить фронтенд на предыдущий `.next`/BUILD_ID или Git commit; сверить заявки `SELECT count(*) FROM leads WHERE created_at > now() - interval '1 hour'`.
- Почта: проверить `/var/log/mail-queue.log` и `mail_recipients.last_error`.

## 5. Ротация секретов и права
- Секреты только в `/opt/crb/app/backend/.env` и `frontend-next/.env.local` (chmod 600). В Git не коммитить.
