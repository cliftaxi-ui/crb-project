// Минимальный API «Центр Развития Бизнеса»: объекты (properties) и заявки (leads).
// Схема БД — docs/schema.sql. Соответствие с фронтендом — src/data.ts.
// Запуск: npm install && npm start (переменные окружения — в .env).

import 'dotenv/config'
import express from 'express'
import rateLimit from 'express-rate-limit'
import ExcelJS from 'exceljs'
import { spawn } from 'node:child_process'
import { readFile, unlink, writeFile, mkdir, copyFile, stat, chown, rename } from 'node:fs/promises'
import { randomUUID, createHash, scryptSync, randomBytes as authRandomBytes, timingSafeEqual as authTSE } from 'node:crypto'
import multer from 'multer'
import pg from 'pg'
import { registerMailRoutes } from './crm_mail.js'
import { registerDatacenterRoutes } from './datacenters.js'
import { registerWarehouseRoutes } from './warehouses.js'
import { registerObjectsCatalog } from './objects_catalog.js'
import { registerOpsRoutes } from './ops_routes.js'
import { registerPdfRoutes } from './pdf_routes.js'
import { registerStatsRoute } from './stats_route.js'
import { ensureReviewsSchema, registerReviewAdminRoutes } from './reviews_ext.js'
import { registerFavoritesCompareRoutes } from './favorites_compare.js'
import { enrichNewLead, onLeadStatusChange, registerCrmRoutes, startFollowUpWorker } from './crm_routes.js'
import { requireCrmAuth, requireCrmRole, requireCrmRoleUnlessIntegration } from './auth.js'
import { execFile } from 'node:child_process'
import { propertyDbToPublic } from './publicDto.js'
import { metricsHandler, monitoringMiddleware, setDatabaseUp } from './monitoring.js'
import { registerOwnerCabinet } from './owner_cabinet.js'
import { registerObjectEditor } from './object_editor.js'
import { registerUptimeMonitor } from './uptime_monitor.js'
import { buildCatalogQuery, CatalogQueryError, PUBLIC_PROPERTY_STATUSES } from './catalogQuery.js'
import { aggregateClients, normalizeClientPhone } from './clients.js'
import { imageKind, propertyImageDirectory, validPropertyImageUrl } from './propertyImages.js'
import { injectSeo, STATIC_SEO } from './seoHtml.js'
import { documentKind, propertyDocumentDirectory, safeDocumentName } from './propertyDocuments.js'

const { Pool } = pg
const DATABASE_URL = process.env.DATABASE_URL
if (!DATABASE_URL) {
  console.error('Задайте DATABASE_URL в backend/.env (см. .env.example)')
  process.exit(1)
}

const pool = new Pool({ connectionString: DATABASE_URL })
const extendedCatalogReady = pool.query(
  `SELECT count(*)::int AS count FROM information_schema.columns
   WHERE table_schema = 'public' AND table_name = 'properties'
   AND column_name = ANY($1)`,
  [['deal_type', 'city', 'district', 'direction', 'attributes', 'video_url', 'documents']])
  .then(result => result.rows[0].count === 7)
  .catch(() => false)
const app = express()
// За Nginx: доверяем одному прокси-слою, чтобы req.ip = реальный IP клиента
// (иначе rate-limit считал бы всех посетителей одним IP 127.0.0.1).
app.set('trust proxy', 1)
app.use(monitoringMiddleware)
app.use(express.json())

// CORS для dev-режима: фронтенд на localhost:7100, API на localhost:3001.
// Для production задайте CORS_ORIGIN и уберите '*'.
app.use((req, res, next) => {
  res.setHeader('Access-Control-Allow-Origin', process.env.CORS_ORIGIN || '*')
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PATCH, DELETE, OPTIONS')
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-API-Key')
  if (req.method === 'OPTIONS') return res.status(204).end()
  next()
})

// Изменения доступны по CRM-сессии или server-to-server ключу.
// Публичные формы и чат имеют собственные rate-limit/валидацию.
const API_KEY = process.env.API_KEY || ''
app.use((req, res, next) => {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next()
  if (req.method === 'POST' && (req.path.startsWith('/api/owner-cabinet/') || ['/api/leads', '/api/agent', '/api/ask', '/api/subscribe', '/api/reviews', '/api/rum', '/api/auth/register', '/api/auth/login', '/api/auth/logout', '/api/me/favorites', '/api/favorites', '/api/compare', '/api/owner-request'].includes(req.path) || /^\/api\/properties\/[^/]+\/view$/.test(req.path))) return next()
  const key = req.get('X-API-Key')
  if (API_KEY && key && key === API_KEY) return next()
  return requireCrmAuth(req, res, next)
})
app.use('/api/crm', requireCrmAuth, requireCrmRole('admin', 'head', 'broker', 'manager'))
app.use('/api/owners', requireCrmAuth)
app.use('/api/deals', requireCrmAuth)
app.use(/^\/api\/properties\/[^/]+\/(?:calls|tasks|status-history)$/, requireCrmAuth)

// КамелКейс фронтенда <-> snake_case БД.

// Нормализация телефона: «+7 999 123-45-67» -> «+79991234567».
// Российские номера: 8XXXXXXXXXX / 7XXXXXXXXXX / XXXXXXXXXX -> +7XXXXXXXXXX.
const normalizePhone = (raw) => {
  if (!raw) return null
  const digits = String(raw).replace(/\D/g, '')
  if (!digits) return null
  if (digits.length === 11 && (digits.startsWith('8') || digits.startsWith('7'))) {
    return `+7${digits.slice(1)}`
  }
  if (digits.length === 10) return `+7${digits}`
  return digits
}

const propertyDbToApi = (row) => ({
  id: row.id,
  title: row.title,
  type: row.type,
  area: Number(row.area),
  price: Number(row.price),
  location: row.location,
  region: row.region,
  image: row.image,
  images: row.images ?? [],
  height: row.height ?? undefined,
  features: row.features ?? [],
  description: row.description,
  sourceUrl: row.source_url ?? undefined,
  sourceHash: row.source_hash ?? undefined,
  normalizedHash: row.normalized_hash ?? undefined,
  lat: row.lat ?? undefined,
  lon: row.lon ?? undefined,
  status: row.status,
  publishedAt: row.published_at ?? undefined,
  fetchedAt: row.fetched_at ?? undefined,
  warehouseHeight: row.warehouse_height != null ? Number(row.warehouse_height) : undefined,
  warehouseGates: row.warehouse_gates ?? undefined,
  warehousePower: row.warehouse_power != null ? Number(row.warehouse_power) : undefined,
  ownerId: row.owner_id ?? undefined,
  contactPhone: row.contact_phone ?? undefined,
  contactName: row.contact_name ?? undefined,
  commission: row.commission ?? undefined,
  geoState: row.geo_state ?? undefined,
  metroStation: row.metro_station ?? undefined,
  metroDistance: row.metro_distance ?? undefined,
  attributes: row.attributes ?? {},
  scoreDetails: row.score_details ?? undefined,
})

// FindII шлёт характеристики как ceilingHeight/gates/power — принимаем оба набора имён.
const propertyApiToDb = (p) => [
  p.id, p.title, p.type, p.area, p.price, p.location, p.region,
  p.image || '', JSON.stringify(p.images ?? []), p.height ?? null,
  JSON.stringify(p.features ?? []), p.description || '', p.sourceUrl ?? null,
  p.sourceHash ?? null, p.normalizedHash ?? null, p.lat ?? null, p.lon ?? null, p.status || 'Найдено',
  p.publishedAt ?? null, p.fetchedAt ?? null,
  p.warehouseHeight ?? p.ceilingHeight ?? null,
  p.warehouseGates ?? p.gates ?? null,
  p.warehousePower ?? p.power ?? null,
  normalizePhone(p.phone ?? p.contactPhone),
  p.contactName ?? null,
  p.commission ?? null,
  (p.geoState ?? p.geo_state) ?? null,
]

const PROPERTY_COLUMNS = `id, title, type, area, price, location, region, image, images,
  height, features, description, source_url, source_hash, normalized_hash, lat, lon, status,
  published_at, fetched_at, warehouse_height, warehouse_gates, warehouse_power, owner_id,
  contact_phone, contact_name, commission, geo_state, created_at,
  metro_station, metro_line, metro_color, metro_distance, attributes, score_details`

const leadDbToApi = (row) => ({
  id: row.id,
  propertyId: row.property_id ?? null,
  name: row.name,
  phone: row.phone,
  message: row.message ?? undefined,
  status: row.status,
  createdAt: row.created_at,
})

const asyncRoute = (fn) => (req, res, next) => fn(req, res, next).catch(next)

// --- Telegram: мгновенные уведомления о новых объектах ---------------------
// Требуются TELEGRAM_BOT_TOKEN и DESTINATION_CHAT_ID в backend/.env.
// Без них отправка молча отключена (логируется один раз при старте).

const TG_TOKEN = process.env.TELEGRAM_BOT_TOKEN || ''
const TG_CHAT = process.env.DESTINATION_CHAT_ID || ''
const SITE_URL = (process.env.SITE_URL || 'https://vip-makler.online').replace(/\/$/, '')
if (!TG_TOKEN || !TG_CHAT) {
  console.log('Telegram-уведомления отключены: задайте TELEGRAM_BOT_TOKEN и DESTINATION_CHAT_ID в .env')
}

const formatNum = (n) => new Intl.NumberFormat('ru-RU').format(Number(n) || 0)

// Уведомление о новом объекте. Отправляется только если объект «в зоне»:
// geo_state отсутствует (старые объекты) или равен 'geo_ok'.
async function sendTelegramNewProperty(p) {
  if (!TG_TOKEN || !TG_CHAT) return
  const geo = p.geoState ?? p.geo_state
  if (geo && geo !== 'geo_ok') return
  const lines = [
    `🏢 Новый объект: ${p.title}`,
    `📍 ${p.location}`,
    `📐 ${formatNum(p.area)} м² | 💰 ${formatNum(p.price)} ₽/мес`,
  ]
  const phone = p.contactPhone || p.phone
  if (phone) lines.push(`📞 ${phone}`)
  const payload = {
    chat_id: TG_CHAT,
    text: lines.join('\n'),
    reply_markup: {
      inline_keyboard: [[{ text: 'Открыть в админке', url: `${SITE_URL}/admin` }]],
    },
  }
  try {
    const r = await fetch(`https://api.telegram.org/bot${TG_TOKEN}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    })
    if (!r.ok) console.error('Telegram API ошибка:', await r.text())
  } catch (e) {
    console.error('Telegram: не удалось отправить уведомление:', e.message)
  }
}

async function sendTelegramNewLead(lead) {
  if (!TG_TOKEN || !TG_CHAT) return false
  const lines = [
    '🔔 Новая заявка с сайта',
    `Имя: ${lead.name}`,
    `Телефон: ${lead.phone}`,
  ]
  if (lead.message) lines.push(lead.message)
  if (lead.propertyId) lines.push(`Объект: ${SITE_URL}/catalog/${encodeURIComponent(lead.propertyId)}`)
  try {
    const response = await fetch(`https://api.telegram.org/bot${TG_TOKEN}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: TG_CHAT, text: lines.join('\n') }),
    })
    if (!response.ok) {
      console.error('Telegram API ошибка при заявке:', await response.text())
      return false
    }
    console.log(`Telegram: заявка ${lead.id} отправлена`)
    return true
  } catch (error) {
    console.error('Telegram: не удалось отправить заявку:', error.message)
    return false
  }
}

const LEAD_STATUSES = ['Новая', 'В работе', 'Закрыта']

// --- Объекты ---------------------------------------------------------------

app.get('/api/properties/search', asyncRoute(async (req, res) => {
  let query
  try {
    query = buildCatalogQuery(req.query, { extended: await extendedCatalogReady })
  } catch (error) {
    if (error instanceof CatalogQueryError) return res.status(error.status).json({ error: error.message })
    throw error
  }
  const dataValues = [...query.values, query.limit, query.offset]
  const [data, count, facets] = await Promise.all([
    pool.query(`SELECT ${PROPERTY_COLUMNS} FROM properties WHERE ${query.where}
      ORDER BY ${query.order} LIMIT $${dataValues.length - 1} OFFSET $${dataValues.length}`, dataValues),
    pool.query(`SELECT count(*)::int AS total FROM properties WHERE ${query.where}`, query.values),
    pool.query(`SELECT type, count(*)::int AS count FROM properties
      WHERE status = ANY($1::property_status[])
        AND jsonb_array_length(images) > 0
        AND images::text NOT LIKE '%placeholders%'
        AND (image IS NULL OR image NOT LIKE '%placeholders%')
      GROUP BY type ORDER BY type`, [PUBLIC_PROPERTY_STATUSES]),
  ])
  const total = count.rows[0].total
  res.setHeader('Cache-Control', 'public, max-age=30')
  res.json({
    items: data.rows.map(propertyDbToPublic), total, page: query.page, limit: query.limit,
    pages: Math.max(1, Math.ceil(total / query.limit)),
    capabilities: { extended: await extendedCatalogReady },
    facets: { types: facets.rows },
  })
}))

app.get('/api/properties', (req, res, next) => req.query.expand === 'owner' ? requireCrmAuth(req, res, next) : next(), asyncRoute(async (req, res) => {
  const sourceHash = (req.query.sourceHash || '').toString().trim()
  const normalizedHash = (req.query.normalizedHash || '').toString().trim()
  const { rows } = sourceHash
    ? await pool.query(
        `SELECT ${PROPERTY_COLUMNS} FROM properties WHERE source_hash = $1`, [sourceHash])
    : normalizedHash
      ? await pool.query(
          `SELECT ${PROPERTY_COLUMNS} FROM properties WHERE normalized_hash = $1`, [normalizedHash])
      : await pool.query(
          `SELECT ${PROPERTY_COLUMNS} FROM properties
           WHERE status = ANY($1::property_status[])
           ORDER BY created_at`, [PUBLIC_PROPERTY_STATUSES])
  const result = rows.map(req.query.expand === 'owner' ? propertyDbToApi : propertyDbToPublic)
  // ?expand=owner — подгрузить данные собственника: owner: { name, phone }.
  if (req.query.expand === 'owner') {
    const ownerIds = [...new Set(rows.map(r => r.owner_id).filter(Boolean))]
    if (ownerIds.length) {
      const { rows: owners } = await pool.query(
        'SELECT id, name, phone FROM owners WHERE id = ANY($1)', [ownerIds])
      const byId = new Map(owners.map(o => [o.id, { name: o.name, phone: o.phone }]))
      result.forEach((p, i) => { p.owner = byId.get(rows[i].owner_id) ?? null })
    }
  }
  res.json(result)
}))

// Создать или обновить объект (upsert по id — как в скрипте миграции).
app.post('/api/properties', requireCrmRoleUnlessIntegration('admin', 'head', 'broker'), asyncRoute(async (req, res) => {
  const p = req.body || {}
  if (!p.id || !p.title || !p.location) {
    return res.status(400).json({ error: 'Обязательные поля: id, title, location.' })
  }
  const values = propertyApiToDb(p)
  const { rows } = await pool.query(
    `INSERT INTO properties
       (id, title, type, area, price, location, region, image, images, height,
        features, description, source_url, source_hash, normalized_hash, lat, lon, status,
        published_at, fetched_at, warehouse_height, warehouse_gates, warehouse_power,
        contact_phone, contact_name, commission, geo_state)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25,$26,$27)
     ON CONFLICT (id) DO UPDATE SET
       title=EXCLUDED.title, type=EXCLUDED.type, area=EXCLUDED.area,
       price=EXCLUDED.price, location=EXCLUDED.location, region=EXCLUDED.region,
       image=EXCLUDED.image, images=EXCLUDED.images, height=EXCLUDED.height,
       features=EXCLUDED.features, description=EXCLUDED.description,
       source_url=EXCLUDED.source_url, source_hash=EXCLUDED.source_hash,
       normalized_hash=EXCLUDED.normalized_hash, lat=EXCLUDED.lat, lon=EXCLUDED.lon,
       status=EXCLUDED.status, published_at=EXCLUDED.published_at,
       fetched_at=EXCLUDED.fetched_at, warehouse_height=EXCLUDED.warehouse_height,
       warehouse_gates=EXCLUDED.warehouse_gates, warehouse_power=EXCLUDED.warehouse_power,
       contact_phone=EXCLUDED.contact_phone, contact_name=EXCLUDED.contact_name,
       commission=EXCLUDED.commission, geo_state=EXCLUDED.geo_state
     RETURNING ${PROPERTY_COLUMNS}, (xmax = 0) AS inserted`,
    values)
  const saved = propertyDbToApi(rows[0])
  // Новый объект (INSERT, не UPDATE) со статусом «Найдено» — уведомление в Telegram.
  if (rows[0].inserted && saved.status === 'Найдено') {
    void sendTelegramNewProperty(saved)
  }
  res.status(201).json(saved)
}))

