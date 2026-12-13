#!/usr/bin/env python3
"""monitor.py — Агент Monitor: Telegram-алерты состояния системы и агентов.

Правила алертов (проверка каждые 60 сек):
  - агент не пингуется (heartbeat stale) > 5 минут
  - CPU > 85% непрерывно более 5 минут
  - RAM > 90%
  - Диск > 90%
  - новая задача в статусе failed
"""
import json
import logging
import os
import time
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

from common import get_logger, get_status, heartbeat, telegram_alert

CHAT_ID = "557025389"
CHECK_INTERVAL = 60
STALE_SEC = 300
CPU_THRESHOLD = 85
CPU_SUSTAINED_TICKS = 5
RAM_THRESHOLD = 90
DISK_THRESHOLD = 90
STATE_FILE = Path("/opt/crb/agents/run/monitor_state.json")

log = get_logger("monitor")


def read_cpu() -> tuple[int, int]:
    vals = [int(x) for x in Path("/proc/stat").read_text().splitlines()[0].split()[1:8]]
    idle = vals[3] + vals[4]
    return sum(vals), idle


def system_usage() -> tuple[float, float, float]:
    t1, i1 = read_cpu()
    time.sleep(0.5)
    t2, i2 = read_cpu()
    cpu = round(100 * (1 - (i2 - i1) / max(1, t2 - t1)), 1)
    mem = {}
    for line in Path("/proc/meminfo").read_text().splitlines():
        k, v = line.split(":", 1)
        mem[k] = int(v.strip().split()[0])
    ram = round(100 * (1 - mem["MemAvailable"] / mem["MemTotal"]), 1)
    st = os.statvfs("/")
    disk = round(100 * (1 - st.f_bavail / st.f_blocks), 1)
    return cpu, ram, disk


def send_telegram_alert(message: str) -> bool:
    """Отправка алерта на chat_id 557025389 с фолбэком на common.telegram_alert."""
    sec = {}
    for line in Path("/opt/crb/agents/.secrets.env").read_text(encoding="utf-8").splitlines():
        if "=" in line and not line.startswith("#"):
            k, v = line.split("=", 1)
            sec[k.strip()] = v.strip()
    token = sec.get("TELEGRAM_BOT_TOKEN")
    if token:
        try:
            body = json.dumps({"chat_id": int(CHAT_ID), "text": message[:3900]}).encode()
            req = urllib.request.Request(f"https://api.telegram.org/bot{token}/sendMessage",
                                         data=body, headers={"Content-Type": "application/json"})
            with urllib.request.urlopen(req, timeout=12) as r:
                ok = json.loads(r.read()).get("ok") is True
                if ok:
                    log.info("telegram alert sent to %s: %s", CHAT_ID, message[:80])
                    return True
        except Exception as e:
            log.error("send_telegram_alert failed: %s", e)
    return telegram_alert(message)


def load_state() -> dict:
    if STATE_FILE.exists():
        try:
            return json.loads(STATE_FILE.read_text(encoding="utf-8"))
        except Exception:
            pass
    return {"cpu_ticks": 0, "alerted": {}, "seen_failed": []}


def save_state(st: dict) -> None:
    STATE_FILE.parent.mkdir(parents=True, exist_ok=True)
    tmp = STATE_FILE.with_suffix(".tmp")
    tmp.write_text(json.dumps(st, ensure_ascii=False, indent=2), encoding="utf-8")
    os.replace(tmp, STATE_FILE)


def check_once(st: dict) -> None:
    cpu, ram, disk = system_usage()
    st["last_metrics"] = {"cpu": cpu, "ram": ram, "disk": disk, "at": datetime.now(timezone.utc).isoformat(timespec="seconds")}
    alerts = []

    if cpu > CPU_THRESHOLD:
        st["cpu_ticks"] = st.get("cpu_ticks", 0) + 1
        if st["cpu_ticks"] >= CPU_SUSTAINED_TICKS and not st["alerted"].get("cpu"):
            alerts.append(f"🔥 CPU > {CPU_THRESHOLD}% уже {st['cpu_ticks']} мин ({cpu}%)")
            st["alerted"]["cpu"] = True
    else:
        if st.get("cpu_ticks", 0) >= CPU_SUSTAINED_TICKS and st["alerted"].get("cpu"):
            alerts.append(f"✅ Нагрузка CPU нормализовалась ({cpu}%)")
        st["cpu_ticks"] = 0
        st["alerted"]["cpu"] = False

    if ram > RAM_THRESHOLD and not st["alerted"].get("ram"):
        alerts.append(f"🧠 RAM занята на {ram}% (> {RAM_THRESHOLD}%)")
        st["alerted"]["ram"] = True
    elif ram <= RAM_THRESHOLD - 3:
        st["alerted"]["ram"] = False

    if disk > DISK_THRESHOLD and not st["alerted"].get("disk"):
        alerts.append(f"💾 Диск занят на {disk}% (> {DISK_THRESHOLD}%)")
        st["alerted"]["disk"] = True
    elif disk <= DISK_THRESHOLD - 3:
        st["alerted"]["disk"] = False

    doc = get_status()
    now_ts = time.time()
    for name, info in doc.get("agents", {}).items():
        hb = info.get("last_heartbeat")
        if not hb or info.get("status") == "stopped":
            continue
        try:
            age = now_ts - datetime.fromisoformat(hb).timestamp()
            if age > STALE_SEC and not st["alerted"].get(f"stale_{name}"):
                alerts.append(f"🔴 Агент {name} не отвечает {int(age // 60)} мин (> 5 мин)")
                st["alerted"][f"stale_{name}"] = True
            elif age <= STALE_SEC:
                st["alerted"][f"stale_{name}"] = False
        except ValueError:
            pass

    for tid, t in doc.get("tasks", {}).items():
        if t.get("status") == "failed" and tid not in st["seen_failed"]:
            st["seen_failed"].append(tid)
            alerts.append(f"⚠️ Задача {tid} ({t.get('assigned_to', '?')}) перешла в failed: {str(t.get('notes', ''))[:150]}")

    st["seen_failed"] = st["seen_failed"][-200:]
    for msg in alerts:
        send_telegram_alert(f"[Monitor ЦРБ] {msg}")


def main():
    log.info("monitor started (chat_id=%s)", CHAT_ID)
    st = load_state()
    while True:
        try:
            heartbeat("monitor")
            check_once(st)
            save_state(st)
        except Exception as e:
            log.error("monitor loop error: %s", e)
        time.sleep(CHECK_INTERVAL)


if __name__ == "__main__":
    import sys
    if "--test" in sys.argv:
        ok = send_telegram_alert("✅ Monitor настроен. Алерты работают.")
        print(json.dumps({"sent": ok, "chat_id": CHAT_ID}))
    else:
        main()
