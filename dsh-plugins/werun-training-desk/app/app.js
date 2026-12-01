'use strict'

/* =========================================================================
 * WERUN · 训练专用
 * 纯粹的黑白极简跑步训练软件：数据、计划、力量、拉伸、理论五大模块。
 * 所有计算在本地完成；数据来自高驰 COROS 的 FIT 文件（本地解析）。
 * ========================================================================= */

const $ = (id) => document.getElementById(id)
const INDEX = window.COROS_INDEX || []
const PROFILE = window.COROS_PROFILE || {}

/* ---------------- utils ---------------- */

function esc(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))
}

function fmtDur(sec) {
  if (sec == null) return '—'
  sec = Math.round(sec)
  const h = Math.floor(sec / 3600)
  const m = Math.floor((sec % 3600) / 60)
  const s = sec % 60
  return h ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}` : `${m}:${String(s).padStart(2, '0')}`
}

function fmtPace(secPerKm) {
  if (!secPerKm || secPerKm <= 0) return '—'
  const m = Math.floor(secPerKm / 60)
  const s = Math.round(secPerKm % 60)
  return `${m}:${String(s).padStart(2, '0')}`
}

function fmtKm(m) { return m == null ? '—' : (m / 1000).toFixed(2) }

function dateOf(ts) {
  const d = new Date(ts * 1000)
  return `${d.getMonth() + 1}月${d.getDate()}日`
}

function isoLocal(d) {
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

function weekdayName(d) {
  return ['周日', '周一', '周二', '周三', '周四', '周五', '周六'][d.getDay()]
}

function addDays(d, n) {
  const x = new Date(d.getFullYear(), d.getMonth(), d.getDate())
  x.setDate(x.getDate() + n)
  return x
}

function mondayOnOrAfter(d) {
  const x = new Date(d.getFullYear(), d.getMonth(), d.getDate())
  const diff = (8 - x.getDay()) % 7
  return addDays(x, diff)
}

function loadScript(src) {
  return new Promise((resolve, reject) => {
    const s = document.createElement('script')
    s.src = src
    s.onload = resolve
    s.onerror = () => reject(new Error('load failed: ' + src))
    document.head.appendChild(s)
  })
}

/* =========================================================================
 * 多数据源：内置数据 + 本地导入（IndexedDB）+ 平台登录
 * ========================================================================= */

const SPORT_NAMES = { 1: 'running', 2: 'cycling', 3: 'swimming', 4: 'multi-sport', 5: 'training', 6: 'walking', 8: 'water-sports', 9: 'treadmill' }
const SUB_SPORT_NAMES = { 0: 'generic', 1: 'treadmill', 2: 'street', 3: 'trail', 4: 'track', 5: 'spin', 6: 'indoor-cycling', 7: 'road', 8: 'mountain', 9: 'downhill' }

let IMPORTED = []          // 导入活动的 index 条目
const IMPORTED_DOCS = {}   // id -> 解析后的活动文档
let ALL = []
let currentView = 'overview'

function sortActs(list) {
  return list.slice().sort((a, b) => (b.start || 0) - (a.start || 0))
}

function rebuildAll() { ALL = sortActs(INDEX.concat(IMPORTED)) }

function docFor(id) {
  return (window.__COROS_ACTIVITIES__ || {})[id] || IMPORTED_DOCS[id] || null
}

rebuildAll()

/* ---------------- 浏览器端 FIT 解析（与 Python 解析器同源规则） ---------------- */

const FIT_EPOCH_OFFSET = 631065600
const FIT_KIND = { 0x00: 'u', 0x01: 'i', 0x02: 'u', 0x83: 'i', 0x84: 'u', 0x85: 'i', 0x86: 'u', 0x07: 'str', 0x88: 'f', 0x89: 'd', 0x0A: 'u', 0x0B: 'u', 0x0C: 'u', 0x0D: 'bytes', 0x8E: 'i', 0x8F: 'u', 0x90: 'u' }
const FIT_SCALE = {}
;(() => {
  const semis = 2 ** 31 / 180
  const set = (g, f, scale, off) => { FIT_SCALE[`${g}:${f}`] = [scale, off || 0] }
  set(20, 0, semis); set(20, 1, semis); set(20, 2, 5, 500); set(20, 5, 100); set(20, 6, 1000)
  set(20, 73, 1000); set(20, 78, 5, 500)
  set(19, 7, 1000); set(19, 8, 1000); set(19, 9, 100)
  set(18, 7, 1000); set(18, 8, 1000); set(18, 9, 100)
})()

function decodeFitValue(raw, type, le) {
  const kind = FIT_KIND[type]
  if (!kind) return null
  if (kind === 'str') {
    const text = new TextDecoder().decode(raw)
    const idx = text.indexOf('\u0000')
    return idx >= 0 ? text.slice(0, idx) : text
  }
  if (kind === 'bytes') return null
  const n = raw.length
  const dv = new DataView(raw.buffer, raw.byteOffset, raw.byteLength)
  try {
    if (kind === 'f' && n >= 4) return dv.getFloat32(0, le)
    if (kind === 'd' && n >= 8) return dv.getFloat64(0, le)
    if (kind === 'u') {
      if (n === 1) return dv.getUint8(0)
      if (n === 2) return dv.getUint16(0, le)
      if (n === 4) return dv.getUint32(0, le)
      if (n === 8) return Number(dv.getBigUint64(0, le))
    }
    if (kind === 'i') {
      if (n === 1) return dv.getInt8(0)
      if (n === 2) return dv.getInt16(0, le)
      if (n === 4) return dv.getInt32(0, le)
      if (n === 8) return Number(dv.getBigInt64(0, le))
    }
  } catch (e) { return null }
  return null
}

function fitInvalid(v) {
  return v === 0xFF || v === 0xFFFF || v === 0xFFFFFFFF || v === 0x7F || v === 0x7FFF || v === 0x7FFFFFFF
}

function fitScaled(gnum, fnum, v) {
  if (v == null || typeof v !== 'number' || fitInvalid(v)) return null
  const key = `${gnum}:${fnum}`
  if (FIT_SCALE[key]) {
    const [scale, off] = FIT_SCALE[key]
    return Math.round((v / scale - off) * 1e6) / 1e6
  }
  return v
}

/** 解析 FIT 文件（ArrayBuffer）为活动文档。 */
function parseFit(buffer) {
  const bytes = new Uint8Array(buffer)
  if (bytes.length < 12) throw new Error('不是有效的 FIT 文件')
  const headerSize = bytes[0]
  if (headerSize !== 12 && headerSize !== 14) throw new Error('不是有效的 FIT 文件')
  const dv = new DataView(buffer)
  let off = headerSize
  const end = bytes.length - 2
  const defs = {}
  const localGlobal = {}
  const lastTs = {}
  const messages = []

  while (off < end) {
    const h = bytes[off++]
    const isDef = (h & 0x40) !== 0
    const lt = h & 0x0F
    if (isDef) {
      const dev = (h & 0x20) !== 0
      off++ // reserved
      const arch = bytes[off++]
      const le = arch !== 1
      const g = le ? dv.getUint16(off, true) : dv.getUint16(off, false)
      off += 2
      const n = bytes[off++]
      const fields = []
      for (let i = 0; i < n; i++) {
        fields.push([bytes[off], bytes[off + 1], bytes[off + 2]])
        off += 3
      }
      if (dev) {
        const nd = bytes[off++]
        for (let i = 0; i < nd; i++) {
          fields.push([bytes[off], bytes[off + 1], 0x0D])
          off += 3
        }
      }
      defs[lt] = fields
      localGlobal[lt] = g
      continue
    }
    const fields = defs[lt]
    if (!fields) continue
    const compressed = (h & 0x20) !== 0
    const g = localGlobal[lt]
    const values = {}
    for (const [fnum, size, type] of fields) {
      if (fnum === 253 && compressed) {
        const b = bytes[off++]
        const delta = b & 0x1F
        const prev = lastTs[lt] || 0
        lastTs[lt] = prev + delta
        values[253] = lastTs[lt]
        continue
      }
      const raw = bytes.subarray(off, off + size)
      off += size
      const v = decodeFitValue(raw, type, true)
      if (v == null) continue
      if (fnum === 253) lastTs[lt] = v
      values[fnum] = v
    }
    messages.push([g, values])
  }
  return buildDocFromMessages(messages)
}

function buildDocFromMessages(messages) {
  const records = [], laps = [], sessions = [], events = []
  const meta = {}
  for (const [g, values] of messages) {
    if (g === 20) {
      const ts = values[253]
      if (ts == null) continue
      const rec = { t: ts + FIT_EPOCH_OFFSET }
      const lat = fitScaled(20, 0, values[0])
      const lon = fitScaled(20, 1, values[1])
      if (lat != null) rec.lat = lat
      if (lon != null) rec.lon = lon
      const ealt = fitScaled(20, 78, values[78])
      const alt = ealt != null ? ealt : fitScaled(20, 2, values[2])
      if (alt != null) rec.alt = alt
      const hr = fitScaled(20, 3, values[3])
      if (hr != null) rec.hr = hr
      const cad = fitScaled(20, 4, values[4])
      if (cad != null) rec.cad = cad
      const dist = fitScaled(20, 5, values[5])
      if (dist != null) rec.dist = dist
      const espd = fitScaled(20, 73, values[73])
      const spd = espd != null ? espd : fitScaled(20, 6, values[6])
      if (spd != null) rec.spd = spd
      const pwr = fitScaled(20, 7, values[7])
      if (pwr != null) rec.pwr = pwr
      const tmp = fitScaled(20, 13, values[13])
      if (tmp != null) rec.tmp = tmp
      records.push(rec)
    } else if (g === 19) {
      const lap = {}
      if (values[253] != null) lap.start = values[253] + FIT_EPOCH_OFFSET
      const num = (f, fn) => { const v = fitScaled(19, f, values[f]); if (v != null) lap[fn] = v }
      num(7, 'elapsed'); num(8, 'time'); num(9, 'dist'); num(13, 'cal')
      num(16, 'avg_hr'); num(17, 'max_hr'); num(18, 'avg_cad'); num(19, 'max_cad')
      num(30, 'ascent'); num(31, 'descent')
      if (Object.keys(lap).length) laps.push(lap)
    } else if (g === 18) {
      const sess = {}
      if (values[2] != null) sess.start = values[2] + FIT_EPOCH_OFFSET
      if (values[5] != null) sess.sport = values[5]
      if (values[6] != null) sess.sub_sport = values[6]
      const num = (f, fn) => { const v = fitScaled(18, f, values[f]); if (v != null) sess[fn] = v }
      num(7, 'elapsed'); num(8, 'time'); num(9, 'dist')
      num(13, 'cal'); num(11, 'cal2')
      num(16, 'avg_hr'); num(17, 'max_hr'); num(18, 'avg_cad'); num(19, 'max_cad')
      num(30, 'ascent'); num(31, 'descent')
      if (Object.keys(sess).length) sessions.push(sess)
    } else if (g === 21) {
      const ev = {}
      if (values[253] != null) ev.t = values[253] + FIT_EPOCH_OFFSET
      if (values[0] != null) ev.event = values[0]
      if (values[1] != null) ev.event_type = values[1]
      if (Object.keys(ev).length) events.push(ev)
    } else if (g === 0) {
      if (values[1] != null) meta.manufacturer = values[1]
      if (values[2] != null) meta.product = values[2]
      if (values[4] != null) meta.time_created = new Date((values[4] + FIT_EPOCH_OFFSET) * 1000).toISOString()
      if (values[8] != null) meta.product_name = values[8]
    } else if (g === 12) {
      if (values[0] != null) meta.sport = values[0]
      if (values[1] != null) meta.sub_sport = values[1]
      if (values[3] != null) meta.sport_name = values[3]
    }
  }
  return { meta, record_count: records.length, lap_count: laps.length, session_count: sessions.length, records, laps, sessions, events }
}

/* ---------------- IndexedDB 持久化 ---------------- */

function idbOpen() {
  return new Promise((resolve, reject) => {
    if (!window.indexedDB) { reject(new Error('浏览器不支持 IndexedDB')); return }
    const req = window.indexedDB.open('runcoach', 1)
    req.onupgradeneeded = () => {
      const db = req.result
      if (!db.objectStoreNames.contains('acts')) db.createObjectStore('acts')
    }
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
}

async function idbPut(doc) {
  const db = await idbOpen()
  return new Promise((resolve, reject) => {
    const tx = db.transaction('acts', 'readwrite')
    tx.objectStore('acts').put(doc, doc.id)
    tx.oncomplete = resolve
    tx.onerror = () => reject(tx.error)
    tx.onabort = () => reject(tx.error)
  })
}

async function idbGetAll() {
  const db = await idbOpen()
  return new Promise((resolve, reject) => {
    const tx = db.transaction('acts', 'readonly')
    const req = tx.objectStore('acts').getAll()
    req.onsuccess = () => resolve(req.result || [])
    req.onerror = () => reject(req.error)
  })
}

async function idbDelete(id) {
  const db = await idbOpen()
  return new Promise((resolve, reject) => {
    const tx = db.transaction('acts', 'readwrite')
    tx.objectStore('acts').delete(id)
    tx.oncomplete = resolve
    tx.onerror = () => reject(tx.error)
  })
}

/* ---------------- 导入：解析 → 索引 → 持久化 ---------------- */

function pickCalories(session) {
  const cands = [session.cal, session.cal2]
  for (const c of cands) {
    if (typeof c === 'number' && c >= 30 && c <= 5000) return Math.round(c)
  }
  return null
}

function indexFromDoc(doc) {
  const recs = doc.records || []
  const start = recs.length ? recs[0].t : null
  const end = recs.length ? recs[recs.length - 1].t : null
  let dist = null, hrSum = 0, hrN = 0, maxHr = null, cadSum = 0, cadN = 0, ascent = 0, prevAlt = null
  const lats = [], lons = []
  for (const r of recs) {
    if (r.dist != null) dist = r.dist
    if (r.hr != null) { hrSum += r.hr; hrN++; if (maxHr === null || r.hr > maxHr) maxHr = r.hr }
    if (r.cad != null) { cadSum += r.cad; cadN++ }
    if (r.alt != null) { if (prevAlt !== null && r.alt > prevAlt) ascent += r.alt - prevAlt; prevAlt = r.alt }
    if (r.lat != null && r.lon != null) { lats.push(r.lat); lons.push(r.lon) }
  }
  const dur = start && end ? end - start : null
  const session = (doc.sessions || [])[0] || {}
  const sport = session.sport != null ? session.sport : (doc.meta || {}).sport
  const sub = session.sub_sport != null ? session.sub_sport : (doc.meta || {}).sub_sport
  return {
    id: doc.id,
    start,
    startLocal: start ? new Date(start * 1000).toISOString() : null,
    sport,
    sportName: SPORT_NAMES[sport] || 'activity',
    subSport: sub,
    subSportName: SUB_SPORT_NAMES[sub] || '',
    device: (doc.meta || {}).product_name || (doc.meta || {}).source || '导入文件',
    duration: dur,
    durationFmt: fmtDur(dur),
    distance: dist,
    avgHr: hrN ? Math.round(hrSum / hrN) : null,
    maxHr,
    avgCadence: cadN ? Math.round(cadSum / cadN) : null,
    avgPace: dist && dur ? fmtPace((dur * 1000) / dist) : null,
    ascent: Math.round(ascent) || null,
    descent: null,
    calories: pickCalories(session),
    recordCount: recs.length,
    lapCount: (doc.laps || []).length,
    imported: true,
    bounds: lats.length
      ? { minLat: Math.min(...lats), maxLat: Math.max(...lats), minLon: Math.min(...lons), maxLon: Math.max(...lons) }
      : {},
  }
}

async function loadImported() {
  try {
    const docs = await idbGetAll()
    for (const doc of docs) {
      if (!doc || !doc.id) continue
      IMPORTED_DOCS[doc.id] = doc
      IMPORTED.push(indexFromDoc(doc))
    }
    rebuildAll()
    refreshAbility()
  } catch (e) {
    // 无持久化支持时仍可运行
  }
}

async function importFitFiles(files) {
  const log = []
  for (const file of files) {
    try {
      let buffer = await file.arrayBuffer()
      if (/\.gz$/i.test(file.name)) {
        if (!window.DecompressionStream) { log.push(`${file.name}：浏览器不支持解压 gz`); continue }
        const ds = new window.DecompressionStream('gzip')
        const stream = new Blob([buffer]).stream().pipeThrough(ds)
        buffer = await new Response(stream).arrayBuffer()
      }
      const doc = parseFit(buffer)
      if (!doc.records.length) { log.push(`${file.name}：未解析到运动记录`); continue }
      const id = 'imp-' + Math.round(doc.records[0].t) + '-' + Math.round(doc.records[doc.records.length - 1].dist || 0)
      if (docFor(id)) { log.push(`${file.name}：已导入过，已跳过`); continue }
      doc.id = id
      doc.meta = doc.meta || {}
      doc.meta.source = file.name
      doc.meta.size = buffer.byteLength
      await idbPut(doc)
      IMPORTED_DOCS[id] = doc
      IMPORTED.push(indexFromDoc(doc))
      log.push(`${file.name}：导入成功（${doc.records.length} 条记录）`)
    } catch (e) {
      log.push(`${file.name}：导入失败（${e.message || e}）`)
    }
  }
  rebuildAll()
  refreshAbility()
  markViewsStale()
  showView(currentView || 'login')
  return log
}

async function removeImported(id) {
  try { await idbDelete(id) } catch (e) { /* ignore */ }
  delete IMPORTED_DOCS[id]
  IMPORTED = IMPORTED.filter(e => e.id !== id)
  rebuildAll()
  refreshAbility()
  markViewsStale()
  showView(currentView || 'login')
}

/** 绑定 FIT 导入区（数据页）。 */
function bindImportUI() {
  const dz = $('dropZone')
  const input = $('fitFiles')
  if (!dz || !input) return
  dz.onclick = () => input.click()
  dz.ondragover = (ev) => { ev.preventDefault(); dz.style.borderColor = 'var(--fg)' }
  dz.ondragleave = () => { dz.style.borderColor = 'var(--line-strong)' }
  dz.ondrop = async (ev) => {
    ev.preventDefault()
    dz.style.borderColor = 'var(--line-strong)'
    const files = Array.from(ev.dataTransfer.files || []).filter(f => /\.(fit|fit\.gz)$/i.test(f.name))
    const out = $('importLog')
    if (!files.length) { if (out) out.textContent = '请拖入 .fit 或 .fit.gz 文件。'; return }
    if (out) out.textContent = '正在解析…'
    const log = await importFitFiles(files)
    if (out) out.textContent = log.join('\n')
  }
  input.onchange = async () => {
    const files = Array.from(input.files || [])
    if (!files.length) return
    const out = $('importLog')
    if (out) out.textContent = '正在解析…'
    const log = await importFitFiles(files)
    if (out) out.textContent = log.join('\n')
    input.value = ''
  }
}

function markViewsStale() {
  for (const k of Object.keys(rendered)) rendered[k] = false
}

/* ---------------- 平台登录 / 数据源 ---------------- */

let corosPollTimer = null

function corosAbort() {
  if (typeof AbortSignal !== 'undefined' && AbortSignal.timeout) return AbortSignal.timeout(3000)
  return undefined
}

// 高驰插件 /coros/* 挂在 DSH 网页服务器上。
// 插件版由 DSH 同源托管在 /werun/，直接用相对路径，换端口也不需要改配置；
// 网页版 / 独立版则回退到本机 DSH 地址（可用 localStorage 的 runcoach.dshBase 覆盖）。
const COROS_DSH = 'http://127.0.0.1:62525'
function corosBase() {
  try {
    const loc = window.location
    if ((loc.protocol === 'http:' || loc.protocol === 'https:') &&
        (loc.pathname === '/werun' || loc.pathname.startsWith('/werun/'))) return ''
    const saved = localStorage.getItem('runcoach.dshBase')
    if (saved) return saved.replace(/\/+$/, '')
  } catch (e) { /* 隐私模式下 localStorage 可能不可用 */ }
  return COROS_DSH
}
function corosUrl(path) {
  return corosBase() + path
}

async function fetchCorosStatus() {
  try {
    const res = await fetch(corosUrl('/coros/status'), { signal: corosAbort() })
    if (!res.ok) return null
    return await res.json()
  } catch (e) {
    return null
  }
}

function corosOnDsh() {
  return /^(127\.0\.0\.1|localhost)(:\d+)?$/.test(window.location.hostname)
}

function isStandalone() {
  return !!window.__STANDALONE__
}

/* ---------------- 佳明配置（本地保存 + 连接测试） ---------------- */

const GARMIN_KEY = 'runcoach.garmin'

function loadGarmin() {
  try {
    const raw = localStorage.getItem(GARMIN_KEY)
    return raw ? JSON.parse(raw) : null
  } catch (e) { return null }
}

function saveGarmin(cfg) {
  try { localStorage.setItem(GARMIN_KEY, JSON.stringify(cfg)); return true } catch (e) { return false }
}

function clearGarmin() {
  try { localStorage.removeItem(GARMIN_KEY) } catch (e) { /* ignore */ }
}

async function testGarmin(cfg) {
  if (!cfg.api) return { ok: false, message: '未填写 API 地址（Garmin Health API 代理），已保存配置，数据仍可通过 FIT 导入。' }
  try {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 5000)
    const res = await fetch(cfg.api, {
      headers: { Authorization: cfg.key ? 'Bearer ' + cfg.key : '', Accept: 'application/json' },
      signal: controller.signal,
    })
    clearTimeout(timer)
    if (res.ok) return { ok: true, message: `连接成功（HTTP ${res.status}）。` }
    return { ok: false, message: `连接失败：HTTP ${res.status}（请检查 API 地址与令牌）。` }
  } catch (e) {
    return { ok: false, message: '连接测试未通过：' + (e.message || e) + '（浏览器跨域限制或地址不可达；保存的配置仍可用）。' }
  }
}

async function refreshCorosCard() {
  const stateEl = $('corosState')
  const detailEl = $('corosDetail')
  if (!stateEl || !detailEl) return
  const st = await fetchCorosStatus()
  if (st === null) {
    stateEl.textContent = '需在 DSH 中登录'
    stateEl.className = 'chip'
    detailEl.textContent = '无法连接 DSH 高驰插件（请确认 DSH 正在运行，端口 62525）。可在 DSH 插件面板登录，或用「导入 FIT」同步数据。'
    return
  }
  if (st.connected) {
    stateEl.textContent = '已连接'
    stateEl.className = 'chip solid'
    const exp = st.expiresAt ? new Date(st.expiresAt).toLocaleString() : '—'
    detailEl.textContent = `高驰账号已授权，凭据有效至 ${exp}。可一键直推课表到手表；数据也可通过 FIT 导出/导入同步。`
  } else {
    stateEl.textContent = '未连接'
    stateEl.className = 'chip'
    detailEl.textContent = '点击「登录高驰」打开官方授权页，完成后此处自动变为已连接。'
  }
}

async function corosLoginFlow() {
  const out = $('corosLoginOut')
  if (!out) return
  out.textContent = '正在请求登录链接…'
  try {
    const res = await fetch(corosUrl('/coros/login/start'), { method: 'POST' })
    if (!res.ok) throw new Error('HTTP ' + res.status)
    const data = await res.json()
    if (data.state === 'connected') {
      out.textContent = '高驰账号已连接。'
      refreshCorosCard()
      return
    }
    if (data.state === 'pending' && data.loginUrl) {
      out.innerHTML = `请在浏览器中打开登录链接完成高驰授权：<a href="${data.loginUrl}" target="_blank" rel="noreferrer">打开高驰登录页</a>`
      if (corosPollTimer) clearInterval(corosPollTimer)
      corosPollTimer = setInterval(async () => {
        try {
          const r = await fetch(corosUrl('/coros/login/poll'), { method: 'POST' })
          if (!r.ok) return
          const d = await r.json()
          if (d.state === 'connected') {
            clearInterval(corosPollTimer); corosPollTimer = null
            const o = $('corosLoginOut')
            if (o) o.textContent = '登录成功，高驰账号已连接。'
            refreshCorosCard()
          } else if (d.state !== 'pending') {
            clearInterval(corosPollTimer); corosPollTimer = null
            const o = $('corosLoginOut')
            if (o) o.textContent = '登录未完成：' + (d.error || d.state)
          }
        } catch (e) { /* 继续轮询 */ }
      }, 3000)
      return
    }
    out.textContent = '登录请求失败：' + (data.error || '未知状态')
  } catch (e) {
    out.textContent = '无法连接 DSH 高驰插件（请确认 DSH 正在运行，端口 62525）。也可用「导入 FIT」同步数据。'
  }
}

function renderLogin() {
  const el = $('view-login')
  const imported = IMPORTED.slice().sort((a, b) => (b.start || 0) - (a.start || 0))
  const standalone = isStandalone()
  const garmin = loadGarmin() || {}
  el.innerHTML = `
    <p class="eyebrow">ACCOUNTS &amp; DATA</p>
    <h1 style="margin:8px 0 4px">登录与数据源</h1>
    <p class="muted small">连接运动账号或导入导出文件。本地优先：所有数据只保存在本机浏览器（IndexedDB），不会上传到任何服务器。${standalone ? ' 本页为独立 HTML 版（数据与功能本地运行；登录高驰需 DSH 运行中）。' : ''}</p>
    <hr class="rule">
    <div class="grid g-2">
      <div class="card">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:10px">
          <h3 style="margin:0">高驰 COROS</h3>
          <span class="chip" id="corosState">${standalone ? '单文件版不可直连' : '检测中…'}</span>
        </div>
        <p class="small muted" id="corosDetail">官方 MCP + OAuth 2.0 登录。登录后可在 DSH 智能体中使用高驰工具；训练数据可通过 FIT 导出/导入同步。</p>
        <div class="coros-actions" style="display:flex;gap:8px;margin-top:10px">
          <button class="btn" id="corosLogin">登录高驰</button>
          <button class="btn ghost" id="corosRefresh">刷新状态</button>
        </div>
        <div id="corosLoginOut" class="small muted" style="margin-top:8px"></div>
        ${standalone ? '<p class="small muted" style="margin-top:6px">独立版：经跨域访问 DSH 高驰插件登录（需 DSH 运行中，端口 62525）。</p>' : ''}
      </div>
      <div class="card">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:10px">
          <h3 style="margin:0">佳明 Garmin</h3><span class="chip">API / 账号</span>
        </div>
        <p class="small muted" style="margin-bottom:8px">填写佳明「个人 API 密钥」即可连接；密钥仅保存在本机 localStorage，不上传。也可以直接导入 garmin.env。</p>
        <div class="form-row" style="gap:10px">
          <div class="field" style="min-width:150px"><label>账号（邮箱/ID，可选）</label>
            <input id="garminUser" value="${esc(garmin.user || '')}" placeholder="you@example.com" style="min-width:150px" /></div>
          <div class="field" style="min-width:170px"><label>个人 API 密钥</label>
            <input id="garminKey" type="password" value="${esc(garmin.key || '')}" placeholder="粘贴 GARMIN_PERSONAL_API_KEY" style="min-width:170px" /></div>
          <div class="field" style="min-width:200px"><label>API 地址（可选）</label>
            <input id="garminApi" value="${esc(garmin.api || '')}" placeholder="中国区 https://apis.garmin.cn/…" style="min-width:200px" /></div>
        </div>
        <div style="display:flex;gap:8px;margin-top:10px;flex-wrap:wrap">
          <button class="btn" id="garminSave">保存并测试连接</button>
          <button class="btn ghost" id="garminGuide">使用说明</button>
          <button class="btn ghost" id="garminEnvPick">导入 garmin.env</button>
          <button class="btn ghost" id="garminClear">清除配置</button>
          <span id="garminStatus" class="small muted"></span>
        </div>
        <input type="file" id="garminEnvFile" accept=".env,.txt" class="hidden" />
        <div id="garminGuidePanel" style="display:none;margin-top:12px;border-top:1px solid var(--line);padding-top:10px">
          <p class="small"><b>1. 打开佳明网页版</b><br>电脑浏览器打开 Garmin Connect（中国区 / 国际区），用与手机 App 相同的区、同一个账号登录。</p>
          <p class="small"><b>2. 找到个人 API 密钥</b><br>右上角头像 → 设置 → 个人 API 密钥。</p>
          <p class="small"><b>3. 新建密钥</b><br>点创建、接受条款、选有效期（30 / 90 / 180 / 365 天），创建后立即复制——它只显示一次。</p>
          <p class="small"><b>4. 保存到本地文件</b><br>别贴进聊天框。在本机新建 <code>garmin.env</code>，写两行：<br><code>GARMIN_PERSONAL_API_KEY=你的密钥</code><br><code>GARMIN_PERSONAL_API_BASE_URL=中国区地址（把 .com 换成 .cn）</code><br>国际区可删掉第二行。</p>
          <p class="small"><b>5. 导入与使用</b><br>点「导入 garmin.env」自动填好密钥与地址；或手动粘贴后「保存并测试连接」。配合 <code>garmin-connect-personal-api-python</code>（Python 3.12+）可拉取最近 13 个月跑步记录、最近 30 天睡眠 / HRV。</p>
          <p class="small muted"><b>安全提示：</b>密钥别发群、别截图、别传网盘；不用的到佳明网页点「删除」即失效；只读你自己的数据。</p>
        </div>
        <ol class="small" style="padding-left:18px;margin:10px 0 0">
          <li>更简单的方式：Garmin Connect → 活动 → 导出 FIT / TCX，拖到下方导入区</li>
        </ol>
      </div>
      <div class="card">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:10px">
          <h3 style="margin:0">华为运动健康 Huawei</h3><span class="chip">官方授权制</span>
        </div>
        <p class="small muted">Huawei Health Kit 需要企业开发者账号与 AppGallery Connect 配置，本机页面无法直接 OAuth。推荐导出后导入：</p>
        <ol class="small" style="padding-left:18px;margin:6px 0 0">
          <li>华为运动健康 App → 我的 → 隐私中心 → 数据导出，申请导出（含 FIT/CSV）</li>
          <li>或使用华为运动健康网页版导出训练记录</li>
          <li>把 FIT 文件拖到下方导入区</li>
        </ol>
      </div>
      <div class="card">
        <h3 style="margin:0 0 6px">其他平台 · 通用导入</h3>
        <p class="small muted">支持 .fit / .fit.gz 文件：Suunto、Polar、COROS、Garmin、华为、苹果健康导出等平台的 FIT 导出文件。导入后与内置数据合并，用于数据分析、跑力值评估与训练计划。</p>
      </div>
    </div>
    <p class="muted small">导入 FIT 已移到「<b>数据</b>」页：打开「数据」→ 在顶部拖入 .fit / .fit.gz 即可。</p>
    <h2>说明</h2>
    <table class="tbl">
      <tbody>
        <tr><th style="text-align:left">高驰</th><td style="text-align:left">官方 OAuth 2.0 登录（借助 DSH 高驰插件完成授权，需 DSH 运行中）。登录后可一键直推课表到手表，也可用 FIT 导入。</td></tr>
        <tr><th style="text-align:left">佳明</th><td style="text-align:left">可填写账号 + API Key/Token + 自建 API 地址并测试连接；官方 Garmin Health API 需要合作资质，FIT 导入是通用方案。</td></tr>
        <tr><th style="text-align:left">华为</th><td style="text-align:left">Health Kit 仅对合作开发者开放，导出 FIT 导入。</td></tr>
        <tr><th style="text-align:left">数据存储</th><td style="text-align:left">导入数据存于本机 IndexedDB，不上传；查询与生成本地完成；清除浏览器数据会一并删除。</td></tr>
        <tr><th style="text-align:left">数据范围</th><td style="text-align:left">导入后参与：数据分析（轨迹/心率/配速/分段/自定义分段）、综合跑力值评估、训练计划参考成绩。</td></tr>
      </tbody>
    </table>
  `
  if (!standalone) {
    $('corosLogin').onclick = () => { void corosLoginFlow() }
    $('corosRefresh').onclick = () => { void refreshCorosCard() }
    void refreshCorosCard()
  } else {
    // 单文件版没有本机 DSH 通道：按钮保留但给出明确说明，避免点了没反应
    const standaloneTip = () => {
      if (typeof WERUN !== 'undefined' && WERUN.toast) {
        WERUN.toast('单文件版无法直连高驰：请用下方 FIT 导入；如需一键直推，请用 DSH 托管的网页版', { ms: 5000 })
      }
    }
    $('corosLogin').onclick = standaloneTip
    $('corosRefresh').onclick = standaloneTip
    const st = $('corosState')
    if (st) { st.textContent = '单文件版不可直连'; st.className = 'chip' }
    const detail = $('corosDetail')
    if (detail) detail.textContent = '单文件版无法访问本机 DSH 高驰插件。请用「导入运动文件」导入 FIT；如需登录高驰并一键直推课表，请用 DSH 托管的网页版。'
  }

  const garminStatus = $('garminStatus')
  $('garminSave').onclick = async () => {
    const cfg = {
      user: ($('garminUser').value || '').trim(),
      key: ($('garminKey').value || '').trim(),
      api: ($('garminApi').value || '').trim(),
    }
    const saved = saveGarmin(cfg)
    garminStatus.textContent = saved ? '已保存，正在测试…' : '保存失败（浏览器禁止本地存储）'
    const result = await testGarmin(cfg)
    garminStatus.textContent = (saved ? '' : '未保存；') + result.message
  }
  $('garminClear').onclick = () => {
    clearGarmin()
    $('garminUser').value = ''
    $('garminKey').value = ''
    $('garminApi').value = ''
    garminStatus.textContent = '已清除佳明配置。'
  }
  const guideBtn = $('garminGuide')
  if (guideBtn) guideBtn.onclick = () => {
    const panel = $('garminGuidePanel')
    if (!panel) return
    const open = panel.dataset.open === '1'
    panel.dataset.open = open ? '0' : '1'
    panel.style.display = open ? 'none' : 'block'
    guideBtn.textContent = open ? '使用说明' : '收起说明'
  }
  const envPick = $('garminEnvPick')
  const envFile = $('garminEnvFile')
  if (envPick && envFile) {
    envPick.onclick = () => envFile.click()
    envFile.onchange = async () => {
      const f = (envFile.files || [])[0]
      if (!f) return
      try {
        const text = await f.text()
        const cfg = {}
        for (const line of text.split(/\r?\n/)) {
          const m = line.match(/^\s*(GARMIN_[A-Z_]+)\s*=\s*(.*)$/)
          if (!m) continue
          if (m[1] === 'GARMIN_PERSONAL_API_KEY') cfg.key = m[2].trim()
          if (m[1] === 'GARMIN_PERSONAL_API_BASE_URL') cfg.api = m[2].trim()
        }
        if (cfg.key) $('garminKey').value = cfg.key
        if (cfg.api) $('garminApi').value = cfg.api
        garminStatus.textContent = cfg.key
          ? '已读取 garmin.env（密钥' + (cfg.api ? ' + 地址' : '') + '），点「保存并测试连接」完成配置。'
          : '文件里没有找到 GARMIN_PERSONAL_API_KEY。'
      } catch (e) {
        garminStatus.textContent = '读取文件失败：' + (e.message || e)
      } finally {
        envFile.value = ''
      }
    }
  }
}

/* ---------------- 教练（规则版问答 + 心率区间） ---------------- */

const COACH_QA = [
  { cat: '配速', q: '为什么轻松跑要跑得那么慢？', a: '轻松跑（E）的目标是建立有氧基础：提升线粒体密度、毛细血管与脂肪供能效率。配速应在能轻松对话的区间（约 59–74% 最大摄氧量）。如果轻松跑跑成中速，会提前启动糖酵解、积累乳酸，长期还会让有氧代偿能力变差。' },
  { cat: '配速', q: '阈值跑（T）应该跑多快？', a: '以「能连续维持约 40–60 分钟」为上限的强度，约 88% 最大摄氧量，乳酸稳定在 2.5–3.0 mmol/L 的亚阈区间最理想。单次有效净时长 30–40 分钟，每组之间慢跑恢复；每周 1–2 次，别贴着极限跑。' },
  { cat: '配速', q: '间歇（I）和重复（R）怎么区分？', a: 'I 约等于 3K–5K 比赛配速（接近最大摄氧量强度），每次 3–5 分钟，工作/恢复约 1:1；R 比 I 更快、完全恢复，用于提升跑步经济性和神经肌肉速度，单次 200–400 m。每周 I ≤ 8%、R ≤ 5% 周跑量。' },
  { cat: '计划', q: '周跑量怎么增加才安全？', a: '每周增幅 ≤10%，每第 4 周减量 20%–30%；短期/长期负荷比保持在 0.8–1.3。连续 2–3 周状态差、晨脉升高 5 次以上或恢复率 <70% 时，先降量再加质量。' },
  { cat: '计划', q: '比赛前一周该怎么安排？', a: '最后 1–2 周减量：跑量降 40%–60%，保留短促刺激（跨步、4–6 组 200 m 或节奏段），赛前 12 天完成最后一次大强度。比赛周前两天只做轻松跑 + 4×20 秒跨步，保证腿部新鲜感。' },
  { cat: '恢复', q: '一次质量课后要恢复多久？', a: '轻松跑约 12–24 小时可再练；阈值课建议间隔 48 小时；间歇/比赛强度间隔 48–72 小时。恢复日做真正的轻松跑或休息，睡眠是最强恢复手段。' },
  { cat: '恢复', q: '睡眠不足、状态差还能训练吗？', a: '可以把当天质量课降级为轻松跑或顺延一天，不要硬顶。恢复率 <70%、晨脉明显升高、HRV 下降时，优先休息；连续多天疲劳要检查负荷与营养。' },
  { cat: '伤病', q: '膝盖或跟腱疼了怎么办？', a: '先停跑 2–3 天做低冲击活动（骑车、游泳），配合力量与放松；疼痛持续加重、夜间痛、肿胀或影响走路时就医。恢复期从走路/慢跑开始，逐步加量，不要带痛硬跑。' },
  { cat: '比赛', q: '赛前和比赛中怎么吃？', a: '赛前 3–4 小时吃易消化碳水（米饭、面条、香蕉），避免高脂高纤；比赛每 15–20 分钟少量补水，超过 60–75 分钟可补糖。赛后 30–60 分钟内补碳水 + 蛋白质加速恢复。' },
  { cat: '比赛', q: '比赛配速怎么定才不崩？', a: '用当前跑力值推算目标，前 5–10 公里略慢于目标配速 3–5 秒，后程按体感提速。5K 要更均匀甚至前慢后快；半马/全马前半程不要快于目标配速太多。' },
  { cat: '数据', q: '心率漂移说明什么？', a: '同样配速下心率逐渐升高、漂移超过 5–8 bpm，常见于有氧效率不足、脱水、高温或疲劳。长期漂移变小说明有氧能力提升；短期漂移大时注意补水与降量。' },
  { cat: '数据', q: '怎么用测试校准训练？', a: '第 1 周做基线测试（5K/2K 或 300–2000 m），之后每约 4 周一次指标测试，减量前再做一次。测试成绩用于更新跑力值与配速区间，不要在疲劳期测试。' },
]

function loadHrSettings() {
  let s = null
  try { s = JSON.parse(localStorage.getItem('runcoach.hr') || 'null') } catch (e) { s = null }
  if (!s) s = {}
  const age = Math.max(10, Math.min(100, Number(s.age) || PROFILE.age || 30))
  const providedMax = Number(s.maxHr)
  const maxHrSet = providedMax > 0
  // 复刻 AimRun：未填最大心率时用 220 − 年龄
  const maxHr = maxHrSet
    ? Math.max(120, Math.min(240, providedMax))
    : Math.max(120, Math.min(240, 220 - age))
  const restHr = Math.max(25, Math.min(140, Number(s.restHr) || 55))
  const method = s.method === 'hrr' ? 'hrr' : 'hrmax'
  const validHrr = restHr >= 30 && restHr <= 120 && (maxHr - restHr) > 30
  return { age, maxHr, restHr, method, maxHrSet, validHrr }
}

function coachStateAdvice() {
  const c = loadCheckins()
  const keys = Object.keys(c).sort().slice(-3)
  const rpes = keys.map(k => c[k].rpe).filter(Boolean)
  const avgRpe = rpes.length ? rpes.reduce((a, b) => a + b, 0) / rpes.length : null
  const load = PROFILE.load || {}
  const recovery = PROFILE.recovery ? PROFILE.recovery.percent : null
  const rpeText = avgRpe != null ? avgRpe.toFixed(1) : '—'
  if ((recovery != null && recovery < 60) || (avgRpe != null && avgRpe >= 8) || (load.ratio != null && load.ratio > 1.3)) {
    return {
      text: `近期体感偏累（RPE ${rpeText} · 恢复 ${recovery ?? '—'}% · 负荷比 ${load.ratio ?? '—'}）：建议降载，质量课改为轻松跑。`,
      actions: [{ id: 'vol-', label: '当前课表 −10%' }, { id: 'quality-easy', label: '质量课降级' }],
    }
  }
  if (avgRpe != null && avgRpe <= 4 && recovery != null && recovery >= 80 && load.ratio != null && load.ratio < 0.9) {
    return {
      text: `状态不错（RPE ${rpeText} · 恢复 ${recovery}% · 负荷比 ${load.ratio}）：可小幅加量。`,
      actions: [{ id: 'vol+', label: '当前课表 +10%' }],
    }
  }
  return {
    text: `当前状态平稳（RPE ${rpeText} · 恢复 ${recovery ?? '—'}% · 负荷比 ${load.ratio ?? '—'}）：保持现有安排。`,
    actions: [],
  }
}

function renderCoach() {
  const el = $('view-coach')
  const hr = loadHrSettings()
  const wk = weeklyVolume(28)
  const advice = coachStateAdvice()
  // 训练区间：复刻 AimRun，按 %最大心率 的 E/M/T/I/R
  const zones = [
    ['E 轻松跑', 0.60, 0.70, '有氧基础、恢复'],
    ['M 马拉松', 0.70, 0.80, '马拉松配速'],
    ['T 阈值跑', 0.80, 0.90, '阈值 / 节奏跑'],
    ['I 间歇跑', 0.90, 0.98, 'VO₂max 间歇'],
    ['R 重复跑', 0.98, 1.00, '速度 / 神经肌肉'],
  ]
  el.innerHTML = `
    <p class="eyebrow">COACH</p>
    <h1 style="margin:8px 0 4px">爱跑教练</h1>
    <p class="muted small">本地教练：结合课表、打卡与负荷给出建议，也能直接改课表；默认不联网，可在「我的」里接入自己的 AI 接口。</p>
    <hr class="rule">
    <h2>当前状态建议</h2>
    <div class="card">
      <p class="small" style="margin:0 0 6px">${advice.text}</p>
      ${advice.actions.map(a => `<button class="btn ghost" data-state="${a.id}" style="margin:4px 6px 0 0;padding:5px 10px;font-size:12px">${a.label}</button>`).join('')}
    </div>
    <h2>今日建议</h2>
    <div class="card"><p class="small" style="margin:0">${weeklyAdvice(wk)}</p></div>
    <h2>心率区间 <span class="small muted">参照 AimRun：最大心率百分比 / 储备心率（Karvonen）</span></h2>
    <div class="card">
      <div class="form-row" style="margin-bottom:10px">
        <div class="field"><label>年龄</label><input type="number" id="hrAge" min="10" max="100" value="${hr.age}" style="min-width:90px"></div>
        <div class="field"><label>最大心率（留空=220−年龄）</label><input type="number" id="hrMax" min="120" max="240" value="${hr.maxHrSet ? hr.maxHr : ''}" placeholder="${hr.maxHr}" style="min-width:110px"></div>
        <div class="field"><label>静息心率</label><input type="number" id="hrRest" min="25" max="140" value="${hr.restHr}" style="min-width:110px"></div>
        <div class="field"><label>分区方法</label>
          <select id="hrMethod">
            <option value="hrmax"${hr.method === 'hrmax' ? ' selected' : ''}>最大心率百分比</option>
            <option value="hrr"${hr.method === 'hrr' ? ' selected' : ''}>储备心率（Karvonen）</option>
          </select></div>
        <button class="btn ghost" id="hrSave">保存</button>
      </div>
      <p class="small muted" style="margin:0 0 8px">当前最大心率 <b>${hr.maxHr}</b> bpm（${hr.maxHrSet ? '手动填写' : '按 220−年龄 估算'}）· 训练区间按最大心率百分比。</p>
      <table class="tbl">
        <thead><tr><th>区间</th><th>心率范围</th><th>用途</th></tr></thead>
        <tbody>
          ${zones.map(([name, lo, hi, use]) => `<tr><td>${name}</td><td>${Math.round(hr.maxHr * lo)}–${Math.round(hr.maxHr * hi)} bpm</td><td class="muted">${use}</td></tr>`).join('')}
        </tbody>
      </table>
      <p class="small muted" style="margin:8px 0 0">跑力值 ${ABILITY.vdot.toFixed(1)} · 阈值配速 ${fmtPace(PACE.T)}/km · 轻松跑 ${paceLabel('E')}</p>
    </div>
    <h2>高驰健康数据（睡眠 / HRV）</h2>
    <div class="card">
      <p class="small muted" style="margin:0 0 8px">经本机 DSH 高驰插件只读读取睡眠、HRV、恢复与训练状态。需要 DSH 已登录高驰账号；只读接口在下次重启 DSH 后生效。</p>
      <button class="btn" id="healthFetch">读取高驰健康数据</button>
      <div id="healthOut" class="small muted" style="margin-top:8px;white-space:pre-wrap"></div>
    </div>
    <h2>训练环境（海拔 / 温度 / 气压 / 空气指数）</h2>
    <div class="card">
      <div class="form-row" style="margin-bottom:8px">
        <div class="field"><label>城市</label><input id="envCity" placeholder="如 北京" value="${esc((loadEnv() || {}).name || '')}" style="min-width:160px"></div>
        <button class="btn ghost" id="envLocate">用最近训练位置</button>
        <button class="btn" id="envFetch">读取环境</button>
        <button class="btn ghost" id="envApply">按环境调整课表</button>
      </div>
      <div id="envOut" class="small muted" style="white-space:pre-wrap"></div>
    </div>
    <h2>教练问答</h2>
    <div class="form-row" style="margin-bottom:10px">
      <div class="field" style="min-width:260px"><input id="coachSearch" placeholder="搜索问题（如：阈值、比赛、膝盖）" style="min-width:260px"></div>
    </div>
    <div id="coachList">
      ${COACH_QA.map(qa => `<details class="card" data-qa="${esc(qa.cat + ' ' + qa.q + ' ' + qa.a)}" style="margin-bottom:8px">
        <summary style="cursor:pointer;font-weight:600">${esc(qa.q)} <span class="chip">${esc(qa.cat)}</span></summary>
        <p class="small" style="margin:8px 0 0">${esc(qa.a)}</p>
      </details>`).join('')}
    </div>
    <p class="muted small">以上为规则与公开训练科学的整理，不替代专业教练与医疗建议。</p>
  `
  $('hrSave').onclick = () => {
    const s = {
      age: Number($('hrAge').value) || 30,
      maxHr: Number($('hrMax').value) || 0,
      restHr: Number($('hrRest').value) || 55,
      method: ($('hrMethod') && $('hrMethod').value) || 'hrmax',
    }
    try { localStorage.setItem('runcoach.hr', JSON.stringify(s)) } catch (e) { /* ignore */ }
    rendered.coach = false
    showView('coach')
  }
  const search = $('coachSearch')
  if (search) search.oninput = () => {
    const kw = (search.value || '').trim().toLowerCase()
    el.querySelectorAll('[data-qa]').forEach(d => {
      d.style.display = !kw || d.dataset.qa.toLowerCase().includes(kw) ? '' : 'none'
    })
  }
  el.querySelectorAll('[data-state]').forEach(b => {
    b.onclick = () => {
      if (!activePlan()) {
        $('view-coach').insertAdjacentHTML('beforeend', '<p class="small muted">还没有激活的训练计划：去「训练计划」生成并保存后再调整。</p>')
        return
      }
      updateActivePlan(p => adjustPlan(p, b.dataset.state))
      rendered.coach = false
      rendered.overview = false
      showView('coach')
    }
  })
  const healthBtn = $('healthFetch')
  if (healthBtn) healthBtn.onclick = async () => {    const out = $('healthOut')
    if (!out) return
    out.textContent = '正在读取…'
    try {
      const res = await fetch(corosUrl('/coros/mcp/tools'))
      if (!res.ok) throw new Error('HTTP ' + res.status)
      const data = await res.json()
      if (data && data.error) throw new Error(data.error)
      const tools = data.tools || []
      const hits = tools.filter(t => /sleep|hrv|health|recovery|stress|readiness|body|wellness/i.test(t.name + ' ' + (t.description || '')))
      if (!hits.length) {
        out.textContent = '已连接高驰插件，但没有睡眠/HRV 类工具。可用工具：\n' + tools.map(t => '- ' + t.name).join('\n')
        return
      }
      out.textContent = '找到 ' + hits.length + ' 个健康类工具，正在读取…'
      const lines = []
      for (const t of hits.slice(0, 4)) {
        try {
          const r = await fetch(corosUrl('/coros/mcp/call'), {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ name: t.name, arguments: {} }),
          })
          const j = await r.json()
          lines.push(t.name + '：' + JSON.stringify(j).slice(0, 500))
        } catch (e) { lines.push(t.name + '：读取失败（' + e.message + '）') }
      }
      out.textContent = lines.join('\n\n')
    } catch (e) {
      out.textContent = '读取失败：' + e.message + '\n请确认：① DSH 已登录高驰；② DSH 正在运行（端口 62525）。'
    }
  }

  const envRender = () => {
    const e = loadEnv()
    const out = $('envOut')
    if (!out) return
    if (!e) {
      out.textContent = '还没有环境数据。填城市或点「用最近训练位置」，再点「读取环境」。'
      return
    }
    const f = envFactors(e)
    out.textContent = `地点 ${e.name} · 海拔 ${e.elevation ?? '—'} m · 温度 ${e.temp ?? '—'}°C · 气压 ${e.pressure ?? '—'} hPa · 湿度 ${e.humidity ?? '—'}% · 风 ${e.wind ?? '—'} km/h · 空气指数 ${e.aqi ?? '—'}（PM2.5 ${e.pm25 ?? '—'}）\n建议：${f.notes.length ? f.notes.join('；') : '环境正常，按原计划'}`
  }
  envRender()
  $('envFetch').onclick = async () => {
    const out = $('envOut')
    out.textContent = '正在读取环境…'
    try {
      const city = ($('envCity').value || '').trim()
      if (!city) throw new Error('请先填城市')
      const geo = await geocodeCity(city)
      const e = await fetchEnvByCoords(geo.lat, geo.lon, geo.name)
      saveEnv(e)
      envRender()
    } catch (err) {
      out.textContent = '读取失败：' + err.message
    }
  }
  $('envLocate').onclick = async () => {
    const out = $('envOut')
    out.textContent = '正在定位（最近一次训练位置）…'
    try {
      const c = latestActivityCoords()
      if (!c) throw new Error('没有可用的训练位置')
      const e = await fetchEnvByCoords(c.lat, c.lon, '最近训练位置')
      saveEnv(e)
      envRender()
    } catch (err) {
      out.textContent = '读取失败：' + err.message
    }
  }
  $('envApply').onclick = () => {
    const out = $('envOut')
    const e = loadEnv()
    if (!e) { out.textContent = '还没有环境数据，先读取环境。'; return }
    let notes = null
    const ok = updateActivePlan((p) => { notes = applyEnvAdjust(p, e) })
    if (!ok) {
      out.textContent += '\n（没有激活课表，无法自动调整；去「训练计划」生成并保存课表后再试）'
      return
    }
    rendered.overview = false
    rendered.plan = false
    out.textContent += `\n\n已按环境调整当前课表：${notes.notes.length ? notes.notes.join('；') : '环境正常，未修改'}`
  }
}

/* ---------------- 训练环境：海拔/温度/气压/空气指数 → 自动调整课表 ---------------- */

const ENV_KEY = 'runcoach.env'

function loadEnv() {
  try { return JSON.parse(localStorage.getItem(ENV_KEY) || 'null') } catch (e) { return null }
}

function saveEnv(env) {
  try { localStorage.setItem(ENV_KEY, JSON.stringify(env)); return true } catch (e) { return false }
}

async function geocodeCity(city) {
  const url = `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(city)}&count=1&language=zh&format=json`
  const res = await fetch(url)
  const data = await res.json()
  const hit = (data.results || [])[0]
  if (!hit) throw new Error('没有找到这个城市')
  return { lat: hit.latitude, lon: hit.longitude, name: hit.name + (hit.admin1 ? ' · ' + hit.admin1 : ''), elevation: hit.elevation }
}

async function fetchEnvByCoords(lat, lon, name) {
  const weatherUrl = `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&current=temperature_2m,relative_humidity_2m,surface_pressure,weather_code,wind_speed_10m&timezone=auto`
  const airUrl = `https://air-quality-api.open-meteo.com/v1/air-quality?latitude=${lat}&longitude=${lon}&current=european_aqi,us_aqi,pm2_5&timezone=auto`
  const [w, a] = await Promise.all([
    fetch(weatherUrl).then((r) => r.json()),
    fetch(airUrl).then((r) => r.json()).catch(() => null),
  ])
  const cur = w.current || {}
  const air = (a && a.current) || {}
  return {
    name, lat, lon,
    elevation: w.elevation != null ? Math.round(w.elevation) : null,
    temp: cur.temperature_2m != null ? Math.round(cur.temperature_2m * 10) / 10 : null,
    humidity: cur.relative_humidity_2m != null ? Math.round(cur.relative_humidity_2m) : null,
    pressure: cur.surface_pressure != null ? Math.round(cur.surface_pressure * 10) / 10 : null,
    wind: cur.wind_speed_10m != null ? Math.round(cur.wind_speed_10m * 10) / 10 : null,
    weatherCode: cur.weather_code ?? null,
    aqi: air.european_aqi ?? air.us_aqi ?? null,
    pm25: air.pm2_5 != null ? Math.round(air.pm2_5 * 10) / 10 : null,
    at: Date.now(),
  }
}