app.delete('/api/properties/:id', requireCrmRoleUnlessIntegration('admin', 'head'), asyncRoute(async (req, res) => {
  const { rowCount } = await pool.query('DELETE FROM properties WHERE id = $1', [req.params.id])
  if (!rowCount) return res.status(404).json({ error: 'Объект не найден.' })
  res.status(204).end()
}))

const imageUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 8 * 1024 * 1024, files: 1 } })
const singleImageUpload = (req, res, next) => imageUpload.single('image')(req, res, error => {
  if (error) return res.status(400).json({ error: 'Файл не загружен или превышает 8 МБ.' })
  next()
})

function processPropertyImage(buffer, outputDirectory, group) {
  return new Promise((resolve, reject) => {
    const child = spawn('python3', ['/opt/crb/app/backend/process_property_image.py', outputDirectory, group])
    let stdout = '', stderr = ''
    const timeout = setTimeout(() => child.kill(), 30000)
    child.stdout.on('data', data => { stdout += data })
    child.stderr.on('data', data => { stderr += data })
    child.on('error', reject)
    child.on('close', code => {
      clearTimeout(timeout)
      if (code !== 0) return reject(new Error(`Image processing failed: ${stderr.slice(-300)}`))
      try { resolve(JSON.parse(stdout)) } catch { reject(new Error('Invalid image processor response')) }
    })
    child.stdin.write(buffer)
    child.stdin.end()
  })
}

const imageUrls = (directory, group) => Object.fromEntries(['sm', 'md', 'lg'].map(suffix => [suffix, `/img/properties/${directory}/${group}-${suffix}.webp`]))

app.post('/api/properties/:id/images', requireCrmRoleUnlessIntegration('admin', 'head', 'broker'), singleImageUpload, asyncRoute(async (req, res) => {
  if (!(await propertyExists(req.params.id))) return res.status(404).json({ error: 'Объект не найден.' })
  if (!req.file || !imageKind(req.file.buffer)) return res.status(400).json({ error: 'Ожидается JPEG, PNG или WebP.' })
  const directory = propertyImageDirectory(req.params.id)
  const group = randomUUID()
  const outputDirectory = `/var/www/vip-makler.online/img/properties/${directory}`
  await processPropertyImage(req.file.buffer, outputDirectory, group)
  const urls = imageUrls(directory, group)
  const { rows } = await pool.query(
    `UPDATE properties SET images = COALESCE(images, '[]'::jsonb) || jsonb_build_array($2::text),
       image = CASE WHEN jsonb_array_length(COALESCE(images, '[]'::jsonb)) = 0 THEN $3 ELSE image END
     WHERE id = $1 RETURNING ${PROPERTY_COLUMNS}`,
    [req.params.id, urls.lg, urls.md])
  const saved = propertyDbToApi(rows[0])
  res.status(201).json({ url: urls.lg, urls, images: saved.images, property: saved })
}))

app.patch('/api/properties/:id/images', requireCrmRoleUnlessIntegration('admin', 'head', 'broker'), asyncRoute(async (req, res) => {
  const { rows: current } = await pool.query('SELECT images FROM properties WHERE id=$1', [req.params.id])
  if (!current.length) return res.status(404).json({ error: 'Объект не найден.' })
  const existing = current[0].images || []
  const images = Array.isArray((req.body || {}).images) ? req.body.images : []
  if (!images.length || images.length > 50 || new Set(images).size !== images.length || images.some(url => !existing.includes(url) || !validPropertyImageUrl(req.params.id, url))) {
    return res.status(400).json({ error: 'Некорректный порядок фотографий.' })
  }
  const main = (req.body || {}).image || images[0]
  if (!images.includes(main)) return res.status(400).json({ error: 'Главное фото должно быть в галерее.' })
  const medium = main.replace(/-lg\.webp$/, '-md.webp')
  const { rows } = await pool.query(`UPDATE properties SET images=$2::jsonb,image=$3 WHERE id=$1 RETURNING ${PROPERTY_COLUMNS}`, [req.params.id, JSON.stringify(images), medium])
  res.json({ images, image: medium, property: propertyDbToApi(rows[0]) })
}))

app.delete('/api/properties/:id/images', requireCrmRoleUnlessIntegration('admin', 'head', 'broker'), asyncRoute(async (req, res) => {
  const url = (req.body || {}).url
  if (!validPropertyImageUrl(req.params.id, url)) return res.status(400).json({ error: 'Некорректный URL фотографии.' })
  const { rows: current } = await pool.query('SELECT images,image FROM properties WHERE id=$1', [req.params.id])
  if (!current.length) return res.status(404).json({ error: 'Объект не найден.' })
  const existing = current[0].images || []
  if (!existing.includes(url)) return res.status(404).json({ error: 'Фотография не найдена.' })
  const images = existing.filter(item => item !== url)
  const removedMedium = url.replace(/-lg\.webp$/, '-md.webp')
  const image = current[0].image === removedMedium ? (images[0]?.replace(/-lg\.webp$/, '-md.webp') || '/images/warehouse.webp') : current[0].image
  const { rows } = await pool.query(`UPDATE properties SET images=$2::jsonb,image=$3 WHERE id=$1 RETURNING ${PROPERTY_COLUMNS}`, [req.params.id, JSON.stringify(images), image])
  for (const suffix of ['sm', 'md', 'lg']) {
    const path = url.replace(/^\/img\//, '/var/www/vip-makler.online/img/').replace(/-lg\.webp$/, `-${suffix}.webp`)
    await unlink(path).catch(error => console.error('Image file cleanup:', error.message))
  }
  res.json({ images, image, property: propertyDbToApi(rows[0]) })
}))

const documentUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 20 * 1024 * 1024, files: 1 } })
const singleDocumentUpload = (req, res, next) => documentUpload.single('document')(req, res, error => {
  if (error) return res.status(400).json({ error: 'Документ не загружен или превышает 20 МБ.' })
  next()
})
const documentRoot = '/var/lib/crb/property-documents'
const readDocumentIndex = async directory => {
  try { return JSON.parse(await readFile(`${directory}/index.json`, 'utf8')) } catch { return [] }
}
const writeDocumentIndex = (directory, documents) => writeFile(`${directory}/index.json`, JSON.stringify(documents), { mode: 0o600 })

app.get('/api/properties/:id/documents', requireCrmAuth, requireCrmRole('admin', 'head', 'broker', 'manager'), asyncRoute(async (req, res) => {
  if (!(await propertyExists(req.params.id))) return res.status(404).json({ error: 'Объект не найден.' })
  res.json(await readDocumentIndex(`${documentRoot}/${propertyDocumentDirectory(req.params.id)}`))
}))

app.post('/api/properties/:id/documents', requireCrmRoleUnlessIntegration('admin', 'head', 'broker'), singleDocumentUpload, asyncRoute(async (req, res) => {
  if (!(await propertyExists(req.params.id))) return res.status(404).json({ error: 'Объект не найден.' })
  if (!req.file || !documentKind(req.file.buffer, req.file.originalname)) return res.status(400).json({ error: 'Ожидается PDF, DOC, DOCX, XLS или XLSX.' })
  const directory = `${documentRoot}/${propertyDocumentDirectory(req.params.id)}`
  await mkdir(directory, { recursive: true, mode: 0o750 })
  const documents = await readDocumentIndex(directory)
  if (documents.length >= 30) return res.status(400).json({ error: 'Не более 30 документов на объект.' })
  const entry = { id: randomUUID(), name: safeDocumentName(req.file.originalname), size: req.file.size, kind: documentKind(req.file.buffer, req.file.originalname), createdAt: new Date().toISOString() }
  await writeFile(`${directory}/${entry.id}`, req.file.buffer, { mode: 0o600 })
  await writeDocumentIndex(directory, [...documents, entry])
  res.status(201).json(entry)
}))

app.get('/api/properties/:id/documents/:documentId/download', requireCrmAuth, requireCrmRole('admin', 'head', 'broker', 'manager'), asyncRoute(async (req, res) => {
  if (!/^[a-f0-9-]{36}$/.test(req.params.documentId)) return res.status(400).json({ error: 'Некорректный документ.' })
  const directory = `${documentRoot}/${propertyDocumentDirectory(req.params.id)}`
  const entry = (await readDocumentIndex(directory)).find(item => item.id === req.params.documentId)
  if (!entry) return res.status(404).json({ error: 'Документ не найден.' })
  res.download(`${directory}/${entry.id}`, entry.name)
}))

app.delete('/api/properties/:id/documents/:documentId', requireCrmRoleUnlessIntegration('admin', 'head', 'broker'), asyncRoute(async (req, res) => {
  if (!/^[a-f0-9-]{36}$/.test(req.params.documentId)) return res.status(400).json({ error: 'Некорректный документ.' })
  const directory = `${documentRoot}/${propertyDocumentDirectory(req.params.id)}`
  const documents = await readDocumentIndex(directory)
  const entry = documents.find(item => item.id === req.params.documentId)
  if (!entry) return res.status(404).json({ error: 'Документ не найден.' })
  await unlink(`${directory}/${entry.id}`)
  await writeDocumentIndex(directory, documents.filter(item => item.id !== entry.id))
  res.status(204).end()
}))

// Экспорт объектов в Excel. GET /api/properties/export.xlsx — все объекты,
// GET /api/properties/export.xlsx?ids=id1,id2 — только выбранные.
app.get('/api/properties/export.xlsx', requireCrmAuth, asyncRoute(async (req, res) => {
  const ids = (req.query.ids || '').toString().split(',').map(s => s.trim()).filter(Boolean)
  const { rows } = ids.length
    ? await pool.query(
        `SELECT ${PROPERTY_COLUMNS} FROM properties WHERE id = ANY($1) ORDER BY created_at`, [ids])
    : await pool.query(
        `SELECT ${PROPERTY_COLUMNS} FROM properties ORDER BY created_at`)
  const wb = new ExcelJS.Workbook()
  wb.creator = 'Центр Развития Бизнеса'
  const ws = wb.addWorksheet('Объекты')
  ws.columns = [
    { header: 'ID', key: 'id', width: 24 },
    { header: 'Название', key: 'title', width: 42 },
    { header: 'Тип', key: 'type', width: 18 },
    { header: 'Площадь', key: 'area', width: 12 },
    { header: 'Цена', key: 'price', width: 14 },
    { header: 'Адрес', key: 'location', width: 44 },
    { header: 'Телефон', key: 'phone', width: 18 },
    { header: 'Статус', key: 'status', width: 16 },
    { header: 'Дата', key: 'date', width: 14 },
  ]
  ws.getRow(1).font = { bold: true }
  for (const r of rows) {
    ws.addRow({
      id: r.id,
      title: r.title,
      type: r.type,
      area: Number(r.area),
      price: Number(r.price),
      location: r.location,
      phone: r.contact_phone || '',
      status: r.status,
      date: r.created_at ? new Date(r.created_at).toLocaleDateString('ru-RU') : '',
    })
  }
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
  res.setHeader('Content-Disposition', 'attachment; filename="objects.xlsx"')
  await wb.xlsx.write(res)
  res.end()
}))

app.get('/api/properties/:id', asyncRoute(async (req, res) => {
  const { rows } = await pool.query(
    `SELECT ${PROPERTY_COLUMNS} FROM properties WHERE id = $1 AND status = ANY($2::property_status[])`,
    [req.params.id, PUBLIC_PROPERTY_STATUSES])
  if (!rows.length) return res.status(404).json({ error: 'Объект не найден или снят с публикации.' })
  res.setHeader('Cache-Control', 'public, max-age=30')
  res.json(propertyDbToPublic(rows[0]))
}))

async function propertyForPdf(id) {
  const { rows } = await pool.query(
    `SELECT ${PROPERTY_COLUMNS} FROM properties WHERE id = $1`, [id])
  if (rows.length) return propertyDbToApi(rows[0])
  const data = JSON.parse(await readFile('/var/www/vip-makler.online/data/objects.json', 'utf8'))
  const items = Array.isArray(data) ? data : (data.items || [])
  const item = items.find(object => String(object.id) === String(id))
  if (!item) return null
  const types = { 'склад': 'Склад', 'производство': 'Производство', 'логопарк': 'Логопарк', 'офис': 'Офис', 'торговое': 'Торговое помещение' }
  return {
    id: String(item.id), title: item.title, type: types[item.obj_type] || 'Склад',
    area: Number(item.area_sqm), price: Number(item.price), location: item.address,
    region: /Москва/i.test(item.address) && !/Московская обл/i.test(item.address) ? 'Москва' : 'Московская область',
    image: item.photo_webp || '/images/warehouse.webp', images: item.photos || [],
    height: item.ceiling_m ? `${item.ceiling_m} м` : undefined,
    features: [], description: item.description || '', sourceUrl: item.source_url,
    status: item.status === 'active' ? 'Рекламируется' : item.status === 'rented' ? 'Сдано' : 'Продан',
    publishedAt: item.created_at, warehouseHeight: item.ceiling_m,
    warehouseGates: item.loading, warehousePower: item.power_kva,
  }
}

// PDF-презентация объекта: фото, характеристики, описание, контакты, QR-код.
// Генерация — reportlab (backend/pdf_property.py), контактные данные берутся из БД.
app.get('/api/properties/:id/pdf', asyncRoute(async (req, res) => {
  const p = await propertyForPdf(req.params.id)
  if (!p) return res.status(404).json({ error: 'Объект не найден.' })
  const child = spawn('python3', ['/opt/crb/app/backend/pdf_property.py'])
  let err = ''
  const chunks = []
  child.stderr.on('data', d => { err += d })
  child.stdout.on('data', d => chunks.push(d))
  const code = await new Promise((resolve, reject) => {
    child.on('close', resolve)
    child.on('error', reject)
    child.stdin.write(JSON.stringify({
      property: p,
      siteUrl: SITE_URL,
      distDir: '/opt/crb/app/dist',
      phone: process.env.CRB_PHONE || '+7 977 800 19 81',
      email: process.env.CRB_EMAIL || 'vip-makler@list.ru',
    }))
    child.stdin.end()
  })
  if (code !== 0) {
    console.error('PDF generation failed:', err)
    return res.status(500).json({ error: 'Не удалось сформировать PDF.' })
  }
  res.setHeader('Content-Type', 'application/pdf')
  res.setHeader('Content-Disposition', `attachment; filename="object-${p.id}.pdf"`)
  res.send(Buffer.concat(chunks))
}))

// Антиспам для публичной формы: не более 5 заявок с одного IP в минуту.
const leadsLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 5,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Слишком много заявок. Попробуйте через минуту.' },
})

// Honeypot: скрытое поле «website». Люди его не видят и не заполняют,
// боты заполняют все поля — такие заявки отклоняем.
function honeypotGuard(req, res, next) {
  const hp = (req.body || {}).website
  if (hp && String(hp).trim() !== '') {
    return res.status(400).json({ error: 'Заявка отклонена.' })
  }
  next()
}

// --- Заявки ----------------------------------------------------------------

app.get('/api/leads', requireCrmAuth, asyncRoute(async (req, res) => {
  const { rows } = await pool.query(
    'SELECT id, property_id, name, phone, message, status, created_at FROM leads ORDER BY created_at DESC')
  const result = rows.map(leadDbToApi)
  // ?expand=property — подгрузить название объекта: property: { title }.
  if (req.query.expand === 'property') {
    const propIds = [...new Set(rows.map(r => r.property_id).filter(Boolean))]
    if (propIds.length) {
      const { rows: props } = await pool.query(
        'SELECT id, title FROM properties WHERE id = ANY($1)', [propIds])
      const byId = new Map(props.map(p => [p.id, { title: p.title }]))
      result.forEach((l, i) => { l.property = byId.get(rows[i].property_id) ?? null })
    }
  }
  res.json(result)
}))

const leadsHourlyLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 5,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Лимит заявок с этого IP исчерпан (5 в час). Позвоните: +7 977 800-19-81.' },
})

app.post('/api/leads', leadsHourlyLimiter, leadsLimiter, honeypotGuard, asyncRoute(async (req, res) => {
  const l = req.body || {}
  if (!l.name || !l.phone) {
    return res.status(400).json({ error: 'Обязательные поля: name, phone.' })
  }
  // P10-04: идемпотентность повторной отправки формы (retry / двойной клик)
  const idem = String(req.get('Idempotency-Key') || l.idempotencyKey || '').trim()
  if (idem && !/^[a-zA-Z0-9-]{8,80}$/.test(idem)) {
    return res.status(400).json({ error: 'Некорректный ключ идемпотентности.' })
  }
  if (idem) {
    const dup = await pool.query(
      'SELECT id, property_id, name, phone, message, status, created_at FROM leads WHERE idempotency_key = $1', [idem])
    if (dup.rows.length) return res.status(200).json({ ...leadDbToApi(dup.rows[0]), duplicate: true })
  }
  // propertyId, указывающий на несуществующий объект, превращаем в NULL.
  let propertyId = l.propertyId ?? null
  if (propertyId) {
    const { rowCount } = await pool.query('SELECT 1 FROM properties WHERE id = $1', [propertyId])
    if (!rowCount) propertyId = null
  }
  let rows
  try {
    ;({ rows } = await pool.query(
    `INSERT INTO leads (id, property_id, name, phone, message, status, idempotency_key)
     VALUES (COALESCE($1, 'lead-' || gen_random_uuid()), $2, $3, $4, $5, COALESCE($6::lead_status, 'Новая'), $7)
     ON CONFLICT (id) DO NOTHING
     RETURNING id, property_id, name, phone, message, status, created_at`,
    [l.id ?? null, propertyId, l.name, l.phone, l.message ?? null, l.status ?? null, idem || null]))
  } catch (err) {
    if (err && err.code === '23505' && idem) {
      const dup = await pool.query(
        'SELECT id, property_id, name, phone, message, status, created_at FROM leads WHERE idempotency_key = $1', [idem])
      if (dup.rows.length) return res.status(200).json({ ...leadDbToApi(dup.rows[0]), duplicate: true })
    }
    throw err
  }
  if (!rows.length && l.id) {
    const dup = await pool.query(
      'SELECT id, property_id, name, phone, message, status, created_at FROM leads WHERE id = $1', [l.id])
    if (dup.rows.length) return res.status(200).json({ ...leadDbToApi(dup.rows[0]), duplicate: true })
  }
  const saved = leadDbToApi(rows[0])
  // Автоматизация CRM: скоринг, приоритет, менеджер, задача, follow-up.
  const source = l.source || (saved.propertyId ? 'object' : 'site')
  await enrichNewLead(pool, { ...saved, source })
  await sendTelegramNewLead(saved)
  res.status(201).json(saved)
}))

// Обновить статус заявки (например, при смене в админке или создании сделки).
app.patch('/api/leads/:id', asyncRoute(async (req, res) => {
  const l = req.body || {}
  if (l.status === undefined) {
    return res.status(400).json({ error: 'Укажите status.' })
  }
  if (!LEAD_STATUSES.includes(l.status)) {
    return res.status(400).json({ error: `Невалидный статус. Допустимо: ${LEAD_STATUSES.join(', ')}.` })
  }
  const { rows } = await pool.query(
    `UPDATE leads SET status = $1 WHERE id = $2
     RETURNING id, property_id, name, phone, message, status, created_at`,
    [l.status, req.params.id])
  if (!rows.length) return res.status(404).json({ error: 'Заявка не найдена.' })
  await onLeadStatusChange(pool, rows[0], l.status)
  res.json(leadDbToApi(rows[0]))
}))

// Удалить заявку (массовая очистка «мусорных» заявок из админки).
app.delete('/api/leads/:id', requireCrmRole('admin', 'head'), asyncRoute(async (req, res) => {
  const { rows } = await pool.query(
    'DELETE FROM leads WHERE id = $1 RETURNING id',
    [req.params.id])
  if (!rows.length) return res.status(404).json({ error: 'Заявка не найдена.' })
  res.json({ ok: true, id: rows[0].id })
}))

// --- Собственники ----------------------------------------------------------

const ownerDbToApi = (row) => ({
  id: row.id,
  name: row.name,
  phone: row.phone ?? undefined,
  ownerType: row.owner_type,
  commission: row.commission ?? undefined,
  exclusivity: row.exclusivity,
  clientReservation: row.client_reservation ?? undefined,
})

const OWNER_COLUMNS = `id, name, phone, owner_type, commission, exclusivity, client_reservation`

app.get('/api/owners', asyncRoute(async (_req, res) => {
  const { rows } = await pool.query(
    `SELECT ${OWNER_COLUMNS} FROM owners ORDER BY created_at`)
  res.json(rows.map(ownerDbToApi))
}))

// Создать или обновить собственника (upsert по id).
app.post('/api/owners', requireCrmRole('admin', 'head', 'broker'), asyncRoute(async (req, res) => {
  const o = req.body || {}
  if (!o.name) return res.status(400).json({ error: 'Обязательное поле: name.' })
  const { rows } = await pool.query(
    `INSERT INTO owners (id, name, phone, owner_type, commission, exclusivity, client_reservation)
     VALUES (COALESCE($1, gen_random_uuid()), $2, $3, COALESCE($4::owner_type, 'Неизвестно'), $5, COALESCE($6, FALSE), $7)
     ON CONFLICT (id) DO UPDATE SET
       name=EXCLUDED.name, phone=EXCLUDED.phone, owner_type=EXCLUDED.owner_type,
       commission=EXCLUDED.commission, exclusivity=EXCLUDED.exclusivity,
       client_reservation=EXCLUDED.client_reservation
     RETURNING ${OWNER_COLUMNS}`,
    [o.id ?? null, o.name, o.phone ?? null, o.ownerType ?? null,
     o.commission ?? null, o.exclusivity ?? null, o.clientReservation ?? null])
  res.status(201).json(ownerDbToApi(rows[0]))
}))

// Один собственник со списком принадлежащих ему объектов.
app.get('/api/owners/:id', asyncRoute(async (req, res) => {
  const { rows } = await pool.query(`SELECT ${OWNER_COLUMNS} FROM owners WHERE id = $1`,
    [req.params.id])
  if (!rows.length) return res.status(404).json({ error: 'Собственник не найден.' })
  const { rows: props } = await pool.query(
    `SELECT id, title, status FROM properties WHERE owner_id = $1 ORDER BY created_at`,
    [req.params.id])
  res.json({ ...ownerDbToApi(rows[0]), properties: props })
}))

// --- Сделки ----------------------------------------------------------------

const dealDbToApi = (row) => ({
  id: row.id,
  propertyId: row.property_id,
  ownerId: row.owner_id ?? null,
  leadId: row.lead_id ?? null,
  stage: row.stage,
  commissionAmount: row.commission_amount != null ? Number(row.commission_amount) : null,
  createdAt: row.created_at,
})

const DEAL_COLUMNS = `id, property_id, owner_id, lead_id, stage, commission_amount, created_at`
const DEAL_STAGES_API = ['Переговоры', 'Договор', 'Завершена', 'Отменена',
  // Воронка сделок: new -> qualified -> showing -> negotiation -> contract -> closed
  'new', 'qualified', 'showing', 'negotiation', 'contract', 'closed']
const validCommission = (value) => value === undefined || value === null || (Number.isFinite(Number(value)) && Number(value) >= 0)

app.get('/api/deals', asyncRoute(async (_req, res) => {
  const { rows } = await pool.query(
    `SELECT ${DEAL_COLUMNS} FROM deals ORDER BY created_at DESC`)
  res.json(rows.map(dealDbToApi))
}))

// Создать сделку. propertyId обязателен (NOT NULL + RESTRICT в схеме),
// ownerId/leadId проверяются: несуществующие ссылки обнуляются.
app.post('/api/deals', asyncRoute(async (req, res) => {
  const d = req.body || {}
  if (!d.propertyId) return res.status(400).json({ error: 'Обязательное поле: propertyId.' })
  if (d.stage !== undefined && !DEAL_STAGES_API.includes(d.stage)) return res.status(400).json({ error: 'Некорректный этап сделки.' })
  if (!validCommission(d.commissionAmount)) return res.status(400).json({ error: 'Комиссия должна быть неотрицательным числом.' })
  const { rowCount } = await pool.query('SELECT 1 FROM properties WHERE id = $1', [d.propertyId])
  if (!rowCount) return res.status(400).json({ error: `Объект «${d.propertyId}» не найден.` })
  let ownerId = d.ownerId ?? null
  if (ownerId) {
    const r = await pool.query('SELECT 1 FROM owners WHERE id = $1', [ownerId])
    if (!r.rowCount) ownerId = null
  }
  let leadId = d.leadId ?? null
  if (leadId) {
    const r = await pool.query('SELECT 1 FROM leads WHERE id = $1', [leadId])
    if (!r.rowCount) leadId = null
  }
  const { rows } = await pool.query(
    `INSERT INTO deals (property_id, owner_id, lead_id, stage, commission_amount)
     VALUES ($1, $2, $3, COALESCE($4::deal_stage, 'Переговоры'), $5)
     RETURNING ${DEAL_COLUMNS}`,
    [d.propertyId, ownerId, leadId, d.stage ?? null, d.commissionAmount ?? null])
  res.status(201).json(dealDbToApi(rows[0]))
}))

// Обновить стадию сделки (и при необходимости сумму комиссии).
app.patch('/api/deals/:id', asyncRoute(async (req, res) => {
  const d = req.body || {}
  if (d.stage === undefined && d.commissionAmount === undefined) {
    return res.status(400).json({ error: 'Укажите stage и/или commissionAmount.' })
  }
  if (d.stage !== undefined && !DEAL_STAGES_API.includes(d.stage)) return res.status(400).json({ error: 'Некорректный этап сделки.' })
  if (!validCommission(d.commissionAmount)) return res.status(400).json({ error: 'Комиссия должна быть неотрицательным числом.' })
  const sets = [], values = []
  if (d.stage !== undefined) { values.push(d.stage); sets.push(`stage = $${values.length}::deal_stage`) }
  if (d.commissionAmount !== undefined) { values.push(d.commissionAmount); sets.push(`commission_amount = $${values.length}`) }
  values.push(req.params.id)
  const { rows } = await pool.query(
    `UPDATE deals SET ${sets.join(', ')} WHERE id = $${values.length} RETURNING ${DEAL_COLUMNS}`,
    values)
  if (!rows.length) return res.status(404).json({ error: 'Сделка не найдена.' })
  res.json(dealDbToApi(rows[0]))
}))

// --- Telegram webhook: команда /deals -------------------------------------
// Отвечает только чату администратора (TELEGRAM_ADMIN_CHAT_ID /
// DESTINATION_CHAT_ID). Остальные чаты получают отказ.
const TELEGRAM_BOT_TOKEN = process.env.TELEGRAM_BOT_TOKEN || ''
const TELEGRAM_DEALS_CHAT_IDS = new Set(
  [process.env.TELEGRAM_ADMIN_CHAT_ID, process.env.DESTINATION_CHAT_ID]
    .filter(Boolean).map(String))

const DEAL_ACTIVE_STAGES = ['Переговоры', 'Договор', 'new', 'qualified', 'showing', 'negotiation', 'contract']

async function telegramSend(chatId, text) {
  if (!TELEGRAM_BOT_TOKEN) return
  await fetch(`https://api.telegram.org/bot${TELEGRAM_BOT_TOKEN}/sendMessage`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ chat_id: chatId, text, disable_web_page_preview: true }),
  }).catch(() => {})
}

app.post('/api/telegram/webhook', asyncRoute(async (req, res) => {
  res.json({ ok: true })
  const message = req.body?.message
  const text = String(message?.text || '').trim()
  const chatId = String(message?.chat?.id || '')
  if (!chatId || !text.startsWith('/')) return
  if (TELEGRAM_DEALS_CHAT_IDS.size && !TELEGRAM_DEALS_CHAT_IDS.has(chatId)) {
    await telegramSend(chatId, 'Команда доступна только администратору CRM.')
    return
  }
  if (text === '/deals' || text.startsWith('/deals@')) {
    const { rows } = await pool.query(
      `SELECT d.id, d.stage, d.commission_amount, p.title, p.price
       FROM deals d LEFT JOIN properties p ON p.id = d.property_id
       WHERE d.stage::text = ANY($1)
       ORDER BY d.created_at DESC LIMIT 20`, [DEAL_ACTIVE_STAGES])
    if (!rows.length) {
      await telegramSend(chatId, 'Активных сделок нет.')
      return
    }
    const money = (v) => v == null ? '' : ` — ${Number(v).toLocaleString('ru-RU')} ₽`
    const lines = rows.map((r, i) =>
      `${i + 1}. ${r.title || r.id} [${r.stage}]${money(r.commission_amount ?? r.price)}`)
    await telegramSend(chatId, `Активные сделки (${rows.length}):\n\n${lines.join('\n')}`)
  } else if (text === '/start') {
    await telegramSend(chatId, 'Бот CRM ЦРБ. Команды: /deals — активные сделки.')
  }
}))

// --- CRM: звонки, задачи, история статусов ----------------------------------

const CALL_RESULTS = ['ответил', 'не ответил', 'отказ', 'договорился']
const OBJECT_STATUSES_CRM = ['Найдено', 'Проверяется', 'Подтверждено', 'В работе', 'Рекламируется', 'Сдано', 'Снято']

const callDbToApi = (row) => ({
  id: row.id,
  propertyId: row.property_id,
  date: row.date,
  result: row.result,
  comment: row.comment ?? undefined,
  createdAt: row.created_at,
})

const taskDbToApi = (row) => ({
  id: row.id,
  propertyId: row.property_id,
  date: row.date ?? undefined,
  text: row.text,
  done: row.done,
  createdAt: row.created_at,
})

const historyDbToApi = (row) => ({
  id: row.id,
  propertyId: row.property_id,
  status: row.status,
  changedBy: row.changed_by ?? undefined,
  createdAt: row.created_at,
})

async function propertyExists(id) {
  const { rowCount } = await pool.query('SELECT 1 FROM properties WHERE id = $1', [id])
  return Boolean(rowCount)
}

app.get('/api/properties/:id/calls', asyncRoute(async (req, res) => {
  if (!(await propertyExists(req.params.id))) return res.status(404).json({ error: 'Объект не найден.' })
  const { rows } = await pool.query(
    'SELECT id, property_id, date, result, comment, created_at FROM calls WHERE property_id = $1 ORDER BY date DESC',
    [req.params.id])
  res.json(rows.map(callDbToApi))
}))

app.post('/api/properties/:id/calls', asyncRoute(async (req, res) => {
  if (!(await propertyExists(req.params.id))) return res.status(404).json({ error: 'Объект не найден.' })
  const c = req.body || {}
  const result = CALL_RESULTS.includes(c.result) ? c.result : 'ответил'
  const { rows } = await pool.query(
    `INSERT INTO calls (property_id, date, result, comment)
     VALUES ($1, COALESCE($2::timestamptz, NOW()), $3, $4)
     RETURNING id, property_id, date, result, comment, created_at`,
    [req.params.id, c.date ?? null, result, c.comment ?? null])
  res.status(201).json(callDbToApi(rows[0]))
}))

app.get('/api/properties/:id/tasks', asyncRoute(async (req, res) => {
  if (!(await propertyExists(req.params.id))) return res.status(404).json({ error: 'Объект не найден.' })
  const { rows } = await pool.query(
    'SELECT id, property_id, date, text, done, created_at FROM tasks WHERE property_id = $1 ORDER BY done, date NULLS LAST, created_at DESC',
    [req.params.id])
  res.json(rows.map(taskDbToApi))
}))

