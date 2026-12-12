"""tester.py — Агент 3: Tester.

Две функции:
  1. Периодический smoke-прогон (каждые 15 мин) по чек-листу URL.
  2. Обработка verify-задач из очереди: выполнение run-команд задачи,
     либо полный verify (smoke + логи nginx), если run не задан.

Результаты: reports/smoke_{ts}.yaml, reports/tasks/{id}.json, алерты при провале.
"""
import json
import subprocess
import time

import yaml

from common import (MESSAGES, REPORTS, TaskWorker, get_logger, http_check,
                    send_message, telegram_alert)

BASE_URL = "https://vip-makler.online"

SMOKE = [
    {"url": "/", "expect": 200, "contains": ["<h1", "tel:"]},
    {"url": "/catalog", "expect": 200, "contains": ["<h1"]},
    {"url": "/property/251", "expect": 200, "contains": ["property"]},
    {"url": "/api/stats", "expect": 200, "json_min": {"active": 50}},
    {"url": "/sitemap.xml", "expect": 200, "contains": ["<urlset"]},
    {"url": "/robots.txt", "expect": 200, "contains": ["User-agent"]},
]


def run_check(item: dict) -> dict:
    r = http_check(BASE_URL + item["url"])
    res = {"url": item["url"], "code": r["code"], "elapsed": r["elapsed"], "passed": False}
    if r["code"] != item["expect"]:
        res["error"] = f"код {r['code']} != {item['expect']} ({r.get('error', '')[:200]})"
        return res
    body = r["body"].decode("utf-8", "ignore")
    for needle in item.get("contains", []):
        if needle not in body and needle.lower() not in body.lower():
            res["error"] = f"нет подстроки {needle!r}"
            return res
    for key, minval in (item.get("json_min") or {}).items():
        try:
            if json.loads(body).get(key, 0) < minval:
                res["error"] = f"json {key} < {minval}"
                return res
        except Exception as e:
            res["error"] = f"json parse: {e}"
            return res
    res["passed"] = True
    return res


def smoke_suite() -> dict:
    results = [run_check(i) for i in SMOKE]
    slow = [r for r in results if r["elapsed"] > 5.0]
    return {
        "at": time.strftime("%Y-%m-%dT%H:%M:%S"),
        "passed": sum(1 for r in results if r["passed"]),
        "total": len(results),
        "failures": [r for r in results if not r["passed"]],
        "slow": slow,
        "results": results,
    }


def verify(task_id: str, notes: str = "") -> dict:
    """Полная проверка после задачи: smoke + свежие ошибки nginx."""
    suite = smoke_suite()
    errors = {"nginx_error_log_tail": ""}
    try:
        with open("/var/log/nginx/error.log", errors="ignore") as f:
            lines = f.readlines()[-50:]
        errors["nginx_error_log_tail"] = "".join(lines[-10:])[:1000]
    except Exception:
        pass
    passed = suite["passed"] == suite["total"]
    return {"task_id": task_id, "passed": passed, "suite": suite,
            "trigger_notes": notes[:300], **errors}


def run_commands(task: dict) -> tuple:
    commands = task["run"]
    for cmd in commands:
        try:
            p = subprocess.run(cmd, shell=True, capture_output=True, text=True,
                               timeout=task.get("timeout", 300),
                               cwd=task.get("cwd", "/opt/crb/app"))
        except subprocess.TimeoutExpired:
            return False, f"timeout: {cmd}"
        if p.returncode != 0:
            last = (p.stdout or p.stderr or "").strip().splitlines()
            return False, (last[-1] if last else f"cmd failed ({p.returncode}): {cmd}")[:400]
    last = (p.stdout or "").strip().splitlines()
    return True, (last[-1] if last else f"выполнено {len(commands)} команд")[:400]


def main():
    log = get_logger("tester")
    worker = TaskWorker("tester", task_types=["verify"], interval=10)

    def execute(task):
        if task.get("run"):
            return run_commands(task)
        v = verify(task["id"], task.get("description", ""))
        send_message("tester", "coordinator", "verify_result",
                     {"task_id": v["task_id"], "passed": v["passed"],
                      "error": "; ".join(f"{x['url']}: {x.get('error', '')}"
                                         for x in v["suite"]["failures"])[:800]})
        (REPORTS / f"verify_{task['id']}_{int(time.time())}.yaml").write_text(
            yaml.safe_dump(v, allow_unicode=True), encoding="utf-8")
        if not v["passed"]:
            telegram_alert(f"Smoke-VERIFY провален по задаче {task['id']}: "
                           f"{v['suite']['passed']}/{v['suite']['total']}")
        return v["passed"], f"smoke {v['suite']['passed']}/{v['suite']['total']}"

    import threading
    def periodic():
        while True:
            time.sleep(900)
            try:
                s = smoke_suite()
                (REPORTS / f"smoke_{time.strftime('%Y%m%d_%H%M')}.yaml").write_text(
                    yaml.safe_dump(s, allow_unicode=True), encoding="utf-8")
                if s["passed"] < s["total"]:
                    log.error("periodic smoke failed: %s", s["failures"])
                    telegram_alert(f"SMOKE-провал (периодика): {s['passed']}/{s['total']} — "
                                   f"{[f['url'] for f in s['failures']]}")
            except Exception as e:
                log.error("periodic smoke error: %s", e)

    threading.Thread(target=periodic, daemon=True).start()
    worker.run(execute)


if __name__ == "__main__":
    main()
