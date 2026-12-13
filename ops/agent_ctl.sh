#!/usr/bin/env bash
# Управление агентами ЦРБ из API (белый список имён, без eval).
set -euo pipefail
AGENTS_DIR="/opt/crb/agents"
LIMITS_DIR="$AGENTS_DIR/limits"
mkdir -p "$LIMITS_DIR"

ALLOWED=" coordinator builder tester watcher seo content devops analyst publisher crm_manager designer moderator avito_collector "
ACTION="${1:-}"
NAME="${2:-}"

case "$ALLOWED" in
  *" $NAME "*) ;;
  *) echo "unknown agent: $NAME" >&2; exit 2 ;;
esac

apply_limits() {
  local pidfile="$AGENTS_DIR/run/$NAME.pid"
  local cfg="$LIMITS_DIR/$NAME.json"
  [ -f "$cfg" ] && [ -f "$pidfile" ] || return 0
  local pid cpu ram
  pid=$(cat "$pidfile" 2>/dev/null || true)
  [ -n "$pid" ] && kill -0 "$pid" 2>/dev/null || return 0
  cpu=$(python3 -c "import json;print(json.load(open('$cfg')).get('cpu',20))")
  ram=$(python3 -c "import json;print(json.load(open('$cfg')).get('ram',100))")
  # Мягкое ограничение приоритета CPU; cgroup-лимиты применяются через systemd-шаблон при запуске.
  renice -n 10 -p "$pid" >/dev/null 2>&1 || true
  # Ограничение RSS через cgroup-делегирование недоступно для чужого scope; сохраняем конфиг для systemd-запуска.
  echo "limits saved for $NAME: cpu=${cpu}% ram=${ram}MB (pid=$pid)"
}

case "$ACTION" in
  start)
    if [ "$NAME" = "avito_collector" ]; then
      [ -f "$AGENTS_DIR/run/$NAME.pid" ] && kill -0 "$(cat "$AGENTS_DIR/run/$NAME.pid")" 2>/dev/null && { echo "already running"; exit 0; }
    fi
    bash "$AGENTS_DIR/restart_agent.sh" "$NAME"
    sleep 1
    apply_limits
    ;;
  stop)
    if [ -f "$AGENTS_DIR/run/$NAME.pid" ]; then
      PID=$(cat "$AGENTS_DIR/run/$NAME.pid")
      if kill -0 "$PID" 2>/dev/null; then
        kill "$PID" && echo "stopped $NAME ($PID)"
      fi
      rm -f "$AGENTS_DIR/run/$NAME.pid"
    fi
    if [ "$NAME" = "avito_collector" ]; then
      touch "$AGENTS_DIR/run/avito_collector.stop"
      pkill -f 'avito_collector_agent.py --mode=' 2>/dev/null || true
    fi
    ;;
  restart)
    bash "$AGENTS_DIR/restart_agent.sh" "$NAME"
    sleep 1
    apply_limits
    ;;
  limits)
    CPU="${3:-20}"; RAM="${4:-100}"
    python3 -c "import json; json.dump({'cpu': int('$CPU'), 'ram': int('$RAM')}, open('$LIMITS_DIR/$NAME.json','w'))"
    apply_limits
    ;;
  schedule)
    mkdir -p "$AGENTS_DIR/schedules"
    python3 -c "import json,sys; json.dump({'time_start': sys.argv[1], 'time_end': sys.argv[2]}, open('$AGENTS_DIR/schedules/$NAME.json','w'))" "${3:-}" "${4:-}"
    echo "schedule saved for $NAME"
    ;;
  *)
    echo "usage: $0 {start|stop|restart|limits|schedule} <agent> [args]" >&2
    exit 2
    ;;
esac