app.post('/api/properties/:id/tasks', asyncRoute(async (req, res) => {
  if (!(await propertyExists(req.params.id))) return res.status(404).json({ error: 'Объект не найден.' })
  const t = req.body || {}
  if (!t.text || !String(t.text).trim()) return res.status(400).json({ error: 'Обязательное поле: text.' })
  const { rows } = await pool.query(
    `INSERT INTO tasks (property_id, date, text)
     VALUES ($1, $2::timestamptz, $3)
     RETURNING id, property_id, date, text, done, created_at`,
    [req.params.id, t.date ?? null, String(t.text).trim()])
  res.status(201).json(taskDbToApi(rows[0]))
}))

app.get('/api/tasks', requireCrmAuth, asyncRoute(async (_req, res) => {
  const { rows } = await pool.query(
    `SELECT t.id, t.property_id, t.date, t.text, t.done, t.created_at, p.title AS property_title
     FROM tasks t LEFT JOIN properties p ON p.id = t.property_id
     ORDER BY t.done, t.date NULLS LAST, t.created_at DESC`)
  res.json(rows.map(row => ({ ...taskDbToApi(row), propertyTitle: row.property_title ?? undefined })))
}))

// Отметить задачу выполненной/нет: PATCH /api/tasks/:id {done: true}
app.patch('/api/tasks/:id', requireCrmRole('admin', 'head', 'broker', 'manager'), asyncRoute(async (req, res) => {
  const t = req.body || {}
  if (t.done === undefined) return res.status(400).json({ error: 'Укажите done.' })
  const { rows } = await pool.query(
    'UPDATE tasks SET done = $1 WHERE id = $2 RETURNING id, property_id, date, text, done, created_at',
    [Boolean(t.done), req.params.id])
  if (!rows.length) return res.status(404).json({ error: 'Задача не найдена.' })
  res.json(taskDbToApi(rows[0]))
}))

app.get('/api/properties/:id/status-history', asyncRoute(async (req, res) => {
  if (!(await propertyExists(req.params.id))) return res.status(404).json({ error: 'Объект не найден.' })
  const { rows } = await pool.query(
    'SELECT id, property_id, status, changed_by, created_at FROM status_history WHERE property_id = $1 ORDER BY created_at DESC',
    [req.params.id])
  res.json(rows.map(historyDbToApi))
}))

// Сменить статус объекта: PATCH /api/properties/:id/status {status, changedBy?}
// Обновляет properties.status и пишет запись в status_history.
app.patch('/api/properties/:id/status', requireCrmRoleUnlessIntegration('admin', 'head', 'broker'), asyncRoute(async (req, res) => {
  const s = req.body || {}
  if (!OBJECT_STATUSES_CRM.includes(s.status)) {
    return res.status(400).json({ error: `Невалидный статус. Допустимо: ${OBJECT_STATUSES_CRM.join(', ')}.` })
  }
  const upd = await pool.query('UPDATE properties SET status = $1 WHERE id = $2', [s.status, req.params.id])
  if (!upd.rowCount) return res.status(404).json({ error: 'Объект не найден.' })
  await pool.query(
    'INSERT INTO status_history (property_id, status, changed_by) VALUES ($1, $2, $3)',
    [req.params.id, s.status, s.changedBy ?? 'админ'])
  const { rows } = await pool.query(
    `SELECT ${PROPERTY_COLUMNS} FROM properties WHERE id = $1`, [req.params.id])
  // Статус переведён в «Найдено» — как и новый объект, требует уведомления.
  if (s.status === 'Найдено') {
    void sendTelegramNewProperty(propertyDbToApi(rows[0]))
  }
  res.json(propertyDbToApi(rows[0]))
}))


// Динамическая карта сайта: статические страницы + все публичные объекты
// из базы. Отдаётся как /sitemap.xml (Nginx проксирует этот маршрут).
const SITE_ORIGIN = (process.env.SITE_ORIGIN || 'https://vip-makler.online').replace(/\/+$/, '')
app.get('/api/sitemap.xml', asyncRoute(async (_req, res) => {
  const { rows } = await pool.query(
    `SELECT id, updated_at, published_at, fetched_at, created_at FROM properties
     WHERE status IN ('Найдено', 'Проверяется', 'Подтверждено', 'В работе', 'Рекламируется')`)
  const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/'/g, '&apos;').replace(/"/g, '&quot;')
  // node-pg: TIMESTAMPTZ -> Date, DATE -> строка 'YYYY-MM-DD'.
  const day = (v) => !v ? null : (v instanceof Date ? v.toISOString().slice(0, 10) : String(v).slice(0, 10))
  const today = new Date().toISOString().slice(0, 10)
  // P11: районные и направленческие посадочные страницы
  for (const slug of 'krasnogorsk nahabino dedovsk mitino tushino zelenograd solnechnogorsk brekhovo yurlovo istra khimki svetlye-gory'.split(' ')) {
    urls.push({ loc: `${SITE_ORIGIN}/districts/${slug}`, priority: '0.8', changefreq: 'weekly', lastmod: today })
    urls.push({ loc: `${SITE_ORIGIN}/sklady/arenda/${slug}/`, priority: '0.8', changefreq: 'weekly', lastmod: today })
  }
  const urls = [
    { loc: `${SITE_ORIGIN}/`, priority: '1.0', changefreq: 'weekly', lastmod: today },
    { loc: `${SITE_ORIGIN}/catalog`, priority: '0.9', changefreq: 'daily', lastmod: today },
    { loc: `${SITE_ORIGIN}/services`, priority: '0.6', changefreq: 'monthly', lastmod: today },
    { loc: `${SITE_ORIGIN}/about`, priority: '0.5', changefreq: 'monthly', lastmod: today },
    { loc: `${SITE_ORIGIN}/contacts`, priority: '0.5', changefreq: 'monthly', lastmod: today },
    { loc: `${SITE_ORIGIN}/blog`, priority: '0.7', changefreq: 'weekly', lastmod: today },
    { loc: `${SITE_ORIGIN}/reviews`, priority: '0.4', changefreq: 'monthly', lastmod: today },
    { loc: `${SITE_ORIGIN}/calculator/rent/`, priority: '0.8', changefreq: 'monthly', lastmod: today },
    { loc: `${SITE_ORIGIN}/calculator/yield/`, priority: '0.8', changefreq: 'monthly', lastmod: today },
    { loc: `${SITE_ORIGIN}/calculator/move/`, priority: '0.8', changefreq: 'monthly', lastmod: today },
    { loc: `${SITE_ORIGIN}/cases/`, priority: '0.8', changefreq: 'monthly', lastmod: today },
    { loc: `${SITE_ORIGIN}/faq/`, priority: '0.8', changefreq: 'monthly', lastmod: today },
    { loc: `${SITE_ORIGIN}/uslugi/arendatoru/`, priority: '0.8', changefreq: 'monthly', lastmod: today },
    { loc: `${SITE_ORIGIN}/uslugi/sobstvenniku/`, priority: '0.8', changefreq: 'monthly', lastmod: today },
    { loc: `${SITE_ORIGIN}/uslugi/investoru/`, priority: '0.8', changefreq: 'monthly', lastmod: today },
    ...rows.map(r => ({
      loc: `${SITE_ORIGIN}/property/${encodeURIComponent(r.id)}`,
      priority: '0.8',
      changefreq: 'weekly',
      lastmod: day(r.updated_at) || day(r.published_at) || day(r.fetched_at) || day(r.created_at) || today,
    })),
  ]
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls.map(u => `  <url><loc>${esc(u.loc)}</loc><lastmod>${u.lastmod}</lastmod><changefreq>${u.changefreq}</changefreq><priority>${u.priority}</priority></url>`).join('\n')}
</urlset>`
  res.setHeader('Content-Type', 'application/xml; charset=utf-8')
  res.setHeader('Cache-Control', 'public, max-age=3600')
  res.send(xml)
}))

// --- AI-чат «Владимир» для сайта: POST /api/agent {message} ------------------
// Rule-based поверх реальной базы properties: поиск по площади/району/цене/
// типу, средняя ставка, карточка #id, запись на показ. Осмысленный ответ
// даже при отсутствии точных совпадений — топ доступных объектов.

const AGENT_DISTRICTS = ['химк', 'красногорск', 'зеленоград', 'истр',
  'мытищ', 'одинцов', 'дмитров', 'электростал', 'щёлков', 'москв']
const agentNorm = (s) => String(s || '').toLowerCase()
const agentFmt = (p) => new Intl.NumberFormat('ru-RU').format(p) + ' ₽'
const agentCard = (o) => ({ id: o.id, title: o.title, area: o.area,
  price: o.price, location: o.location, image: o.image })

function agentQuery(text) {
  const t = agentNorm(text)
  const q = {}
  const area = t.match(/(\d+)\s*(?:м²|м2|кв|метров)/)
  if (area) q.area = Number(area[1])
  const price = t.match(/до\s*(\d+[\d\s]*)/)
  if (price) q.priceMax = Number(price[1].replace(/\s/g, ''))
  if (t.includes('от ') && q.area) q.areaMin = q.area
  q.district = AGENT_DISTRICTS.find(d => t.includes(d))
  if (t.includes('производств')) q.type = ['производств', 'production']
  else if (t.includes('офис')) q.type = ['офис', 'office']
  else if (t.includes('торгов')) q.type = ['торгов', 'retail']
  else if (t.includes('склад')) q.type = ['склад', 'warehouse']
  if (t.includes('кран-балк') || t.includes('кран балк')) q.feature = 'кран'
  if (t.includes('холод')) q.feature = 'холод'
  if (t.includes('метро')) q.metro = true
  return q
}

function agentFilter(objects, q) {
  return objects.filter(o => {
    if (q.type && !q.type.some(w => agentNorm(o.type).includes(w))) return false
    if (q.areaMin && Number(o.area) < q.areaMin) return false
    if (q.priceMax && (!Number(o.price) || Number(o.price) > q.priceMax)) return false
    if (q.district && !agentNorm((o.location || '') + ' ' + (o.region || ''))
        .includes(q.district)) return false
    if (q.metro) {
      const hay = agentNorm((o.title || '') + ' ' + (o.location || '') + ' ' +
        (o.description || '') + ' ' + (o.features || []).join(' '))
      const stationId = /(?:^|-)(?:nahabino|pyatnitskoe|pokhodny)(?:-|$)/
        .test(agentNorm(o.id))
      if (!stationId && !['метро', 'станци', 'мцд'].some(w => hay.includes(w))) return false
    }
    if (q.feature) {
      const hay = agentNorm((o.features || []).join(' ') + ' ' + (o.description || ''))
      if (!hay.includes(q.feature)) return false
    }
    return true
  })
}

app.post('/api/agent', asyncRoute(async (req, res) => {
  const { message } = req.body || {}
  if (!message || typeof message !== 'string') {
    return res.status(400).json({ error: 'Поле message обязательно.' })
  }
  const { rows } = await pool.query(
    `SELECT ${PROPERTY_COLUMNS} FROM properties ORDER BY created_at`)
  const objects = rows.map(propertyDbToApi)
  const t = agentNorm(message)

  const objRef = t.match(/#(\S+)/)
  if (objRef) {
    const o = objects.find(x => String(x.id) === objRef[1])
    if (o) {
      return res.json({ intent: 'object',
        reply: `Объект #${o.id}: ${o.title}. ${o.area} м², ${o.location}, ` +
          `${agentFmt(o.price)}/мес. ` + (o.description ? o.description.slice(0, 220) : ''),
        objects: [agentCard(o)] })
    }
    return res.json({ intent: 'object',
      reply: `Объект #${objRef[1]} не найден. В базе ${objects.length} объектов — подобрать похожий?`,
      objects: [] })
  }

  if (t.includes('показ') || t.includes('записаться')) {
    return res.json({ intent: 'showing', action: 'lead_form',
      reply: 'Запишу на показ! Оставьте имя и телефон в форме заявки — менеджер перезвонит в течение 5 минут и согласует время.',
      objects: [] })
  }

  if (t.includes('сколько стоит') || t.includes('средняя цена') ||
      t.includes('средняя ставка')) {
    const prices = objects.map(o => Number(o.price)).filter(Boolean)
    const avg = prices.length
      ? Math.round(prices.reduce((a, b) => a + b, 0) / prices.length) : 0
    const med = prices.sort((a, b) => a - b)[Math.floor(prices.length / 2)]
    return res.json({ intent: 'avg_price',
      reply: `По базе из ${prices.length} объектов: средняя ставка ${agentFmt(avg)}/мес, медиана ${agentFmt(med)}/мес. Уточните район или площадь — посчитаю точнее.`,
      objects: [] })
  }

  const q = agentQuery(message)
  let found = agentFilter(objects, q)
  let reply = `Нашёл ${found.length} объектов по запросу. Лучшие варианты:`
  if (!found.length && q.metro) {
    const relaxed = { ...q }
    delete relaxed.metro
    found = agentFilter(objects, relaxed).slice(0, 3)
    reply = 'Не нашёл объектов с подтверждённой близостью к метро. Вот варианты по остальным условиям — расстояние до станции уточнит менеджер.'
  }
  if (found.length) {
    return res.json({ intent: 'search', reply,
      objects: found.slice(0, 5).map(agentCard) })
  }
  const fallback = q.type ? agentFilter(objects, { type: q.type }) : objects
  const cheap = fallback.filter(o => Number(o.price) > 0)
    .sort((a, b) => a.price - b.price).slice(0, 3)
  res.json({ intent: 'search',
    reply: 'Точного совпадения нет, но вот доступные варианты по типу объекта. Попробуйте изменить площадь или район.',
    objects: cheap.map(agentCard) })
}))

// --- AI-ассистент менеджеров (FindII) --------------------------------------
// POST /api/ai/ask {question, context} → мост в Python ai_assistant.
app.post('/api/ai/ask', asyncRoute(async (req, res) => {
  const { question, context } = req.body || {}
  if (!question || typeof question !== 'string') {
    return res.status(400).json({ error: 'Поле question обязательно.' })
  }
  const payload = JSON.stringify({
    question,
    user_id: context?.user_id || context?.lead_id || 'crm',
    manager: context?.manager || '',
  })
  const child = spawn('/opt/findii/venv/bin/python', ['/opt/findii/scripts/ai_ask_bridge.py'])
  let out = '', err = ''
  child.stdin.write(payload)
  child.stdin.end()
  child.stdout.on('data', d => { out += d })
  child.stderr.on('data', d => { err += d })
  child.on('close', code => {
    if (code !== 0 || !out.trim()) {
      console.error('[ai/ask] bridge failed:', err.slice(-500))
      return res.status(502).json({ error: 'AI-ассистент временно недоступен.' })
    }
    try { res.json(JSON.parse(out)) }
    catch { res.status(502).json({ error: 'Некорректный ответ AI.' }) }
  })
  child.on('error', e => res.status(502).json({ error: String(e) }))
}))

// --- CRM: дашборд, отчёты, follow-up ----------------------------------------

const CLIENT_LEAD_COLUMNS = 'id, name, phone, source, manager, status, created_at'

app.get('/api/crm/clients', asyncRoute(async (_req, res) => {
  const { rows } = await pool.query(`SELECT ${CLIENT_LEAD_COLUMNS} FROM leads ORDER BY created_at DESC LIMIT 5000`)
  res.json(aggregateClients(rows))
}))

app.post('/api/crm/clients', asyncRoute(async (req, res) => {
  const body = req.body || {}
  const name = String(body.name || '').trim()
  const phone = normalizeClientPhone(body.phone)
  const source = String(body.source || 'manual').trim()
  if (name.length < 2 || !phone || source.length > 50) return res.status(400).json({ error: 'Проверьте имя, телефон и источник клиента.' })
  const existing = await pool.query(`SELECT ${CLIENT_LEAD_COLUMNS} FROM leads ORDER BY created_at DESC`)
  if (aggregateClients(existing.rows).some(client => client.id === phone)) return res.status(409).json({ error: 'Клиент с таким телефоном уже существует.' })
  const manager = body.manager === undefined ? null : String(body.manager || '').trim() || null
  const { rows } = await pool.query(
    `INSERT INTO leads (id, name, phone, message, status, source, manager)
     VALUES ('client-' || gen_random_uuid(), $1, $2, 'Карточка клиента создана в CRM', 'Новая', $3, $4)
     RETURNING ${CLIENT_LEAD_COLUMNS}`,
    [name, body.phone, source, manager])
  const enriched = await enrichNewLead(pool, { ...rows[0], propertyId: null, source, message: 'Карточка клиента создана в CRM' })
  res.status(201).json(aggregateClients([{ ...rows[0], manager: enriched.manager, created_at: rows[0].created_at }])[0])
}))