function latestActivityCoords() {
  for (const a of ALL) {
    const doc = docFor(a.id)
    const recs = doc && doc.records
    if (!recs) continue
    let lat = 0, lon = 0, n = 0
    for (const r of recs) {
      if (r.lat != null && r.lon != null) { lat += r.lat; lon += r.lon; n++ }
    }
    if (n > 10) return { lat: lat / n, lon: lon / n, name: '最近一次训练位置' }
  }
  return null
}

function envFactors(env) {
  const notes = []
  let volume = 1
  let pace = 0
  let downgrade = false
  if (!env) return { volume: 1, pace: 0, downgrade: false, notes: ['还没有环境数据'] }
  const alt = env.elevation || 0
  if (alt > 1500) {
    volume *= 0.9
    pace += 8 + Math.min(20, ((alt - 1500) / 500) * 4)
    notes.push(`海拔 ${alt} m：跑量 −10%，配速放宽约 ${Math.round(8 + Math.min(20, ((alt - 1500) / 500) * 4))} 秒/km`)
  } else if (alt > 1000) {
    pace += 4
    notes.push(`海拔 ${alt} m：配速放宽约 4 秒/km`)
  }
  if (env.temp != null && env.temp >= 28) {
    volume *= 0.9
    pace += 6
    notes.push(`气温 ${env.temp}°C：跑量 −10%，配速放宽 6 秒/km，尽量清晨/傍晚`)
  } else if (env.temp != null && env.temp >= 22) {
    pace += 3
    notes.push(`气温 ${env.temp}°C：配速放宽 3 秒/km`)
  }
  if (env.temp != null && env.temp <= 0) {
    pace += 4
    notes.push(`气温 ${env.temp}°C：注意保暖与充分热身`)
  }
  if (env.aqi != null && env.aqi > 150) {
    downgrade = true
    volume *= 0.7
    notes.push(`空气指数 ${env.aqi}：质量课降为轻松跑/室内，跑量 −30%`)
  } else if (env.aqi != null && env.aqi > 100) {
    downgrade = true
    volume *= 0.9
    notes.push(`空气指数 ${env.aqi}：质量课降为轻松跑，跑量 −10%`)
  }
  if (env.pressure != null && env.pressure < 995) notes.push(`气压 ${env.pressure} hPa：偏低，注意体感`)
  return { volume: Math.round(volume * 100) / 100, pace: Math.round(pace), downgrade, notes }
}

