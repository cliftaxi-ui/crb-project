"""watcher.py — Агент 4: Watcher. Круглосуточный мониторинг + задачи monitor из очереди.

Мониторы (интервал, сек):
  uptime 60s — HTTP 200 на главной (3 ретрая подряд -> алерт)
  api   300s — /api/stats, active >= 100
  ssl   86400s — срок сертификата < 30 дней -> алерт
  backup 86400s — свежесть бэкапов в /opt/crb/backups < 25 ч -> алерт
  disk  3600s — свободное место < 15% -> алерт
Очередь: тип monitor — выполняет run-команды задач W-*.
"""
import socket
import ssl
import subprocess
import threading
import time
from datetime import datetime, timezone
from pathlib import Path

from common import TaskWorker, get_logger, heartbeat, http_check, telegram_alert

HOST = "vip-makler.online"
BACKUP_DIR = Path("/opt/crb/backups")


def check_uptime() -> tuple:
    fails = 0
    for _ in range(3):
        r = http_check(f"https://{HOST}/", timeout=10)
        if r["code"] == 200:
            return True, f"200 за {r['elapsed']}s"
        fails += 1
        time.sleep(5)
    return False, f"главная не отвечает 200 (последний код {r['code']}, {r.get('error','')[:150]})"


def check_api() -> tuple:
    r = http_check(f"https://{HOST}/api/stats", timeout=10)
    if r["code"] != 200:
        return False, f"/api/stats код {r['code']}"
    try:
        import json
        active = json.loads(r["body"]).get("active", 0)
        if active < 100:
            return False, f"active={active} < 100"
        return True, f"active={active}"
    except Exception as e:
        return False, f"json: {e}"


def check_ssl() -> tuple:
    ctx = ssl.create_default_context()
    try:
        with socket.create_connection((HOST, 443), timeout=10) as sock:
            with ctx.wrap_socket(sock, server_hostname=HOST) as s:
                cert = s.getpeercert()
        exp = datetime.strptime(cert["notAfter"], "%b %d %H:%M:%S %Y %Z").replace(tzinfo=timezone.utc)
        days = (exp - datetime.now(timezone.utc)).days
        if days < 30:
            return False, f"сертификат истекает через {days} дн."
        return True, f"SSL ок, {days} дн."
    except Exception as e:
        return False, f"ssl check: {e}"


def check_backup() -> tuple:
    if not BACKUP_DIR.exists():
        return False, "папки бэкапов нет"
    files = [p for p in BACKUP_DIR.rglob("*") if p.is_file()]
    if not files:
        return False, "бэкапов нет"
    newest = max(p.stat().st_mtime for p in files)
    age_h = (time.time() - newest) / 3600
    if age_h > 25:
        return False, f"свежайший бэкап {age_h:.0f} ч назад"
    return True, f"свежайший бэкап {age_h:.1f} ч назад"


def check_disk() -> tuple:
    try:
        out = subprocess.run(["df", "-P", "/"], capture_output=True, text=True, timeout=10)
        line = out.stdout.strip().splitlines()[-1]
        use_pct = int(line.split()[-2].rstrip("%"))
        if use_pct > 85:
            return False, f"диск занят на {use_pct}%"
        return True, f"диск {use_pct}%"
    except Exception as e:
        return False, f"df: {e}"


MONITORS = {
    "uptime": (60, check_uptime),
    "api": (300, check_api),
    "ssl": (86400, check_ssl),
    "backup": (86400, check_backup),
    "disk": (3600, check_disk),
}


def queue_loop(log):
    worker = TaskWorker("watcher", task_types=["monitor"], interval=30)

    def execute(task):
        commands = task.get("run") or []
        if not commands:
            return False, "нет run-команд"
        for cmd in commands:
            try:
                p = subprocess.run(cmd, shell=True, capture_output=True, text=True,
                                   timeout=task.get("timeout", 120),
                                   cwd=task.get("cwd", "/opt/crb/app"))
            except subprocess.TimeoutExpired:
                return False, f"timeout: {cmd}"
            if p.returncode != 0:
                lines = (p.stdout or p.stderr or "").strip().splitlines()
                return False, (lines[-1] if lines else f"cmd failed: {cmd}")[:400]
        lines = (p.stdout or "").strip().splitlines()
        return True, (lines[-1] if lines else "ok")[:400]

    worker.run(execute)


def main():
    log = get_logger("watcher")
    log.info("watcher started")
    threading.Thread(target=queue_loop, args=(log,), daemon=True).start()
    last_run = {name: 0 for name in MONITORS}
    failures = {name: 0 for name in MONITORS}
    alerted = {name: False for name in MONITORS}
    while True:
        try:
            heartbeat("watcher")
            t = time.time()
            for name, (interval, fn) in MONITORS.items():
                if t - last_run[name] < interval:
                    continue
                last_run[name] = t
                try:
                    ok, msg = fn()
                except Exception as e:
                    ok, msg = False, f"exception: {e}"
                log.info("[%s] %s: %s", name, "OK" if ok else "FAIL", msg)
                if ok:
                    failures[name] = 0
                    alerted[name] = False
                else:
                    failures[name] += 1
                    need = 3 if name == "uptime" else 1
                    if failures[name] >= need and not alerted[name]:
                        telegram_alert(f"WATCHER [{name}]: {msg}")
                        alerted[name] = True
        except Exception as e:
            log.error("loop error: %s", e)
        time.sleep(15)


if __name__ == "__main__":
    main()
