#!/usr/bin/env bash
# Защита сервера от перегрузки CPU. Никогда не трогает сайт, API, БД и n8n.
set -u
LOG=/var/log/crb-load-guard.log
read_cpu() {
  awk '/^cpu / {print $2, $3, $4, $5, $6, $7, $8}' /proc/stat
}
read -r u1 n1 s1 i1 w1 q1 sq1 < <(read_cpu)
sleep 1
read -r u2 n2 s2 i2 w2 q2 sq2 < <(read_cpu)
TOTAL=$(( (u2-u1) + (n2-n1) + (s2-s1) + (i2-i1) + (w2-w1) + (q2-q1) + (sq2-sq1) ))
IDLE=$(( (i2-i1) + (w2-w1) ))
[ "$TOTAL" -gt 0 ] || exit 0
USED_PCT=$(( 100 * (TOTAL - IDLE) / TOTAL ))
LOAD1=$(cut -d' ' -f1 /proc/loadavg)
HIGH_LOAD=$(awk -v l="$LOAD1" 'BEGIN{print (l > 4.0) ? 1 : 0}')

if [ "$USED_PCT" -gt 85 ] || [ "$HIGH_LOAD" -eq 1 ]; then
  # Понижаем приоритет тяжёлых фоновых пакетных задач
  for pat in 'avito_collector_agent.py --mode=' 'next build'; do
    for pid in $(pgrep -f "$pat" 2>/dev/null || true); do
      renice -n 19 -p "$pid" >/dev/null 2>&1 || true
    done
  done
  echo "$(date -Is) high_load cpu=${USED_PCT}% load=$LOAD1 -> batch reniced to 19" >> "$LOG"
fi

if [ "$USED_PCT" -gt 93 ]; then
  # Просим пакетный сбор Авито завершиться мягко (через STOP_FILE)
  if pgrep -f 'avito_collector_agent.py --mode=' >/dev/null 2>&1; then
    touch /opt/crb/agents/run/avito_collector.stop
    echo "$(date -Is) critical cpu=${USED_PCT}% -> avito_collector.stop touched" >> "$LOG"
  fi
fi
# Ротация лога до 1 МБ
if [ -f "$LOG" ] && [ "$(stat -c%s "$LOG")" -gt 1048576 ]; then
  tail -n 500 "$LOG" > "$LOG.tmp" && mv "$LOG.tmp" "$LOG"
fi