function applyEnvAdjust(plan, env) {
  const f = envFactors(env)
  const to200 = (v) => Math.max(0.2, Math.round(v * 5) / 5)
  plan.list.forEach((w) => {
    w.days.forEach((d) => {
      if (d.type === 'REST') return
      if (f.downgrade && (d.type === 'Q1' || d.type === 'Q2')) {
        d.type = 'E'
        d.title = '轻松跑（环境降级）'
        d.detail = 'E 配速；当前环境不适合强度课，改为轻松跑'
        d.pace = 'E'
      }
      if (f.volume !== 1) d.km = to200((d.km || 0) * f.volume)
    })
    w.km = Math.round(w.days.reduce((s, d) => s + (d.km || 0), 0) * 10) / 10
  })
  plan.envAdjusted = f.notes
  return f
}

/* ---------------- 跑力值体系（综合多项数据） ----------------
 * 不是取「最近最快一次」，而是把多个数据源换算成同一维度的跑力值
 * （VDOT 体系），剔除离群后加权合成：
 *   1. 阈值配速（高驰实测生理锚点）
 *   2. 赛事预测（5K/10K/半马/全马，高驰综合能力输出）
 *   3. 近 90 天各距离（1K–10K）分段最佳窗口 —— 训练数据，权重较低
 * 由此得到综合跑力值，再换算各项目参考目标成绩与训练配速。
 * --------------------------------------------------------- */
const VDOT_ANCHORS = [
  [30, 348], [32, 332], [34, 318], [36, 300], [38, 285], [40, 270],
  [42, 258], [45, 247], [47, 238], [50, 230], [52, 223], [55, 215],
  [57, 210], [60, 202], [62, 197], [65, 190], [68, 184], [70, 179],
]

function vdotFromThreshold(secPerKm) {
  const t = secPerKm
  for (let i = 0; i < VDOT_ANCHORS.length - 1; i++) {
    const [v1, p1] = VDOT_ANCHORS[i]
    const [v2, p2] = VDOT_ANCHORS[i + 1]
    if (t <= p1 && t >= p2) {
      const f = (p1 - t) / (p1 - p2)
      return Math.round(v1 + f * (v2 - v1))
    }
  }
  return t > VDOT_ANCHORS[0][1] ? VDOT_ANCHORS[0][0] : VDOT_ANCHORS[VDOT_ANCHORS.length - 1][0]
}

function tFromVdot(vdot) {
  const table = VDOT_ANCHORS
  if (vdot <= table[0][0]) return table[0][1]
  if (vdot >= table[table.length - 1][0]) return table[table.length - 1][1]
  for (let i = 0; i < table.length - 1; i++) {
    const [v1, p1] = table[i]
    const [v2, p2] = table[i + 1]
    if (vdot >= v1 && vdot <= v2) {
      const f = (vdot - v1) / (v2 - v1)
      return Math.round(p1 + f * (p2 - p1))
    }
  }
  return table[table.length - 1][1]
}

const T = PROFILE.fitness?.thresholdPaceSecPerKm || 240

/* 距离换算比例（以 5K 为 1，取自公开的跑力等价比：如 5K 20:00 ↔ 10K 41:29 等） */
const RACE_RATIO = { '5K': 1, '10K': 2.062, HM: 4.543, M: 9.407, '3000': 0.585, '1500': 0.268, '800': 0.117, '400': 0.052 }

/** 在一段记录的累计距离上，寻找覆盖 meters 的最快时间窗口。 */
function bestWindowTime(recs, meters) {
  let best = null
  let k = 0
  for (let i = 1; i < recs.length; i++) {
    const r = recs[i]
    if (r.dist == null || r.t == null) continue
    while (k < i && r.dist - recs[k].dist >= meters) k++
    const j = k - 1
    if (j >= 0 && r.dist - recs[j].dist >= meters) {
      const t = r.t - recs[j].t
      if (t > 0 && (best === null || t < best)) best = t
    }
  }
  return best
}

/** 解析成绩输入：支持 mm:ss、h:mm:ss 或秒数。 */
function parseTimeInput(str) {
  if (!str) return null
  const text = String(str).trim().replace(/：/g, ':')
  if (!text) return null
  const parts = text.split(':')
  if (parts.length > 3 || parts.some(p => p === '' || isNaN(Number(p)))) return null
  const nums = parts.map(Number)
  if (nums.length === 1) return nums[0]
  if (nums.length === 2) return nums[0] * 60 + nums[1]
  return nums[0] * 3600 + nums[1] * 60 + nums[2]
}

/** 综合跑力值：多数据源 → 同一 VDOT 维度 → 离群剔除 + 加权平均。 */
function computeAbility() {
  const parts = []
  // 1. 阈值配速（生理锚点，权重最高）
  parts.push({ source: '阈值配速', vdot: vdotFromThreshold(T), weight: 1.5 })

  // 2. 高驰赛事预测（能力体系的综合输出）
  const preds = PROFILE.fitness?.predictions || {}
  const predWeights = { '5K': 1.0, '10K': 0.8, HM: 0.5, M: 0.3 }
  for (const [k, w] of Object.entries(predWeights)) {
    const secs = parseTimeInput(preds[k])
    if (!secs) continue
    const ratio = RACE_RATIO[k]
    const eq5k = secs / ratio
    const pace5k = eq5k / 5
    parts.push({ source: `${k} 预测`, vdot: vdotFromThreshold(pace5k / 0.956), weight: w })
  }

  // 3. 近 90 天训练分段（训练不是比赛：按 98% 努力修正，权重低；长距离更低）
  const cutoff = Date.now() / 1000 - 90 * 86400
  const windows = [[1000, 0.25], [2000, 0.25], [3000, 0.25], [5000, 0.2], [8000, 0.1], [10000, 0.1]]
  for (const [d, w] of windows) {
    let best = null
    for (const a of ALL) {
      if (!a.start || a.start < cutoff) continue
      const doc = docFor(a.id)
      if (!doc || !doc.records) continue
      const t = bestWindowTime(doc.records, d)
      if (t && (!best || t < best)) best = t
    }
    if (!best) continue
    const eq5k = d === 5000 ? best : best * Math.pow(5000 / d, 1.06)
    const pace5k = (eq5k / 5) * 0.98 // 训练努力修正：训练通常不是全力
    const label = d >= 1000 ? `${d / 1000}K` : `${d}m`
    parts.push({ source: `近90天 ${label} 训练`, vdot: vdotFromThreshold(pace5k / 0.956), weight: w })
  }

  // 离群剔除（与中位数相差 > 8 VDOT 丢弃）后加权平均
  const sorted = parts.map(p => p.vdot).sort((a, b) => a - b)
  const median = sorted.length % 2
    ? sorted[(sorted.length - 1) / 2]
    : (sorted[sorted.length / 2 - 1] + sorted[sorted.length / 2]) / 2
  let sum = 0, wsum = 0
  const kept = []
  for (const p of parts) {
    if (Math.abs(p.vdot - median) > 8) continue
    kept.push(p)
    sum += p.vdot * p.weight
    wsum += p.weight
  }
  const vdot = wsum ? sum / wsum : median
  return { vdot: Math.round(vdot * 10) / 10, parts: kept, median }
}

let ABILITY = computeAbility()

function buildPace() {
  const t = tFromVdot(ABILITY.vdot)
  return {
    E: [Math.round(t * 1.30), Math.round(t * 1.52)],
    M: Math.round(t * 1.07),
    T: Math.round(t),
    I: Math.round(t * 0.93),
    R: Math.round(t * 0.88),
  }
}

function refreshAbility() {
  ABILITY = computeAbility()
  PACE = buildPace()
}

let PACE = buildPace()

/** 综合跑力值 → 某项目参考目标成绩（秒）。 */
function targetFromAbility(goal) {
  const time5k = PACE.T * 0.956 * 5
  return time5k * (RACE_RATIO[goal] || 1)
}

function abilitySources() {
  return ABILITY.parts.map(p => `${p.source} ${p.vdot}`).join(' · ')
}

function paceLabel(type) {
  if (type === 'E') return `${fmtPace(PACE.E[0])}–${fmtPace(PACE.E[1])}/km`
  if (PACE[type]) return `${fmtPace(PACE[type])}/km`
  return ''
}

/* ---------------- 视图切换 ---------------- */

const rendered = { overview: false, data: false, plan: false, strength: false, stretch: false, theory: false, coach: false, login: false }

function showView(id) {
  currentView = id
  document.querySelectorAll('#nav button').forEach(b => b.classList.toggle('active', b.dataset.view === id))
  document.querySelectorAll('.view').forEach(v => v.classList.toggle('active', v.id === 'view-' + id))
  if (!rendered[id]) {
    rendered[id] = true
    const fallback = {
      overview: renderOverview, data: renderData, plan: renderPlan, strength: renderStrength,
      stretch: renderStretch, theory: renderTheory, coach: renderCoach, login: renderLogin,
    }
    const fn = (window.WERUN_VIEWS || {})[id] || fallback[id]
    if (fn) fn()
  }
  if (id === 'data') { drawList(); if (current) { drawTrack(); drawCharts() } }
  if (window.WERUN && WERUN.setHash) WERUN.setHash(id)
}

/* =========================================================================
 * 概览
 * ========================================================================= */

function weeklyVolume(days) {
  const cutoff = Math.floor(Date.now() / 1000) - days * 86400
  let dist = 0
  let count = 0
  for (const a of ALL) {
    if (a.start && a.start >= cutoff) { dist += a.distance || 0; count++ }
  }
  return { km: dist / 1000, count }
}