app.patch('/api/crm/clients/:id', asyncRoute(async (req, res) => {
  const currentPhone = normalizeClientPhone(req.params.id)
  const phone = normalizeClientPhone((req.body || {}).phone)
  const name = String((req.body || {}).name || '').trim()
  if (!currentPhone || !phone || name.length < 2) return res.status(400).json({ error: 'Проверьте имя и телефон клиента.' })
  const existing = await pool.query(`SELECT ${CLIENT_LEAD_COLUMNS} FROM leads ORDER BY created_at DESC`)
  const rows = existing.rows.filter(row => normalizeClientPhone(row.phone) === currentPhone)
  if (!rows.length) return res.status(404).json({ error: 'Клиент не найден.' })
  if (phone !== currentPhone && aggregateClients(existing.rows).some(client => client.id === phone)) {
    return res.status(409).json({ error: 'Другой клиент уже использует этот телефон.' })
  }
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    for (const row of rows) {
      const manager = (req.body || {}).manager === undefined ? row.manager : String(req.body.manager || '').trim() || null
      await client.query('UPDATE leads SET name=$1, phone=$2, manager=$3, updated_at=now() WHERE id=$4', [name, req.body.phone, manager, row.id])
      await client.query('INSERT INTO lead_events (lead_id, event, details) VALUES ($1, $2, $3)', [row.id, 'client_updated', JSON.stringify({ fields: ['name', 'phone', 'manager'] })])
    }
    await client.query('COMMIT')
    res.json(aggregateClients([{ ...rows[0], name, phone: req.body.phone, manager: (req.body || {}).manager === undefined ? rows[0].manager : req.body.manager }])[0])
  } catch (error) {
    await client.query('ROLLBACK')
    throw error
  } finally { client.release() }
}))

app.post('/api/crm/properties/bulk', requireCrmRole('admin', 'head', 'broker'), asyncRoute(async (req, res) => {
  const body = req.body || {}
  const ids = Array.isArray(body.ids) ? [...new Set(body.ids.map(String))] : []
  const status = body.action === 'archive' ? 'Снято' : body.status
  if (!ids.length || ids.length > 100 || !OBJECT_STATUSES_CRM.includes(status)) return res.status(400).json({ error: 'Проверьте объекты и статус операции.' })
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    const found = await client.query('SELECT id FROM properties WHERE id=ANY($1) FOR UPDATE', [ids])
    if (found.rowCount !== ids.length) {
      await client.query('ROLLBACK')
      return res.status(404).json({ error: 'Часть объектов не найдена.' })
    }
    const updated = await client.query(`UPDATE properties SET status=$1::property_status WHERE id=ANY($2) RETURNING ${PROPERTY_COLUMNS}`, [status, ids])
    for (const id of ids) await client.query('INSERT INTO status_history (property_id,status,changed_by) VALUES ($1,$2,$3)', [id, status, req.crmUser?.name || 'CRM'])
    await client.query('COMMIT')
    res.json({ count: updated.rowCount, updated: updated.rows.map(propertyDbToApi) })
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {})
    throw error
  } finally { client.release() }
}))

app.get('/api/crm/properties', asyncRoute(async (_req, res) => {
  const { rows } = await pool.query(`SELECT ${PROPERTY_COLUMNS} FROM properties ORDER BY updated_at DESC, created_at DESC`)
  res.json(rows.map(propertyDbToApi))
}))

registerCrmRoutes(app, { pool, asyncRoute, expressStatic: express.static })
registerMailRoutes(app, { pool })
registerObjectsCatalog(app, { pool })
registerOpsRoutes(app, { pool })
startFollowUpWorker(pool, (text) => {
  if (!TG_TOKEN || !TG_CHAT) return Promise.resolve(false)
  return fetch(`https://api.telegram.org/bot${TG_TOKEN}/sendMessage`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ chat_id: TG_CHAT, text }),
  }).then(r => r.ok).catch(() => false)
})

// --- Отметки брокера из Telegram (Э2-07) -----------------------------------

const BROKER_MARK_SECRET = process.env.BROKER_MARK_SECRET || 'xUE0XJHKnsmzX4xcBH2syYkxzFtIGpC'

app.get('/api/objects/:id/mark', asyncRoute(async (req, res) => {
  if (req.query.secret !== BROKER_MARK_SECRET) {
    return res.status(403).send('<h3>Нет доступа</h3>')
  }
  const mark = String(req.query.mark || '')
  if (!['interesting', 'hidden'].includes(mark)) {
    return res.status(400).send('<h3>Некорректная отметка</h3>')
  }
  const { rowCount } = await pool.query(
    `UPDATE properties
     SET attributes = attributes || jsonb_build_object('broker_mark', $1::text, 'broker_marked_at', now()::text),
         updated_at = now()
     WHERE id = $2`,
    [mark, req.params.id]
  )
  res.setHeader('Content-Type', 'text/html; charset=utf-8')
  if (!rowCount) return res.status(404).send('<h3>Объект не найден</h3>')
  const label = mark === 'interesting' ? '✅ Отмечено как интересное' : '🚫 Объект скрыт из подборок'
  res.send(`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><body style="font-family:sans-serif;text-align:center;padding:40px"><h3>${label}</h3><p>Объект ${req.params.id}</p><p><a href="/catalog/${req.params.id}">Открыть карточку</a></p></body>`)
}))

// --- Отписка от нуртур-рассылки (Э3-08) ------------------------------------

app.get('/api/nurture/unsub', asyncRoute(async (req, res) => {
  const token = String(req.query.token || '')
  res.setHeader('Content-Type', 'text/html; charset=utf-8')
  if (!/^[a-f0-9-]{36}$/.test(token)) {
    return res.status(400).send('<h3>Некорректная ссылка отписки</h3>')
  }
  const { rowCount } = await pool.query(
    'UPDATE saved_searches SET unsubscribed_at = now() WHERE unsub_token = $1 AND unsubscribed_at IS NULL',
    [token]
  )
  if (!rowCount) {
    return res.send('<!doctype html><meta charset="utf-8"><body style="font-family:sans-serif;text-align:center;padding:40px"><h3>Подписка уже отключена или ссылка устарела</h3></body>')
  }
  res.send('<!doctype html><meta charset="utf-8"><body style="font-family:sans-serif;text-align:center;padding:40px"><h3>✅ Вы отписаны от рассылки</h3><p>Новые дайджесты приходить не будут.</p></body>')
}))

// --- КП и протокол сделок (Э4-02/Э4-03) -------------------------------------

const dealHtml = (title, body) =>
  `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><body style="font-family:sans-serif;max-width:640px;margin:40px auto;padding:0 16px"><h3>${title}</h3>${body}</body>`

app.get('/api/kp/approve', asyncRoute(async (req, res) => {
  const token = String(req.query.token || '')
  res.setHeader('Content-Type', 'text/html; charset=utf-8')
  if (!/^[a-f0-9-]{36}$/.test(token)) return res.status(400).send(dealHtml('Ошибка', 'Некорректная ссылка'))
  const { rows } = await pool.query(
    'UPDATE deals SET kp_approved = true, updated_at = now() WHERE kp_token = $1 RETURNING id',
    [token]
  )
  if (!rows.length) return res.status(404).send(dealHtml('Не найдено', 'КП не найдено или ссылка устарела'))
  res.send(dealHtml('✅ КП одобрено', `<p>Сделка ${rows[0].id}</p><p>Коммерческое предложение можно направлять клиенту.</p>`))
}))

app.get('/api/protocol/sign', asyncRoute(async (req, res) => {
  const token = String(req.query.token || '')
  const side = String(req.query.side || '')
  res.setHeader('Content-Type', 'text/html; charset=utf-8')
  if (!/^[a-f0-9-]{36}$/.test(token) || !['owner', 'tenant'].includes(side)) {
    return res.status(400).send(dealHtml('Ошибка', 'Некорректная ссылка подписания'))
  }
  const col = side === 'owner' ? 'protocol_signed_owner_at' : 'protocol_signed_tenant_at'
  const { rows } = await pool.query(
    `UPDATE deals SET ${col} = COALESCE(${col}, now()), updated_at = now()
     WHERE protocol_token = $1 RETURNING id, protocol,
            protocol_signed_owner_at, protocol_signed_tenant_at`,
    [token]
  )
  if (!rows.length) return res.status(404).send(dealHtml('Не найдено', 'Протокол не найден'))
  const d = rows[0]
  const p = d.protocol || {}
  const both = d.protocol_signed_owner_at && d.protocol_signed_tenant_at
  res.send(dealHtml(
    both ? '🤝 Протокол подписан обеими сторонами' : `✅ Подпись ${side === 'owner' ? 'собственника' : 'арендатора'} зафиксирована`,
    `<p>Сделка: ${d.id}</p>
     <p>Ставка: ${p.rate ?? '—'} ₽/мес · Срок: ${p.term_months ?? '—'} мес · Депозит: ${p.deposit ?? '—'} ₽</p>
     <p>Собственник: ${d.protocol_signed_owner_at ? 'подписал ' + new Date(d.protocol_signed_owner_at).toLocaleString('ru-RU') : 'ожидается'}</p>
     <p>Арендатор: ${d.protocol_signed_tenant_at ? 'подписал ' + new Date(d.protocol_signed_tenant_at).toLocaleString('ru-RU') : 'ожидается'}</p>`
  ))
}))

// --- AI-виджет, подписки, автопостинг (Э5) -----------------------------------

function sendEmail(to, subject, body) {
  return new Promise((resolve) => {
    execFile('python3', ['/opt/crb/app/backend/send_email.py', to, subject, body],
      { timeout: 30000 }, (err) => resolve(!err))
  })
}


// RAG-чат: 20 ближайших объектов в контекст, ответ только по базе
app.post('/api/ask', asyncRoute(async (req, res) => {
  const question = String(req.body?.question || '').slice(0, 500)
  if (!question) return res.status(400).json({ error: 'Пустой вопрос.' })
  const q = question.toLowerCase().replace(/ё/g, 'е')
  const districtStems = [
    ['красногорск', 'красногорск'], ['нахабин', 'нахабино'], ['дедовск', 'дедовск'],
    ['митин', 'митино'], ['тушин', 'тушино'], ['зеленоград', 'зеленоград'],
    ['солнечногорск', 'солнечногорск'], ['брехов', 'брёхово'], ['юрлов', 'юрлово'],
    ['истр', 'истра'], ['химк', 'химки'], ['светлые горы', 'светлые горы'],
  ]
  const hit = districtStems.find(([stem]) => q.includes(stem))
  const district = hit ? hit[1] : null
  const areaM = q.match(/(\d[\d\s]{1,6})\s*(?:м2|м²|кв)/)
  const area = areaM ? Number(areaM[1].replace(/\s/g, '')) : null
  const params = []
  let where = `COALESCE(is_duplicate,false)=false AND status='Рекламируется' AND area > 0`
  if (district) { params.push(`%${district}%`); where += ` AND lower(location) LIKE $${params.length}` }
  if (area) { params.push(area * 0.5, area * 1.7); where += ` AND area BETWEEN $${params.length - 1} AND $${params.length}` }
  const { rows } = await pool.query(
    `SELECT id, title, type, area, price, location, metro_station FROM properties
     WHERE ${where} ORDER BY object_score DESC NULLS LAST LIMIT 20`, params)
  if (!rows.length) {
    return res.json({ answer: 'В базе нет объектов под этот запрос — передам вопрос брокеру, он подберёт варианты лично. Оставьте телефон в форме заявки.', found: 0 })
  }
  const context = rows.map((r, i) =>
    `${i + 1}. ${r.title}, ${r.type}, ${Math.round(r.area)} м², ${Math.round(r.price).toLocaleString('ru-RU')} ₽, ${r.location}${r.metro_station ? ', м. ' + r.metro_station : ''} [id:${r.id}]`
  ).join('\n')
  const gptKey = process.env.YANDEX_GPT_API_KEY
  const gptFolder = process.env.YANDEX_GPT_FOLDER
  let answer
  if (gptKey && gptFolder) {
    try {
      const gptResp = await fetch('https://llm.api.cloud.yandex.net/foundationModels/v1/completion', {
        method: 'POST',
        headers: { Authorization: `Api-Key ${gptKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          modelUri: `gpt://${gptFolder}/yandexgpt-lite`,
          completionOptions: { maxTokens: 400, temperature: 0.2 },
          messages: [
            { role: 'system', text: 'Ты — ассистент агентства складской недвижимости ЦРБ. В сообщении пользователя после слов «Объекты в базе:» дан список реальных объектов. Перечисли до 5 наиболее подходящих под вопрос. Формат каждой строки: "• Название, площадь м², цена ₽, адрес — https://vip-makler.online/catalog/ID". ЗАПРЕЩЕНО отвечать «нет в базе», если список не пуст — выбирай ближайшие по смыслу. Ничего не выдумывай: используй только данные из списка. Ответ короткий, деловой, по-русски.' },
            { role: 'user', text: `Вопрос: ${question}\n\nОбъекты в базе:\n${context}` },
          ],
        }),
      })
      const gptData = await gptResp.json()
      answer = gptData?.result?.alternatives?.[0]?.message?.text || null
    } catch { answer = null }
  }
  if (!answer) {
    answer = 'Подходящие объекты из базы:\n' + rows.slice(0, 3).map((r) =>
      `• ${r.title}, ${Math.round(r.area)} м² — https://vip-makler.online/catalog/${r.id}`).join('\n')
  }
  res.json({ answer, found: rows.length, ids: rows.slice(0, 5).map((r) => r.id) })
}))

// Подписка с двойным подтверждением email (152-ФЗ)
app.post('/api/subscribe', asyncRoute(async (req, res) => {
  const email = String(req.body?.email || '').trim().toLowerCase()
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return res.status(400).json({ error: 'Некорректный email.' })
  }
  const filters = req.body?.filters && typeof req.body.filters === 'object' ? req.body.filters : {}
  const { rows } = await pool.query(
    `INSERT INTO email_subscriptions (email, filters)
     VALUES ($1, $2)
     ON CONFLICT (email) DO UPDATE SET filters = EXCLUDED.filters
     RETURNING confirm_token, confirmed_at`,
    [email, JSON.stringify(filters)]
  )
  if (rows[0].confirmed_at) {
    return res.json({ ok: true, already: true, message: 'Подписка уже подтверждена.' })
  }
  const link = `https://vip-makler.online/api/subscribe/confirm?token=${rows[0].confirm_token}`
  const sent = await sendEmail(email, 'Подтверждение подписки — ЦРБ',
    `Здравствуйте!\n\nПодтвердите подписку на новые объекты складской недвижимости:\n${link}\n\nЕсли вы не подписывались — просто проигнорируйте письмо.`)
  res.json({ ok: true, confirmSent: sent, message: sent ? 'Письмо с подтверждением отправлено.' : 'Подписка создана; письмо временно недоступно — подтвердим вручную.' })
}))

app.get('/api/subscribe/confirm', asyncRoute(async (req, res) => {
  const token = String(req.query.token || '')
  res.setHeader('Content-Type', 'text/html; charset=utf-8')
  const page = (t, b) => `<!doctype html><meta charset="utf-8"><body style="font-family:sans-serif;text-align:center;padding:40px"><h3>${t}</h3><p>${b}</p></body>`
  if (!/^[a-f0-9-]{36}$/.test(token)) return res.status(400).send(page('Ошибка', 'Некорректная ссылка'))
  const { rowCount } = await pool.query(
    'UPDATE email_subscriptions SET confirmed_at = COALESCE(confirmed_at, now()) WHERE confirm_token = $1', [token])
  if (!rowCount) return res.status(404).send(page('Не найдено', 'Ссылка устарела'))
  res.send(page('✅ Подписка подтверждена', 'Дайджест новых объектов будет приходить на вашу почту.'))
}))

