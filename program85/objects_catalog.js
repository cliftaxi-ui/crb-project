import { readFile } from 'node:fs/promises'

const SORTS = {
  date: 'created_at DESC, uid ASC',
  price_asc: 'price_rub ASC NULLS LAST, uid ASC',
  price_desc: 'price_rub DESC NULLS LAST, uid ASC',
  area_asc: 'area_m2 ASC NULLS LAST, uid ASC',
  area_desc: 'area_m2 DESC NULLS LAST, uid ASC',
}
const METRO_LIST = [
  'Планерная','Сходненская','Тушинская','Волоколамская','Митино','Пятницкое шоссе',
  'Речной вокзал','Водный стадион','Войковская','Сокол','Аэропорт','Динамо',
  'Петровско-Разумовская','Тимирязевская','Кунцевская','Молодёжная','Крылатское','Строгино','Мякинино',
]
const REGIONS = ['Красногорск','Химки','Истра','Солнечногорск','Зеленоград','Нахабино','Дедовск','Тушино','Митино','Светлые горы']

export function registerObjectsCatalog(app, { pool }) {
  app.get('/api/objects/meta', (_req, res) => {
    res.json({ metro: METRO_LIST, regions: REGIONS, highways: ['Новорижское','Волоколамское','Пятницкое','Ленинградское','ЦКАД'] })
  })

  function buildWhere(q) {
    const where = []
    const values = []
    const add = (sql, val) => { values.push(val); where.push(sql.replace('?', `$${values.length}`)) }
    const num = (k) => q[k] !== undefined && q[k] !== '' && Number.isFinite(Number(q[k])) ? Number(q[k]) : null
    // P07-05: явная ошибка при min > max вместо молчаливого пустого результата
    for (const [f, t, label] of [['areaFrom','areaTo','площадь'],['priceFrom','priceTo','цена'],['m2From','m2To','ставка'],['heightFrom','heightTo','высота'],['powerFrom','powerTo','мощность'],['floorFrom','floorTo','этаж']]) {
      const fv = num(f), tv = num(t)
      if (fv !== null && tv !== null && fv > tv) {
        return { error: `Диапазон «${label}»: минимум не может быть больше максимума` }
      }
    }
    const list = (k) => q[k] ? String(q[k]).split(',').filter(Boolean) : []

    if (list('type').length) add('type = ANY(?::text[])', list('type'))
    if (list('regions').length) {
      const patterns = list('regions').map(r => `%${r}%`)
      values.push(patterns)
      where.push(`address ILIKE ANY($${values.length}::text[])`)
    }
    if (list('ao').length) add('moscow_district = ANY(?::text[])', list('ao'))
    if (list('highway').length) add('highway = ANY(?::text[])', list('highway'))
    if (list('class').length) add('class = ANY(?::text[])', list('class'))
    if (q.metro) add('metro_station = ?', String(q.metro))
    if (num('metroTime') !== null) add('metro_time_minutes <= ?', num('metroTime'))

    const mkad = String(q.mkad || '')
    if (mkad === 'inside') where.push('mkad_distance_km <= 0.5')
    else if (mkad) {
      const [a, b] = mkad.split('-').map(Number)
      if (Number.isFinite(a)) add('mkad_distance_km >= ?', a)
      if (Number.isFinite(b)) add('mkad_distance_km <= ?', b)
    }

    // P07-12: полнотекстовый поиск по адресу, названию, шоссе, метро или ID
    const searchQ = String(q.q || '').trim().slice(0, 80)
    if (searchQ) {
      if (/^\d{3,}$/.test(searchQ)) {
        add('id = ?', searchQ.replace(/^prop-|^obj-/, ''))
      } else {
        values.push(`%${searchQ.replace(/[\%_]/g, '')}%`)
        const ph = `$${values.length}`
        where.push(`(title ILIKE ${ph} OR address ILIKE ${ph} OR coalesce(highway,'') ILIKE ${ph} OR coalesce(metro_station,'') ILIKE ${ph})`)
      }
    }

    // P07-06: переключение базы фильтра цены (₽/мес или ₽/м²/мес)
    const priceCol = q.priceUnit === 'm2' ? 'price_m2_month' : 'price_rub'
    for (const [param, col] of [['areaFrom','area_m2'],['areaTo','area_m2'],['priceFrom',priceCol],['priceTo',priceCol],
      ['m2From','price_m2_month'],['m2To','price_m2_month'],
      ['floorFrom','floor'],['floorTo','floor'],['heightFrom','height_m'],['heightTo','height_m']]) {
      const v = num(param)
      if (v !== null) add(`${col} ${param.endsWith('From') ? '>=' : '<='} ?`, v)
    }

    const boosts = []
    for (const flag of ['heating','bathroom','wet_point','truck_access','ramp','docks','railway']) {
      const v = String(q[flag] || '')
      if (v === 'yes') boosts.push(`CASE WHEN ${flag} = 'да' THEN 0 WHEN ${flag} IS NULL THEN 1 ELSE 2 END`)
      else if (v === 'no') where.push(`${flag} = 'нет'`)
    }
    if (q.tax_system) add('tax_system = ?', String(q.tax_system))
    const pf = num('powerFrom'), pt = num('powerTo')
    if (pf !== null || pt !== null) {
      const conds = []
      if (pf !== null) conds.push(`power_kw >= ${Number(pf)}`)
      if (pt !== null) conds.push(`power_kw <= ${Number(pt)}`)
      boosts.push(`CASE WHEN power_kw IS NOT NULL AND ${conds.join(' AND ')} THEN 0 WHEN power_kw IS NULL THEN 1 ELSE 2 END`)
    }

    return { whereSql: where.length ? 'WHERE ' + where.join(' AND ') : '', values, boosts }
  }

  // P07-02/P07-03: фасетные счётчики по тем же фильтрам
  app.get('/api/objects/facets', async (req, res) => {
    const sub = { ...req.query }
    delete sub.page; delete sub.sort
    const built = buildWhere(sub)
    if (built.error) return res.status(400).json({ error: built.error })
    const { whereSql, values } = built
    const withNotNull = (col) => whereSql ? `${whereSql} AND ${col} IS NOT NULL` : `WHERE ${col} IS NOT NULL`
    try {
      const [types, districts, highways, classes] = await Promise.all([
        pool.query(`SELECT type AS value, count(*)::int AS count FROM catalog_search ${whereSql} GROUP BY type ORDER BY count DESC`, values),
        pool.query(`SELECT moscow_district AS value, count(*)::int AS count FROM catalog_search ${withNotNull('moscow_district')} GROUP BY moscow_district ORDER BY count DESC`, values),
        pool.query(`SELECT highway AS value, count(*)::int AS count FROM catalog_search ${withNotNull('highway')} GROUP BY highway ORDER BY count DESC`, values),
        pool.query(`SELECT class AS value, count(*)::int AS count FROM catalog_search ${withNotNull('class')} GROUP BY class ORDER BY count DESC`, values),
      ])
      res.json({ types: types.rows, districts: districts.rows, highways: highways.rows, classes: classes.rows })
    } catch (e) { res.status(500).json({ error: e.message }) }
  })

  app.get('/api/objects', async (req, res) => {
    const q = req.query
    const built = buildWhere(q)
    if (built.error) return res.status(400).json({ error: built.error })
    const { whereSql, values, boosts } = built
    const page = Math.max(1, Number(q.page) || 1)
    const size = 20
    const sort = [...boosts, SORTS[q.sort] || SORTS.date].join(', ')
    try {
      const countQ = await pool.query(`SELECT count(*)::int AS total FROM catalog_search ${whereSql}`, values)
      values.push(size, (page - 1) * size)
      const rowsQ = await pool.query(
        `SELECT uid, id, src, type, title, address, area_m2, price_rub, price_m2_month, lat, lon,
                metro_station, metro_time_minutes, highway, mkad_distance_km, moscow_district,
                class, heating, tax_system, bathroom, wet_point, truck_access, ramp, docks, railway, floor, power_kw, image, url
         FROM catalog_search ${whereSql} ORDER BY ${sort} LIMIT $${values.length - 1} OFFSET $${values.length}`, values)
      res.json({ total: countQ.rows[0].total, page, size, pages: Math.ceil(countQ.rows[0].total / size), items: rowsQ.rows })
    } catch (err) {
      res.status(500).json({ error: err.message })
    }
  })


  // REST-алиасы галереи: прокси к PHP с сессионной cookie
  app.get('/api/gallery/object/:id', async (req, res) => {
    try {
      const r = await fetch(`https://vip-makler.online/api/index.php?r=gallery/object&id=${encodeURIComponent(req.params.id)}`,
        { headers: { Host: 'vip-makler.online', cookie: req.headers.cookie || '' } })
      const txt = await r.text()
      try { res.status(r.status).json(JSON.parse(txt)) }
      catch { res.status(r.status).json({ error: 'Требуется вход в админку (HTTP ' + r.status + ')' }) }
    } catch (e) { res.status(502).json({ error: e.message }) }
  })
  app.put('/api/gallery/object/:id', async (req, res) => {
    try {
      const r = await fetch(`https://vip-makler.online/api/index.php?r=gallery/object/update&id=${encodeURIComponent(req.params.id)}`,
        { method: 'POST', headers: { Host: 'vip-makler.online', 'Content-Type': 'application/json', cookie: req.headers.cookie || '' }, body: JSON.stringify(req.body || {}) })
      const txt = await r.text()
      try { res.status(r.status).json(JSON.parse(txt)) }
      catch { res.status(r.status).json({ error: 'Требуется вход в админку (HTTP ' + r.status + ')' }) }
    } catch (e) { res.status(502).json({ error: e.message }) }
  })
  app.get('/catalog-pro', async (_req, res) => {
    res.type('html').send(await readFile('/opt/crb/app/backend/catalog_pro.html', 'utf8'))
  })
}