function renderOverview() {
  const el = $('view-overview')
  const wk = weeklyVolume(28)
  const f = PROFILE.fitness || {}
  const last = INDEX[0]
  const hrS = loadHrSettings()
  const zoneRows = [
    ['E 轻松跑', 0.60, 0.70, `${fmtPace(PACE.E[0])}–${fmtPace(PACE.E[1])}`, '有氧基础、恢复'],
    ['M 马拉松', 0.70, 0.80, fmtPace(PACE.M), '马拉松配速'],
    ['T 阈值跑', 0.80, 0.90, fmtPace(PACE.T), '阈值 / 节奏跑'],
    ['I 间歇跑', 0.90, 0.98, fmtPace(PACE.I), 'VO₂max 间歇'],
    ['R 重复跑', 0.98, 1.00, fmtPace(PACE.R), '速度 / 神经肌肉'],
  ]
  el.innerHTML = `
    <p class="eyebrow">WERUN TRAINING DESK</p>
    <h1 style="margin:8px 0 4px">WERUN</h1>
    <p class="muted small">${esc(PROFILE.nickname || '跑者')} 的训练台 · 数据截至 ${esc(PROFILE.capturedAt || '')} · 分析基于高驰 FIT 文件 · 理论依据见「训练理论」</p>
    <hr class="rule">
    <div class="grid g-4">
      <div class="card"><div class="k">综合跑力值</div><div class="v">${ABILITY.vdot.toFixed(1)}</div><div class="note">阈值 ${fmtPace(T)}/km · 多数据合成</div></div>
      <div class="card"><div class="k">最大摄氧量</div><div class="v">${f.vo2max ?? '—'}<small>ml/kg/min</small></div><div class="note">跑力等级 ${f.runningLevel ?? '—'}</div></div>
      <div class="card"><div class="k">近 4 周跑量</div><div class="v">${wk.km.toFixed(1)}<small>km</small></div><div class="note">${wk.count} 次 · 周均 ${(wk.km / 4).toFixed(1)} km</div></div>
      <div class="card"><div class="k">恢复状态</div><div class="v">${PROFILE.recovery?.percent ?? '—'}<small>%</small></div><div class="note">${esc(PROFILE.recovery?.level || '')} · 负荷比 ${PROFILE.load?.ratio ?? '—'}</div></div>
    </div>
    <p class="muted small" style="margin:10px 0 0">跑力值来源：${esc(abilitySources())} → 综合 <b>${ABILITY.vdot.toFixed(1)}</b>（VDOT 体系，离群剔除后加权；不是取单次最快）</p>
    <h2>今日训练</h2>
    ${renderTodayCard()}
    <h2>赛程预测</h2>
    <table class="tbl">
      <thead><tr><th>距离</th><th>当前预测</th><th>对应配速</th></tr></thead>
      <tbody>
        ${Object.entries(f.predictions || {}).map(([k, v]) => {
          const dist = { '5K': 5000, '10K': 10000, HM: 21097, M: 42195 }[k]
          const secs = v.split(':').reduce((acc, x) => acc * 60 + Number(x), 0)
          return `<tr><td>${k}</td><td>${v}</td><td>${fmtPace(secs / (dist / 1000))}/km</td></tr>`
        }).join('')}
      </tbody>
    </table>
    <h2>训练区间（心率 / 配速）</h2>
    <table class="tbl">
      <thead><tr><th>区间</th><th>心率</th><th>配速</th><th>说明</th></tr></thead>
      <tbody>
        ${zoneRows.map(([name, lo, hi, pace, use]) => `<tr><td>${name}</td><td>${Math.round(hrS.maxHr * lo)}–${Math.round(hrS.maxHr * hi)} bpm</td><td>${pace}/km</td><td class="muted">${use}</td></tr>`).join('')}
      </tbody>
    </table>
    <p class="muted small" style="margin:6px 0 0">心率按最大心率 ${hrS.maxHr} bpm（${hrS.maxHrSet ? '手动填写' : '220−年龄 估算'}）的百分比；配速来自 Daniels VDOT 体系。</p>
    <h2>最近训练</h2>
    <table class="tbl">
      <thead><tr><th>日期</th><th>类型</th><th>距离</th><th>用时</th><th>配速</th><th>心率</th></tr></thead>
      <tbody>
        ${ALL.slice(0, 6).map(a => `<tr><td>${dateOf(a.start)}</td><td>${esc(sportLabel(a))}</td>
          <td>${fmtKm(a.distance)} km</td><td>${a.durationFmt || '—'}</td>
          <td>${a.avgPace || '—'}/km</td><td>${a.avgHr ?? '—'}</td></tr>`).join('')}
      </tbody>
    </table>
    <h2>本周建议</h2>
    <div class="card">
      <p class="small" style="margin:0">${weeklyAdvice(wk)}</p>
    </div>
    <h2>模块入口</h2>
    <div class="grid g-3">
      <button class="btn ghost" style="justify-content:flex-start" data-goto="data">数据分析 → 逐次查看轨迹、配速与分段</button>
      <button class="btn ghost" style="justify-content:flex-start" data-goto="plan">训练计划 → 按目标赛事生成周期化课表</button>
      <button class="btn ghost" style="justify-content:flex-start" data-goto="strength">力量训练 → 分阶段的抗阻与核心方案</button>
      <button class="btn ghost" style="justify-content:flex-start" data-goto="stretch">拉伸放松 → 动态热身、静态放松与筋膜释放</button>
      <button class="btn ghost" style="justify-content:flex-start" data-goto="theory">训练理论 → VDOT、周期、负荷、恢复等十九篇</button>
    </div>
  `
  el.querySelectorAll('[data-goto]').forEach(b => b.onclick = () => showView(b.dataset.goto))
  el.querySelectorAll('[data-checkin]').forEach(b => {
    b.onclick = () => {
      const action = b.dataset.checkin
      if (action === 'done' && $('rateForm')) {
        $('rateForm').style.display = 'block'
        return
      }
      if (checkinToday(action)) {
        rendered.overview = false
        showView('overview')
      }
    }
  })
  if ($('rateSave')) {
    $('rateSave').onclick = () => {
      const rating = { rpe: Number($('rateRpe').value) || 6, feel: $('rateFeel').value, note: $('rateNote').value }
      if (checkinToday('done', rating)) {
        rendered.overview = false
        showView('overview')
      }
    }
  }
}

function weeklyAdvice(wk) {
  const load = PROFILE.load || {}
  const ratio = load.ratio
  if (ratio != null && ratio < 0.8) {
    return `当前负荷比 ${ratio}，处于「负荷回落」区间：适合逐步恢复跑量并加入 1 次质量课。` +
      `以周跑量 ${wk.km.toFixed(1)} km 为基数，下周可按 +5%–10%（约 ${(wk.km * 1.08).toFixed(1)} km）安排，` +
      `并把一次阈值课（T 配速 ${fmtPace(PACE.T)}/km）放在状态最好的一天。`
  }
  if (ratio != null && ratio > 1.5) {
    return `负荷比 ${ratio} 偏高：本周优先恢复，跑量降到上周的 80%，质量课改为轻松跑，` +
      `关注睡眠与恢复数据，恢复到 100% 再回到正常训练。`
  }
  return `负荷比 ${ratio ?? '—'} 处于稳定区间：维持当前节奏，每周 1–2 次质量课（T ${fmtPace(PACE.T)}/km），` +
    `长距离保持周跑量的 25%–30%。`
}

/* =========================================================================
 * 数据模块（复用高精度的本地 FIT 解析结果）
 * ========================================================================= */

let current = null
let trackMode = 'hr'

function sportLabel(a) {
  if (a.subSportName === 'track') return '操场跑'
  if (a.subSportName === 'treadmill') return '跑步机'
  if (a.sportName === 'running') return '户外跑'
  if (a.sportName === 'cycling') return '骑行'
  return a.sportName || '运动'
}

function renderData() {
  const imported = IMPORTED.slice().sort((a, b) => (b.start || 0) - (a.start || 0))
  $('view-data').innerHTML = `
    <p class="eyebrow">ANALYSIS</p>
    <h1 style="margin:8px 0 4px">跑步数据分析</h1>
    <p class="muted small">点击左侧记录查看轨迹、心率/配速/海拔曲线与每公里分段；数据直接解析自 FIT 原文。</p>
    <hr class="rule">
    <div id="dropZone" class="card" style="border:2px dashed var(--line-strong);text-align:center;padding:22px 16px;cursor:pointer">
      <p class="small" style="margin:0">把 .fit / .fit.gz 拖到这里，或点击选择文件（支持多选）—— 导入后立即出现在左侧列表</p>
      <input type="file" id="fitFiles" multiple accept=".fit,.gz" class="hidden" />
    </div>
    <div id="importLog" class="small muted" style="margin-top:8px;white-space:pre-wrap"></div>
    ${imported.length ? `<h2 style="margin-top:16px">已导入数据（${imported.length}）</h2>
      <table class="tbl" style="margin-bottom:14px">
        <thead><tr><th>日期</th><th>类型</th><th>距离</th><th>用时</th><th>心率</th><th>来源文件</th><th></th></tr></thead>
        <tbody>${imported.map(a => {
          const doc = IMPORTED_DOCS[a.id] || {}
          const src = (doc.meta && doc.meta.source) || a.device || '—'
          return `<tr><td>${a.start ? dateOf(a.start) : '—'}</td><td>${esc(sportLabel(a))}</td>
            <td>${fmtKm(a.distance)} km</td><td>${a.durationFmt || '—'}</td><td>${a.avgHr ?? '—'}</td>
            <td class="muted" style="max-width:220px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(src)}</td>
            <td><button class="btn ghost" data-del="${esc(a.id)}" style="padding:2px 8px;font-size:11px">移除</button></td></tr>`
        }).join('')}</tbody>
      </table>` : '<p class="muted small">还没有导入的数据；在上面拖入 .fit 即可。</p>'}
    <div class="data-layout" id="dataLayout">
      <div class="data-list" id="dataList"></div>
      <div class="data-detail" id="dataDetail">
        <div class="muted small" style="padding:30px 0">在左侧选择一次训练。</div>
      </div>
    </div>
  `
  drawList()
  bindImportUI()
  $('view-data').querySelectorAll('[data-del]').forEach(b => {
    b.onclick = async () => { await removeImported(b.dataset.del) }
  })
}

function drawList() {
  const el = $('dataList')
  if (!el || el.childElementCount) return
  ALL.forEach((a, i) => {
    const b = document.createElement('button')
    b.className = 'item' + (current === a ? ' active' : '')
    b.innerHTML = `<div class="r1"><span>${dateOf(a.start)} · ${esc(sportLabel(a))}${a.imported ? ' · 导入' : ''}</span><span>${fmtKm(a.distance)} km</span></div>
      <div class="r2"><span>${a.durationFmt || '—'} · ${a.avgPace || '—'}/km</span><span>♥ ${a.avgHr ?? '—'}</span></div>`
    b.onclick = () => { selectActivity(a); }
    el.appendChild(b)
  })
  if (!current && ALL[0]) selectActivity(ALL[0])
}

function selectActivity(a) {
  current = a
  document.querySelectorAll('#dataList .item').forEach((el, i) => el.classList.toggle('active', ALL[i] === a))
  const el = $('dataDetail')
  const doc = docFor(a.id)
  if (!doc) {
    el.innerHTML = `<div class="muted">数据缺失：${esc(a.id)}</div>`
    return
  }
  window.__COROS_ACTIVITY__ = doc
  el.innerHTML = dataDetailHtml(a)
  renderDataCards(a, doc.records || [])
  renderOverlayChart(doc.records || [])
  $('trackModeHr').onclick = () => { trackMode = 'hr'; $('trackModeHr').classList.add('on'); $('trackModePace').classList.remove('on'); drawTrack() }
  $('trackModePace').onclick = () => { trackMode = 'pace'; $('trackModePace').classList.add('on'); $('trackModeHr').classList.remove('on'); drawTrack() }
  if ($('axisDist')) $('axisDist').onclick = () => { chartAxis = 'dist'; $('axisDist').classList.add('on'); $('axisTime').classList.remove('on'); renderDataCards(a, doc.records || []); renderOverlayChart(doc.records || []) }
  if ($('axisTime')) $('axisTime').onclick = () => { chartAxis = 'time'; $('axisTime').classList.add('on'); $('axisDist').classList.remove('on'); renderDataCards(a, doc.records || []); renderOverlayChart(doc.records || []) }
  if ($('axisDist')) $('axisDist').classList.toggle('on', chartAxis === 'dist')
  if ($('axisTime')) $('axisTime').classList.toggle('on', chartAxis === 'time')
  if ($('smoothToggle')) $('smoothToggle').onchange = () => {
    dataSmooth = !!$('smoothToggle').checked
    renderDataCards(a, doc.records || [])
    renderOverlayChart(doc.records || [])
  }
  const modeSel = $('splitMode')
  const customInput = $('splitCustom')
  const applyMode = () => {
    selSeg = -1
    if (modeSel) splitMode = modeSel.value
    if (customInput) splitCustomKm = Number(customInput.value) || 1
    renderSplits()
    drawTrack()
  }
  if (modeSel) modeSel.onchange = applyMode
  if (customInput) customInput.oninput = () => { if (splitMode === 'custom') applyMode() }
  const applyBtn = $('splitApply')
  if (applyBtn) applyBtn.onclick = applyMode
  if (modeSel) modeSel.value = splitMode
  if (customInput) customInput.value = splitCustomKm
  renderSplits()
  drawTrack()
  const mapLink = $('mapLink')
  if (mapLink) {
    mapLink.href = (a.bounds && a.bounds.minLat != null && a.bounds.minLon != null)
      ? 'https://www.openstreetmap.org/#map=15/' + a.bounds.minLat + '/' + a.bounds.minLon
      : '#'
  }
  $('dataDetail').scrollTop = 0
}

function dataSummaryHtml(a, recs) {
  const { pace } = seriesFor(recs)
  const vals = []
  let dist = 0
  for (let i = 0; i < recs.length; i++) {
    if (recs[i].dist != null) dist = recs[i].dist
    if (pace[i] != null) vals.push({ d: dist, p: pace[i], hr: recs[i].hr })
  }
  if (vals.length < 20) return ''
  const half = vals[Math.floor(vals.length / 2)].d
  const f = vals.filter(v => v.d <= half), s = vals.filter(v => v.d > half)
  const avg = (arr) => arr.reduce((x, v) => x + v.p, 0) / Math.max(arr.length, 1)
  const p1 = avg(f), p2 = avg(s)
  const pct = p1 > 0 ? (p2 - p1) / p1 * 100 : 0
  const paceText = pct < -2 ? `后半程更快 ${Math.abs(pct).toFixed(1)}%` : pct > 2 ? `后半程变慢 ${pct.toFixed(1)}%` : '全程配速稳定'
  const hrF = f.filter(v => v.hr != null), hrS = s.filter(v => v.hr != null)
  const hr1 = hrF.length ? hrF.reduce((x, v) => x + v.hr, 0) / hrF.length : null
  const hr2 = hrS.length ? hrS.reduce((x, v) => x + v.hr, 0) / hrS.length : null
  const drift = hr1 != null && hr2 != null ? (hr2 - hr1).toFixed(0) : null
  const avgSec = a.avgPace ? parsePaceSec(a.avgPace) : null
  let intensity = '—'
  if (avgSec != null) {
    if (avgSec <= PACE.T * 1.01) intensity = '接近或高于阈值，属于节奏/间歇刺激'
    else if (avgSec <= PACE.M * 1.02) intensity = '马配附近，属于中高强度'
    else intensity = '慢跑/恢复性有氧'
  }
  let advice = ''
  if (pct > 3) advice = '后半程掉速明显：下一次前半程降 3–5 秒/km，注意补给与配速纪律。'
  else if (pct < -2) advice = '后程加速，说明耐力储备不错；可作为比赛或测试参考。'
  else if (avgSec != null && avgSec <= PACE.T) advice = '强度课：关注组间恢复，次日安排轻松跑。'
  else advice = '配速分布均匀，属于健康的训练节奏。'
  return `<h3 style="margin-top:22px">本次小结（自动）</h3>
    <div class="card">
      <p class="small" style="margin:0 0 6px">${paceText}${drift != null ? ` · 平均心率前段 ${Math.round(hr1)} → 后段 ${Math.round(hr2)}（漂移 ${drift} bpm）` : ''}</p>
      <p class="small muted" style="margin:0 0 6px">强度判定：${intensity}</p>
      <p class="small" style="margin:0">${advice}</p>
    </div>`
}

function parsePaceSec(s) {
  const m = /^(\d+):(\d+)$/.exec(String(s).trim())
  return m ? Number(m[1]) * 60 + Number(m[2]) : null
}

/* ---------------- 训练课导出：FIT workout / CSV ---------------- */

const FIT_CRC_TABLE = (() => {
  const t = new Uint16Array(256)
  for (let i = 0; i < 256; i++) {
    let c = i
    for (let j = 0; j < 8; j++) c = (c & 1) ? ((c >>> 1) ^ 0xA001) : (c >>> 1)
    t[i] = c
  }
  return t
})()

function fitCrc16(bytes) {
  let crc = 0
  for (let i = 0; i < bytes.length; i++) crc = (crc >>> 8) ^ FIT_CRC_TABLE[(crc ^ bytes[i]) & 0xFF]
  return crc & 0xFFFF
}

function utf8Bytes(str) {
  if (typeof TextEncoder !== 'undefined') return Array.from(new TextEncoder().encode(str))
  const out = []
  for (const ch of String(str)) {
    const cp = ch.codePointAt(0)
    if (cp < 0x80) out.push(cp)
    else if (cp < 0x800) out.push(0xC0 | (cp >> 6), 0x80 | (cp & 0x3F))
    else if (cp < 0x10000) out.push(0xE0 | (cp >> 12), 0x80 | ((cp >> 6) & 0x3F), 0x80 | (cp & 0x3F))
    else out.push(0xF0 | (cp >> 18), 0x80 | ((cp >> 12) & 0x3F), 0x80 | ((cp >> 6) & 0x3F), 0x80 | (cp & 0x3F))
  }
  return out
}

/** 生成 FIT 训练课文件（workout + workout_step）。 */
function fitWorkoutBytes(name, steps) {
  const msgs = []
  const u16 = (v) => [v & 0xFF, (v >> 8) & 0xFF]
  const u32 = (v) => [v & 0xFF, (v >> 8) & 0xFF, (v >> 16) & 0xFF, (v >> 24) & 0xFF]
  const def = (local, global, fields) => {
    const arr = [0x40 | local, 0, 0, global & 0xFF, (global >> 8) & 0xFF, fields.length]
    for (const f of fields) arr.push(f.num, f.size, f.type)
    msgs.push(Uint8Array.from(arr))
  }
  const data = (local, bytes) => {
    const out = new Uint8Array(bytes.length + 1)
    out[0] = local
    out.set(bytes, 1)
    msgs.push(out)
  }
  const nameBytes = utf8Bytes(String(name).slice(0, 40))
  // file_id: type=workout(7), manufacturer=1, product=1, serial=0, time_created
  def(0, 0, [{ num: 0, size: 1, type: 0 }, { num: 1, size: 2, type: 0x84 }, { num: 2, size: 2, type: 0x84 }, { num: 3, size: 4, type: 0x8C }, { num: 4, size: 4, type: 0x86 }])
  data(0, Uint8Array.from([7, ...u16(1), ...u16(1), ...u32(0), ...u32(Math.floor(Date.now() / 1000) - 631065600)]))
  // workout: sport=running(1), num_valid_steps, wkt_name
  def(1, 26, [{ num: 4, size: 1, type: 0 }, { num: 6, size: 2, type: 0x84 }, { num: 8, size: nameBytes.length + 1, type: 0x07 }])
  data(1, Uint8Array.from([1, ...u16(steps.length), ...nameBytes, 0]))
  // workout_step: message_index, duration_type, duration_value, intensity
  def(2, 27, [{ num: 254, size: 2, type: 0x84 }, { num: 0, size: 1, type: 0 }, { num: 1, size: 4, type: 0x86 }, { num: 12, size: 1, type: 0 }])
  steps.forEach((s, i) => {
    const isTime = s.type === 'time'
    const value = isTime ? Math.round(s.value * 1000) : Math.round(s.value * 100)
    data(2, Uint8Array.from([...u16(i), isTime ? 0 : 1, ...u32(value), s.intensity || 0]))
  })
  const dataSize = msgs.reduce((s, m) => s + m.length, 0)
  const header = new Uint8Array(14)
  header[0] = 14
  header[1] = 0x20
  header[2] = 0
  header[3] = 0
  header.set(u32(dataSize), 4)
  header.set([0x2E, 0x46, 0x49, 0x54], 8)
  const hcrc = fitCrc16(header.subarray(0, 12))
  header[12] = hcrc & 0xFF
  header[13] = (hcrc >> 8) & 0xFF
  const body = new Uint8Array(dataSize)
  let off = 0
  for (const m of msgs) { body.set(m, off); off += m.length }
  const all = new Uint8Array(14 + dataSize + 2)
  all.set(header, 0)
  all.set(body, 14)
  const fcrc = fitCrc16(all.subarray(0, 14 + dataSize))
  all[14 + dataSize] = fcrc & 0xFF
  all[15 + dataSize] = (fcrc >> 8) & 0xFF
  return all
}

/** 从课次文字里解析出结构化步骤（支持 N×Mm 与 N×M 分钟）。 */
function workoutStepsFromSession(day) {
  const steps = [{ type: 'time', value: 600, intensity: 2 }]
  const detail = day.detail || ''
  const repDist = detail.match(/(\d+)\s*[×x]\s*(\d+)\s*m/)
  const repTime = detail.match(/(\d+)\s*[×x]\s*(\d+)\s*分钟/)
  const recDist = detail.match(/组间\s*(\d+)\s*m/)
  const recTime = detail.match(/组间\s*(\d+)\s*(?:分钟|min)/)
  if (repDist) {
    const n = Number(repDist[1]), m = Number(repDist[2])
    const rest = recDist ? Number(recDist[1]) : 400
    for (let i = 0; i < n; i++) {
      steps.push({ type: 'dist', value: m, intensity: 0 })
      if (i < n - 1) steps.push({ type: 'dist', value: rest, intensity: 1 })
    }
  } else if (repTime) {
    const n = Number(repTime[1]), min = Number(repTime[2])
    const rest = recTime ? Number(recTime[1]) : 2
    for (let i = 0; i < n; i++) {
      steps.push({ type: 'time', value: min * 60, intensity: 0 })
      if (i < n - 1) steps.push({ type: 'time', value: rest * 60, intensity: 1 })
    }
  } else {
    steps.push({ type: 'dist', value: Math.round((day.km || 5) * 1000), intensity: 0 })
  }
  steps.push({ type: 'time', value: 300, intensity: 3 })
  return steps
}

function downloadFitWorkout(name, steps) {
  if (typeof Blob === 'undefined' || typeof URL === 'undefined' || typeof document === 'undefined') return
  const bytes = fitWorkoutBytes(name, steps)
  const blob = new Blob([bytes], { type: 'application/octet-stream' })
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = name.replace(/[\\/:*?"<>|\s]/g, '_') + '.fit'
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(a.href), 5000)
}

function downloadPlanCsv(plan) {
  if (typeof Blob === 'undefined' || typeof URL === 'undefined') return
  const rows = [['周次', '日期', '星期', '课次', '配速', '距离(km)']]
  for (const w of plan.list) {
    for (const d of w.days) {
      if (d.type === 'REST') continue
      rows.push([w.index, isoLocal(w.start), d.day, d.title, d.pace, d.km])
    }
  }
  const csv = '\uFEFF' + rows.map(r => r.map(v => `"${String(v).replace(/"/g, '""')}"`).join(',')).join('\n')
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' })
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = `训练计划-${isoLocal(plan.start)}.csv`
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(a.href), 5000)
}

/* ---------------- ZIP（store 模式，无压缩） ---------------- */