app.get('/api/subscribe/unsub', asyncRoute(async (req, res) => {
  const token = String(req.query.token || '')
  res.setHeader('Content-Type', 'text/html; charset=utf-8')
  const page = (t) => `<!doctype html><meta charset="utf-8"><body style="font-family:sans-serif;text-align:center;padding:40px"><h3>${t}</h3></body>`
  const { rowCount } = await pool.query(
    'UPDATE email_subscriptions SET unsubscribed_at = now() WHERE unsub_token = $1 AND unsubscribed_at IS NULL', [token])
  res.send(page(rowCount ? '✅ Вы отписаны' : 'Подписка уже отключена'))
}))

// Одобрение публикации (Э5-01)
app.get('/api/posting/approve', asyncRoute(async (req, res) => {
  const token = String(req.query.token || '')
  res.setHeader('Content-Type', 'text/html; charset=utf-8')
  const page = (t, b = '') => `<!doctype html><meta charset="utf-8"><body style="font-family:sans-serif;text-align:center;padding:40px"><h3>${t}</h3><p>${b}</p></body>`
  if (!/^[a-f0-9-]{36}$/.test(token)) return res.status(400).send(page('Ошибка'))
  const { rows } = await pool.query(
    `UPDATE posting_queue SET status = 'approved', approved_at = now()
     WHERE approve_token = $1 AND status = 'pending' RETURNING property_id`, [token])
  if (!rows.length) return res.status(404).send(page('Не найдено или уже обработано'))
  res.send(page('✅ Объявление одобрено к публикации', `Объект ${rows[0].property_id}`))
}))

// --- Медиаархив: одобрение фото (Э6-02) -------------------------------------

app.get('/api/media/approve', asyncRoute(async (req, res) => {
  const objectId = String(req.query.object || '')
  const date = String(req.query.date || '')
  res.setHeader('Content-Type', 'text/html; charset=utf-8')
  const page = (t, b = '') => `<!doctype html><meta charset="utf-8"><body style="font-family:sans-serif;text-align:center;padding:40px"><h3>${t}</h3><p>${b}</p></body>`
  if (!objectId || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    return res.status(400).send(page('Ошибка', 'Некорректные параметры'))
  }
  const { rows } = await pool.query(
    `UPDATE media_files SET caption_approved = true
     WHERE object_id = $1 AND file_path LIKE $2 AND type = 'web'
     RETURNING file_path, caption`,
    [objectId, `/media/objects/${objectId}/${date}/%`]
  )
  if (!rows.length) return res.status(404).send(page('Фото не найдены', 'Проверьте объект и дату'))
  // публикация: добавить web-фото в карточку объекта
  const paths = rows.map((r) => r.file_path)
  await pool.query(
    `UPDATE properties SET
       images = images || $1::jsonb,
       image = CASE WHEN image = '' THEN $2 ELSE image END,
       updated_at = now()
     WHERE id = $3`,
    [JSON.stringify(paths), paths[0], objectId]
  )
  res.send(page('✅ Фото одобрены и опубликованы',
    `${rows.length} фото добавлены в карточку объекта ${objectId}. Подписи зафиксированы.`))
}))

// --- Отзывы и кейсы (Э7) ----------------------------------------------------

const htmlPage = (t, b = '') =>
  `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><body style="font-family:sans-serif;max-width:560px;margin:40px auto;padding:0 16px"><h3>${t}</h3><p>${b}</p></body>`

// Публичная форма отзыва (ссылка из запроса отзыва)
app.get('/api/reviews/form', asyncRoute(async (req, res) => {
  const dealId = String(req.query.deal || '')
  res.setHeader('Content-Type', 'text/html; charset=utf-8')
  if (!/^[a-f0-9-]{36}$/.test(dealId)) return res.status(400).send(htmlPage('Ошибка', 'Некорректная ссылка'))
  res.send(`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<body style="font-family:sans-serif;max-width:480px;margin:40px auto;padding:0 16px">
<h3>Ваш отзыв о сделке</h3>
<form method="POST" action="/api/reviews">
  <input type="hidden" name="deal_id" value="${dealId}">
  <p><input name="client_name" placeholder="Ваше имя" required style="width:100%;padding:8px"></p>
  <p>Оценка:
    <select name="rating" style="padding:8px">${[5,4,3,2,1].map(n => `<option value="${n}">${'★'.repeat(n)}</option>`).join('')}</select></p>
  <p><textarea name="text" placeholder="Расскажите, как прошла сделка" required rows="5" style="width:100%;padding:8px"></textarea></p>
  <p><label><input type="checkbox" name="consent" value="1" required> Согласен на публикацию отзыва на сайте (можно отозвать)</label></p>
  <button style="padding:10px 24px;background:#e8722a;color:#fff;border:0;border-radius:8px;font-weight:bold">Отправить</button>
</form></body>`)
}))

app.post('/api/reviews', express.urlencoded({ extended: false }), asyncRoute(async (req, res) => {
  const dealId = String(req.body.deal_id || '')
  const name = String(req.body.client_name || '').slice(0, 100).trim()
  const rating = Number(req.body.rating)
  const text = String(req.body.text || '').slice(0, 2000).trim()
  const consent = req.body.consent === '1' ? 'given' : 'none'
  res.setHeader('Content-Type', 'text/html; charset=utf-8')
  if (!/^[a-f0-9-]{36}$/.test(dealId) || !name || !text || !(rating >= 1 && rating <= 5)) {
    return res.status(400).send(htmlPage('Ошибка', 'Проверьте заполнение полей'))
  }
  const { rows } = await pool.query(
    `INSERT INTO reviews (deal_id, client_name, rating, text, consent_status)
     VALUES ($1, $2, $3, $4, $5) RETURNING id`,
    [dealId, name, rating, text, consent])
  const isJson = (req.headers.accept || '').includes('application/json')
  if (isJson) return res.json({ ok: true, id: rows[0].id })
  res.send(htmlPage('Спасибо за отзыв!', 'Мы ценим ваше мнение.'))
}))

// Модерация: одобрить публикацию (по ссылке из Telegram)
app.get('/api/reviews/approve', asyncRoute(async (req, res) => {
  const id = Number(req.query.id)
  res.setHeader('Content-Type', 'text/html; charset=utf-8')
  const { rowCount } = await pool.query(
    'UPDATE reviews SET published = true WHERE id = $1 AND consent_status = $2', [id, 'given'])
  res.send(htmlPage(rowCount ? '✅ Отзыв опубликован' : 'Нельзя опубликовать',
    rowCount ? '' : 'Нет согласия клиента на публикацию или отзыв не найден.'))
}))

// Ответ брокера на отзыв (по ссылке из алерта): /api/reviews/reply?id=&text=...
app.get('/api/reviews/reply', asyncRoute(async (req, res) => {
  const id = Number(req.query.id)
  const text = String(req.query.text || '').slice(0, 1000).trim()
  res.setHeader('Content-Type', 'text/html; charset=utf-8')
  if (!id || !text) return res.status(400).send(htmlPage('Ошибка', 'Нужны id и text'))
  const { rowCount } = await pool.query(
    'UPDATE reviews SET reply_text = $1, replied_at = now() WHERE id = $2', [text, id])
  res.send(htmlPage(rowCount ? '✅ Ответ сохранён' : 'Отзыв не найден'))
}))

// Публичные списки
app.get('/api/reviews', asyncRoute(async (req, res) => {
  const limit = Math.min(50, Math.max(1, Number(req.query.limit) || 50))
  const { rows } = await pool.query(
    `SELECT id, client_name, author_company, rating, text, reply_text, photo_url, case_id, is_sample, review_date::text, created_at
     FROM reviews WHERE published = true ORDER BY created_at DESC, id DESC LIMIT $1`, [limit])
  res.json(rows)
}))

app.get('/api/cases', asyncRoute(async (_req, res) => {
  const { rows } = await pool.query(
    `SELECT id, title, client_task, solution, result_numbers, photos, created_at
     FROM cases WHERE published = true AND verified = true ORDER BY created_at DESC LIMIT 50`)
  res.json(rows)
}))

// Верификация кейса брокером (по ссылке из Telegram)
app.get('/api/cases/approve', asyncRoute(async (req, res) => {
  const token = String(req.query.token || '')
  res.setHeader('Content-Type', 'text/html; charset=utf-8')
  if (!/^[a-f0-9-]{36}$/.test(token)) return res.status(400).send(htmlPage('Ошибка'))
  const { rowCount } = await pool.query(
    'UPDATE cases SET verified = true, published = true WHERE approve_token = $1', [token])
  res.send(htmlPage(rowCount ? '✅ Кейс верифицирован и опубликован' : 'Кейс не найден'))
}))

// Индекс агломерации (Э8-02): архив медиан по неделям
app.get('/api/market-index', asyncRoute(async (_req, res) => {
  const { rows } = await pool.query(
    `SELECT week, district, median_ppm2, objects_count
     FROM market_index ORDER BY week DESC, median_ppm2 DESC NULLS LAST LIMIT 200`)
  res.json(rows)
}))

// Панель руководителя (Э8-05): 10 направлений одним запросом
app.get('/api/dashboard', requireCrmAuth, asyncRoute(async (_req, res) => {
  const q = (text) => pool.query(text).then((r) => r.rows).catch(() => [])
  const [
    objects, owners, tenants, selection, deals, commissions,
    ads, pr, photos, agentErrors,
  ] = await Promise.all([
    q(`SELECT COUNT(*) FILTER (WHERE created_at > now() - interval '1 day') AS new_24h,
              COUNT(*) FILTER (WHERE status='Рекламируется') AS published,
              COUNT(*) FILTER (WHERE attributes->>'owner_type'='собственник'
                AND COALESCE((attributes->>'owner_confidence')::numeric,0)>=0.9) AS verified,
              COUNT(*) FILTER (WHERE COALESCE(is_duplicate,false)=false) AS total
       FROM properties`),
    q(`SELECT COUNT(*) AS total,
              COUNT(*) FILTER (WHERE stage='Новый') AS fresh,
              COUNT(*) FILTER (WHERE stage='Эксклюзив') AS exclusive,
              COUNT(*) FILTER (WHERE stage='Опубликован') AS published
       FROM owner_funnel`),
    q(`SELECT COUNT(*) AS total,
              COUNT(*) FILTER (WHERE ai_score >= 80) AS hot,
              COUNT(*) FILTER (WHERE ai_score BETWEEN 50 AND 79) AS warm,
              COUNT(*) FILTER (WHERE created_at > now() - interval '7 days') AS week
       FROM leads`),
    q(`SELECT COUNT(*) FILTER (WHERE ai_score >= 80 AND hot_notified) AS escalated,
              COUNT(*) FILTER (WHERE ai_score >= 80 AND NOT hot_notified) AS waiting,
              COUNT(*) FILTER (WHERE created_at > now() - interval '1 day') AS new_24h
       FROM leads`),
    q(`SELECT COUNT(*) FILTER (WHERE status='active') AS active,
              COUNT(*) FILTER (WHERE funnel_stage='Закрыта') AS closed,
              COUNT(*) FILTER (WHERE funnel_stage NOT IN ('Закрыта') AND status='active'
                AND stage_entered_at < now() - interval '14 days') AS stalled
       FROM deals`),
    q(`SELECT COALESCE(SUM(commission_plan) FILTER (WHERE commission_fact IS NULL), 0) AS plan,
              COALESCE(SUM(commission_fact) FILTER (WHERE commission_paid_at > date_trunc('month', now())), 0) AS fact_month
       FROM deals`),
    q(`SELECT COUNT(*) FILTER (WHERE status='pending') AS pending,
              COUNT(*) FILTER (WHERE status='approved') AS approved,
              COUNT(*) FILTER (WHERE status='published') AS published
       FROM posting_queue`),
    q(`SELECT (SELECT COUNT(*) FROM reviews WHERE published) AS reviews_published,
              (SELECT COUNT(*) FROM reviews WHERE NOT published AND rating <= 3) AS reviews_negative,
              (SELECT COUNT(*) FROM cases WHERE published) AS cases_published,
              (SELECT COUNT(*) FROM reputation_log WHERE found_at > now() - interval '7 days') AS mentions_week`),
    q(`SELECT COUNT(*) AS total,
              COUNT(*) FILTER (WHERE rights_status='own') AS own,
              COUNT(*) FILTER (WHERE type='web' AND NOT caption_approved
                AND uploaded_at > now() - interval '7 days') AS awaiting_captions
       FROM media_files`),
    q(`SELECT COUNT(*) FILTER (WHERE status='pending' AND attempts >= 3) AS escalation_stuck,
              (SELECT COUNT(*) FROM geocode_cache WHERE attempts >= 3 AND lat IS NULL) AS geocode_failed,
              (SELECT COUNT(*) FROM deal_tasks WHERE NOT done AND due_at < now()) AS tasks_overdue
       FROM escalation_queue`),
  ])
  res.json({
    updated_at: new Date().toISOString(),
    objects: objects[0] || {}, owners: owners[0] || {}, tenants: tenants[0] || {},
    selection: selection[0] || {}, deals: deals[0] || {}, commissions: commissions[0] || {},
    ads: ads[0] || {}, pr: pr[0] || {}, photos: photos[0] || {}, agent_errors: agentErrors[0] || {},
  })
}))

// Контакты CRM (админка): поиск, фильтры, пагинация
app.get('/api/contacts', requireCrmAuth, asyncRoute(async (req, res) => {
  const q = String(req.query.q || '').trim()
  const district = String(req.query.district || '').trim()
  const ptype = String(req.query.type || '').trim()
  const source = String(req.query.source || '').trim()
  const legacyStatus = String(req.query.legacy_status || '').trim()
  const page = Math.max(1, Number(req.query.page) || 1)
  const limit = 50
  const params = []
  let where = 'WHERE 1=1'
  if (q) { params.push(`%${q.toLowerCase()}%`); where += ` AND lower(COALESCE(name,'') || ' ' || COALESCE(notes,'') || ' ' || COALESCE(phone_norm,'')) LIKE $${params.length}` }
  if (district) { params.push(district); where += ` AND district = $${params.length}` }
  if (ptype) { params.push(ptype); where += ` AND property_type = $${params.length}` }
  if (source) { params.push(source); where += ` AND source = $${params.length}` }
  if (legacyStatus) { params.push(legacyStatus); where += ` AND legacy_status = $${params.length}` }
  const total = await pool.query(`SELECT COUNT(*) FROM contacts ${where}`, params)
  params.push(limit, (page - 1) * limit)
  const { rows } = await pool.query(
    `SELECT id, name, phone_norm, email, class, contact_type, property_type,
            property_area, district, source, notes, consent_status, created_at, legacy_id, legacy_status
     FROM contacts ${where} ORDER BY id DESC LIMIT $${params.length - 1} OFFSET $${params.length}`,
    params)
  const districts = await pool.query(
    `SELECT district, COUNT(*) c FROM contacts WHERE district IS NOT NULL GROUP BY 1 ORDER BY c DESC LIMIT 30`)
  const types = await pool.query(
    `SELECT property_type, COUNT(*) c FROM contacts WHERE property_type IS NOT NULL GROUP BY 1 ORDER BY c DESC`)
  res.json({
    total: Number(total.rows[0].count), page, limit, items: rows,
    districts: districts.rows, types: types.rows,
  })
}))


// --- Яндекс.Недвижимость: отбор объектов в фид и перенесённые объекты -----------
const OBJECTS_JSON_PATH = '/var/www/vip-makler.online/data/objects.json'

async function syncObjectsJsonFeed(ids, enabled) {
  let raw
  try { raw = JSON.parse(await readFile(OBJECTS_JSON_PATH, 'utf8')) } catch { return 0 }
  const set = new Set(ids.map(String))
  let changed = 0
  const next = raw.map(item => {
    if (set.has(String(item.id)) && Boolean(item.in_yandex_feed) !== enabled) {
      changed++
      return { ...item, in_yandex_feed: enabled }
    }
    return item
  })
  if (changed > 0) {
    await copyFile(OBJECTS_JSON_PATH, `${OBJECTS_JSON_PATH}.bak_feed_${Date.now()}`).catch(() => {})
    const st = await stat(OBJECTS_JSON_PATH)
    const tmp = `${OBJECTS_JSON_PATH}.feed-${process.pid}`
    await writeFile(tmp, JSON.stringify(next, null, 2), { mode: st.mode & 0o777 })
    await chown(tmp, st.uid, st.gid).catch(() => {})
    await rename(tmp, OBJECTS_JSON_PATH)
  }
  return changed
}

