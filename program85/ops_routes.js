// P02-08/P02-09/P01-06: healthcheck, readiness и RUM Core Web Vitals.
import { appendFile, mkdir } from 'node:fs/promises'

const RUM_EVENTS = new Set(['LCP', 'INP', 'CLS', 'TTFB', 'FCP'])
const RUM_DIR = '/opt/crb/program85/rum'

export function registerOpsRoutes(app, { pool }) {
  // Liveness: процесс жив, не дергает БД
  app.get('/healthz', (_req, res) => {
    res.json({ status: 'ok' })
  })

  // Readiness: БД отвечает с коротким таймаутом, внутренние ошибки не раскрываем
  app.get('/readyz', async (_req, res) => {
    try {
      const timeout = new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 1200))
      await Promise.race([pool.query('SELECT 1'), timeout])
      res.json({ status: 'ready' })
    } catch {
      res.status(503).json({ status: 'not_ready' })
    }
  })

  // RUM beacon: только числовые метрики и нормализованный маршрут, без ПДн
  app.post('/api/rum', async (req, res) => {
    const b = req.body || {}
    if (!RUM_EVENTS.has(b.name) || !Number.isFinite(Number(b.value)) || Number(b.value) < 0 || Number(b.value) > 600000) {
      return res.status(400).json({ error: 'invalid metric' })
    }
    const route = String(b.route || '/').split('?')[0].split('#')[0].slice(0, 120)
    if (!route.startsWith('/') || /\d{6,}/.test(route.replace(/\/property\/[^/]+/, ''))) {
      return res.status(400).json({ error: 'invalid route' })
    }
    const entry = {
      at: new Date().toISOString(),
      name: b.name,
      value: Math.round(Number(b.value) * 1000) / 1000,
      rating: ['good', 'needs-improvement', 'poor'].includes(b.rating) ? b.rating : null,
      route,
      device: b.device === 'mobile' ? 'mobile' : 'desktop',
      release: String(b.release || '').slice(0, 32),
    }
    try {
      await mkdir(RUM_DIR, { recursive: true })
      await appendFile(`${RUM_DIR}/vitals.jsonl`, JSON.stringify(entry) + '\n')
      res.status(204).end()
    } catch {
      res.status(500).json({ error: 'write failed' })
    }
  })
}