const CRC32_TABLE = (() => {
  const t = new Uint32Array(256)
  for (let i = 0; i < 256; i++) {
    let c = i
    for (let j = 0; j < 8; j++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1)
    t[i] = c >>> 0
  }
  return t
})()

function crc32(bytes) {
  let c = 0xFFFFFFFF
  for (let i = 0; i < bytes.length; i++) c = CRC32_TABLE[(c ^ bytes[i]) & 0xFF] ^ (c >>> 8)
  return (c ^ 0xFFFFFFFF) >>> 0
}

function zipStore(files) {
  const locals = []
  const centrals = []
  let offset = 0
  const enc = new TextEncoder()
  for (const f of files) {
    const name = enc.encode(f.name)
    const data = f.data
    const crc = crc32(data)
    const local = new Uint8Array(30 + name.length + data.length)
    const dv = new DataView(local.buffer)
    dv.setUint32(0, 0x04034b50, true)
    dv.setUint16(4, 20, true)
    dv.setUint16(6, 0, true)
    dv.setUint16(8, 0, true)
    dv.setUint16(10, 0, true)
    dv.setUint16(12, 0, true)
    dv.setUint32(14, crc, true)
    dv.setUint32(18, data.length, true)
    dv.setUint32(22, data.length, true)
    dv.setUint16(26, name.length, true)
    dv.setUint16(28, 0, true)
    local.set(name, 30)
    local.set(data, 30 + name.length)
    const central = new Uint8Array(46 + name.length)
    const cdv = new DataView(central.buffer)
    cdv.setUint32(0, 0x02014b50, true)
    cdv.setUint16(4, 20, true)
    cdv.setUint16(6, 20, true)
    cdv.setUint16(8, 0, true)
    cdv.setUint16(10, 0, true)
    cdv.setUint16(12, 0, true)
    cdv.setUint16(14, 0, true)
    cdv.setUint32(16, crc, true)
    cdv.setUint32(20, data.length, true)
    cdv.setUint32(24, data.length, true)
    cdv.setUint16(28, name.length, true)
    cdv.setUint16(30, 0, true)
    cdv.setUint16(32, 0, true)
    cdv.setUint16(34, 0, true)
    cdv.setUint16(36, 0, true)
    cdv.setUint32(38, 0, true)
    cdv.setUint32(42, offset, true)
    central.set(name, 46)
    locals.push(local)
    centrals.push(central)
    offset += local.length
  }
  const cdSize = centrals.reduce((s, c) => s + c.length, 0)
  const eocd = new Uint8Array(22)
  const ev = new DataView(eocd.buffer)
  ev.setUint32(0, 0x06054b50, true)
  ev.setUint16(4, 0, true)
  ev.setUint16(6, 0, true)
  ev.setUint16(8, files.length, true)
  ev.setUint16(10, files.length, true)
  ev.setUint32(12, cdSize, true)
  ev.setUint32(16, offset, true)
  ev.setUint16(20, 0, true)
  const total = offset + cdSize + 22
  const out = new Uint8Array(total)
  let p = 0
  for (const l of locals) { out.set(l, p); p += l.length }
  for (const c of centrals) { out.set(c, p); p += c.length }
  out.set(eocd, p)
  return out
}