app.get('/api/objects/yandex-feed', requireCrmAuth, asyncRoute(async (_req, res) => {
  const { rows } = await pool.query(`
    SELECT id, title, area, price, location, image, in_yandex_feed, updated_at
    FROM properties WHERE in_yandex_feed = true ORDER BY updated_at DESC NULLS LAST, created_at DESC`)
  res.json({ count: rows.length, items: rows, feedUrl: 'https://vip-makler.online/feeds/yandex.xml' })
}))

app.put('/api/objects/:id/yandex-feed', requireCrmAuth, asyncRoute(async (req, res) => {
  const id = String(req.params.id)
  const enabled = Boolean(req.body?.enabled)
  const { rowCount } = await pool.query('UPDATE properties SET in_yandex_feed=$1 WHERE id=$2', [enabled, id])
  const jsonChanged = await syncObjectsJsonFeed([id], enabled)
  if (!rowCount && !jsonChanged) return res.status(404).json({ error: 'Объект не найден.' })
  res.json({ ok: true, id, enabled })
}))

app.post('/api/objects/yandex-feed/bulk', requireCrmAuth, asyncRoute(async (req, res) => {
  const ids = Array.isArray(req.body?.ids) ? [...new Set(req.body.ids.map(String))].slice(0, 500) : []
  const enabled = Boolean(req.body?.enabled)
  if (!ids.length) return res.status(422).json({ error: 'Не выбраны объекты.' })
  const { rowCount } = await pool.query('UPDATE properties SET in_yandex_feed=$1 WHERE id = ANY($2::text[])', [enabled, ids])
  await syncObjectsJsonFeed(ids, enabled)
  res.json({ ok: true, updated: rowCount, enabled })
}))

app.post('/api/objects/yandex-feed/regenerate', requireCrmAuth, asyncRoute(async (_req, res) => {
  const out = await new Promise((resolve, reject) => {
    execFile('/usr/bin/python3', ['/opt/crb/app/backend/build_yandex_feed.py'],
      { env: process.env, timeout: 60000 }, (err, stdout, stderr) =>
        err ? reject(new Error(stderr || err.message)) : resolve(stdout))
  })
  res.json(JSON.parse(out.trim().split('\n').pop()))
}))

app.get('/api/migrated/objects', requireCrmAuth, asyncRoute(async (req, res) => {
  const KNOWN = ['Красногорск', 'Химки', 'Истра', 'Зеленоград', 'Дедовск', 'Солнечногорск', 'Митино', 'Нахабино', 'Балашиха', 'Мытищи', 'Одинцово', 'Долгопрудный', 'Лобня', 'Клин', 'Москва']
  const status = String(req.query.status || '').trim()
  const type = String(req.query.type || '').trim()
  const district = String(req.query.district || '').trim()
  const q = String(req.query.q || '').trim()
  const page = Math.max(1, Number(req.query.page) || 1)
  const limit = 50
  const params = []
  let where = "WHERE o.source = 'vip-makler.ru'"
  if (status) { params.push(status); where += ` AND o.legacy_status = $${params.length}` }
  if (district && KNOWN.includes(district)) {
    if (district === 'Москва') where += ` AND o.address ILIKE 'Москва,%'`
    else { params.push(`%${district}%`); where += ` AND o.address ILIKE $${params.length}` }
  }
  if (type === 'Склад') where += ` AND (o.type ILIKE '%warehouse%' OR o.type = 'Склад')`
  else if (type === 'Производство') where += ` AND o.type ILIKE '%industry%'`
  else if (type === 'Офис') where += ` AND o.type ILIKE '%office%'`
  else if (type === 'Торговое') where += ` AND o.type ILIKE '%shopping%'`
  else if (type === 'ПСН') where += ` AND o.type ILIKE '%freeAppointment%'`
  else if (type === 'Автосервис') where += ` AND (o.title ILIKE '%автосервис%' OR o.description ILIKE '%автосервис%')`
  else if (type === 'Пищевое производство') where += ` AND (o.title ILIKE '%пищев%' OR o.description ILIKE '%пищев%')`
  if (q) {
    params.push(`%${q.toLowerCase()}%`)
    where += ` AND (lower(o.title) LIKE $${params.length} OR lower(o.address) LIKE $${params.length} OR o.legacy_id::text LIKE $${params.length})`
  }
  const total = await pool.query(`SELECT COUNT(*) FROM objects o ${where}`, params)
  const counts = await pool.query("SELECT legacy_status, COUNT(*)::int AS c FROM objects WHERE source='vip-makler.ru' GROUP BY legacy_status")
  const allRows = await pool.query("SELECT address, type, title, description FROM objects WHERE source='vip-makler.ru'")
  const districtMap = new Map()
  for (const r of allRows.rows) {
    const d = KNOWN.find(k => String(r.address || '').toLowerCase().includes(k.toLowerCase()))
    if (d) districtMap.set(d, (districtMap.get(d) || 0) + 1)
  }
  params.push(limit, (page - 1) * limit)
  const { rows } = await pool.query(
    `SELECT o.id, o.legacy_id, o.legacy_status, o.legacy_url, o.title, o.description, o.address, o.area_m2, o.price_rub, o.price_type, o.type, o.photos, o.created_at,
            p.id AS property_id, COALESCE(p.in_yandex_feed, false) AS in_yandex_feed,
            COALESCE(NULLIF(p.metro_station, ''), o.metro_station) AS metro_station, o.metro_time_minutes
     FROM objects o LEFT JOIN properties p ON p.id = 'old-' || o.legacy_id
     ${where} ORDER BY o.legacy_id DESC LIMIT $${params.length - 1} OFFSET $${params.length}`, params)
  const typeLabel = (t, title = '') => {
    const s = String(t || '').toLowerCase()
    if (s.includes('industry')) return 'Производство'
    if (s.includes('office')) return 'Офис'
    if (s.includes('shopping')) return 'Торговое'
    if (s.includes('freeappointment')) return 'ПСН'
    if (/автосервис/i.test(title)) return 'Автосервис'
    return 'Склад'
  }
  res.json({
    total: Number(total.rows[0].count), page, limit,
    counts: counts.rows,
    districts: [...districtMap.entries()].map(([name, c]) => ({ name, c })).sort((a, b) => b.c - a.c),
    items: rows.map(r => ({
      ...r,
      type_label: typeLabel(r.type, r.title),
      district: KNOWN.find(k => String(r.address || '').toLowerCase().includes(k.toLowerCase())) || '—',
    })),
  })
}))

// --- Афиша мероприятий (sergey-isaykin.ru/afisha) -----------------------------

const AFISHA_CATS = ['ИИ и технологии', 'Недвижимость и склады', 'Пищевое производство', 'ЦОД и дата-центры']

app.get('/api/afisha', asyncRoute(async (_req, res) => {
  const { rows } = await pool.query(
    `SELECT id, title, event_date, place, category, url, description, photo,
            rating, review, takeaways, contacts
     FROM afisha_events WHERE published ORDER BY event_date`)
  const today = new Date().toISOString().slice(0, 10)
  res.json({
    upcoming: rows.filter((r) => r.event_date >= today),
    archive: rows.filter((r) => r.event_date < today).reverse(),
    categories: AFISHA_CATS,
  })
}))

app.get('/api/afisha/rss', asyncRoute(async (_req, res) => {
  const { rows } = await pool.query(
    `SELECT id, title, event_date, place, category, description
     FROM afisha_events WHERE published ORDER BY created_at DESC LIMIT 20`)
  const esc = (s) => String(s || '').replace(/[<>&]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;' }[c]))
  const items = rows.map((r) => `
  <item>
    <title>${esc(r.title)}</title>
    <link>https://sergey-isaykin.ru/afisha</link>
    <guid>afisha-${r.id}</guid>
    <pubDate>${new Date(r.created_at || Date.now()).toUTCString()}</pubDate>
    <category>${esc(r.category)}</category>
    <description>${esc(`${new Date(r.event_date).toLocaleDateString('ru-RU')} · ${r.place || ''} — ${r.description || ''}`)}</description>
  </item>`).join('')
  res.setHeader('Content-Type', 'application/rss+xml; charset=utf-8')
  res.send(`<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0"><channel>
  <title>Афиша — Знахарь поместных наделов</title>
  <link>https://sergey-isaykin.ru/afisha</link>
  <description>Выставки и форумы: ИИ, недвижимость, пищевое производство, ЦОД. Экспертные оценки Сергея Исайкина.</description>${items}
</channel></rss>`)
}))

// добавление/правка (CRM-админка)
app.post('/api/afisha', requireCrmAuth, asyncRoute(async (req, res) => {
  const b = req.body || {}
  if (!b.title || !b.event_date || !AFISHA_CATS.includes(b.category)) {
    return res.status(400).json({ error: 'Нужны название, дата и категория из списка.' })
  }
  // фото как base64 → файл
  let photoPath = b.photo_url || null
  if (b.photo_base64) {
    const m = String(b.photo_base64).match(/^data:image\/(jpeg|png|webp);base64,(.+)$/)
    if (!m) return res.status(400).json({ error: 'Фото: только jpg/png/webp.' })
    const buf = Buffer.from(m[2], 'base64')
    if (buf.length > 8 * 1024 * 1024) return res.status(400).json({ error: 'Фото больше 8 МБ.' })
    const name = `af-${Date.now()}.${m[1] === 'jpeg' ? 'jpg' : m[1]}`
    await writeFile(`/var/www/sergey-isaykin.ru/img/afisha/${name}`, buf)
    photoPath = `/img/afisha/${name}`
  }
  const { rows } = await pool.query(
    `INSERT INTO afisha_events (title, event_date, place, category, url, description, photo,
                                rating, review, takeaways, contacts)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING id`,
    [String(b.title).slice(0, 250), b.event_date, b.place || null, b.category,
     b.url || null, b.description || null, photoPath,
     b.rating ?? null, b.review || null, b.takeaways || null, b.contacts || null])
  // автопост в Telegram-канал (если настроен)
  let tgPosted = false
  const tgToken = process.env.AFISHA_TG_TOKEN
  const tgChannel = process.env.AFISHA_TG_CHANNEL
  if (tgToken && tgChannel) {
    try {
      const text = `🗓 ${b.title}\n📅 ${new Date(b.event_date).toLocaleDateString('ru-RU')} · ${b.place || ''}\n🏷 ${b.category}\n\n${b.description || ''}${b.url ? `\n\nРегистрация: ${b.url}` : ''}`
      const r = await fetch(`https://api.telegram.org/bot${tgToken}/sendMessage`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ chat_id: tgChannel, text, disable_web_page_preview: false }),
      })
      tgPosted = (await r.json()).ok === true
      if (tgPosted) await pool.query('UPDATE afisha_events SET tg_posted = true WHERE id = $1', [rows[0].id])
    } catch { /* очередь доберёт cron */ }
  }
  res.json({ ok: true, id: rows[0].id, photo: photoPath, tg_posted: tgPosted })
}))

app.patch('/api/afisha/:id', requireCrmAuth, asyncRoute(async (req, res) => {
  const b = req.body || {}
  const fields = ['title', 'event_date', 'place', 'category', 'url', 'description',
    'rating', 'review', 'takeaways', 'contacts', 'published']
  const sets = []
  const params = []
  for (const f of fields) {
    if (b[f] !== undefined) { params.push(b[f]); sets.push(`${f} = $${params.length}`) }
  }
  if (!sets.length) return res.status(400).json({ error: 'Нет полей для обновления.' })
  params.push(req.params.id)
  const { rowCount } = await pool.query(
    `UPDATE afisha_events SET ${sets.join(', ')} WHERE id = $${params.length}`, params)
  res.json({ ok: rowCount > 0 })
}))

// --- Контент-система (WF-14) ------------------------------------------------

// публичный блог: опубликованные посты
app.get('/api/blog-posts', asyncRoute(async (_req, res) => {
  const { rows } = await pool.query(
    `SELECT id, format, title, COALESCE(final_text, draft_text) AS text, property_id, publish_date
     FROM content_posts WHERE status = 'published' ORDER BY publish_date DESC LIMIT 30`)
  res.json(rows)
}))

app.get('/api/content', requireCrmAuth, asyncRoute(async (_req, res) => {
  const posts = await pool.query(
    `SELECT * FROM content_posts ORDER BY publish_date DESC, id DESC LIMIT 60`)
  const topics = await pool.query(
    `SELECT * FROM content_topics ORDER BY used_at NULLS FIRST, id LIMIT 100`)
  res.json({ posts: posts.rows, topics: topics.rows })
}))

app.post('/api/content/topic', requireCrmAuth, asyncRoute(async (req, res) => {
  const { title, format } = req.body || {}
  if (!title || !format) return res.status(400).json({ error: 'Нужны тема и формат.' })
  const { rows } = await pool.query(
    'INSERT INTO content_topics (title, format) VALUES ($1, $2) RETURNING id',
    [String(title).slice(0, 250), String(format)])
  res.json({ ok: true, id: rows[0].id })
}))

app.post('/api/content/generate', requireCrmAuth, asyncRoute(async (req, res) => {
  const { title, format } = req.body || {}
  if (!format) return res.status(400).json({ error: 'Нужен формат.' })
  const args = format === 'week'
    ? ['/opt/crb/content_gen.py', 'week']
    : ['/opt/crb/content_gen.py', 'gen', String(title || ''), String(format)]
  const out = await new Promise((resolve, reject) => {
    execFile('python3', args,
      { timeout: 90000 }, (err, stdout, stderr) =>
        err ? reject(new Error(stderr || err.message)) : resolve(stdout))
  })
  try { res.json(JSON.parse(out.trim().split('\n').pop())) }
  catch { res.status(500).json({ error: 'Генерация не удалась.' }) }
}))

app.patch('/api/content/:id', requireCrmAuth, asyncRoute(async (req, res) => {
  const b = req.body || {}
  const fields = ['title', 'final_text', 'status', 'publish_date',
    'blog_published', 'tg_posted', 'vk_done', 'dzen_done']
  const sets = []
  const params = []
  for (const f of fields) {
    if (b[f] !== undefined) { params.push(b[f]); sets.push(`${f} = $${params.length}`) }
  }
  if (!sets.length) return res.status(400).json({ error: 'Нет полей.' })
  params.push(req.params.id)
  const { rowCount } = await pool.query(
    `UPDATE content_posts SET ${sets.join(', ')}, updated_at = now() WHERE id = $${params.length}`, params)
  res.json({ ok: rowCount > 0 })
}))

// --- ЛК арендатора: регистрация/вход (З6) ------------------------------------

const SITE_SESSIONS_FILE = '/var/lib/crb/site-sessions.json'

const hashPassword = (pwd) => {
  const salt = authRandomBytes(16).toString('hex')
  return salt + ':' + scryptSync(pwd, salt, 32).toString('hex')
}
const checkPassword = (pwd, stored) => {
  const [salt, hash] = String(stored || '').split(':')
  if (!salt || !hash) return false
  const calc = scryptSync(pwd, salt, 32)
  const ref = Buffer.from(hash, 'hex')
  return calc.length === ref.length && authTSE(calc, ref)
}
const readSiteSessions = async () => {
  try { return JSON.parse(await readFile(SITE_SESSIONS_FILE, 'utf8')) } catch { return {} }
}
const writeSiteSessions = async (s) => writeFile(SITE_SESSIONS_FILE, JSON.stringify(s))
const siteUserBySession = async (req) => {
  const m = String(req.headers.cookie || '').match(/site_session=([a-f0-9]{64})/)
  if (!m) return null
  const sessions = await readSiteSessions()
  const s = sessions[createHash('sha256').update(m[1]).digest('hex')]
  if (!s || s.exp <= Date.now()) return null
  const { rows } = await pool.query('SELECT id, email, name, company, phone FROM site_users WHERE id = $1 AND confirmed', [s.uid])
  return rows[0] || null
}

