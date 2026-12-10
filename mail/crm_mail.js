import crypto from 'node:crypto'
import { readFile } from 'node:fs/promises'
import nodemailer from 'nodemailer'

const UNISENDER_API = 'https://api.unisender.com/ru/api'
const MAX_PER_RUN = 50
const MAX_ATTEMPTS = 3

function esc(s) {
  return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

function renderTemplate(html, vars) {
  let out = String(html || '').replace(/\{\{(\w+)\}\}/g, (_, k) => esc(vars[k] ?? ''))
  out += `<img src="${vars.tracking_pixel}" width="1" height="1" alt="" style="display:none" />`
  out += `<div style="margin-top:24px;font-size:12px;color:#888">Вы получили письмо как контакт по складской недвижимости. <a href="${vars.unsubscribe_url}">Отписаться от рассылки</a></div>`
  return out
}

export async function registerMailRoutes(app, { pool }) {
  await pool.query(`
    ALTER TABLE mail_campaigns ADD COLUMN IF NOT EXISTS name text;
    ALTER TABLE mail_campaigns ADD COLUMN IF NOT EXISTS template_id bigint;
    ALTER TABLE mail_campaigns ADD COLUMN IF NOT EXISTS segment_filter jsonb NOT NULL DEFAULT '{}'::jsonb;
    ALTER TABLE mail_campaigns ADD COLUMN IF NOT EXISTS sent_count int NOT NULL DEFAULT 0;
    ALTER TABLE mail_campaigns ADD COLUMN IF NOT EXISTS opened_count int NOT NULL DEFAULT 0;
    ALTER TABLE mail_campaigns ADD COLUMN IF NOT EXISTS clicked_count int NOT NULL DEFAULT 0;
    ALTER TABLE mail_campaigns ADD COLUMN IF NOT EXISTS failed_count int NOT NULL DEFAULT 0;
    ALTER TABLE mail_campaigns ADD COLUMN IF NOT EXISTS total_recipients int NOT NULL DEFAULT 0;
    ALTER TABLE mail_recipients ADD COLUMN IF NOT EXISTS contact_source text;
    ALTER TABLE mail_recipients ADD COLUMN IF NOT EXISTS attempts int NOT NULL DEFAULT 0;
    ALTER TABLE mail_recipients ADD COLUMN IF NOT EXISTS last_error text;
    ALTER TABLE mail_recipients ADD COLUMN IF NOT EXISTS unsubscribe_at timestamptz;
    CREATE TABLE IF NOT EXISTS contacts (
      id bigserial PRIMARY KEY,
      email text, name text, company_name text, district text, consent_status text DEFAULT 'subscribed', created_at timestamptz DEFAULT now()
    );
    CREATE TABLE IF NOT EXISTS potential_tenants (
      id bigserial PRIMARY KEY,
      email text, company_name text, contact_person text, district text, consent_status text DEFAULT 'subscribed', created_at timestamptz DEFAULT now()
    );
  `)

  const seeds = [
    ['Предложение по складу', 'Склад {{area}} м² в {{district}} — {{price}} ₽/м²/мес', '<h2>{{name}}, подходящий склад в {{district}}</h2><p>Компания: {{company}}</p><p>Предлагаем склад <b>{{area}} м²</b> по ставке <b>{{price}} ₽/м²/мес</b>.</p><ul><li>Высота 10–12 м, отопление, рампа</li><li>Удобный заезд для фур, охрана 24/7</li></ul><p><a href="{{cta_url}}">Записаться на просмотр</a></p>'],
    ['Новые объекты недели', '5 новых складов в СЗ МО — обзор недели', '<h2>Новые склады недели для {{company}}</h2><p>{{name}}, собрали 5 объектов СЗ МО:</p><table border="1" cellpadding="6" cellspacing="0"><tr><th>Район</th><th>Площадь</th><th>Ставка</th></tr><tr><td>Красногорск</td><td>1 200 м²</td><td>450 ₽</td></tr><tr><td>Химки</td><td>850 м²</td><td>430 ₽</td></tr><tr><td>Истра</td><td>2 000 м²</td><td>390 ₽</td></tr></table><p><a href="{{cta_url}}">Смотреть подборку</a></p>'],
    ['Аналитика рынка', 'Ставки на склады {{month}}: что изменилось', '<h2>Обзор рынка складов — {{month}}</h2><p>{{name}}, {{company}}: средняя ставка СЗ МО +4% к прошлому месяцу.</p><ul><li>Дефицит складов от 500 м²</li><li>Спрос со стороны e-commerce</li></ul><p>Рекомендуем фиксировать ставку до конца квартала.</p><p><a href="{{cta_url}}">Получить аналитику</a></p>'],
    ['Возвращение клиента', 'Мы нашли объект под ваш запрос', '<h2>{{name}}, есть новый вариант для {{company}}</h2><p>Подобрали объект в районе {{district}} под ваш запрос. Свободен уже на этой неделе — показы ограничены по времени.</p><p><a href="{{cta_url}}">Узнать детали</a></p>'],
  ]
  const { rows: tplRows } = await pool.query('SELECT count(*)::int AS c FROM templates')
  if (tplRows[0].c === 0) {
    for (const [name, subject, body_html] of seeds) {
      await pool.query('INSERT INTO templates (name, subject, body_html, body_text) VALUES ($1,$2,$3,$4)', [name, subject, body_html, ''])
    }
  }

  let transporter = null
  function getTransporter() {
    if (transporter) return transporter
    if (!process.env.SMTP_USER || !process.env.SMTP_PASS) return null
    transporter = nodemailer.createTransport({
      host: process.env.SMTP_HOST || 'smtp.mail.ru',
      port: Number(process.env.SMTP_PORT || 465),
      secure: true,
      auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS },
    })
    return transporter
  }

  async function sendMail({ to, subject, html, unsubscribeUrl }) {
    const tr = getTransporter()
    if (tr) {
      try {
        const info = await tr.sendMail({
          from: `Центр Развития Бизнеса <${process.env.SMTP_USER}>`,
          to, subject, html,
          headers: { 'List-Unsubscribe': `<${unsubscribeUrl}>` },
        })
        return { ok: true, id: info.messageId }
      } catch (err) {
        return { ok: false, error: String(err.message || err) }
      }
    }
    const key = process.env.UNISENDER_API_KEY
    if (!key) return { ok: false, error: 'SMTP не настроен и UNISENDER_API_KEY не задан' }
    const body = new URLSearchParams({
      api_key: key, format: 'json', email: to, sender_name: 'Центр Развития Бизнеса',
      sender_email: process.env.UNISENDER_SENDER ?? 'info@vip-makler.online', subject, body: html,
    })
    try {
      const res = await fetch(`${UNISENDER_API}/sendEmail`, { method: 'POST', body, signal: AbortSignal.timeout(15000) })
      const data = await res.json()
      if (data.error) return { ok: false, error: data.error, code: data.code }
      return { ok: true, id: data.result }
    } catch (err) {
      return { ok: false, error: String(err.message || err) }
    }
  }

  // WF-10: список шаблонов и кампаний
  app.get('/api/mail/templates', async (_req, res) => {
    const { rows } = await pool.query('SELECT id, name, subject, body_html FROM templates ORDER BY id')
    res.json(rows)
  })

  app.get('/api/mail/campaigns', async (_req, res) => {
    const { rows } = await pool.query(`
      SELECT c.*, (SELECT count(*) FROM mail_recipients r WHERE r.campaign_id=c.id AND r.status IN ('sent','opened','clicked')) AS sent
      FROM mail_campaigns c ORDER BY c.created_at DESC LIMIT 50`)
    res.json(rows)
  })

  app.post('/api/mail/campaigns', async (req, res) => {
    const { name, template_id, subject, template_html, segment = {} } = req.body || {}
    if (!name || !template_id) return res.status(400).json({ error: 'name и template_id обязательны' })
    const { rows: tpl } = await pool.query('SELECT subject, body_html FROM templates WHERE id=$1', [template_id])
    if (!tpl.length) return res.status(404).json({ error: 'шаблон не найден' })
    const { rows } = await pool.query(
      `INSERT INTO mail_campaigns (name, subject, template_html, template_id, segment_filter, status)
       VALUES ($1,$2,$3,$4,$5::jsonb,'draft') RETURNING *`,
      [name, subject || tpl[0].subject, template_html || tpl[0].body_html, template_id, JSON.stringify(segment)])
    res.json(rows[0])
  })

  app.post('/api/mail/campaigns/:id/preview', async (req, res) => {
    const { rows } = await pool.query('SELECT * FROM mail_campaigns WHERE id=$1', [req.params.id])
    if (!rows.length) return res.status(404).end()
    const base = `${req.protocol}://${req.get('host')}`
    const token = 'preview'
    res.json({ html: renderTemplate(rows[0].template_html, {
      name: 'Иван', company: 'ООО Пример', district: 'Красногорск', area: '1200', price: '450', month: 'декабрь',
      cta_url: `${base}/api/mail/track/click/${token}?u=https%3A%2F%2Fvip-makler.online%2Fcatalog`,
      tracking_pixel: `${base}/api/mail/track/open/${token}.gif`,
      unsubscribe_url: `${base}/api/mail/unsubscribe/${token}`,
    })})
  })

  app.post('/api/mail/campaigns/:id/test', async (req, res) => {
    const to = (req.body?.to || 'vip-makler@list.ru').trim()
    const { rows } = await pool.query('SELECT * FROM mail_campaigns WHERE id=$1', [req.params.id])
    if (!rows.length) return res.status(404).end()
    const c = rows[0]
    const base = `${req.protocol}://${req.get('host')}`
    const r = await sendMail({ to, subject: c.subject, html: renderTemplate(c.template_html, {
      name: 'Сергей', company: 'ЦРБ', district: 'Красногорск', area: '1200', price: '450', month: 'декабрь',
      cta_url: 'https://vip-makler.online/catalog', tracking_pixel: `${base}/api/mail/track/open/test.gif`, unsubscribe_url: 'https://vip-makler.online/unsubscribe',
    }), unsubscribeUrl: 'https://vip-makler.online/unsubscribe' })
    res.json(r)
  })

  // WF-10 запуск: собираем получателей из contacts и potential_tenants по сегменту
  app.post('/api/mail/campaigns/:id/launch', async (req, res) => {
    const { rows } = await pool.query('SELECT * FROM mail_campaigns WHERE id=$1', [req.params.id])
    if (!rows.length) return res.status(404).end()
    const c = rows[0]
    const seg = c.segment_filter || {}
    const limit = Math.min(Number(req.body?.limit ?? seg.limit ?? 100), 1000)
    const dist = seg.district ? `%${seg.district}%` : '%'
    const { rows: rcpts } = await pool.query(`
      SELECT * FROM (
        SELECT id::text AS ref_id, 'contacts' AS contact_source,
               coalesce(nullif(trim(first_name || ' ' || last_name), ''), nullif(name,''), 'Коллега') AS name,
               coalesce(company_name,'') AS company, coalesce(district,'') AS district,
               email FROM contacts
        WHERE email IS NOT NULL AND email <> '' AND coalesce(consent_status,'subscribed') NOT IN ('unsubscribed','битые')
          AND coalesce(district,'') ILIKE $1
        UNION ALL
        SELECT id::text AS ref_id, 'potential_tenants' AS contact_source,
               coalesce(nullif(contact_person,''), company_name, 'Коллега') AS name,
               coalesce(company_name,'') AS company, coalesce(district,'') AS district,
               email FROM potential_tenants
        WHERE email IS NOT NULL AND email <> '' AND coalesce(consent_status,'subscribed') NOT IN ('unsubscribed','битые')
          AND coalesce(district,'') ILIKE $1
      ) t ORDER BY random() LIMIT $2`, [dist, limit])

    let added = 0
    for (const r of rcpts) {
      const token = crypto.randomBytes(16).toString('hex')
      const ins = await pool.query(
        `INSERT INTO mail_recipients (campaign_id, name, email, token, status, contact_source)
         VALUES ($1,$2,$3,$4,'queued',$5) ON CONFLICT (email) DO NOTHING`, [c.id, r.name, r.email, token, r.contact_source])
      added += ins.rowCount
    }
    await pool.query(`UPDATE mail_campaigns SET status='active', total_recipients=$2 WHERE id=$1`, [c.id, added])
    res.json({ ok: true, queued: added })
  })

  // WF-11: очередь 50 писем за запуск (cron каждые 10 минут), retry до 3 раз
  app.post('/api/mail/send-queue', async (req, res) => {
    const { rows: batch } = await pool.query(
      `SELECT r.*, c.subject, c.template_html FROM mail_recipients r
       JOIN mail_campaigns c ON c.id=r.campaign_id
       WHERE r.status='queued' AND c.status='active' AND r.attempts < $1
       ORDER BY r.created_at LIMIT $2`, [MAX_ATTEMPTS, MAX_PER_RUN])
    const stats = { processed: batch.length, sent: 0, retried: 0, skipped: 0 }
    const base = `${req.protocol}://${req.get('host')}`
    for (const r of batch) {
      const unsub = `${base}/api/mail/unsubscribe/${r.token}`
      const cta = `${base}/api/mail/track/click/${r.token}?u=https%3A%2F%2Fvip-makler.online%2Fcatalog`
      const html = renderTemplate(r.template_html, {
        name: r.name, company: '', district: '', area: '1200', price: '450', month: 'декабрь',
        cta_url: cta, tracking_pixel: `${base}/api/mail/track/open/${r.token}.gif`, unsubscribe_url: unsub,
      })
      const result = await sendMail({ to: r.email, subject: r.subject, html, unsubscribeUrl: unsub })
      if (result.ok) {
        await pool.query(`UPDATE mail_recipients SET status='sent', sent_at=now(), attempts=attempts+1 WHERE id=$1`, [r.id])
        await pool.query(`INSERT INTO mail_events (recipient_id, event_type, payload) VALUES ($1,'sent',$2::jsonb)`, [r.id, JSON.stringify({ unisender_id: result.id })])
        await pool.query(`INSERT INTO mail_followups (recipient_id, due_at, status) VALUES ($1, now() + interval '3 days', 'pending') ON CONFLICT (recipient_id) DO NOTHING`, [r.id])
        stats.sent += 1
      } else {
        const attempts = r.attempts + 1
        const done = attempts >= MAX_ATTEMPTS
        await pool.query(`UPDATE mail_recipients SET attempts=$2, last_error=$3, status=$4 WHERE id=$1`,
          [r.id, attempts, String(result.error).slice(0, 500), done ? 'failed' : 'queued'])
        await pool.query(`INSERT INTO mail_events (recipient_id, event_type, payload) VALUES ($1,'error',$2::jsonb)`, [r.id, JSON.stringify({ error: result.error, attempt: attempts })])
        done ? stats.skipped++ : stats.retried++
      }
    }
    await pool.query(`
      UPDATE mail_campaigns c SET
        sent_count = (SELECT count(*) FROM mail_recipients WHERE campaign_id=c.id AND sent_at IS NOT NULL),
        opened_count = (SELECT count(*) FROM mail_recipients WHERE campaign_id=c.id AND opened_at IS NOT NULL),
        clicked_count = (SELECT count(*) FROM mail_recipients WHERE campaign_id=c.id AND clicked_at IS NOT NULL),
        failed_count = (SELECT count(*) FROM mail_recipients WHERE campaign_id=c.id AND status='failed'),
        status = CASE WHEN NOT EXISTS (SELECT 1 FROM mail_recipients WHERE campaign_id=c.id AND status='queued') THEN 'completed' ELSE status END
      WHERE c.status='active'`)
    res.json(stats)
  })

  // WF-12: webhook от Unisender (доставлено / открыто / клик / ошибка / отписка)
  app.post('/api/mail/webhook', async (req, res) => {
    const events = Array.isArray(req.body) ? req.body : (req.body?.events || [req.body])
    for (const ev of events) {
      const token = ev.token || ev.recipient_token
      if (!token) continue
      const type = String(ev.event || ev.type || 'webhook')
      const col = type.includes('click') ? 'clicked_at' : type.includes('open') ? 'opened_at' : null
      if (col) await pool.query(`UPDATE mail_recipients SET ${col}=COALESCE(${col},now()), status=CASE WHEN status IN ('sent','queued') THEN $2 ELSE status END WHERE token=$1`, [token, type.includes('click') ? 'clicked' : 'opened'])
      if (type.includes('unsub')) {
        await pool.query(`UPDATE mail_recipients SET unsubscribe_at=now(), status='unsubscribed' WHERE token=$1`, [token])
      }
      await pool.query(`INSERT INTO mail_events (recipient_id, event_type, payload) SELECT id,$2,$3::jsonb FROM mail_recipients WHERE token=$1`, [token, type, JSON.stringify(ev)])
    }
    res.json({ ok: true })
  })

  // Отписка из письма
  app.get('/api/mail/unsubscribe/:token', async (req, res) => {
    const { rowCount } = await pool.query(`UPDATE mail_recipients SET unsubscribe_at=now(), status='unsubscribed' WHERE token=$1`, [req.params.token])
    if (rowCount) {
      await pool.query(`INSERT INTO mail_events (recipient_id, event_type, payload) SELECT id,'unsubscribed','{}'::jsonb FROM mail_recipients WHERE token=$1`, [req.params.token])
    }
    res.type('html').send('<h2>Вы отписаны от рассылки</h2><p>Больше писем приходить не будет.</p>')
  })

  // WF-13: автофоллоу через 3 дня после открытия без клика/ответа
  app.post('/api/mail/autofollow', async (req, res) => {
    const { rows } = await pool.query(
      `SELECT f.id AS followup_id, f.recipient_id, r.name, r.email, r.token, c.subject
       FROM mail_followups f JOIN mail_recipients r ON r.id=f.recipient_id JOIN mail_campaigns c ON c.id=r.campaign_id
       WHERE f.status='pending' AND f.due_at <= now() AND r.opened_at IS NOT NULL AND r.clicked_at IS NULL AND r.unsubscribe_at IS NULL AND r.status <> 'replied'`)
    for (const f of rows) {
      const base = `${req.protocol}://${req.get('host')}`
      const result = await sendMail({
        to: f.email, subject: `Re: ${f.subject}`,
        html: `<p>${esc(f.name)}, дополнительные детали и свободные даты просмотра: <a href="${base}/api/mail/track/click/${f.token}?u=https%3A%2F%2Fvip-makler.online%2Fcatalog">посмотреть</a>.</p>`,
        unsubscribeUrl: `${base}/api/mail/unsubscribe/${f.token}`,
      })
      await pool.query('UPDATE mail_followups SET status=$2 WHERE id=$1', [f.followup_id, result.ok ? 'sent' : 'failed'])
    }
    res.json({ processed: rows.length })
  })

  app.get('/api/mail/campaigns/:id/export.csv', async (req, res) => {
    const { rows } = await pool.query('SELECT name,email,status,sent_at,opened_at,clicked_at,attempts,last_error FROM mail_recipients WHERE campaign_id=$1', [req.params.id])
    const csv = ['name,email,status,sent_at,opened_at,clicked_at,attempts,last_error', ...rows.map(r => [r.name, r.email, r.status, r.sent_at, r.opened_at, r.clicked_at, r.attempts, r.last_error].map(v => `"${String(v ?? '').replace(/"/g, '""')}"`).join(','))].join('\n')
    res.setHeader('Content-Type', 'text/csv; charset=utf-8')
    res.setHeader('Content-Disposition', `attachment; filename="campaign-${req.params.id}.csv"`)
    res.send('\uFEFF' + csv)
  })

  app.get('/admin/campaigns', async (_req, res) => {
    res.type('html').send(await readFile('/opt/crb/app/backend/admin_campaigns.html', 'utf8'))
  })
}