function downloadPlanZip(plan) {
  if (typeof Blob === 'undefined' || typeof URL === 'undefined' || typeof document === 'undefined') return
  const files = []
  const used = new Set()
  for (const w of plan.list) {
    for (const d of w.days) {
      if (d.type === 'REST') continue
      const name = `WERUN-第${w.index}周-${d.day}-${d.title}`.replace(/[\\/:*?"<>|\s]/g, '_')
      let base = name, n = 1
      while (used.has(base)) { base = name + '_' + (++n) }
      used.add(base)
      files.push({ name: base + '.fit', data: fitWorkoutBytes(name, workoutStepsFromSession(d)) })
    }
  }
  const zip = zipStore(files)
  const blob = new Blob([zip], { type: 'application/zip' })
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = `训练计划-${isoLocal(plan.start)}.zip`
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(a.href), 5000)
}



function metricSeries(recs) {
  const out = { hr: [], pace: [], cad: [], stride: [], pwr: [], alt: [], tmp: [] }
  for (let i = 0; i < recs.length; i++) {
    const r = recs[i]
    if (r.dist == null) continue
    if (r.hr != null) out.hr.push({ x: r.dist, v: r.hr })
    if (r.cad != null) out.cad.push({ x: r.dist, v: r.cad })
    if (r.pwr != null) out.pwr.push({ x: r.dist, v: r.pwr })
    if (r.alt != null) out.alt.push({ x: r.dist, v: r.alt })
    if (r.tmp != null) out.tmp.push({ x: r.dist, v: r.tmp })
    let spd = r.spd
    if (spd == null && i > 0) {
      const p = recs[i - 1]
      if (p.dist != null && r.t != null && p.t != null && r.t > p.t) spd = (r.dist - p.dist) / (r.t - p.t)
    }
    if (spd != null && spd > 0.2) {
      out.pace.push({ x: r.dist, v: 1000 / spd })
      if (r.cad != null && r.cad > 0) out.stride.push({ x: r.dist, v: (spd / (r.cad / 60)) * 100 })
    }
  }
  return out
}

function renderMetricCards(a, recs) {
  const el = $('metricCards')
  if (!el) return
  const data = dataSmooth ? downsampleRecords(recs, 240) : recs
  const s = metricSeries(data)
  const defs = [
    { key: 'pwr', name: '跑步功率', unit: 'W', fmt: (v) => String(Math.round(v)) },
    { key: 'tmp', name: '温度', unit: '°C', fmt: (v) => String(Math.round(v)) },
  ].filter((def) => s[def.key] && s[def.key].length)
  const avgOf = (arr) => arr.length ? arr.reduce((x, y) => x + y, 0) / arr.length : null
  const strideAvg = avgOf((s.stride || []).map((p) => p.v))
  const cadAvg = avgOf((s.cad || []).map((p) => p.v))
  el.innerHTML = `<div class="metric-card">
      <div class="metric-head">
        <span class="metric-name">步幅 / 步频</span>
        <span class="metric-stat">步幅 <b>${strideAvg != null ? Math.round(strideAvg) : '—'}</b> cm · 步频 <b>${cadAvg != null ? Math.round(cadAvg) : '—'}</b> spm</span>
      </div>
      <canvas id="mc-cadstride" height="170"></canvas>
      <div class="muted small" style="display:flex;justify-content:space-between"><span>实线 = 步幅 (cm)</span><span>虚线 = 步频 (spm) · 距离（km）</span></div>
    </div>` +
    defs.map((def) => {
      const vals = s[def.key]
      const vs = vals.map((v) => v.v)
      const avg = vs.reduce((x, y) => x + y, 0) / vs.length
      const mx = Math.max(...vs)
      return `<div class="metric-card">
        <div class="metric-head">
          <span class="metric-name">${def.name}</span>
          <span class="metric-stat">最大 <b>${def.fmt(mx)}</b> · 平均 <b>${def.fmt(avg)}</b> ${def.unit}</span>
        </div>
        <canvas id="mc-${def.key}" height="120"></canvas>
        <div class="muted small" style="text-align:right">距离（km）</div>
      </div>`
    }).join('')
  drawCadenceStride(s.cad || [], s.stride || [])
  for (const def of defs) drawMetricCard(def, s[def.key])
  renderAltitude(recs)
}

function drawCadenceStride(cad, stride) {
  const canvas = $('mc-cadstride')
  if (!canvas) return
  const all = cad.concat(stride)
  if (!all.length) return
  const geo = () => {
    const { ctx, w, h } = setupCanvas(canvas)
    const padL = 46, padR = 46, padT = 10, padB = 16
    const bw = w - padL - padR, bh = h - padT - padB
    const xMax = Math.max(all[all.length - 1].x, 1)
    const sx = stride.map((p) => p.v)
    const cx = cad.map((p) => p.v)
    const sLo = sx.length ? quantile(sx, 0.02) : 0
    const sHi = sx.length ? quantile(sx, 0.98) : 1
    const cLo = cx.length ? quantile(cx, 0.02) : 0
    const cHi = cx.length ? quantile(cx, 0.98) : 1
    const sPad = Math.max((sHi - sLo) * 0.2, 5)
    const cPad = Math.max((cHi - cLo) * 0.2, 4)
    return {
      ctx, w, h, padL, padR, padT, padB, bw, bh, xMax, sLo, sHi, cLo, cHi, sPad, cPad,
      tx: (x) => padL + Math.max(0, Math.min(x, xMax)) / xMax * bw,
      tyS: (v) => padT + (sHi + sPad - v) / (sHi - sLo + 2 * sPad) * bh,
      tyC: (v) => padT + (cHi + cPad - v) / (cHi - cLo + 2 * cPad) * bh,
    }
  }
  const draw = (hoverX) => {
    const g = geo()
    const { ctx, w, h, padL, padR, padT, padB, bw, bh, xMax, tx } = g
    ctx.clearRect(0, 0, w, h)
    const fg = cssVar('--fg', '#111')
    const muted = cssVar('--muted', '#777')
    const line = cssVar('--line', '#e4e4e4')
    ctx.strokeStyle = line
    ctx.lineWidth = 1
    ctx.beginPath(); ctx.moveTo(padL, padT); ctx.lineTo(padL + bw, padT); ctx.stroke()
    ctx.beginPath(); ctx.moveTo(padL, padT + bh); ctx.lineTo(padL + bw, padT + bh); ctx.stroke()
    const lineOf = (arr, ty, dash) => {
      if (!arr.length) return
      ctx.beginPath()
      let first = true
      for (const p of arr) {
        if (first) { ctx.moveTo(tx(p.x), ty(p.v)); first = false } else ctx.lineTo(tx(p.x), ty(p.v))
      }
      ctx.setLineDash(dash || [])
      ctx.stroke()
      ctx.setLineDash([])
    }
    ctx.strokeStyle = fg
    ctx.lineWidth = 1.8
    lineOf(stride, g.tyS)
    ctx.strokeStyle = muted
    ctx.lineWidth = 1.4
    lineOf(cad, g.tyC, [5, 3])
    ctx.font = '10px sans-serif'
    ctx.fillStyle = muted
    ctx.fillText(String(Math.round(g.sHi)), 4, padT + 8)
    ctx.fillText(String(Math.round(g.sLo)), 4, padT + bh)
    ctx.fillText(String(Math.round(g.cHi)), w - 30, padT + 8)
    ctx.fillText(String(Math.round(g.cLo)), w - 30, padT + bh)
    ctx.fillText('0', padL, h - 4)
    ctx.fillText((xMax / 1000).toFixed(1) + ' km', padL + bw - 40, h - 4)
    if (hoverX != null) {
      const x = Math.max(padL, Math.min(padL + bw, hoverX))
      const xv = (x - padL) / bw * xMax
      let bs = null, bc = null
      for (const p of stride) { if (bs == null || Math.abs(p.x - xv) < Math.abs(bs.x - xv)) bs = p }
      for (const p of cad) { if (bc == null || Math.abs(p.x - xv) < Math.abs(bc.x - xv)) bc = p }
      ctx.strokeStyle = fg
      ctx.setLineDash([3, 3])
      ctx.beginPath(); ctx.moveTo(x, padT); ctx.lineTo(x, padT + bh); ctx.stroke()
      ctx.setLineDash([])
      const parts = []
      if (bs) parts.push('步幅 ' + Math.round(bs.v) + ' cm')
      if (bc) parts.push('步频 ' + Math.round(bc.v) + ' spm')
      if (!parts.length) return
      const label = parts.join(' · ')
      ctx.font = '11px sans-serif'
      const boxW = ctx.measureText(label).width + 12
      let bx = x + 10
      if (bx + boxW > w - 4) bx = x - boxW - 10
      bx = Math.max(2, bx)
      ctx.fillStyle = cssVar('--bg', '#fff')
      ctx.strokeStyle = line
      ctx.beginPath(); ctx.rect(bx, padT, boxW, 18); ctx.fill(); ctx.stroke()
      ctx.fillStyle = fg
      ctx.fillText(label, bx + 6, padT + 13)
    }
  }
  draw(null)
  const rect = canvas.getBoundingClientRect()
  canvas.onmousemove = (ev) => draw(ev.clientX - rect.left)
  canvas.onmouseleave = () => draw(null)
  canvas.ontouchmove = (ev) => {
    if (ev.touches && ev.touches[0]) { ev.preventDefault(); draw(ev.touches[0].clientX - rect.left) }
  }
  canvas.ontouchend = () => draw(null)
}

function renderAltitude(recs) {
  const canvas = $('mc-alt')
  if (!canvas) return
  const data = dataSmooth ? downsampleRecords(recs, 240) : recs
  let prev = null, asc = 0, desc = 0, lo = null, hi = null
  for (const r of recs) {
    if (r.alt == null) continue
    if (lo === null || r.alt < lo) lo = r.alt
    if (hi === null || r.alt > hi) hi = r.alt
    if (prev !== null) {
      if (r.alt > prev) asc += r.alt - prev
      else desc += prev - r.alt
    }
    prev = r.alt
  }
  const stats = $('altStats')
  if (stats) stats.textContent = `最高 ${hi != null ? Math.round(hi) : '—'} m · 最低 ${lo != null ? Math.round(lo) : '—'} m · 上升 ${Math.round(asc)} m · 下降 ${Math.round(desc)} m`
  const series = data.filter((r) => r.dist != null && r.alt != null).map((r) => ({ x: r.dist, v: r.alt }))
  if (!series.length) return
  drawMetricCard({ key: 'alt', name: '海拔', unit: 'm', fmt: (v) => String(Math.round(v)) }, series)
}

function metricGeom(canvas, vals) {
  const { ctx, w, h } = setupCanvas(canvas)
  const padL = 44, padR = 10, padT = 10, padB = 20
  const bw = w - padL - padR, bh = h - padT - padB
  const xMax = Math.max(vals[vals.length - 1].x, 1)
  const vs = vals.map(v => v.v)
  const lo = quantile(vs, 0.02), hi = quantile(vs, 0.98)
  const yMin = Math.min(lo, hi - 1), yMax = Math.max(hi, lo + 1)
  return {
    ctx, w, h, padL, padR, padT, padB, bw, bh, xMax, vs, yMin, yMax,
    tx: (x) => padL + Math.max(0, Math.min(x, xMax)) / xMax * bw,
    ty: (v) => padT + (yMax - v) / (yMax - yMin) * bh,
  }
}

function drawMetricBase(def, vals, canvas) {
  const g = metricGeom(canvas, vals)
  const { ctx, w, h, padL, padT, bw, bh, xMax, vs, yMin, yMax, tx, ty } = g
  ctx.clearRect(0, 0, w, h)
  const fg = cssVar('--fg', '#111')
  const line = cssVar('--line', '#e4e4e4')
  const muted = cssVar('--muted', '#777')
  const avg = vs.reduce((a, b) => a + b, 0) / vs.length
  ctx.strokeStyle = line
  ctx.lineWidth = 1
  ctx.beginPath(); ctx.moveTo(padL, padT); ctx.lineTo(padL + bw, padT); ctx.stroke()
  ctx.beginPath(); ctx.moveTo(padL, padT + bh); ctx.lineTo(padL + bw, padT + bh); ctx.stroke()
  ctx.beginPath()
  let first = true
  for (const p of vals) {
    if (first) { ctx.moveTo(tx(p.x), ty(p.v)); first = false } else ctx.lineTo(tx(p.x), ty(p.v))
  }
  ctx.strokeStyle = fg
  ctx.lineWidth = 1.5
  ctx.stroke()
  ctx.setLineDash([4, 3])
  ctx.strokeStyle = '#e03131'
  ctx.beginPath(); ctx.moveTo(padL, ty(avg)); ctx.lineTo(padL + bw, ty(avg)); ctx.stroke()
  ctx.setLineDash([])
  ctx.font = '10px sans-serif'
  ctx.fillStyle = muted
  ctx.fillText(def.fmt ? def.fmt(yMax) : String(Math.round(yMax)), 4, padT + 8)
  ctx.fillText(def.fmt ? def.fmt(yMin) : String(Math.round(yMin)), 4, padT + bh)
  ctx.fillText('0', padL, h - 6)
  ctx.fillText((xMax / 1000).toFixed(1) + ' km', padL + bw - 40, h - 6)
}

function drawMetricCard(def, vals) {
  const canvas = $('mc-' + def.key)
  if (!canvas || !vals || !vals.length) return
  drawMetricBase(def, vals, canvas)
  const g = metricGeom(canvas, vals)
  const hover = (clientX) => {
    const rect = canvas.getBoundingClientRect()
    const mx = clientX - rect.left
    const x = Math.max(g.padL, Math.min(g.padL + g.bw, mx))
    const xv = (x - g.padL) / g.bw * g.xMax
    let best = 0, bd = Infinity
    for (let i = 0; i < vals.length; i++) {
      const d = Math.abs(vals[i].x - xv)
      if (d < bd) { bd = d; best = i }
    }
    drawMetricBase(def, vals, canvas)
    const c = canvas.getContext('2d')
    c.save()
    c.setTransform(window.devicePixelRatio || 1, 0, 0, window.devicePixelRatio || 1, 0, 0)
    const px = g.tx(vals[best].x), py = g.ty(vals[best].v)
    c.strokeStyle = cssVar('--fg', '#111')
    c.setLineDash([3, 3])
    c.beginPath(); c.moveTo(px, g.padT); c.lineTo(px, g.padT + g.bh); c.stroke()
    c.setLineDash([])
    c.fillStyle = cssVar('--fg', '#111')
    c.beginPath(); c.arc(px, py, 2.5, 0, Math.PI * 2); c.fill()
    const label = `${def.name} ${def.fmt(vals[best].v)} ${def.unit === '/km' ? '/km' : def.unit} · ${(vals[best].x / 1000).toFixed(2)} km`
    c.font = '11px sans-serif'
    const bw2 = c.measureText(label).width + 12
    let bx = px + 10
    if (bx + bw2 > g.w - 4) bx = px - bw2 - 10
    bx = Math.max(2, bx)
    c.fillStyle = cssVar('--bg', '#fff')
    c.strokeStyle = cssVar('--line', '#e4e4e4')
    c.beginPath(); c.rect(bx, g.padT, bw2, 18); c.fill(); c.stroke()
    c.fillStyle = cssVar('--fg', '#111')
    c.fillText(label, bx + 6, g.padT + 13)
    c.restore()
  }
  canvas.onmousemove = (ev) => hover(ev.clientX)
  canvas.onmouseleave = () => drawMetricBase(def, vals, canvas)
  canvas.ontouchmove = (ev) => {
    if (ev.touches && ev.touches[0]) {
      ev.preventDefault()
      hover(ev.touches[0].clientX)
    }
  }
  canvas.ontouchend = () => drawMetricBase(def, vals, canvas)
}

function dataDetailHtml(a) {
  const doc = window.__COROS_ACTIVITY__ || {}
  const recs = doc.records || []
  const cells = [
    ['运动时间', a.durationFmt || '—', ''],
    ['平均配速', a.avgPace || '—', '/km'],
    ['平均等强配速', gapAvgOf(recs) != null ? fmtPace(gapAvgOf(recs)) : '—', '/km'],
    ['最快 1 公里', bestWindowTime(recs, 1000) ? fmtPace(bestWindowTime(recs, 1000)) : '—', '/km'],
    ['平均心率', a.avgHr ?? '—', 'bpm'],
    ['累计上升/下降', a.ascent != null ? a.ascent : (ascentOf(recs) || '—'), 'm'],
    ['卡路里', a.calories != null ? a.calories : Math.round((PROFILE.weightKg || 66) * (a.distance / 1000)), 'kcal'],
    ['训练负荷', tlOf(a), 'TL'],
  ]
  return `
    <div class="card" style="border:2px solid var(--fg);margin-bottom:14px">
      <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:10px">
        <div>
          <div class="small muted">${esc(a.device || '设备')} · ${dateOf(a.start)}</div>
          <div style="font-size:38px;font-weight:800;line-height:1.1;margin:6px 0 2px">${(a.distance / 1000).toFixed(2)}<span class="small muted" style="font-size:15px;font-weight:600;margin-left:4px">km</span></div>
          <div class="small muted">距离</div>
        </div>
        <div class="small muted" style="text-align:right">${esc(sportLabel(a))}<br>${esc(PROFILE.nickname || '')}</div>
      </div>
      <div class="grid g-4" style="margin-top:14px">
        ${cells.map(([k, v, u]) => `<div style="border:1px solid var(--line);border-radius:2px;padding:8px 10px">
          <div class="k">${k}</div><div class="v" style="font-size:20px">${v}<small>${u}</small></div></div>`).join('')}
      </div>
    </div>
    <div class="form-row" style="margin:0 0 10px;align-items:center;gap:12px">
      <div class="chart-seg"><button id="axisDist" class="on">横轴：距离</button><button id="axisTime">横轴：时间</button></div>
      <label class="small muted" style="display:flex;align-items:center;gap:6px"><input type="checkbox" id="smoothToggle" ${dataSmooth ? 'checked' : ''} /> 平滑显示</label>
      <span class="small muted">悬浮/触摸任意图表查看数值</span>
    </div>
    <h3 style="margin-top:0">GPS 轨迹
      <span class="chart-seg" style="float:right;font-size:11px">
        <button id="trackModeHr" class="on">心率</button>
        <button id="trackModePace">配速</button>
      </span>
    </h3>
    <canvas id="track" class="chart" height="300" style="margin-bottom:14px"></canvas>
    <h3 style="margin-top:18px">数据整合 <span class="small muted">点选要叠加查看的数据 · 归一化叠加</span></h3>
    <div class="card" style="margin-bottom:12px">
      <div class="chip-row" id="overlayChips"></div>
      <canvas id="chartOverlay" class="chart" height="220"></canvas>
    </div>
    <h3>配速 <span class="small muted">实线＝配速 · 虚线＝平均值</span></h3>
    <div class="card" style="margin-bottom:12px">
      <canvas id="ch-pace" height="150"></canvas>
      <div id="zonePace" style="margin-top:10px"></div>
    </div>
    <h3>心率</h3>
    <div class="card" style="margin-bottom:12px">
      <canvas id="ch-hr" height="150"></canvas>
      <div id="zoneHr" style="margin-top:10px"></div>
    </div>
    <h3>步频</h3>
    <div class="card" style="margin-bottom:12px"><canvas id="ch-cad" height="110"></canvas></div>
    <h3>步幅</h3>
    <div class="card" style="margin-bottom:12px"><canvas id="ch-stride" height="110"></canvas></div>
    <h3>跑步功率</h3>
    <div class="card" style="margin-bottom:12px"><canvas id="ch-pwr" height="110"></canvas></div>
    <h3>训练效果 <span class="small muted">文献依据：Banister TRIMP · Seiler 80/20 · Daniels 配速系统</span></h3>
    <div class="card" style="margin-bottom:12px" id="effectCard"></div>
    <h3 style="margin-top:22px">分段详情 <span class="small muted">点击任意一行查看该段详情，轨迹同步高亮</span></h3>
    <div class="form-row" style="margin-bottom:10px">
      <div class="field"><label>分段方式</label>
        <select id="splitMode">
          <option value="auto">自动（按圈段，适合间歇跑）</option>
          <option value="0.5">每 0.5 km</option>
          <option value="1">每 1 km</option>
          <option value="2">每 2 km</option>
          <option value="5">每 5 km</option>
          <option value="custom">自定义距离</option>
        </select>
      </div>
      <div class="field"><label>自定义 km</label><input type="number" id="splitCustom" min="0.1" step="0.1" value="1" style="min-width:110px"></div>
      <button class="btn ghost" id="splitApply">应用</button>
    </div>
    <div id="segDetail" class="muted small" style="margin-bottom:8px"></div>
    <table class="tbl" id="splits"></table>
    <h3 style="margin-top:22px">运动感受</h3>
    <div class="card" style="margin-bottom:12px" id="feelCard"></div>
    <h3 style="margin-top:22px">设备与装备</h3>
    <div class="card" id="gearCard"></div>
    ${dataSummaryHtml(a, recs)}
  `
}

function gapAvgOf(recs) {
  const { gap } = seriesFor(recs)
  const vals = gap.filter((v) => v != null)
  if (!vals.length) return null
  return vals.reduce((a, b) => a + b, 0) / vals.length
}

function ascentOf(recs) {
  let asc = 0, prev = null
  for (const r of recs) {
    if (r.alt == null) continue
    if (prev != null && r.alt > prev) asc += r.alt - prev
    prev = r.alt
  }
  return Math.round(asc)
}

function tlOf(a) {
  const durMin = (a.duration || 0) / 60
  const maxHr = a.maxHr || loadHrSettings().maxHr
  const avgHr = a.avgHr || 150
  return Math.round(durMin * (avgHr / Math.max(maxHr, 1)) * 2)
}

function drawCardChart(canvasId, series, opts) {
  const canvas = $(canvasId)
  if (!canvas || !series.length) return
  const o = opts || {}
  const fmt = o.fmt || ((v) => String(Math.round(v)))
  const draw = (hoverX) => {
    const { ctx, w, h } = setupCanvas(canvas)
    ctx.clearRect(0, 0, w, h)
    const padL = 48, padR = 12, padT = 10, padB = 18
    const bw = w - padL - padR, bh = h - padT - padB
    const fg = cssVar('--fg', '#111')
    const line = cssVar('--line', '#e4e4e4')
    const muted = cssVar('--muted', '#777')
    const xMax = Math.max(series[series.length - 1].x, 1)
    const vs = series.map((p) => p.v)
    const lo = quantile(vs, 0.02)
    const hi = quantile(vs, 0.98)
    const pad = Math.max((hi - lo) * 0.15, 2)
    const yMin = lo - pad
    const yMax = hi + pad
    const tx = (x) => padL + Math.max(0, Math.min(x, xMax)) / xMax * bw
    const ty = (v) => padT + (yMax - v) / (yMax - yMin) * bh
    ctx.strokeStyle = line
    ctx.lineWidth = 1
    ctx.beginPath(); ctx.moveTo(padL, padT); ctx.lineTo(padL + bw, padT); ctx.stroke()
    ctx.beginPath(); ctx.moveTo(padL, padT + bh); ctx.lineTo(padL + bw, padT + bh); ctx.stroke()
    if (o.fill) {
      ctx.beginPath()
      ctx.moveTo(tx(series[0].x), ty(yMin))
      for (const p of series) ctx.lineTo(tx(p.x), ty(p.v))
      ctx.lineTo(tx(series[series.length - 1].x), ty(yMin))
      ctx.closePath()
      ctx.fillStyle = 'rgba(127,127,127,0.18)'
      ctx.fill()
    }
    ctx.beginPath()
    let first = true
    for (const p of series) {
      if (first) { ctx.moveTo(tx(p.x), ty(p.v)); first = false } else ctx.lineTo(tx(p.x), ty(p.v))
    }
    ctx.strokeStyle = fg
    ctx.lineWidth = 1.6
    ctx.stroke()
    const avg = vs.reduce((a, b) => a + b, 0) / vs.length
    ctx.setLineDash([4, 3])
    ctx.strokeStyle = '#e03131'
    ctx.beginPath(); ctx.moveTo(padL, ty(avg)); ctx.lineTo(padL + bw, ty(avg)); ctx.stroke()
    ctx.setLineDash([])
    ctx.font = '10px sans-serif'
    ctx.fillStyle = muted
    ctx.fillText(fmt(yMax), 4, padT + 8)
    ctx.fillText(fmt(yMin), 4, padT + bh)
    ctx.fillText('0', padL, h - 4)
    ctx.fillText((xMax / 1000).toFixed(1) + ' km', padL + bw - 40, h - 4)
    if (hoverX != null) {
      const x = Math.max(padL, Math.min(padL + bw, hoverX))
      const xv = (x - padL) / bw * xMax
      let best = null
      for (const p of series) {
        if (best == null || Math.abs(p.x - xv) < Math.abs(best.x - xv)) best = p
      }
      if (!best) return
      ctx.strokeStyle = fg
      ctx.setLineDash([3, 3])
      ctx.beginPath(); ctx.moveTo(x, padT); ctx.lineTo(x, padT + bh); ctx.stroke()
      ctx.setLineDash([])
      ctx.fillStyle = fg
      ctx.beginPath(); ctx.arc(x, ty(best.v), 2.5, 0, Math.PI * 2); ctx.fill()
      const label = `${fmt(best.v)}${o.unit ? ' ' + o.unit : ''} · ${(best.x / 1000).toFixed(2)} km`
      ctx.font = '11px sans-serif'
      const boxW = ctx.measureText(label).width + 12
      let bx = x + 10
      if (bx + boxW > w - 4) bx = x - boxW - 10
      bx = Math.max(2, bx)
      ctx.fillStyle = cssVar('--bg', '#fff')
      ctx.strokeStyle = line
      ctx.beginPath(); ctx.rect(bx, padT, boxW, 18); ctx.fill(); ctx.stroke()
      ctx.fillStyle = fg
      ctx.fillText(label, bx + 6, padT + 13)
    }
  }
  draw(null)
  const rect = canvas.getBoundingClientRect()
  canvas.onmousemove = (ev) => draw(ev.clientX - rect.left)
  canvas.onmouseleave = () => draw(null)
  canvas.ontouchmove = (ev) => {
    if (ev.touches && ev.touches[0]) { ev.preventDefault(); draw(ev.touches[0].clientX - rect.left) }
  }
  canvas.ontouchend = () => draw(null)
}

/* ---------------- 数据整合（多指标归一化叠加，参考 COROS 多曲线） ---------------- */

const OVERLAY_METRICS = [
  { key: 'pace', label: '配速', color: '#1f9e5a', axis: (v) => fmtPace(v), fmt: (v) => fmtPace(v) + '/km' },
  { key: 'gap', label: '等强配速', color: '#7bc96f', axis: (v) => fmtPace(v), fmt: (v) => fmtPace(v) + '/km' },
  { key: 'hr', label: '心率', color: '#e5484d', axis: (v) => String(Math.round(v)), fmt: (v) => Math.round(v) + ' bpm' },
  { key: 'pwr', label: '跑步功率', color: '#c0563a', axis: (v) => String(Math.round(v)), fmt: (v) => Math.round(v) + ' W' },
]
const overlayOn = Object.fromEntries(OVERLAY_METRICS.map((m) => [m.key, true]))
let overlayState = null
let overlayHover = null

function buildOverlayState(recs) {
  const data = dataSmooth ? downsampleRecords(recs, 260) : recs
  const { pace, gap } = seriesFor(data)
  const t0 = data.length && data[0].t != null ? data[0].t : 0
  const hasDist = data.length > 1 && data[data.length - 1].dist != null && data[data.length - 1].dist > 0
  const series = { pace: [], gap: [], hr: [], cad: [], stride: [], pwr: [], alt: [] }
  for (let i = 0; i < data.length; i++) {
    const r = data[i]
    const t = r.t != null ? r.t - t0 : null
    const push = (k, v) => { if (v != null && isFinite(v)) series[k].push({ d: r.dist, t, v }) }
    push('hr', r.hr)
    push('cad', r.cad)
    push('pwr', r.pwr)
    push('alt', r.alt)
    push('pace', pace[i])
    push('gap', gap[i])
    let spd = r.spd
    if (spd == null && i > 0) {
      const p = data[i - 1]
      if (p.dist != null && r.t != null && p.t != null && r.t > p.t) spd = (r.dist - p.dist) / (r.t - p.t)
    }
    if (spd != null && spd > 0.2 && r.cad != null && r.cad > 0) push('stride', (spd / (r.cad / 60)) * 100)
  }
  const lastT = data.length ? (data[data.length - 1].t - t0) : 0
  return { hasDist, t0, lastT, series }
}

function renderOverlayChips() {
  const el = $('overlayChips')
  if (!el) return
  el.innerHTML = OVERLAY_METRICS.map((m) => {
    const arr = overlayState && overlayState.series[m.key]
    const has = !!(arr && arr.length)
    const on = overlayOn[m.key] && has
    const extra = has ? '' : ' disabled title="本次训练无此数据"'
    const tag = has ? '' : '（无数据）'
    return `<button type="button" class="chip-toggle${on ? ' on' : ''}" data-k="${m.key}" style="--c:${m.color}"${extra}><span class="dot"></span>${m.label}${tag}</button>`
  }).join('')
  el.querySelectorAll('.chip-toggle').forEach((b) => {
    if (b.disabled) return
    b.onclick = () => {
      overlayOn[b.dataset.k] = !overlayOn[b.dataset.k]
      renderOverlayChips()
      overlayHover = null
      drawOverlay(null)
    }
  })
}

function drawOverlay(hoverX) {
  const canvas = $('chartOverlay')
  if (!canvas || !overlayState) return
  const { ctx, w, h } = setupCanvas(canvas)
  ctx.clearRect(0, 0, w, h)
  const st = overlayState
  const useDist = chartAxis === 'dist' && st.hasDist
  const xval = (p) => (useDist ? p.d : p.t)
  const fg = cssVar('--fg', '#111')
  const line = cssVar('--line', '#e4e4e4')
  const muted = cssVar('--muted', '#777')
  const padL = 52
  const padR = 12
  const padT = 10
  const padB = 22
  const bw = Math.max(60, w - padL - padR)
  const bh = h - padT - padB

  // 各指标真实 min/max：按真实极值缩放，使每条线的最高点都在图顶、最低点都在图底
  const norm = {}
  for (const m of OVERLAY_METRICS) {
    const arr = st.series[m.key]
    if (!arr.length) continue
    let lo = Infinity, hi = -Infinity
    for (const p of arr) { if (p.v < lo) lo = p.v; if (p.v > hi) hi = p.v }
    if (!isFinite(lo) || !isFinite(hi)) continue
    if (hi - lo < 1e-6) { lo -= 1; hi += 1 }
    norm[m.key] = { lo, hi, arr }
  }

  let xMax = useDist ? 1 : Math.max(1, st.lastT)
  for (const m of OVERLAY_METRICS) {
    if (!overlayOn[m.key]) continue
    for (const p of st.series[m.key]) { const xv = xval(p); if (xv != null && xv > xMax) xMax = xv }
  }
  const tx = (x) => padL + Math.max(0, Math.min(x, xMax)) / xMax * bw
  const ty = (v01) => padT + (1 - v01 / 100) * bh

  // 左侧统一用「配速」坐标轴（快在上、慢在下），与 COROS 一致
  let axisLo = null, axisHi = null
  const paceArr = st.series.pace.length ? st.series.pace : st.series.gap
  if (paceArr.length) {
    let lo = Infinity, hi = -Infinity
    for (const p of paceArr) { if (p.v < lo) lo = p.v; if (p.v > hi) hi = p.v }
    if (isFinite(lo) && isFinite(hi)) {
      axisLo = lo
      axisHi = hi
      if (axisHi - axisLo < 1e-6) axisHi = axisLo + 1
    }
  }

  // 横向网格 + 配速刻度
  ctx.font = '10px sans-serif'
  const levels = [100, 75, 50, 25, 0]
  for (const L of levels) {
    const y = ty(L)
    ctx.strokeStyle = line
    ctx.beginPath(); ctx.moveTo(padL, y); ctx.lineTo(padL + bw, y); ctx.stroke()
    ctx.fillStyle = muted
    const label = axisLo != null ? fmtPace(axisHi - (axisHi - axisLo) * (L / 100)) : String(L)
    ctx.fillText(label, 6, y + 3)
  }

  // 纵向网格 + x 轴刻度
  const tickCount = 5
  for (let i = 0; i <= tickCount; i++) {
    const v = xMax * i / tickCount
    const x = tx(v)
    ctx.strokeStyle = line
    ctx.beginPath(); ctx.moveTo(x, padT); ctx.lineTo(x, padT + bh); ctx.stroke()
    ctx.fillStyle = muted
    const label = useDist ? (v >= 1000 ? (v / 1000).toFixed(1) + ' km' : Math.round(v) + ' m') : fmtDur(v)
    ctx.fillText(label, Math.max(padL, Math.min(w - padR - 40, x - ctx.measureText(label).width / 2)), h - 6)
  }

  // 曲线（各自归一化到 0-100）
  for (const m of OVERLAY_METRICS) {
    if (!overlayOn[m.key] || !norm[m.key]) continue
    const { lo, hi, arr } = norm[m.key]
    ctx.strokeStyle = m.color
    ctx.lineWidth = 1.6
    ctx.beginPath()
    let first = true
    for (const p of arr) {
      const xv = xval(p)
      if (xv == null) continue
      const y = ty((p.v - lo) / (hi - lo) * 100)
      if (first) { ctx.moveTo(tx(xv), y); first = false } else ctx.lineTo(tx(xv), y)
    }
    ctx.stroke()
  }

  // 悬停十字线 + 多列数据框
  if (hoverX != null) {
    const x = Math.max(padL, Math.min(padL + bw, hoverX))
    const targetX = (x - padL) / bw * xMax
    ctx.strokeStyle = fg
    ctx.setLineDash([3, 3])
    ctx.beginPath(); ctx.moveTo(x, padT); ctx.lineTo(x, padT + bh); ctx.stroke()
    ctx.setLineDash([])
    const per = []
    for (const m of OVERLAY_METRICS) {
      if (!overlayOn[m.key] || !norm[m.key]) continue
      const { lo, hi, arr } = norm[m.key]
      let best = null
      for (const p of arr) {
        const xv = xval(p)
        if (xv == null) continue
        if (best == null || Math.abs(xv - targetX) < Math.abs(xval(best) - targetX)) best = p
      }
      if (!best) continue
      ctx.fillStyle = m.color
      ctx.beginPath()
      ctx.arc(tx(xval(best)), ty((best.v - lo) / (hi - lo) * 100), 2.6, 0, Math.PI * 2)
      ctx.fill()
      per.push({ label: m.label, value: m.axis(best.v), color: m.color })
    }
    const header = useDist ? '距离 ' + (targetX / 1000).toFixed(2) + ' km' : fmtDur(targetX)
    drawOverlayTooltip(ctx, per, header, x, w)
  }
  if (!canvas.dataset.bound) {
    canvas.dataset.bound = '1'
    canvas.onmousemove = (ev) => {
      const rect = canvas.getBoundingClientRect()
      overlayHover = ev.clientX - rect.left
      drawOverlay(overlayHover)
    }
    canvas.onmouseleave = () => { overlayHover = null; drawOverlay(null) }
    canvas.ontouchmove = (ev) => {
      if (ev.touches && ev.touches[0]) {
        ev.preventDefault()
        const rect = canvas.getBoundingClientRect()
        overlayHover = ev.touches[0].clientX - rect.left
        drawOverlay(overlayHover)
      }
    }
    canvas.ontouchend = () => { overlayHover = null; drawOverlay(null) }
  }
}

function drawOverlayTooltip(ctx, per, header, anchorX, w) {
  const cols = Math.min(4, Math.max(2, per.length))
  const padX = 14
  const padY = 10
  const headerW = 84
  const maxCellW = Math.max(56, Math.floor((w - padX * 2 - headerW) / cols))
  const cellW = Math.min(80, maxCellW)
  const rowH = 34
  const rows = Math.max(1, Math.ceil(per.length / cols))
  const boxW = padX * 2 + headerW + cols * cellW
  const boxH = padY * 2 + Math.max(rows * rowH, 40)
  let bx = anchorX + 16
  if (bx + boxW > w - 4) bx = anchorX - boxW - 16
  bx = Math.max(2, bx)
  const by = 4
  ctx.fillStyle = cssVar('--bg-panel', '#f7f7f7')
  ctx.strokeStyle = cssVar('--line', '#e4e4e4')
  ctx.beginPath(); ctx.rect(bx, by, boxW, boxH); ctx.fill(); ctx.stroke()
  ctx.fillStyle = cssVar('--fg', '#111')
  ctx.font = '600 16px sans-serif'
  ctx.textBaseline = 'middle'
  ctx.fillText(header, bx + padX, by + boxH / 2)
  per.forEach((it, k) => {
    const r = Math.floor(k / cols)
    const c = k % cols
    const cx = bx + padX + headerW + c * cellW
    const cy = by + padY + r * rowH
    ctx.fillStyle = cssVar('--muted', '#777')
    ctx.font = '10px sans-serif'
    ctx.textBaseline = 'top'
    ctx.fillText(it.label, cx, cy)
    ctx.fillStyle = it.color
    ctx.font = '600 14px sans-serif'
    ctx.fillText(it.value, cx, cy + 13)
  })
  ctx.textBaseline = 'alphabetic'
}

function renderOverlayChart(recs) {
  overlayState = buildOverlayState(recs || [])
  overlayHover = null
  renderOverlayChips()
  drawOverlay(null)
}

function renderZoneRows(elId, rows) {
  const el = $(elId)
  if (!el) return
  const total = rows.reduce((s, r) => s + r.sec, 0) || 1
  el.innerHTML = rows.map((r) => {
    const pct = Math.round((r.sec / total) * 100)
    return `<div style="display:flex;align-items:center;gap:10px;margin:4px 0;font-size:12px">
      <span style="width:82px;color:var(--muted)">${r.name}</span>
      <span style="width:112px;color:var(--muted)">${r.range}</span>
      <span style="flex:1;height:6px;background:var(--line);display:block"><span style="display:block;height:6px;width:${pct}%;background:var(--fg)"></span></span>
      <span style="width:36px;text-align:right">${pct}%</span>
      <span style="width:52px;text-align:right;color:var(--muted)">${fmtDur(Math.round(r.sec))}</span>
    </div>`
  }).join('')
}

function renderPaceZones(recs) {
  const { pace } = seriesFor(recs)
  const T = PACE.T
  const zones = [
    { name: '积极恢复区', range: `> ${fmtPace(T * 1.35)}`, test: (p) => p > T * 1.35 },
    { name: '有氧耐力区', range: `${fmtPace(T * 1.15)}–${fmtPace(T * 1.35)}`, test: (p) => p > T * 1.15 && p <= T * 1.35 },
    { name: '有氧动力区', range: `${fmtPace(T * 1.05)}–${fmtPace(T * 1.15)}`, test: (p) => p > T * 1.05 && p <= T * 1.15 },
    { name: '乳酸阈区', range: `${fmtPace(T * 0.98)}–${fmtPace(T * 1.05)}`, test: (p) => p >= T * 0.98 && p <= T * 1.05 },
    { name: '速度耐力区', range: `${fmtPace(T * 0.92)}–${fmtPace(T * 0.98)}`, test: (p) => p >= T * 0.92 && p < T * 0.98 },
    { name: '无氧动力区', range: `< ${fmtPace(T * 0.92)}`, test: (p) => p < T * 0.92 },
  ]
  const secs = new Array(zones.length).fill(0)
  for (let i = 0; i < recs.length; i++) {
    if (pace[i] == null) continue
    const dt = i + 1 < recs.length ? Math.max(0, recs[i + 1].t - recs[i].t) : 1
    for (let z = 0; z < zones.length; z++) {
      if (zones[z].test(pace[i])) { secs[z] += dt; break }
    }
  }
  renderZoneRows('zonePace', zones.map((z, i) => ({ name: z.name, range: z.range, sec: secs[i] })))
}

// 心率区间分布：复刻 AimRun 的 oc 模型（最大心率百分比 / 储备心率 Karvonen 两套阈值）
function renderHrZones(recs, a) {
  const hrs = loadHrSettings()
  const useHrr = hrs.method === 'hrr' && hrs.validHrr
  const thr = useHrr ? [0.6, 0.7, 0.8, 0.9] : [0.7, 0.8, 0.9, 0.95]
  const names = ['Z1 恢复', 'Z2 有氧', 'Z3 稳态', 'Z4 阈值', 'Z5 无氧']
  const zoneOf = (bpm) => {
    const v = useHrr
      ? (bpm - hrs.restHr) / Math.max(1, hrs.maxHr - hrs.restHr)
      : bpm / hrs.maxHr
    let z = 0
    for (let i = 0; i < thr.length; i++) if (v >= thr[i]) z = i + 1
    return z
  }
  const secs = [0, 0, 0, 0, 0]
  for (let i = 0; i < recs.length; i++) {
    const hr = recs[i].hr
    if (hr == null) continue
    const dt = i + 1 < recs.length ? Math.max(0, recs[i + 1].t - recs[i].t) : 1
    secs[zoneOf(hr)] += dt
  }
  const toBpm = (v) => useHrr ? Math.round(hrs.restHr + v * (hrs.maxHr - hrs.restHr)) : Math.round(v * hrs.maxHr)
  const rows = names.map((name, z) => {
    let range
    if (z === 0) range = `< ${toBpm(thr[0])}`
    else if (z === thr.length) range = `≥ ${toBpm(thr[thr.length - 1])}`
    else range = `${toBpm(thr[z - 1])}–${toBpm(thr[z])}`
    return { name, range, sec: secs[z] }
  })
  renderZoneRows('zoneHr', rows)
}

function planWeekInfo() {
  const plan = activePlan()
  if (!plan || !plan.list || !plan.list.length) return null
  const start = new Date((plan.cfg && plan.cfg.startDate) ? plan.cfg.startDate + 'T12:00:00' : plan.list[0].start)
  if (isNaN(start.getTime())) return null
  const today = new Date()
  const total = plan.list.length
  let idx = Math.floor((today - start) / 86400000 / 7)
  idx = Math.max(0, Math.min(total - 1, idx))
  const w = plan.list[idx]
  const phaseName = { base: '基础期', build: '强化期', peak: '比赛专项期', taper: '减量期' }[w.phase] || ''
  return { idx, total, phase: phaseName }
}

function sessionTrimpEstimate(act) {
  const hrs = loadHrSettings()
  const maxHr = Math.max(120, act.maxHr || hrs.maxHr || 190)
  const restHr = Math.max(30, Math.min(hrs.restHr || 55, maxHr - 40))
  const female = String(PROFILE.gender || '').toLowerCase() === 'female'
  const kk = female ? 0.86 : 0.64
  const cc = female ? 1.67 : 1.92
  const avg = act.avgHr || 150
  const hrr = Math.max(0, Math.min(1, (avg - restHr) / Math.max(1, maxHr - restHr)))
  return ((act.duration || 0) / 60) * hrr * kk * Math.exp(cc * hrr)
}

function weekTrimpInfo(act) {
  const base = act && act.start ? new Date(act.start * 1000) : new Date()
  const dow = (base.getDay() + 6) % 7
  const monday = new Date(base.getFullYear(), base.getMonth(), base.getDate() - dow)
  const startTs = monday.getTime() / 1000
  let sum = 0
  for (const x of ALL) {
    if (x.start == null || x.start < startTs) continue
    sum += sessionTrimpEstimate(x)
  }
  const plan = activePlan()
  let target = 400
  if (plan && plan.list) {
    const pStart = new Date((plan.cfg && plan.cfg.startDate) ? plan.cfg.startDate + 'T12:00:00' : plan.list[0].start)
    if (!isNaN(pStart.getTime())) {
      let idx = Math.floor((base - pStart) / 86400000 / 7)
      idx = Math.max(0, Math.min(plan.list.length - 1, idx))
      const km = plan.list[idx].km || 0
      if (km > 0) target = Math.max(120, Math.round(km * 8))
    }
  }
  return { sum: Math.round(sum), target }
}

function planCycleInfo(act) {
  const plan = activePlan()
  if (!plan || !plan.list || !plan.list.length || !plan.cfg) return null
  const start = new Date(plan.cfg.startDate + 'T12:00:00')
  if (isNaN(start.getTime())) return null
  const base = act && act.start ? new Date(act.start * 1000) : new Date()
  const cycleDays = Math.max(1, Number(plan.cfg.cycleDays) || 7)
  const totalWeeks = plan.list.length
  const totalDays = totalWeeks * 7
  const daysSince = Math.max(0, (base - start) / 86400000)
  const cycleDay = Math.floor(daysSince % cycleDays) + 1
  const cycleIndex = Math.floor(daysSince / cycleDays) + 1
  const weekIdx = Math.max(0, Math.min(totalWeeks - 1, Math.floor(daysSince / 7)))
  const phase = { base: '基础期', build: '强化期', peak: '比赛专项期', taper: '减量期' }[(plan.list[weekIdx] || {}).phase] || ''
  return {
    cycleDays, cycleIndex, cycleDay,
    cyclePct: Math.round(cycleDay / cycleDays * 100),
    weekIdx, totalWeeks, phase,
    planPct: Math.round(Math.min(1, daysSince / totalDays) * 100),
  }
}

// 训练效果：按训练学文献（Banister TRIMP / Seiler 80-20 / Daniels 配速系统）评估，不使用 COROS 评分模型
function renderEffect(recs, a) {
  const el = $('effectCard')
  if (!el) return
  if (!recs || !recs.length) { el.innerHTML = '<p class="muted small">无足够训练数据</p>'; return }
  const hrs = loadHrSettings()
  const maxHr = Math.max(120, a.maxHr || hrs.maxHr || 190)
  const restHr = Math.max(30, Math.min(hrs.restHr || 55, maxHr - 40))
  const female = String(PROFILE.gender || PROFILE.sex || '').toLowerCase() === 'female'
  const kk = female ? 0.86 : 0.64
  const cc = female ? 1.67 : 1.92

  // 1) Banister TRIMP：Σ Δt(min) × HRr × k × e^(c·HRr)，HRr = (HR − 静息)/(最大 − 静息)
  let trimp = 0
  for (let i = 0; i < recs.length; i++) {
    const h = recs[i].hr
    if (h == null) continue
    const dt = i + 1 < recs.length ? Math.max(0, recs[i + 1].t - recs[i].t) : 0
    const hrr = Math.max(0, Math.min(1, (h - restHr) / Math.max(1, maxHr - restHr)))
    trimp += (dt / 60) * hrr * kk * Math.exp(cc * hrr)
  }
  const trimpR = Math.round(trimp)
  const trimpLevel = trimpR < 40 ? '恢复/低' : trimpR < 80 ? '有氧' : trimpR < 120 ? '中等' : trimpR < 180 ? '高' : '极高'

  // 2) 强度分布（Seiler 80/20，按 %HRmax）
  let easy = 0, mid = 0, hard = 0
  for (let i = 0; i < recs.length; i++) {
    const h = recs[i].hr
    if (h == null) continue
    const dt = i + 1 < recs.length ? Math.max(0, recs[i + 1].t - recs[i].t) : 0
    const r = h / maxHr
    if (r < 0.7) easy += dt
    else if (r < 0.8) mid += dt
    else hard += dt
  }
  const tot = easy + mid + hard || 1
  const easyP = Math.round(easy / tot * 100)
  const midP = Math.round(mid / tot * 100)
  const hardP = Math.max(0, 100 - easyP - midP)

  // 3) Daniels 训练刺激（按配速落入 E/M、T、I、R 区）
  const { pace } = seriesFor(recs)
  const T = PACE.T
  const buckets = [
    { name: '有氧基础 E/M', sec: 0, color: '#1f9e5a' },
    { name: '阈值 T', sec: 0, color: '#7bc96f' },
    { name: 'VO₂max I', sec: 0, color: '#e0a020' },
    { name: '速度 R', sec: 0, color: '#e5484d' },
  ]
  for (let i = 0; i < recs.length; i++) {
    const p = pace[i]
    if (p == null) continue
    const dt = i + 1 < recs.length ? Math.max(0, recs[i + 1].t - recs[i].t) : 0
    const b = p > T * 1.15 ? 0 : p > T * 0.98 ? 1 : p > T * 0.92 ? 2 : 3
    buckets[b].sec += dt
  }
  const pTot = buckets.reduce((s, b) => s + b.sec, 0) || 1

  const wk = weekTrimpInfo(a)
  const ci = planCycleInfo(a)
  const bar = (pct, color) => `<span style="display:block;height:8px;background:var(--line);border-radius:99px;overflow:hidden"><span style="display:block;height:8px;width:${Math.max(0, Math.min(100, pct))}%;background:${color}"></span></span>`
  const row = (name, pct, color) => `<div style="margin:6px 0">
      <div style="display:flex;justify-content:space-between;font-size:12px"><span>${name}</span><span style="color:var(--muted)">${pct}%</span></div>
      ${bar(pct, color)}
    </div>`

  el.innerHTML = `
    <div style="display:flex;flex-direction:column;gap:16px">
      <div>
        <div class="k">训练冲量 TRIMP</div>
        <div class="v" style="font-size:26px">${trimpR}<small>${trimpLevel}</small></div>
        <p class="small muted" style="margin:6px 0 0">Banister 模型：Σ 时长 × 心率储备 × ${kk} × e^(${cc}·心率储备)</p>
        <div style="margin-top:12px">
          <div style="display:flex;justify-content:space-between;font-size:12px">
            <span class="k">小周期进度</span>
            <span style="color:var(--muted)">${ci ? `第 ${ci.cycleDay} / ${ci.cycleDays} 天` : `${wk.sum} / ${wk.target} TRIMP`}</span>
          </div>
          <div style="margin-top:4px">${bar(ci ? ci.cyclePct : Math.round(wk.sum / Math.max(1, wk.target) * 100), 'var(--fg)')}</div>
        </div>
      </div>
      ${ci ? `<div>
        <div style="display:flex;justify-content:space-between;font-size:12px"><span class="k">大周期进度</span><span style="color:var(--muted)">第 ${ci.weekIdx + 1} / ${ci.totalWeeks} 周${ci.phase ? ' · ' + ci.phase : ''}</span></div>
        <div style="margin-top:4px">${bar(Math.round((ci.weekIdx + 1) / ci.totalWeeks * 100), 'var(--fg)')}</div>
      </div>` : ''}
      <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:20px">
        <div>
          <div class="k">强度分布（Seiler 80/20）</div>
          ${row('轻松（<70% HRmax）', easyP, '#1f9e5a')}
          ${row('中等（70–80%）', midP, '#e0a020')}
          ${row('高强度（≥80%）', hardP, '#e5484d')}
          <p class="small muted" style="margin:6px 0 0">单次课不必 80/20；按周看，轻松跑应占约 80%。</p>
        </div>
        <div>
          <div class="k">训练刺激（Daniels 配速系统）</div>
          ${buckets.map((b) => row(b.name, Math.round(b.sec / pTot * 100), b.color)).join('')}
          <p class="small muted" style="margin:6px 0 0">按配速落入 E/M、T、I、R 区的时间占比。</p>
        </div>
      </div>
    </div>`
}

const FEEL_KEY = 'runcoach.feel'

// RPE（Borg CR10）体感提示：结合「说话测试」，帮助用户判断强度
const RPE_HINTS = {
  1: '非常轻松：呼吸平稳，可以唱歌、随便聊天',
  2: '很轻松：可以顺畅聊天',
  3: '轻松：可以正常聊天',
  4: '比较轻松：可以说完整句子',
  5: '有点吃力：说话开始变喘，能说短句',
  6: '吃力：说话较喘，只能短句',
  7: '很吃力：只能蹦几个词',
  8: '非常累：基本说不出话',
  9: '极度吃力：无法说话',
  10: '力竭：完全说不出话',
}

function rpeHintOf(v) {
  return RPE_HINTS[Math.max(1, Math.min(10, Number(v) || 6))] || ''
}

function renderFeel(a) {
  const el = $('feelCard')
  if (!el) return
  let store = {}
  try { store = JSON.parse(localStorage.getItem(FEEL_KEY) || '{}') } catch (e) { store = {} }
  const f = store[a.id] || {}
  const cur = f.rpe || 6
  el.innerHTML = `<div class="form-row" style="align-items:flex-end;gap:10px">
      <div class="field"><label>体感 RPE</label>
        <select id="feelRpe">${Array.from({ length: 10 }, (_, i) => `<option value="${i + 1}" ${cur === i + 1 ? 'selected' : ''}>${i + 1}</option>`).join('')}</select></div>
      <div class="field" style="flex:1;min-width:180px"><label>训练感受</label>
        <input id="feelNote" value="${esc(f.note || '')}" placeholder="例如：后程有点累 / 状态不错" /></div>
      <button class="btn" id="feelSave">保存感受</button>
    </div>
    <p class="small" id="feelHint" style="margin:8px 0 0"><b>RPE ${cur}</b> · ${rpeHintOf(cur)}</p>
    <p class="small muted" style="margin:4px 0 0">${f.rpe ? '已记录：RPE ' + f.rpe + (f.note ? ' · ' + esc(f.note) : '') : '还没有记录感受'}</p>`
  const sel = $('feelRpe')
  const hint = $('feelHint')
  if (sel && hint) sel.onchange = () => { hint.innerHTML = '<b>RPE ' + sel.value + '</b> · ' + rpeHintOf(sel.value) }
  const btn = $('feelSave')
  if (btn) btn.onclick = () => {
    let s = {}
    try { s = JSON.parse(localStorage.getItem(FEEL_KEY) || '{}') } catch (e) { s = {} }
    s[a.id] = { rpe: Number($('feelRpe').value) || 6, note: ($('feelNote').value || '').slice(0, 120) }
    try { localStorage.setItem(FEEL_KEY, JSON.stringify(s)) } catch (e) { /* ignore */ }
    renderFeel(a)
  }
}

const GEAR_KEY = 'runcoach.gear'

function renderGear(a) {
  const el = $('gearCard')
  if (!el) return
  let gear = ''
  try { gear = localStorage.getItem(GEAR_KEY) || '' } catch (e) { gear = '' }
  el.innerHTML = `<div class="form-row" style="align-items:flex-end;gap:10px">
      <div class="field"><label>设备</label><input value="${esc(a.device || '—')}" readonly style="min-width:160px" /></div>
      <div class="field" style="flex:1;min-width:200px"><label>装备（文字说明）</label>
        <input id="gearInput" value="${esc(gear)}" placeholder="例如：碳板竞速鞋 / 日常训练鞋" /></div>
      <button class="btn ghost" id="gearSave">保存装备</button>
    </div>`
  const btn = $('gearSave')
  if (btn) btn.onclick = () => {
    try { localStorage.setItem(GEAR_KEY, ($('gearInput').value || '').slice(0, 80)) } catch (e) { /* ignore */ }
    btn.textContent = '已保存'
    setTimeout(() => { btn.textContent = '保存装备' }, 1200)
  }
}

function renderDataCards(a, recs) {
  const data = dataSmooth ? downsampleRecords(recs, 240) : recs
  const { pace, gap } = seriesFor(data)
  const s = metricSeries(data)
  const paceSeries = []
  const gapSeries = []
  for (let i = 0; i < data.length; i++) {
    if (data[i].dist == null) continue
    if (pace[i] != null) paceSeries.push({ x: data[i].dist, v: pace[i] })
    if (gap[i] != null) gapSeries.push({ x: data[i].dist, v: gap[i] })
  }
  drawCardChart('ch-pace', paceSeries, { fmt: (v) => fmtPace(v), unit: '/km' })
  drawCardChart('ch-hr', s.hr, { fmt: (v) => String(Math.round(v)), unit: 'bpm' })
  drawCardChart('ch-cad', s.cad, { fmt: (v) => String(Math.round(v)), unit: 'spm' })
  drawCardChart('ch-stride', s.stride, { fmt: (v) => String(Math.round(v)), unit: 'cm' })
  drawCardChart('ch-pwr', s.pwr, { fmt: (v) => String(Math.round(v)), unit: 'W' })
  const stats = $('altStats')
  if (s.alt.length) {
    drawCardChart('ch-alt', s.alt, { fmt: (v) => String(Math.round(v)), unit: 'm', fill: true })
    if (stats) {
      let asc = 0, desc = 0, prev = null
      for (const r of recs) {
        if (r.alt == null) continue
        if (prev != null) { if (r.alt > prev) asc += r.alt - prev; else desc += prev - r.alt }
        prev = r.alt
      }
      const vs = s.alt.map((p) => p.v)
      stats.textContent = `最大 ${Math.round(Math.max(...vs))} m · 最小 ${Math.round(Math.min(...vs))} m · 上升 ${Math.round(asc)} m · 下降 ${Math.round(desc)} m`
    }
  } else {
    drawNoData($('ch-alt'), '本次训练未记录海拔（设备未开启气压高度）')
    if (stats) stats.textContent = ''
  }
  renderPaceZones(recs)
  renderHrZones(recs, a)
  renderEffect(recs, a)
  renderFeel(a)
  renderGear(a)
}

function drawNoData(canvas, text) {
  if (!canvas) return
  const { ctx, w, h } = setupCanvas(canvas)
  ctx.clearRect(0, 0, w, h)
  ctx.fillStyle = cssVar('--muted', '#777')
  ctx.font = '13px sans-serif'
  ctx.textAlign = 'center'
  ctx.fillText(text, w / 2, h / 2)
  ctx.textAlign = 'left'
}

/* canvas helpers */

function cssVar(name, fallback) {
  const v = getComputedStyle(document.documentElement).getPropertyValue(name).trim()
  return v || fallback
}

function measureCanvasWidth(canvas) {
  const p = canvas.parentElement
  if (p && typeof p.clientWidth === 'number' && p.clientWidth > 0) {
    let pl = 0, pr = 0
    try {
      const cs = typeof getComputedStyle === 'function' ? getComputedStyle(p) : null
      if (cs) { pl = parseFloat(cs.paddingLeft) || 0; pr = parseFloat(cs.paddingRight) || 0 }
    } catch (e) { /* ignore */ }
    return Math.max(320, Math.round(p.clientWidth - pl - pr))
  }
  return Math.max(320, Math.round(canvas.getBoundingClientRect().width))
}

function setupCanvas(canvas) {
  const dpr = window.devicePixelRatio || 1
  const winW = (typeof window !== 'undefined' && window.innerWidth) || 0
  let cssW = Number(canvas.dataset.cssw)
  let cssH = Number(canvas.dataset.cssh)
  const measuredWinW = Number(canvas.dataset.winw)
  // 只在首次渲染、或窗口宽度变化时测量一次并写死像素尺寸；
  // 之后每次悬停重绘都复用缓存，画布尺寸完全不变（不再“越滑越宽”）。
  if (!cssW || !cssH || (winW && winW !== measuredWinW)) {
    cssW = measureCanvasWidth(canvas)
    if (!cssH) {
      const rawAttr = typeof canvas.getAttribute === 'function' ? Number(canvas.getAttribute('height')) : 0
      cssH = rawAttr > 0 ? rawAttr : (canvas.getBoundingClientRect().height || 150)
    }
    canvas.dataset.cssw = String(cssW)
    canvas.dataset.cssh = String(cssH)
    canvas.dataset.winw = String(winW)
  }
  canvas.style.display = 'block'
  canvas.style.width = cssW + 'px'
  canvas.style.height = cssH + 'px'
  const bitmapW = Math.round(cssW * dpr)
  const bitmapH = Math.round(cssH * dpr)
  if (canvas.width !== bitmapW) canvas.width = bitmapW
  if (canvas.height !== bitmapH) canvas.height = bitmapH
  const ctx = canvas.getContext('2d')
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
  return { ctx, w: cssW, h: cssH }
}

const DARK = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)').matches : false
const MONO = DARK
  ? ['#3a3a3a', '#555555', '#777777', '#999999', '#bbbbbb', '#e8e8e8']
  : ['#dcdcdc', '#bdbdbd', '#9a9a9a', '#6f6f6f', '#3a3a3a', '#111111']