app.post('/api/auth/register', asyncRoute(async (req, res) => {
  const email = String(req.body?.email || '').trim().toLowerCase()
  const password = String(req.body?.password || '')
  const name = String(req.body?.name || '').slice(0, 100)
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) || password.length < 8) {
    return res.status(400).json({ error: 'Email и пароль от 8 символов обязательны.' })
  }
  const { rows } = await pool.query(
    `INSERT INTO site_users (email, password_hash, name)
     VALUES ($1, $2, $3)
     ON CONFLICT (email) DO NOTHING
     RETURNING id, confirm_token`,
    [email, hashPassword(password), name])
  if (!rows.length) return res.status(409).json({ error: 'Такой email уже зарегистрирован.' })
  const link = `https://vip-makler.online/api/auth/confirm?token=${rows[0].confirm_token}`
  const sent = await sendEmail(email, 'Подтверждение регистрации — ЦРБ',
    `Здравствуйте${name ? ', ' + name : ''}!\n\nПодтвердите регистрацию в личном кабинете ЦРБ:\n${link}\n\nЕсли это не вы — проигнорируйте письмо.`)
  res.json({ ok: true, confirmSent: sent })
}))

app.get('/api/auth/confirm', asyncRoute(async (req, res) => {
  res.setHeader('Content-Type', 'text/html; charset=utf-8')
  const page = (t) => `<!doctype html><meta charset="utf-8"><body style="font-family:sans-serif;text-align:center;padding:40px"><h3>${t}</h3><p><a href="/lk">В личный кабинет</a></p></body>`
  const { rowCount } = await pool.query(
    'UPDATE site_users SET confirmed = true WHERE confirm_token = $1',
    [String(req.query.token || '')])
  res.send(page(rowCount ? '✅ Email подтверждён — войдите в ЛК' : 'Ссылка недействительна'))
}))

app.post('/api/auth/login', asyncRoute(async (req, res) => {
  const email = String(req.body?.email || '').trim().toLowerCase()
  const password = String(req.body?.password || '')
  const { rows } = await pool.query(
    'SELECT id, password_hash, confirmed FROM site_users WHERE email = $1', [email])
  const u = rows[0]
  if (!u || !checkPassword(password, u.password_hash)) {
    return res.status(401).json({ error: 'Неверный email или пароль.' })
  }
  if (!u.confirmed) return res.status(403).json({ error: 'Подтвердите email по ссылке из письма.' })
  const token = authRandomBytes(32).toString('hex')
  const sessions = await readSiteSessions()
  sessions[createHash('sha256').update(token).digest('hex')] = { uid: u.id, exp: Date.now() + 30 * 864e5 }
  await writeSiteSessions(sessions)
  res.setHeader('Set-Cookie', `site_session=${token}; Path=/; Max-Age=2592000; SameSite=Lax; Secure; HttpOnly`)
  res.json({ ok: true })
}))

app.post('/api/auth/logout', asyncRoute(async (req, res) => {
  res.setHeader('Set-Cookie', 'site_session=; Path=/; Max-Age=0')
  res.json({ ok: true })
}))

app.get('/api/auth/me', asyncRoute(async (req, res) => {
  const u = await siteUserBySession(req)
  res.json(u ? { user: u } : { user: null })
}))

// серверное избранное (синхронизация между устройствами)
app.get('/api/me/favorites', asyncRoute(async (req, res) => {
  const u = await siteUserBySession(req)
  if (!u) return res.status(401).json({ error: 'Не авторизован.' })
  const { rows } = await pool.query(
    'SELECT object_id FROM site_user_favorites WHERE user_id = $1 ORDER BY created_at DESC', [u.id])
  res.json({ favorites: rows.map((r) => r.object_id) })
}))

app.post('/api/me/favorites', asyncRoute(async (req, res) => {
  const u = await siteUserBySession(req)
  if (!u) return res.status(401).json({ error: 'Не авторизован.' })
  const ids = Array.isArray(req.body?.favorites) ? req.body.favorites.map(String).slice(0, 500) : []
  await pool.query('DELETE FROM site_user_favorites WHERE user_id = $1', [u.id])
  for (const oid of ids) {
    await pool.query(
      'INSERT INTO site_user_favorites (user_id, object_id) VALUES ($1, $2) ON CONFLICT DO NOTHING',
      [u.id, oid])
  }
  res.json({ ok: true, count: ids.length })
}))

registerFavoritesCompareRoutes(app, { pool, asyncRoute, getSiteUser: siteUserBySession })

// --- Открытая платформа данных «Склады СЗ» (v1) ------------------------------

// статистика по районам: медианы, количество, динамика индекса
app.get('/api/v1/stats', asyncRoute(async (_req, res) => {
  const current = await pool.query(`
    SELECT score_details->>'district' AS district,
           ROUND(percentile_cont(0.5) WITHIN GROUP (ORDER BY (score_details->>'ppm2')::numeric)) AS median_ppm2,
           COUNT(*) AS objects,
           ROUND(AVG(area)) AS avg_area
    FROM properties
    WHERE COALESCE(is_duplicate,false)=false AND status='Рекламируется'
      AND score_details ? 'ppm2' AND score_details->>'district' <> 'прочие'
    GROUP BY 1 ORDER BY objects DESC`)
  const weekly = await pool.query(`
    SELECT week, district, median_ppm2, objects_count
    FROM market_index ORDER BY week DESC LIMIT 200`)
  const fresh = await pool.query(`
    SELECT COUNT(*) AS new_30d FROM properties
    WHERE created_at > now() - interval '30 days' AND COALESCE(is_duplicate,false)=false`)
  res.json({
    updated_at: new Date().toISOString(),
    source: 'Центр Развития Бизнеса — база складской недвижимости СЗ Москвы',
    districts: current.rows,
    index_history: weekly.rows,
    new_objects_30d: Number(fresh.rows[0].new_30d),
  })
}))

// объекты без контактов (публичная выдача)
app.get('/api/v1/objects', asyncRoute(async (req, res) => {
  const limit = Math.min(Number(req.query.limit) || 50, 200)
  const district = String(req.query.district || '')
  const params = []
  let where = `status='Рекламируется' AND COALESCE(is_duplicate,false)=false AND area > 0`
  if (district) { params.push(`%${district.toLowerCase()}%`); where += ` AND lower(location) LIKE $${params.length}` }
  const { rows } = await pool.query(
    `SELECT id, title, type, area, price, ROUND(price/area) AS ppm2, location,
            metro_station, lat, lon, image
     FROM properties WHERE ${where} ORDER BY object_score DESC NULLS LAST LIMIT ${limit}`, params)
  res.json({ count: rows.length, objects: rows })
}))

// индекс агломерации (уже есть /api/market-index — алиас для версии API)
app.get('/api/v1/index', asyncRoute(async (_req, res) => {
  const { rows } = await pool.query(
    'SELECT week, district, median_ppm2, objects_count FROM market_index ORDER BY week DESC, district LIMIT 300')
  res.json({ methodology: 'https://vip-makler.online/data#methodology', rows })
}))

// --- Кабинет собственника: приём заявок (З5) ---------------------------------

app.post('/api/owner-request', leadsHourlyLimiter, honeypotGuard, asyncRoute(async (req, res) => {
  const b = req.body || {}
  if (!b.name || !b.phone || !['сдать', 'продать'].includes(b.request_type)) {
    return res.status(400).json({ error: 'Нужны имя, телефон и тип заявки.' })
  }
  const photos = []
  if (Array.isArray(b.photos_base64)) {
    for (const [i, pb] of b.photos_base64.slice(0, 10).entries()) {
      const m = String(pb).match(/^data:image\/(jpeg|png|webp);base64,(.+)$/)
      if (!m) continue
      const buf = Buffer.from(m[2], 'base64')
      if (buf.length > 8 * 1024 * 1024) continue
      const name = `own-${Date.now()}-${i}.${m[1] === 'jpeg' ? 'jpg' : m[1]}`
      await writeFile(`/var/www/vip-makler.online/img/owner-requests/${name}`, buf)
      photos.push(`/img/owner-requests/${name}`)
    }
  }
  const { rows } = await pool.query(
    `INSERT INTO owner_requests (name, phone, email, request_type, address, area, price_expect, description, photos)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb) RETURNING id`,
    [String(b.name).slice(0, 120), String(b.phone).slice(0, 30), b.email || null,
     b.request_type, b.address || null, b.area || null, b.price_expect || null,
     String(b.description || '').slice(0, 2000), JSON.stringify(photos)])
  // алерт брокеру
  if (TG_TOKEN && TG_CHAT) {
    fetch(`https://api.telegram.org/bot${TG_TOKEN}/sendMessage`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: TG_CHAT,
        text: `🏠 Заявка собственника #${rows[0].id}: ${b.request_type}\n👤 ${b.name} · ${b.phone}\n📍 ${b.address || '—'} · ${b.area || '?'} м²\n💰 ожидание: ${b.price_expect || '—'} ₽\nФото: ${photos.length} шт.`,
      }),
    }).catch(() => {})
  }
  res.json({ ok: true, id: rows[0].id })
}))

// --- Служебное -------------------------------------------------------------

app.get('/api/seo/static/:slug', asyncRoute(async (req, res) => {
  const seo = STATIC_SEO[req.params.slug]
  const html = await readFile('/opt/crb/app/dist/index.html', 'utf8')
  res.status(seo ? 200 : 404).setHeader('Content-Type', 'text/html; charset=utf-8')
  res.setHeader('Cache-Control', 'no-cache')
  res.send(injectSeo(html, seo ? { ...seo, path: `/${req.params.slug}` } : { title: 'Страница не найдена — ЦРБ', description: 'Запрошенная страница недоступна.', path: `/${req.params.slug}`, noindex: true }))
}))

app.get('/api/seo/:id', asyncRoute(async (req, res) => {
  const { rows } = await pool.query(`SELECT ${PROPERTY_COLUMNS} FROM properties WHERE id=$1 AND status=ANY($2::property_status[])`, [req.params.id, PUBLIC_PROPERTY_STATUSES])
  const html = await readFile('/opt/crb/app/dist/index.html', 'utf8')
  res.setHeader('Content-Type', 'text/html; charset=utf-8')
  res.setHeader('Cache-Control', 'no-cache')
  if (!rows.length) {
    return res.status(404).send(injectSeo(html, { title: 'Объект не найден — ЦРБ', description: 'Запрошенный объект недоступен.', path: `/catalog/${req.params.id}`, noindex: true }))
  }
  const property = propertyDbToPublic(rows[0])
  const title = `${property.title}, ${formatNum(property.area)} м² — ЦРБ`
  const description = `${property.type}, ${property.location}. Площадь ${formatNum(property.area)} м², ${formatNum(property.price)} ₽.`
  const structuredData = {
    '@context': 'https://schema.org', '@type': 'RealEstateListing', name: property.title,
    description: property.description, url: `https://vip-makler.online/catalog/${property.id}`, image: property.image,
    address: { '@type': 'PostalAddress', streetAddress: property.location, addressCountry: 'RU' },
    offers: { '@type': 'Offer', price: property.price, priceCurrency: 'RUB', availability: 'https://schema.org/InStock' },
  }
  res.send(injectSeo(html, { title, description, path: `/catalog/${property.id}`, image: property.image }, structuredData))
}))


// --- Парсер: модерация объектов из SQLite ---------------------------------

const PUBLISH_SCRIPT = '/opt/crb/app/avito-parser/publish_to_site.py'

function runPublishScript(args) {
  return new Promise((resolve, reject) => {
    execFile(
      'python3',
      [PUBLISH_SCRIPT, ...args],
      { maxBuffer: 64 * 1024 * 1024 },
      (err, stdout, stderr) => {
        if (err) return reject(new Error(stderr || err.message))
        try {
          resolve(JSON.parse(stdout))
        } catch {
          reject(new Error('Некорректный ответ скрипта публикации'))
        }
      }
    )
  })
}

app.get('/api/parser/pending', requireCrmAuth, asyncRoute(async (_req, res) => {
  res.json(await runPublishScript(['pending']))
}))

app.post('/api/parser/publish', requireCrmAuth, asyncRoute(async (req, res) => {
  const ids = Array.isArray(req.body.ids) ? req.body.ids : [req.body.id].filter(Boolean)
  if (!ids.length) return res.status(400).json({ error: 'Не передан id объекта.' })
  const results = []
  for (const id of ids) results.push(await runPublishScript(['publish', String(id)]))
  res.json({ ok: results.every((r) => r.ok), results })
}))

app.post('/api/parser/reject', requireCrmAuth, asyncRoute(async (req, res) => {
  const ids = Array.isArray(req.body.ids) ? req.body.ids : [req.body.id].filter(Boolean)
  const reason = String(req.body.reason || 'без причины')
  if (!ids.length) return res.status(400).json({ error: 'Не передан id объекта.' })
  const results = []
  for (const id of ids) results.push(await runPublishScript(['reject', String(id), reason]))
  res.json({ ok: results.every((r) => r.ok), results })
}))


app.get('/api/parser/object/:id', requireCrmAuth, asyncRoute(async (req, res) => {
  res.json(await runPublishScript(['get', String(Number(req.params.id))]))
}))

app.put('/api/parser/object/:id', requireCrmAuth, asyncRoute(async (req, res) => {
  const b = req.body || {}
  const payload = {
    title: String(b.title || ''), obj_type: String(b.obj_type || 'склад'),
    area: Number(b.area), price: Number(b.price), address: String(b.address || ''),
    description: String(b.description || ''),
    lat: b.lat === '' || b.lat == null ? null : Number(b.lat),
    lon: b.lon === '' || b.lon == null ? null : Number(b.lon),
    ceiling_m: b.ceiling_m === '' || b.ceiling_m == null ? null : Number(b.ceiling_m),
    power_kw: b.power_kw === '' || b.power_kw == null ? null : Number(b.power_kw),
  }
  res.json(await runPublishScript(['update', String(Number(req.params.id)), JSON.stringify(payload)]))
}))

app.post('/api/parser/object/:id/publish', requireCrmAuth, asyncRoute(async (req, res) => {
  const args = ['publish', String(Number(req.params.id))]
  if (req.body?.in_yandex_feed) args.push('--yandex-feed')
  res.json(await runPublishScript(args))
}))

app.post('/api/parser/object/:id/reject', requireCrmAuth, asyncRoute(async (req, res) => {
  const reason = String(req.body?.reason || 'нецелевой объект')
  res.json(await runPublishScript(['reject', String(Number(req.params.id)), reason]))
}))

await registerOwnerCabinet(app, { pool, siteUserBySession, asyncRoute, TG_TOKEN, TG_CHAT })
await registerUptimeMonitor(app, { pool, asyncRoute, requireCrmAuth, TG_TOKEN, TG_CHAT })

await registerObjectEditor(app, { pool, asyncRoute, requireCrmAuth })

app.get('/api/metrics', metricsHandler)

app.get('/api/health', asyncRoute(async (_req, res) => {
  try {
    await pool.query('SELECT 1')
    setDatabaseUp(true)
    res.json({ ok: true })
  } catch (error) {
    setDatabaseUp(false)
    throw error
  }
}))

app.use('/api/datacenters', requireCrmAuth)
registerDatacenterRoutes(app, { pool })
registerPdfRoutes(app, { pool, asyncRoute })
registerStatsRoute(app, { pool, asyncRoute })
registerReviewAdminRoutes(app, { pool, asyncRoute })
ensureReviewsSchema(pool).catch(err => console.error('reviews schema:', err.message))
app.use('/api/warehouses', requireCrmAuth)
registerWarehouseRoutes(app, { pool })

app.use((err, _req, res, _next) => {
  console.error(err)
  res.status(500).json({ error: 'Внутренняя ошибка сервера.' })
})

const PORT = Number(process.env.PORT || 3001)
const server = app.listen(PORT, () => console.log(`API: http://localhost:${PORT}/api`))
// graceful handling of listen errors (EADDRINUSE etc.) instead of
// an unhandled throw + crash-loop
server.on("error", (err) => {
  console.error(`[crb-api] server error: ${err.code || err.message}`)
  process.exit(1)
})
