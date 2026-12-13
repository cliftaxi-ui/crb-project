import json
import os
import statistics
import subprocess
import time
from pathlib import Path

LH = "/root/.npm/_npx/8003d8991b0d346b/node_modules/lighthouse/cli/index.js"
CHROME = "/root/.cache/ms-playwright/chromium-1259/chrome-linux64/chrome"
OUT = Path("/tmp/d01_perf/runs")
OUT.mkdir(parents=True, exist_ok=True)

TEMPLATES = {
    "home": "https://vip-makler.online/",
    "catalog": "https://vip-makler.online/catalog",
    "property": "https://vip-makler.online/property/251",
    "map": "https://vip-makler.online/map",
    "analytics": "https://vip-makler.online/analytics",
    "landing_krasnogorsk": "https://vip-makler.online/sklady/arenda/krasnogorsk/",
}

env = dict(os.environ, CHROME_PATH=CHROME)

def one_run(tid, url, idx, form_factor):
    prefix = OUT / f"{tid}_{form_factor}_run{idx}"
    cmd = [
        "nice", "-n", "15", "node", LH, url,
        "--chrome-flags=--headless=new --no-sandbox --disable-dev-shm-usage --disable-gpu",
        "--throttling-method=simulate",
        "--output=json", "--output=html",
        f"--output-path={prefix}", "--quiet",
    ]
    if form_factor == "mobile":
        cmd += ["--form-factor=mobile", "--screenEmulation.mobile=true"]
    else:
        cmd += ["--form-factor=desktop", "--screenEmulation.disabled=true"]
    t0 = time.monotonic()
    r = subprocess.run(cmd, env=env, capture_output=True, text=True, timeout=180)
    dt = round(time.monotonic() - t0, 1)
    rfile = Path(f"{prefix}.report.json")
    if not rfile.exists():
        return {"template": tid, "mode": form_factor, "run": idx, "error": r.stderr[-300:], "wall_s": dt}
    d = json.loads(rfile.read_text(encoding="utf-8"))
    a = d["audits"]
    lcp_el = a.get("largest-contentful-paint-element", {}).get("details", {}).get("items", [{}])[0].get("items", [{}])[0].get("node", {}).get("snippet", "")
    reqs = a.get("network-requests", {}).get("details", {}).get("items", [])
    return {
        "template": tid, "mode": form_factor, "run": idx,
        "perf_score": round(d["categories"]["performance"]["score"] * 100),
        "lcp_ms": round(a["largest-contentful-paint"]["numericValue"], 1),
        "cls": round(a["cumulative-layout-shift"]["numericValue"], 4),
        "tbt_ms": round(a["total-blocking-time"]["numericValue"], 1),
        "ttfb_ms": round(a["server-response-time"]["numericValue"], 1),
        "fcp_ms": round(a["first-contentful-paint"]["numericValue"], 1),
        "si_ms": round(a["speed-index"]["numericValue"], 1),
        "kb": round(a["total-byte-weight"]["numericValue"] / 1024, 1),
        "requests": len(reqs),
        "third_party_kb": round(sum(x.get("transferSize", 0) for x in reqs if x.get("url", "").startswith("https://") and "vip-makler.online" not in x.get("url", "")) / 1024, 1),
        "lcp_element": lcp_el[:200],
        "wall_s": dt,
    }

results = []
for tid, url in TEMPLATES.items():
    for i in range(1, 6):
        try:
            row = one_run(tid, url, i, "mobile")
        except Exception as e:
            row = {"template": tid, "mode": "mobile", "run": i, "error": str(e)}
        results.append(row)
        print(f"[{time.strftime('%H:%M:%S')}] {tid} mobile #{i}: score={row.get('perf_score')} LCP={row.get('lcp_ms')} TBT={row.get('tbt_ms')} ({row.get('wall_s')}s)", flush=True)
        time.sleep(3)
    try:
        row = one_run(tid, url, 1, "desktop")
    except Exception as e:
        row = {"template": tid, "mode": "desktop", "run": 1, "error": str(e)}
    results.append(row)
    print(f"[{time.strftime('%H:%M:%S')}] {tid} desktop #1: score={row.get('perf_score')} LCP={row.get('lcp_ms')}", flush=True)
    Path("/tmp/d01_perf/results.json").write_text(json.dumps(results, ensure_ascii=False, indent=2), encoding="utf-8")

summary = {}
for tid in TEMPLATES:
    mob = [r for r in results if r["template"] == tid and r["mode"] == "mobile" and "lcp_ms" in r]
    if mob:
        summary[tid] = {
            "runs_ok": len(mob),
            "perf_score_median": statistics.median(r["perf_score"] for r in mob),
            "lcp_ms_median": round(statistics.median(r["lcp_ms"] for r in mob), 1),
            "cls_median": round(statistics.median(r["cls"] for r in mob), 4),
            "tbt_ms_median": round(statistics.median(r["tbt_ms"] for r in mob), 1),
            "ttfb_ms_median": round(statistics.median(r["ttfb_ms"] for r in mob), 1),
            "fcp_ms_median": round(statistics.median(r["fcp_ms"] for r in mob), 1),
            "si_ms_median": round(statistics.median(r["si_ms"] for r in mob), 1),
            "kb_median": round(statistics.median(r["kb"] for r in mob), 1),
            "requests_median": statistics.median(r["requests"] for r in mob),
            "lcp_elements": sorted({r["lcp_element"] for r in mob if r["lcp_element"]}),
        }
Path("/tmp/d01_perf/summary.json").write_text(json.dumps({"summary": summary, "results": results}, ensure_ascii=False, indent=2), encoding="utf-8")
print("MATRIX DONE", flush=True)