function monoColor(v, breaks) {
  // v: 数值；breaks: 由低到高 4 个分界；返回灰度
  let idx = 0
  for (let i = 0; i < breaks.length; i++) if (v >= breaks[i]) idx = i + 1
  return MONO[idx]
}

function drawTrack() {
  const canvas = $('track')
  if (!canvas || !current) return
  const doc = window.__COROS_ACTIVITY__ || {}
  const recs = doc.records || []
  const { ctx, w, h } = setupCanvas(canvas)
  const pad = 24
  ctx.clearRect(0, 0, w, h)

  let minLat = 90, maxLat = -90, minLon = 180, maxLon = -180
  for (const r of recs) {
    if (r.lat == null || r.lon == null) continue
    if (r.lat < minLat) minLat = r.lat
    if (r.lat > maxLat) maxLat = r.lat
    if (r.lon < minLon) minLon = r.lon
    if (r.lon > maxLon) maxLon = r.lon
  }
  if (minLat > maxLat) {
    ctx.fillStyle = cssVar('--muted', '#777')
    ctx.font = '12px sans-serif'
    ctx.fillText('该次训练没有 GPS 轨迹（跑步机或信号缺失）', pad, pad + 14)
    return
  }
  const spanLat = Math.max(maxLat - minLat, 0.0004)
  const spanLon = Math.max(maxLon - minLon, 0.0004)
  const scale = Math.min((w - pad * 2) / spanLon, (h - pad * 2) / spanLat)
  const ox = pad + ((w - pad * 2) - spanLon * scale) / 2
  const oy = pad + ((h - pad * 2) - spanLat * scale) / 2
  const px = (lon) => ox + (lon - minLon) * scale
  const py = (lat) => oy + (maxLat - lat) * scale

  // grid
  ctx.strokeStyle = cssVar('--line', '#e4e4e4')
  ctx.lineWidth = 1
  const step = Math.max(0.0005, Math.pow(10, Math.floor(Math.log10(spanLat * scale / 6))) / 2)
  for (let gx = ox; gx <= ox + spanLon * scale; gx += step) {
    ctx.beginPath(); ctx.moveTo(gx, oy); ctx.lineTo(gx, oy + spanLat * scale); ctx.stroke()
  }
  for (let gy = oy; gy <= oy + spanLat * scale; gy += step) {
    ctx.beginPath(); ctx.moveTo(ox, gy); ctx.lineTo(ox + spanLon * scale, gy); ctx.stroke()
  }

  let prev = null
  for (const r of recs) {
    if (r.lat == null || r.lon == null) continue
    const v = trackMode === 'hr' ? (r.hr ?? 0) : (r.spd ? 1000 / r.spd : 0)
    const col = trackMode === 'hr'
      ? monoColor(r.hr ?? 0, [120, 140, 155, 170])
      : monoColor(r.spd ? 1000 / r.spd : 0, [330, 300, 270, 240])
    if (prev) {
      ctx.strokeStyle = col
      ctx.lineWidth = 2
      ctx.lineCap = 'round'
      ctx.beginPath()
      ctx.moveTo(px(prev.lon), py(prev.lat))
      ctx.lineTo(px(r.lon), py(r.lat))
      ctx.stroke()
    }
    prev = r
  }
  const pts = recs.filter(r => r.lat != null && r.lon != null)
  if (pts.length) {
    ctx.fillStyle = '#111'
    ctx.strokeStyle = '#fff'
    ctx.lineWidth = 2
    ctx.beginPath(); ctx.arc(px(pts[0].lon), py(pts[0].lat), 5, 0, Math.PI * 2); ctx.fill(); ctx.stroke()
    ctx.fillStyle = MONO[3]
    ctx.beginPath(); ctx.arc(px(pts[pts.length - 1].lon), py(pts[pts.length - 1].lat), 4, 0, Math.PI * 2); ctx.fill()
  }
  // segment markers + selected segment highlight
  drawSegOverlay(ctx, recs, px, py)
  // scale bar 200m
  const mPerDegLon = 111320 * Math.cos((minLat + maxLat) / 2 * Math.PI / 180)
  const barM = 200
  const barPx = (barM / mPerDegLon) * scale
  ctx.strokeStyle = cssVar('--fg', '#111')
  ctx.lineWidth = 2
  ctx.beginPath(); ctx.moveTo(16, h - 12); ctx.lineTo(16 + barPx, h - 12); ctx.stroke()
  ctx.fillStyle = cssVar('--muted', '#777')
  ctx.font = '10px sans-serif'
  ctx.fillText(barM + ' m', 16, h - 20)
  // start label
  ctx.fillText('起点', px(pts[0].lon) + 8, py(pts[0].lat) + 4)
}

function drawSegOverlay(ctx, recs, px, py) {
  if (!segs || !segs.length) return
  const fg = cssVar('--fg', '#111')
  const muted = cssVar('--muted', '#777')
  // selected segment: redraw it thick
  if (selSeg >= 0 && segs[selSeg]) {
    const s = segs[selSeg]
    let prev = null
    for (const r of recs) {
      const inside = r.t >= s.t0 && r.t <= s.t1 && r.lat != null && r.lon != null
      if (!inside) { prev = null; continue }
      if (prev) {
        ctx.strokeStyle = fg
        ctx.lineWidth = 4
        ctx.lineCap = 'round'
        ctx.beginPath()
        ctx.moveTo(px(prev.lon), py(prev.lat))
        ctx.lineTo(px(r.lon), py(r.lat))
        ctx.stroke()
      }
      prev = r
    }
  }
  // numbered split markers
  const showNumbers = segs.length <= 30
  segs.forEach((s, i) => {
    if (i === 0) return
    const r = nearestRecord(recs, s.t0)
    if (!r || r.lat == null || r.lon == null) return
    const x = px(r.lon), y = py(r.lat)
    ctx.fillStyle = fg
    ctx.strokeStyle = cssVar('--bg', '#fff')
    ctx.lineWidth = 2
    ctx.beginPath(); ctx.arc(x, y, 4.5, 0, Math.PI * 2); ctx.fill(); ctx.stroke()
    if (showNumbers) {
      ctx.fillStyle = muted
      ctx.font = '10px sans-serif'
      ctx.fillText(String(i + 1), x + 7, y + 3.5)
    }
  })
}

/* ---------------- 综合图表：心率 / 配速 / 等强配速 / 海拔 ---------------- */

function nearestIdx(recs, t) {
  let lo = 0, hi = recs.length - 1, best = 0
  while (lo <= hi) {
    const mid = (lo + hi) >> 1
    if (recs[mid].t <= t) { best = mid; lo = mid + 1 } else hi = mid - 1
  }
  return best
}

function quantile(arr, p) {
  if (!arr.length) return null
  const s = arr.slice().sort((a, b) => a - b)
  const idx = Math.min(s.length - 1, Math.max(0, Math.round((s.length - 1) * p)))
  return s[idx]
}

function lerp(a, b, f) { return a + (b - a) * f }

/** 配速配色：快 = 红，慢 = 绿（经橙黄过渡）。 */
function paceColor(p, fast, slow) {
  if (p == null || !isFinite(p)) return '#8a8a8a'
  const span = Math.max(slow - fast, 1)
  const t = Math.max(0, Math.min(1, (p - fast) / span))
  const c = t < 0.5
    ? [lerp(224, 240, t * 2), lerp(49, 200, t * 2), lerp(49, 50, t * 2)]
    : [lerp(240, 47, (t - 0.5) * 2), lerp(200, 158, (t - 0.5) * 2), lerp(50, 68, (t - 0.5) * 2)]
  return `rgb(${Math.round(c[0])},${Math.round(c[1])},${Math.round(c[2])})`
}

/** 配速与等强配速序列：缺 speed 时用距离/时间推导；等强配速按坡度修正。 */
function seriesFor(recs) {
  const n = recs.length
  const pace = new Array(n).fill(null)
  const gap = new Array(n).fill(null)
  const grade = new Array(n).fill(null)
  let j = 0
  for (let i = 0; i < n; i++) {
    const r = recs[i]
    if (r.dist == null || r.alt == null) continue
    while (j < i && r.dist - recs[j].dist >= 20) j++
    const q = recs[j]
    if (q && q.alt != null && r.dist - q.dist >= 10) {
      grade[i] = (r.alt - q.alt) / (r.dist - q.dist)
    }
  }
  for (let i = 0; i < n; i++) {
    const r = recs[i]
    let spd = r.spd
    if (spd == null && i > 0) {
      const p = recs[i - 1]
      if (r.dist != null && p.dist != null && r.t != null && p.t != null && r.t > p.t) {
        spd = (r.dist - p.dist) / (r.t - p.t)
      }
    }
    if (spd == null || spd <= 0.2) continue
    const p = 1000 / spd
    pace[i] = p
    const g = grade[i] == null ? 0 : Math.max(-0.35, Math.min(0.35, grade[i]))
    const cost = g >= 0 ? 1 + 1.9 * g + 0.6 * g * g : 1 + 2.2 * g + 3.0 * g * g
    gap[i] = p / Math.max(0.65, Math.min(2.2, cost))
  }
  return { pace, gap }
}

let chartAxis = 'dist' // 'dist'（与距离对应）| 'time'
let dataSmooth = true  // 平滑显示（按距离分箱降采样）

/** 按距离（或时间）分箱降采样，降低数据点密度、去掉毛刺。 */
function downsampleRecords(recs, target) {
  target = target || 260
  const n = recs.length
  if (!n || n <= target * 2) return recs
  const keys = ['hr', 'alt', 'cad', 'spd', 'pwr', 'tmp']
  const useDist = recs[0].dist != null && recs[n - 1].dist != null && recs[n - 1].dist > 0
  const maxD = useDist ? recs[n - 1].dist : 0
  const maxT = recs[n - 1].t - recs[0].t
  const bin = useDist ? Math.max(5, maxD / target) : Math.max(1, maxT / target)
  const out = []
  let cur = null
  const fresh = (idx) => ({
    idx, lastT: 0, lastD: null,
    hr: { sum: 0, n: 0 }, alt: { sum: 0, n: 0 }, cad: { sum: 0, n: 0 },
    spd: { sum: 0, n: 0 }, pwr: { sum: 0, n: 0 }, tmp: { sum: 0, n: 0 },
  })
  const flush = () => {
    if (!cur) return
    const o = { t: cur.lastT, dist: cur.lastD }
    for (const k of keys) o[k] = cur[k].n ? cur[k].sum / cur[k].n : null
    out.push(o)
  }
  for (const r of recs) {
    if (r.t == null) continue
    const key = useDist ? (r.dist != null ? r.dist : cur ? cur.lastD : 0) : (r.t - recs[0].t)
    const idx = Math.floor(key / bin)
    if (!cur) cur = fresh(idx)
    else if (idx !== cur.idx) { flush(); cur = fresh(idx) }
    cur.lastT = r.t
    if (r.dist != null) cur.lastD = r.dist
    for (const k of keys) if (r[k] != null) { cur[k].sum += r[k]; cur[k].n++ }
  }
  flush()
  return out
}


function drawCharts() {
  const canvas = $('chartAll')
  if (!canvas || !current) return
  const rawRecs = (window.__COROS_ACTIVITY__ || {}).records || []
  const recs = dataSmooth ? downsampleRecords(rawRecs, 260) : rawRecs
  const { ctx, w, h } = setupCanvas(canvas)
  ctx.clearRect(0, 0, w, h)
  if (!recs.length) return
  const { pace, gap } = seriesFor(recs)
  const paceVals = pace.filter(v => v != null)
  const fast = quantile(paceVals, 0.04) || 0
  const slow = quantile(paceVals, 0.96) || (fast + 60)
  const hasDist = recs.some(r => r.dist != null)
  const useDist = chartAxis === 'dist' && hasDist
  const t0 = recs[0].t
  const t1 = recs[recs.length - 1].t
  const xOf = (r) => (useDist ? r.dist : (r.t - t0))
  let xMax = 1
  for (const r of recs) { const v = xOf(r); if (v != null && v > xMax) xMax = v }
  xMax = Math.max(xMax, 1)

  const padL = 52, padR = 14, padT = 18, padB = 28
  const bw = w - padL - padR
  const fg = cssVar('--fg', '#111')
  const line = cssVar('--line', '#e4e4e4')
  const muted = cssVar('--muted', '#777')
  const titleH = 18
  const gapPx = 22
  const defs = [
    { key: 'hr', title: '心率 (bpm)', vals: recs.map(r => r.hr), color: false },
    { key: 'pace', title: '配速 (min/km)', vals: pace, color: true },
    { key: 'gap', title: '等强配速 (min/km)', vals: gap, color: true },
  ]
  const totalW = defs.length
  const availH = h - padT - padB - titleH * defs.length - gapPx * (defs.length - 1)
  const heights = defs.map(() => Math.max(20, availH / totalW))
  let yOff = padT
  const blocks = heights.map(hh => {
    const b = { titleY: yOff + 12, top: yOff + titleH, h: hh }
    yOff += titleH + hh + gapPx
    return b
  })
  const tx = (v) => padL + Math.max(0, Math.min(v, xMax)) / xMax * bw
  const tickCount = 5
  const xLabels = []
  for (let i = 0; i <= tickCount; i++) {
    const v = xMax * i / tickCount
    const x = tx(v)
    xLabels.push({
      x,
      label: useDist
        ? (v >= 1000 ? (v / 1000).toFixed(1) + ' km' : Math.round(v) + ' m')
        : fmtDur(v),
    })
  }

  ctx.strokeStyle = line
  ctx.lineWidth = 1
  for (const t of xLabels) {
    ctx.beginPath()
    ctx.moveTo(t.x, padT)
    ctx.lineTo(t.x, blocks[blocks.length - 1].top + blocks[blocks.length - 1].h)
    ctx.stroke()
  }

  ctx.font = '10px sans-serif'

  for (let k = 0; k < defs.length; k++) {
    const def = defs[k]
    const b = blocks[k]
    const vals = def.vals.filter(v => v != null)
    ctx.fillStyle = fg
    ctx.font = '11px sans-serif'
    ctx.fillText(def.title, padL + 2, b.titleY)
    ctx.strokeStyle = line
    ctx.lineWidth = 1
    ctx.strokeRect(padL, b.top, bw, b.h)
    if (!vals.length) {
      ctx.fillStyle = muted
      ctx.font = '10px sans-serif'
      ctx.fillText('无数据', padL + 8, b.top + b.h / 2 + 4)
      continue
    }
    let yMin, yMax
    if (def.color) {
      const padP = Math.max((slow - fast) * 0.15, 3)
      yMin = fast - padP
      yMax = Math.max(slow + padP, fast + 1)
    } else {
      yMin = quantile(vals, 0.02)
      yMax = quantile(vals, 0.98)
      const pad = Math.max((yMax - yMin) * 0.1, def.key === 'hr' ? 2 : 1)
      yMin -= pad
      yMax += pad
    }
    if (yMax - yMin < 1) yMax = yMin + 1
    const ty = def.color
      ? (v) => b.top + (v - yMin) / (yMax - yMin) * b.h
      : (v) => b.top + (yMax - v) / (yMax - yMin) * b.h
    ctx.font = '10px sans-serif'
    for (let s = 0; s <= 3; s++) {
      const v = yMin + (yMax - yMin) * s / 3
      const y = ty(v)
      ctx.strokeStyle = line
      ctx.beginPath(); ctx.moveTo(padL, y); ctx.lineTo(padL + bw, y); ctx.stroke()
      ctx.fillStyle = muted
      ctx.fillText(def.color ? fmtPace(v) : String(Math.round(v)), 4, y + 3)
    }
    if (def.color) {
      ctx.lineWidth = 2
      for (let i = 1; i < recs.length; i++) {
        const xa = xOf(recs[i - 1]), xb = xOf(recs[i])
        const a = def.vals[i - 1], bb = def.vals[i]
        if (xa == null || xb == null || a == null || bb == null) continue
        ctx.strokeStyle = paceColor((a + bb) / 2, fast, slow)
        ctx.beginPath()
        ctx.moveTo(tx(xa), ty(a))
        ctx.lineTo(tx(xb), ty(bb))
        ctx.stroke()
      }
    } else {
      ctx.beginPath()
      let first = true
      for (let i = 0; i < recs.length; i++) {
        const v = def.vals[i]
        const xv = xOf(recs[i])
        if (v == null || xv == null) continue
        if (first) { ctx.moveTo(tx(xv), ty(v)); first = false } else ctx.lineTo(tx(xv), ty(v))
      }
      ctx.strokeStyle = fg
      ctx.lineWidth = 1.5
      ctx.stroke()
    }
  }

  ctx.font = '10px sans-serif'
  ctx.fillStyle = muted
  const axisY = h - padB + 14
  for (const t of xLabels) {
    ctx.fillText(t.label, Math.min(w - padR - 40, Math.max(padL, t.x - ctx.measureText(t.label).width / 2)), axisY)
  }
  ctx.fillStyle = fg
  ctx.font = '11px sans-serif'
  const axisTitle = useDist ? '横轴：距离 (km)' : '横轴：时间'
  ctx.fillText(axisTitle, padL + bw - ctx.measureText(axisTitle).width, h - 6)

  if (segs && selSeg >= 0 && segs[selSeg]) {
    const s = segs[selSeg]
    let x0, x1
    if (useDist) {
      const d0 = distAt(recs, s.t0), d1 = distAt(recs, s.t1)
      if (d0 != null && d1 != null) { x0 = tx(d0); x1 = tx(d1) }
    } else {
      x0 = tx(s.t0 - t0); x1 = tx(s.t1 - t0)
    }
    if (x0 != null && x1 != null && x1 > x0) {
      for (const b of blocks) {
        ctx.fillStyle = 'rgba(127,127,127,0.16)'
        ctx.fillRect(x0, b.top, x1 - x0, b.h)
      }
    }
  }

  const nearestByX = (xv) => {
    let best = 0, bestDiff = Infinity
    for (let i = 0; i < recs.length; i++) {
      const v = xOf(recs[i])
      if (v == null) continue
      const d = Math.abs(v - xv)
      if (d < bestDiff) { bestDiff = d; best = i }
    }
    return best
  }

  const hover = (clientX) => {
    const rect = canvas.getBoundingClientRect()
    const mx = clientX - rect.left
    const x = Math.max(padL, Math.min(padL + bw, mx))
    const xv = (x - padL) / bw * xMax
    const i = nearestByX(xv)
    drawCharts()
    const c = canvas.getContext('2d')
    c.save()
    c.setTransform(window.devicePixelRatio || 1, 0, 0, window.devicePixelRatio || 1, 0, 0)
    c.strokeStyle = fg
    c.setLineDash([3, 3])
    for (const b of blocks) {
      c.beginPath(); c.moveTo(x, b.top); c.lineTo(x, b.top + b.h); c.stroke()
    }
    c.setLineDash([])
    const r = recs[i]
    const drawBadge = (c, text, bx, by) => {
      c.font = '11px sans-serif'
      const bw2 = c.measureText(text).width + 12
      const bh2 = 17
      let x0 = bx
      if (x0 + bw2 > w - padR - 2) x0 = bx - bw2 - 16
      x0 = Math.max(2, x0)
      c.fillStyle = cssVar('--bg', '#fff')
      c.strokeStyle = line
      c.beginPath(); c.rect(x0, by, bw2, bh2); c.fill(); c.stroke()
      c.fillStyle = fg
      c.fillText(text, x0 + 6, by + 12)
    }
    drawBadge(c, `距离 ${r.dist != null ? (r.dist / 1000).toFixed(2) + ' km' : '—'} · 时间 ${fmtDur(r.t - t0)}`, x + 10, 2)
    const per = [
      `心率 ${r.hr != null ? r.hr + ' bpm' : '—'}`,
      `配速 ${pace[i] != null ? fmtPace(pace[i]) + '/km' : '—'}`,
      `等强 ${gap[i] != null ? fmtPace(gap[i]) + '/km' : '—'}`,
    ]
    blocks.forEach((b, k) => drawBadge(c, per[k], x + 12, b.top + 4))
    c.restore()
  }
  canvas.onmousemove = (ev) => hover(ev.clientX)
  canvas.onmouseleave = () => drawCharts()
  canvas.ontouchmove = (ev) => {
    if (ev.touches && ev.touches[0]) {
      ev.preventDefault()
      hover(ev.touches[0].clientX)
    }
  }
  canvas.ontouchend = () => drawCharts()
}

/* ---------------- 分段：模式、计算、表格与联动高亮 ---------------- */

let splitMode = '1'        // 'auto' | '0.5' | '1' | '2' | '5' | 'custom'
let splitCustomKm = 1
let segs = []
let selSeg = -1

function nearestRecord(recs, t) {
  let lo = 0, hi = recs.length - 1, best = 0
  while (lo <= hi) {
    const mid = (lo + hi) >> 1
    if (recs[mid].t <= t) { best = mid; lo = mid + 1 } else hi = mid - 1
  }
  return recs[best]
}

function distAt(recs, t) {
  const r = nearestRecord(recs, t)
  return r && r.dist != null ? r.dist : null
}

function segStats(recs, t0, t1, d0, d1) {
  let hrSum = 0, hrN = 0, maxHr = null, cadSum = 0, cadN = 0, ascent = 0, prevAlt = null
  for (const r of recs) {
    if (r.t < t0 || r.t > t1) continue
    if (r.hr != null) { hrSum += r.hr; hrN++; if (maxHr === null || r.hr > maxHr) maxHr = r.hr }
    if (r.cad != null) { cadSum += r.cad; cadN++ }
    if (r.alt != null) {
      if (prevAlt !== null && r.alt > prevAlt) ascent += r.alt - prevAlt
      prevAlt = r.alt
    }
  }
  const dur = t1 - t0
  const dist = (d0 != null && d1 != null) ? Math.max(0, d1 - d0) : null
  return {
    t0, t1, d0, d1, dur, dist,
    pace: (dist && dur > 0) ? (dur * 1000) / dist : null,
    hr: hrN ? Math.round(hrSum / hrN) : null,
    maxHr,
    cad: cadN ? Math.round(cadSum / cadN) : null,
    ascent: Math.round(ascent),
  }
}

/** 按固定距离切段（使用累计距离与时间插值）。 */
function segsFromRecords(recs, segM) {
  const out = []
  if (!recs.length) return out
  let next = segM
  let sT = recs[0].t
  let sD = recs[0].dist == null ? 0 : recs[0].dist
  for (let i = 1; i < recs.length; i++) {
    const p = recs[i - 1], r = recs[i]
    if (r.dist == null || r.t == null || p.dist == null) continue
    while (r.dist >= next) {
      const f = (next - p.dist) / Math.max(r.dist - p.dist, 1e-6)
      const crossT = p.t + f * (r.t - p.t)
      out.push(segStats(recs, sT, crossT, sD, next))
      sT = crossT
      sD = next
      next += segM
    }
  }
  const last = recs[recs.length - 1]
  if (last.dist != null && last.t != null && last.dist > (sD || 0)) {
    out.push(segStats(recs, sT, last.t, sD, last.dist))
  }
  return out
}

/** 按 FIT 记录的圈段切分（间歇跑通常每段一圈）。 */
function segsFromLaps(recs, laps) {
  const starts = laps.map(l => l.start).filter(v => typeof v === 'number').sort((a, b) => a - b)
  const out = []
  if (!starts.length || !recs.length) return out
  const endT = recs[recs.length - 1].t
  for (let i = 0; i < starts.length; i++) {
    const t0 = starts[i]
    const t1 = i + 1 < starts.length ? starts[i + 1] : endT
    if (t1 <= t0) continue
    const d0 = distAt(recs, t0)
    const d1 = distAt(recs, t1)
    const s = segStats(recs, t0, t1, d0, d1)
    if (s.dur > 0) out.push(s)
  }
  return out
}

function currentSegments() {
  const doc = window.__COROS_ACTIVITY__ || {}
  const recs = doc.records || []
  if (!recs.length) return []
  if (splitMode === 'auto') {
    const laps = (doc.laps || []).filter(l => typeof l.start === 'number')
    if (laps.length >= 2) return segsFromLaps(recs, laps)
    return segsFromRecords(recs, 1000)
  }
  if (splitMode === 'custom') return segsFromRecords(recs, Math.max(100, splitCustomKm * 1000))
  return segsFromRecords(recs, Number(splitMode) * 1000)
}

function renderSplits() {
  const el = $('splits')
  if (!el) return
  segs = currentSegments()
  if (selSeg >= segs.length) selSeg = -1
  const head = '<thead><tr><th>#</th><th>距离</th><th>用时</th><th>配速</th><th>平均心率</th><th>最大心率</th><th>步频</th><th>爬升</th></tr></thead>'
  if (!segs.length) {
    el.innerHTML = head + '<tbody><tr><td colspan="8">无分段数据</td></tr></tbody>'
    updateSegDetail()
    return
  }
  el.innerHTML = head + '<tbody>' +
    segs.map((s, i) => {
      const bg = i === selSeg ? ';background:var(--bg-panel)' : ''
      return `<tr class="seg-row" data-i="${i}" style="cursor:pointer${bg}">
        <td>${i + 1}</td><td>${fmtKm(s.dist)} km</td><td>${fmtDur(s.dur)}</td><td>${fmtPace(s.pace)}</td>
        <td>${s.hr ?? '—'}</td><td>${s.maxHr ?? '—'}</td><td>${s.cad ?? '—'}</td><td>${s.ascent} m</td></tr>`
    }).join('') + '</tbody>'
  el.querySelectorAll('.seg-row').forEach(row => {
    row.onclick = () => selectSegment(Number(row.dataset.i))
  })
  updateSegDetail()
}

function selectSegment(i) {
  selSeg = selSeg === i ? -1 : i
  const el = $('splits')
  if (el) {
    el.querySelectorAll('.seg-row').forEach(row => {
      row.style.background = Number(row.dataset.i) === selSeg ? 'var(--bg-panel)' : ''
    })
  }
  updateSegDetail()
  drawTrack()
  drawCharts()
}

function updateSegDetail() {
  const el = $('segDetail')
  if (!el) return
  if (selSeg < 0 || !segs[selSeg]) {
    el.textContent = '点击表格任意一行查看该段详情（会同步高亮轨迹）。'
    return
  }
  const s = segs[selSeg]
  el.innerHTML = `第 ${selSeg + 1} 段 · 距离 ${fmtKm(s.dist)} km · 用时 ${fmtDur(s.dur)} · 配速 ${fmtPace(s.pace)}/km · ` +
    `平均心率 ${s.hr ?? '—'} · 最大心率 ${s.maxHr ?? '—'} · 步频 ${s.cad ?? '—'} · 爬升 ${s.ascent} m`
}
