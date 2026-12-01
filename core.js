/* =========================================================================
 * WERUN · core
 * 共享基础设施：设置 / 主题 / 存储 / 弹层 / 路由注册 / 小组件 / 分享 / 通知
 * 依赖 app.js 中的全局工具（$ / esc / fmtPace / isoLocal 等），本文件在
 * app.js 与 plan.js 之后加载，只在函数体内使用这些工具。
 * ========================================================================= */
'use strict'

const WERUN = (window.WERUN = window.WERUN || {})
WERUN.version = '2.0.2'
WERUN.views = window.WERUN_VIEWS = window.WERUN_VIEWS || {}
WERUN.booted = false

/* ---------------------------------------------------------------- storage */
const STORE_PREFIX = 'werun.'
WERUN.store = {
  get(key, fallback) {
    try {
      const raw = localStorage.getItem(STORE_PREFIX + key)
      if (raw == null) return fallback
      return JSON.parse(raw)
    } catch (e) {
      return fallback
    }
  },
  set(key, value) {
    try {
      localStorage.setItem(STORE_PREFIX + key, JSON.stringify(value))
      return true
    } catch (e) {
      // 配额满：给出可见提示，不静默失败
      if (window.WERUN && WERUN.toast) WERUN.toast('本地存储空间不足，写入失败（可到「我的 → 数据与备份」清理）', { type: 'warn', ms: 5000 })
      return false
    }
  },
  del(key) {
    try { localStorage.removeItem(STORE_PREFIX + key) } catch (e) { /* ignore */ }
  },
  keys() {
    const out = []
    try {
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i)
        if (k && k.indexOf(STORE_PREFIX) === 0) out.push(k.slice(STORE_PREFIX.length))
      }
    } catch (e) { /* ignore */ }
    return out
  },
  /** 本地备份：导出全部 werun.* + runcoach.* 键 */
  dump() {
    const data = { app: 'WERUN', version: WERUN.version, exportedAt: new Date().toISOString(), keys: {} }
    try {
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i)
        if (!k) continue
        if (k.indexOf(STORE_PREFIX) === 0 || k.indexOf('runcoach.') === 0) data.keys[k] = localStorage.getItem(k)
      }
    } catch (e) { /* ignore */ }
    return data
  },
  restore(dump, { merge = true } = {}) {
    if (!dump || !dump.keys) throw new Error('备份文件格式不正确')
    let n = 0
    for (const [k, v] of Object.entries(dump.keys)) {
      if (k.indexOf(STORE_PREFIX) !== 0 && k.indexOf('runcoach.') !== 0) continue
      if (!merge && localStorage.getItem(k) != null) continue
      try { localStorage.setItem(k, v); n++ } catch (e) { /* ignore */ }
    }
    return n
  },
}

/* --------------------------------------------------------------- settings */
const DEFAULT_SETTINGS = {
  theme: 'auto',        // auto | light | dark | paper | contrast
  fontScale: 1,          // 0.9 / 1 / 1.1 / 1.2
  motion: true,          // 动效
  reminder: { on: false, time: '20:00' },
  coach: { endpoint: '', key: '', model: '' }, // 可选：自带兼容 OpenAI 的接口
  notifications: false,
  lastBackupAt: null,
  onboardingDone: false,
  welcomeSeen: false,
  consent: { accepted: false, at: null, version: 1 },
  privacy: { sharePublic: false, analytics: false },
  membership: { tier: 'free', since: null, code: null },
  sponsor: { code: null, joined: false, invited: 0 },
}

function mergeDeep(base, patch) {
  if (Array.isArray(base)) return Array.isArray(patch) ? patch : base
  if (base && typeof base === 'object' && patch && typeof patch === 'object') {
    const out = { ...base }
    for (const k of Object.keys(patch)) out[k] = k in base ? mergeDeep(base[k], patch[k]) : patch[k]
    return out
  }
  return patch === undefined ? base : patch
}

WERUN.settings = function settings() {
  return mergeDeep(DEFAULT_SETTINGS, WERUN.store.get('settings', {}) || {})
}

WERUN.saveSettings = function saveSettings(patch) {
  const next = mergeDeep(WERUN.settings(), patch || {})
  WERUN.store.set('settings', next)
  WERUN.applyTheme()
  return next
}

/* ------------------------------------------------------------------ theme */
WERUN.applyTheme = function applyTheme() {
  const s = WERUN.settings()
  const root = document.documentElement
  root.setAttribute('data-theme', s.theme || 'auto')
  root.setAttribute('data-motion', s.motion ? 'on' : 'off')
  root.style.setProperty('--font-scale', String(s.fontScale || 1))
  const meta = document.querySelector('meta[name="theme-color"]')
  const paper = s.theme === 'paper'
  if (meta) meta.setAttribute('content', paper ? '#f3ecdd' : s.theme === 'dark' ? '#0b0b0b' : '#ffffff')
}

WERUN.themeOptions = [
  { id: 'auto', name: '跟随系统', note: '系统深色时自动切换夜间配色', tone: 'auto' },
  { id: 'light', name: '纯白极简', note: '白底黑字，默认风格', tone: 'light' },
  { id: 'dark', name: '夜间', note: '深色底、降低亮度，夜跑查看不刺眼', tone: 'dark' },
  { id: 'paper', name: '纸墨', note: '暖色纸底 + 衬线标题，适合长时间阅读课表', tone: 'paper' },
  { id: 'contrast', name: '高对比', note: '纯黑白、加粗边框，户外强光下更清晰', tone: 'contrast' },
]

/* --------------------------------------------------------------- time/util */
WERUN.uid = (prefix = 'id') => prefix + '-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 7)
WERUN.clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v))
WERUN.todayKey = () => isoLocal(new Date())
WERUN.dayDiff = (a, b) => Math.round((startOfDay(a) - startOfDay(b)) / 86400000)
function startOfDay(d) {
  const x = new Date(d)
  return new Date(x.getFullYear(), x.getMonth(), x.getDate())
}
WERUN.startOfDay = startOfDay
WERUN.parseClock = (text) => {
  const parts = String(text || '').split(':').map(Number)
  if (parts.some((n) => !Number.isFinite(n))) return null
  while (parts.length < 3) parts.push(0)
  return parts[0] * 3600 + parts[1] * 60 + parts[2]
}
WERUN.clockText = (sec) => {
  if (sec == null) return '—'
  const s = Math.max(0, Math.round(sec))
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const ss = s % 60
  if (h) return `${h}:${String(m).padStart(2, '0')}:${String(ss).padStart(2, '0')}`
  return `${m}:${String(ss).padStart(2, '0')}`
}
WERUN.relDate = (d) => {
  const diff = WERUN.dayDiff(d, new Date())
  if (diff === 0) return '今天'
  if (diff === 1) return '昨天'
  if (diff === 2) return '前天'
  if (diff === -1) return '明天'
  if (diff > 2 && diff < 7) return `${diff} 天前`
  return isoLocal(new Date(d)).slice(5).replace('-', '/')
}
WERUN.greeting = () => {
  const h = new Date().getHours()
  if (h < 5) return '夜深了'
  if (h < 11) return '早上好'
  if (h < 14) return '中午好'
  if (h < 18) return '下午好'
  return '晚上好'
}
WERUN.duration = (sec) => fmtDur(Math.round(sec || 0))
WERUN.pace = (sec) => (sec ? fmtPace(Math.round(sec)) + '/km' : '—')

/* --------------------------------------------------------------- ui: icons */
WERUN.icon = function icon(name, size = 18) {
  const p = {
    today: 'M12 3v2M12 19v2M5 12H3M21 12h-2M6.3 6.3 4.9 4.9M19.1 19.1l-1.4-1.4M6.3 17.7l-1.4 1.4M19.1 4.9l-1.4 1.4M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8Z',
    plan: 'M4 5h16M4 12h16M4 19h10',
    records: 'M4 6h16M4 12h10M4 18h7M17 14l3 3 3-3',
    data: 'M4 19V9M10 19V5M16 19v-7M22 19H2',
    analysis: 'M3 17l5-6 4 3 5-8 4 5',
    coach: 'M12 3a7 7 0 0 0-7 7v5l-2 4h18l-2-4v-5a7 7 0 0 0-7-7ZM9 21h6',
    profile: 'M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2M12 3a4 4 0 1 0 0 8 4 4 0 0 0 0-8Z',
    library: 'M4 4h5v16H4zM10 4h5v16h-5zM16.5 4.5l4 1.5-4 14-4-1.5z',
    play: 'M8 5v14l11-7z',
    pause: 'M9 5v14M15 5v14',
    stop: 'M6 6h12v12H6z',
    check: 'M20 6 9 17l-5-5',
    x: 'M18 6 6 18M6 6l12 12',
    plus: 'M12 5v14M5 12h14',
    minus: 'M5 12h14',
    heart: 'M20.8 4.6a5.5 5.5 0 0 0-7.8 0L12 5.7l-1.1-1.1a5.5 5.5 0 0 0-7.8 7.8L12 21.2l8.8-8.8a5.5 5.5 0 0 0 0-7.8Z',
    comment: 'M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z',
    share: 'M4 12v8h16v-8M12 3v13M8 7l4-4 4 4',
    flag: 'M4 22V4h12l-2 4 2 4H4',
    calendar: 'M3 5h18v16H3zM8 3v4M16 3v4M3 11h18',
    clock: 'M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20ZM12 6v6l4 2',
    target: 'M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20ZM12 18a6 6 0 1 0 0-12 6 6 0 0 0 0 12ZM12 14a2 2 0 1 0 0-4 2 2 0 0 0 0 4Z',
    flame: 'M12 22c4 0 7-3 7-7 0-4-3-6-5-9 0 3-2 4-3 6-1-1-1-3-1-3-2 2-5 4-5 6 0 4 3 7 7 7Z',
    chart: 'M4 20V4M4 20h16M8 16v-5M12 16V8M16 16v-3',
    settings: 'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6ZM19 12a7 7 0 0 0-.1-1l2-1.5-2-3.4-2.4 1a7 7 0 0 0-1.7-1L14.5 3h-4l-.4 2.6a7 7 0 0 0-1.7 1l-2.4-1-2 3.4L6 10.5a7 7 0 0 0 0 2l-2 1.5 2 3.4 2.4-1a7 7 0 0 0 1.7 1l.4 2.6h4l.4-2.6a7 7 0 0 0 1.7-1l2.4 1 2-3.4-2-1.5c.06-.33.1-.66.1-1Z',
    moon: 'M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8Z',
    sun: 'M12 17a5 5 0 1 0 0-10 5 5 0 0 0 0 10ZM12 1v2M12 21v2M4.2 4.2l1.4 1.4M18.4 18.4l1.4 1.4M1 12h2M21 12h2M4.2 19.8l1.4-1.4M18.4 5.6l1.4-1.4',
    book: 'M4 19.5A2.5 2.5 0 0 1 6.5 17H20M4 19.5A2.5 2.5 0 0 1 6.5 22H20V2H6.5A2.5 2.5 0 0 0 4 4.5z',
    dumbbell: 'M6 7v10M18 7v10M3 10v4M21 10v4M6 12h12',
    stretch: 'M12 4a2 2 0 1 0 0 4 2 2 0 0 0 0-4ZM12 8v6M8 21l4-7 4 7M6 11l6-2 6 2',
    medal: 'M8 3h8l-2 5h-4zM12 22a6 6 0 1 0 0-12 6 6 0 0 0 0 12Z',
    crown: 'M3 18h18M4 6l4 6 4-8 4 8 4-6v10H4z',
    gift: 'M20 12v9H4v-9M2 7h20v5H2zM12 22V7M12 7a4 4 0 1 0-4-4c0 2 1.8 4 4 4ZM12 7a4 4 0 1 1 4-4c0 2-1.8 4-4 4Z',
    shield: 'M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10Z',
    trash: 'M3 6h18M8 6V4h8v2M19 6l-1 15H6L5 6M10 11v6M14 11v6',
    edit: 'M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z',
    download: 'M12 3v12M7 10l5 5 5-5M4 21h16',
    upload: 'M12 21V9M7 14l5-5 5 5M4 3h16',
    search: 'M11 19a8 8 0 1 0 0-16 8 8 0 0 0 0 16ZM21 21l-4.3-4.3',
    chevron: 'M9 18l6-6-6-6',
    back: 'M15 18l-6-6 6-6',
    refresh: 'M21 12a9 9 0 1 1-3-6.7M21 3v6h-6',
    map: 'M12 22s7-6.4 7-12a7 7 0 1 0-14 0c0 5.6 7 12 7 12ZM12 13a3 3 0 1 0 0-6 3 3 0 0 0 0 6Z',
    gps: 'M12 2v3M12 19v3M2 12h3M19 12h3M12 17a5 5 0 1 0 0-10 5 5 0 0 0 0 10Z',
    bell: 'M18 8a6 6 0 1 0-12 0c0 7-3 9-3 9h18s-3-2-3-9M13.7 21a2 2 0 0 1-3.4 0',
    lock: 'M5 11h14v10H5zM8 11V7a4 4 0 0 1 8 0v4',
    user: 'M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2M12 3a4 4 0 1 0 0 8 4 4 0 0 0 0-8Z',
    users: 'M17 20v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M9.5 6a3.5 3.5 0 1 0 0 7 3.5 3.5 0 0 0 0-7ZM22 20v-2a4 4 0 0 0-3-3.87M17 3.13A4 4 0 0 1 17 11',
    logout: 'M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9',
    info: 'M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20ZM12 16v-5M12 8h.01',
    alert: 'M12 2 1 21h22zM12 9v5M12 17h.01',
    sparkle: 'M12 3l2 6 6 2-6 2-2 6-2-6-6-2 6-2z',
    rain: 'M7 16a4 4 0 0 1 0-8 5 5 0 0 1 9.6-1A3.5 3.5 0 0 1 17 16M8 20l-1 2M12 20l-1 2M16 20l-1 2',
    trophy: 'M8 21h8M12 17v4M7 4h10v5a5 5 0 0 1-10 0zM7 5H4v2a3 3 0 0 0 3 3M17 5h3v2a3 3 0 0 1-3 3',
  }[name]
  if (!p) return ''
  return `<svg class="ic" viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${p}"/></svg>`
}

/* ------------------------------------------------------------- ui: feedback */
let toastHost = null
WERUN.toast = function toast(message, { type = 'info', ms = 2600, action = null } = {}) {
  if (!toastHost) {
    toastHost = document.createElement('div')
    toastHost.className = 'toast-host'
    document.body.appendChild(toastHost)
  }
  const el = document.createElement('div')
  el.className = 'toast ' + type
  el.innerHTML = `<span>${esc(message)}</span>${action ? `<button class="toast-act">${esc(action.label)}</button>` : ''}`
  if (action) el.querySelector('.toast-act').onclick = () => { action.fn && action.fn(); kill() }
  toastHost.appendChild(el)
  let timer = setTimeout(kill, ms)
  function kill() {
    clearTimeout(timer)
    el.classList.add('out')
    setTimeout(() => el.remove(), 220)
  }
  return kill
}

/** 底部弹层；返回 { close } */
WERUN.sheet = function sheet({ title = '', body = '', actions = '', size = 'md', onMount = null, onClose = null } = {}) {
  const wrap = document.createElement('div')
  wrap.className = 'sheet-host'
  wrap.innerHTML = `
    <div class="sheet-scrim"></div>
    <div class="sheet sheet-${size}" role="dialog" aria-modal="true">
      <div class="sheet-head">
        <div class="sheet-handle"></div>
        <div class="sheet-title-row"><h3>${esc(title)}</h3><button class="sheet-close" aria-label="关闭">${WERUN.icon('x', 18)}</button></div>
      </div>
      <div class="sheet-body">${body}</div>
      ${actions ? `<div class="sheet-actions">${actions}</div>` : ''}
    </div>`
  document.body.appendChild(wrap)
  document.body.classList.add('no-scroll')
  let closed = false
  const close = (result) => {
    if (closed) return
    closed = true
    document.removeEventListener('keydown', onKey)
    wrap.classList.add('closing')
    setTimeout(() => {
      wrap.remove()
      if (!document.querySelector('.sheet-host')) document.body.classList.remove('no-scroll')
      onClose && onClose(result)
    }, 180)
  }
  const onKey = (e) => { if (e.key === 'Escape') close() }
  document.addEventListener('keydown', onKey)
  wrap.querySelector('.sheet-scrim').onclick = () => close()
  wrap.querySelector('.sheet-close').onclick = () => close()
  if (onMount) onMount(wrap.querySelector('.sheet'), close)
  return { el: wrap.querySelector('.sheet'), close }
}

WERUN.confirm = function confirm({ title = '确认', body = '', ok = '确定', cancel = '取消', danger = false } = {}) {
  return new Promise((resolve) => {
    let done = false
    const api = WERUN.sheet({
      title,
      body: `<p class="small" style="margin:0">${body}</p>`,
      actions: `<button class="btn ghost" data-no>${esc(cancel)}</button><button class="btn ${danger ? 'danger' : ''}" data-yes>${esc(ok)}</button>`,
      onMount(sheetEl, close) {
        sheetEl.querySelector('[data-no]').onclick = () => { done = true; close(false); resolve(false) }
        sheetEl.querySelector('[data-yes]').onclick = () => { done = true; close(true); resolve(true) }
      },
      onClose(v) { if (!done) resolve(false) },
    })
    void api
  })
}

WERUN.prompt = function prompt({ title = '输入', label = '', value = '', placeholder = '', multiline = false, ok = '保存' } = {}) {
  return new Promise((resolve) => {
    let done = false
    const field = multiline
      ? `<textarea id="prInput" class="grow" rows="4" placeholder="${esc(placeholder)}">${esc(value)}</textarea>`
      : `<input id="prInput" value="${esc(value)}" placeholder="${esc(placeholder)}" />`
    WERUN.sheet({
      title,
      body: `<label class="field-label">${esc(label)}</label>${field}`,
      actions: `<button class="btn ghost" data-no>取消</button><button class="btn" data-yes>${esc(ok)}</button>`,
      onMount(sheetEl, close) {
        const input = sheetEl.querySelector('#prInput')
        setTimeout(() => input && input.focus(), 60)
        sheetEl.querySelector('[data-no]').onclick = () => { done = true; close(null); resolve(null) }
        sheetEl.querySelector('[data-yes]').onclick = () => { done = true; const v = input.value.trim(); close(v); resolve(v) }
        if (!multiline) input.onkeydown = (e) => { if (e.key === 'Enter') { done = true; close(input.value.trim()); resolve(input.value.trim()) } }
      },
      onClose(v) { if (!done) resolve(null) },
    })
  })
}

WERUN.copy = async function copy(text) {
  try {
    await navigator.clipboard.writeText(text)
    WERUN.toast('已复制到剪贴板')
    return true
  } catch (e) {
    const ta = document.createElement('textarea')
    ta.value = text
    document.body.appendChild(ta)
    ta.select()
    let ok = false
    try { ok = document.execCommand('copy') } catch (err) { ok = false }
    ta.remove()
    WERUN.toast(ok ? '已复制到剪贴板' : '复制失败，请手动选择文本')
    return ok
  }
}

WERUN.share = async function share({ title = 'WERUN 训练台', text = '', url = location.href } = {}) {
  if (navigator.share) {
    try {
      await navigator.share({ title, text, url })
      return true
    } catch (e) {
      if (e && e.name === 'AbortError') return false
    }
  }
  return WERUN.copy(`${text}\n${url}`)
}

/* ------------------------------------------------------------- ui: snippets */
WERUN.pageHead = function pageHead({ eyebrow = '', title = '', desc = '', back = null, actions = '' } = {}) {
  return `<div class="page-head">
    ${back ? `<button class="page-back" data-back="${esc(back)}">${WERUN.icon('back', 16)}<span>返回</span></button>` : ''}
    ${eyebrow ? `<p class="eyebrow">${esc(eyebrow)}</p>` : ''}
    <div class="page-head-row"><h1>${esc(title)}</h1>${actions}</div>
    ${desc ? `<p class="muted small page-desc">${desc}</p>` : ''}
  </div>`
}

WERUN.empty = function empty({ icon = 'info', title = '', desc = '', action = '' } = {}) {
  return `<div class="empty">
    <div class="empty-icon">${WERUN.icon(icon, 26)}</div>
    <h3>${esc(title)}</h3>
    ${desc ? `<p class="small muted">${desc}</p>` : ''}
    ${action || ''}
  </div>`
}

WERUN.stat = function stat({ label, value, unit = '', note = '', tone = '' }) {
  return `<div class="card stat ${tone}"><div class="k">${esc(label)}</div><div class="v">${value}${unit ? `<small>${esc(unit)}</small>` : ''}</div>${note ? `<div class="note">${note}</div>` : ''}</div>`
}

WERUN.segmented = function segmented(id, options, active, { small = false } = {}) {
  return `<div class="seg ${small ? 'seg-sm' : ''}" id="${esc(id)}">${options.map((o) => {
    const value = typeof o === 'string' ? o : o.value
    const label = typeof o === 'string' ? o : o.label
    return `<button data-seg="${esc(value)}" class="${String(value) === String(active) ? 'on' : ''}">${esc(label)}</button>`
  }).join('')}</div>`
}

WERUN.bindSegmented = function bindSegmented(root, id, onPick) {
  const el = root.querySelector('#' + id) || document.getElementById(id)
  if (!el) return
  el.querySelectorAll('[data-seg]').forEach((b) => {
    b.onclick = () => {
      el.querySelectorAll('[data-seg]').forEach((x) => x.classList.toggle('on', x === b))
      onPick(b.dataset.seg)
    }
  })
}

WERUN.progress = function progress(value, { label = '', max = 100, tone = '' } = {}) {
  const pct = max ? WERUN.clamp((value / max) * 100, 0, 100) : 0
  return `<div class="prog ${tone}"><div class="prog-label"><span>${esc(label)}</span><b>${Math.round(pct)}%</b></div><div class="prog-track"><div class="prog-fill" style="width:${pct.toFixed(1)}%"></div></div></div>`
}

WERUN.ring = function ring(value, { size = 56, label = '' } = {}) {
  const pct = WERUN.clamp(value, 0, 100)
  const r = (size - 6) / 2
  const c = 2 * Math.PI * r
  return `<div class="ring" style="width:${size}px;height:${size}px">
    <svg viewBox="0 0 ${size} ${size}" width="${size}" height="${size}">
      <circle cx="${size / 2}" cy="${size / 2}" r="${r}" fill="none" stroke="var(--line)" stroke-width="4"/>
      <circle cx="${size / 2}" cy="${size / 2}" r="${r}" fill="none" stroke="currentColor" stroke-width="4"
        stroke-dasharray="${c}" stroke-dashoffset="${c * (1 - pct / 100)}" stroke-linecap="round"
        transform="rotate(-90 ${size / 2} ${size / 2})"/>
    </svg><span class="ring-label">${label}</span></div>`
}

/* ---------------------------------------------------------------- routing */
WERUN.go = function go(id) {
  if (typeof showView === 'function') showView(id)
  const main = document.querySelector('main')
  if (main) main.scrollTop = 0
  WERUN.syncTabbar(id)
}

/** 同步底部导航高亮（移动端） */
WERUN.syncTabbar = function syncTabbar(id) {
  document.querySelectorAll('#tabbar button[data-view]').forEach((b) => {
    b.classList.toggle('on', b.dataset.view === id)
  })
}

WERUN.invalidate = function invalidate(...ids) {
  if (typeof rendered === 'undefined' || !rendered) return
  for (const id of ids.flat()) rendered[id] = false
}
window.WERUN_INVALIDATE = WERUN.invalidate

WERUN.routeFromHash = function routeFromHash() {
  const h = (location.hash || '').replace(/^#\/?/, '')
  if (!h) return null
  const id = h.split('?')[0].split('/')[0]
  if (!id) return null
  return document.getElementById('view-' + id) ? id : null
}

WERUN.setHash = function setHash(id) {
  const want = '#/' + id
  if (location.hash !== want) {
    try { history.replaceState(null, '', want) } catch (e) { location.hash = want }
  }
}

/* --------------------------------------------------------------- weather */
WERUN.weather = {
  cacheKey: 'weather.cache',
  async byCoords(lat, lon) {
    const url = `https://api.open-meteo.com/v1/forecast?latitude=${lat.toFixed(3)}&longitude=${lon.toFixed(3)}&current=temperature_2m,relative_humidity_2m,apparent_temperature,precipitation,weather_code,wind_speed_10m&daily=temperature_2m_max,temperature_2m_min,precipitation_probability_max&timezone=auto&forecast_days=3`
    const res = await fetch(url)
    if (!res.ok) throw new Error('天气服务 ' + res.status)
    return res.json()
  },
  describe(code) {
    const map = {
      0: '晴', 1: '晴间多云', 2: '多云', 3: '阴', 45: '雾', 48: '冻雾',
      51: '小毛毛雨', 53: '毛毛雨', 55: '浓毛毛雨', 61: '小雨', 63: '中雨', 65: '大雨',
      66: '冻雨', 67: '强冻雨', 71: '小雪', 73: '中雪', 75: '大雪', 77: '雪粒',
      80: '阵雨', 81: '强阵雨', 82: '暴雨', 85: '阵雪', 86: '强阵雪',
      95: '雷阵雨', 96: '雷阵雨伴冰雹', 99: '强雷暴',
    }
    return map[code] || '未知'
  },
  icon(code) {
    if (code == null) return 'info'
    if (code >= 95) return 'alert'
    if (code >= 71 && code <= 86) return 'book'
    if (code >= 51) return 'rain'
    if (code <= 1) return 'sun'
    return 'info'
  },
  /** 依据天气给出「适跑度」建议（-1 不宜 / 0 一般 / 1 适宜） */
  advice(cur) {
    if (!cur) return { level: 0, text: '暂无天气数据' }
    const t = cur.temperature_2m
    const rh = cur.relative_humidity_2m
    const pop = cur.precipitation_probability_max
    const wind = cur.wind_speed_10m
    const parts = []
    let score = 1
    if (cur.precipitation > 0.5 || (pop != null && pop >= 60)) { score = 0; parts.push('有降水，路跑注意湿滑，建议改跑步机或推迟') }
    if (t != null && t >= 30) { score = Math.min(score, 0); parts.push('气温偏高，降配速 5–10 秒/km、及时补水') }
    if (t != null && t <= 0) { score = Math.min(score, 0); parts.push('低温，延长热身并注意防风') }
    if (rh != null && rh >= 85) parts.push('湿度大，散热变差，强度课可适当降级')
    if (wind != null && wind >= 25) { score = Math.min(score, 0); parts.push('风大，往返跑或改跑操场更稳') }
    if (!parts.length) parts.push('天气条件适合训练')
    return { level: score, text: parts.join('；') }
  },
  async forToday() {
    const cached = WERUN.store.get(this.cacheKey, null)
    if (cached && cached.at && Date.now() - cached.at < 1000 * 60 * 30) return cached.data
    const c = typeof latestActivityCoords === 'function' ? latestActivityCoords() : null
    if (!c) return null
    const data = await this.byCoords(c.lat, c.lon)
    WERUN.store.set(this.cacheKey, { at: Date.now(), data })
    return data
  },
}

/* ----------------------------------------------------------- notifications */
WERUN.reminder = {
  timer: null,
  async enable(time = '20:00') {
    if (!('Notification' in window)) { WERUN.toast('当前浏览器不支持系统通知', { type: 'warn' }); return false }
    const perm = await Notification.requestPermission()
    if (perm !== 'granted') { WERUN.toast('未获得通知权限，可在浏览器站点设置中开启', { type: 'warn' }); return false }
    WERUN.saveSettings({ reminder: { on: true, time } })
    this.schedule()
    return true
  },
  disable() {
    WERUN.saveSettings({ reminder: { on: false, time: WERUN.settings().reminder.time } })
    clearTimeout(this.timer)
  },
  schedule() {
    clearTimeout(this.timer)
    const s = WERUN.settings().reminder
    if (!s.on) return
    const now = new Date()
    const [h, m] = String(s.time || '20:00').split(':').map(Number)
    const at = new Date(now.getFullYear(), now.getMonth(), now.getDate(), h || 20, m || 0, 0)
    if (at <= now) at.setDate(at.getDate() + 1)
    this.timer = setTimeout(() => {
      this.fire()
      this.schedule()
    }, Math.min(at - now, 2147483000))
  },
  fire() {
    if (!('Notification' in window) || Notification.permission !== 'granted') return
    let body = '该训练了，打开 WERUN 查看今天这一课。'
    try {
      if (typeof activePlan === 'function') {
        const p = activePlan()
        if (p) {
          const hit = planDayFor(p, new Date())
          if (hit) {
            const d = hit.week.days[hit.dayIdx]
            body = d.type === 'REST' ? '今天是恢复日，散步与拉伸即可。' : `今天：${d.title}${d.km ? ' · ' + d.km + ' km' : ''}`
          }
        }
      }
    } catch (e) { /* ignore */ }
    try {
      new Notification('WERUN 训练提醒', { body, icon: 'data:image/svg+xml,' + encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" fill="#0b0b0b"/><text x="32" y="42" font-size="26" font-family="sans-serif" font-weight="800" fill="#fff" text-anchor="middle">W</text></svg>`) })
    } catch (e) { /* ignore */ }
    WERUN.toast('训练提醒：' + body, { ms: 6000 })
  },
}

/* -------------------------------------------------------------- image util */
WERUN.compressImage = async function compressImage(file, { maxEdge = 1280, quality = 0.82 } = {}) {
  const bitmap = await createImageBitmap(file)
  const scale = Math.min(1, maxEdge / Math.max(bitmap.width, bitmap.height))
  const w = Math.round(bitmap.width * scale)
  const h = Math.round(bitmap.height * scale)
  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  canvas.getContext('2d').drawImage(bitmap, 0, 0, w, h)
  const dataUrl = canvas.toDataURL('image/jpeg', quality)
  return { dataUrl, width: w, height: h }
}

/* ---------------------------------------------------------------- boot */
WERUN.boot = function boot() {
  if (WERUN.booted) return
  WERUN.booted = true
  WERUN.applyTheme()
  // 顶部导航 + 底部导航（移动端）
  document.querySelectorAll('#nav button[data-view], #tabbar button[data-view]').forEach((b) => {
    b.onclick = () => WERUN.go(b.dataset.view)
  })
  WERUN.syncTabbar((location.hash || '').replace(/^#\/?/, '').split('?')[0] || 'today')
  const more = document.getElementById('navMore')
  if (more) {
    more.onclick = () => {
      const items = [
        ['today', '今日', '每天只需要看这一节'],
        ['plan', '计划', '周期课表、课表库与训练依据'],
        ['records', '记录', '训练日志、趋势与复盘'],
        ['data', '数据', '逐次 FIT 深度分析'],
        ['analysis', '分析', '负荷、体能—疲劳与预测'],
        ['coach', '教练', '提问或直接改课表'],
        ['library', '训练库', '力量、拉伸、理论与指南'],
        ['templates', '我的课表', '保存的课表结构'],
        ['appearance', '外观与动效', '主题、字号与提醒'],
        ['membership', '会员与额度', '本地版全部功能免费'],
        ['sponsor', '赞助与邀请', '赞助名单与邀请码'],
        ['guide', '使用指南', '第一次使用与常见问题'],
        ['privacy', '隐私与数据', '本地存储与导出'],
        ['onboarding', '重新引导', '目标、近期训练与健康'],
        ['profile', '我的', '资料、备份与设置'],
        ['login', '数据源与登录', '高驰、佳明、华为与 FIT'],
      ]
      WERUN.sheet({
        title: '全部页面',
        body: `<div class="menu-list">${items.map(([id, t, s]) => `<button class="menu-row" data-menu="${id}"><span class="mr-t" style="min-width:88px">${t}</span><span class="mr-s" style="flex:1">${s}</span><span class="mr-v">${WERUN.icon('chevron', 14)}</span></button>`).join('')}</div>`,
        onMount(sheetEl, close) {
          sheetEl.querySelectorAll('[data-menu]').forEach((b) => {
            b.onclick = () => { close(); WERUN.go(b.dataset.menu) }
          })
        },
      })
    }
  }
  // 返回按钮 / 站内跳转（事件委托）
  document.addEventListener('click', (e) => {
    const back = e.target.closest && e.target.closest('[data-back]')
    if (back) {
      e.preventDefault()
      WERUN.go(back.dataset.back || 'profile')
      return
    }
    const nav = e.target.closest && e.target.closest('[data-nav]')
    if (nav) {
      const id = nav.dataset.nav
      if (id && document.getElementById('view-' + id)) {
        e.preventDefault()
        WERUN.go(id)
      }
    }
  })
  // 哈希路由
  window.addEventListener('hashchange', () => {
    const id = WERUN.routeFromHash()
    if (id && id !== currentView) WERUN.go(id)
  })
  WERUN.reminder.schedule()
  WERUN.floatCoach()
  const start = WERUN.routeFromHash() || 'today'
  WERUN.go(start)
  WERUN.gates()
}

/* ------------------------------------------------------- 悬浮教练按钮 */
WERUN.floatCoach = function floatCoach() {
  if (document.querySelector('.coach-fab')) return
  const s = WERUN.store.get('coachFloat', { right: 18, bottom: 86 })
  const btn = document.createElement('button')
  btn.className = 'coach-fab'
  btn.type = 'button'
  btn.setAttribute('aria-label', '打开爱跑教练')
  btn.innerHTML = `${WERUN.icon('coach', 20)}<span>教练</span>`
  btn.style.right = WERUN.clamp(Number(s.right) || 18, 8, 200) + 'px'
  btn.style.bottom = WERUN.clamp(Number(s.bottom) || 86, 8, 400) + 'px'
  document.body.appendChild(btn)
  let drag = null
  let lastMoved = false
  btn.addEventListener('pointerdown', (e) => {
    drag = { x: e.clientX, y: e.clientY, moved: false, startRight: parseFloat(btn.style.right) || 18, startBottom: parseFloat(btn.style.bottom) || 86 }
    btn.setPointerCapture(e.pointerId)
  })
  btn.addEventListener('pointermove', (e) => {
    if (!drag) return
    const dx = e.clientX - drag.x
    const dy = e.clientY - drag.y
    if (Math.abs(dx) + Math.abs(dy) > 6) drag.moved = true
    if (!drag.moved) return
    const right = WERUN.clamp(drag.startRight - dx, 8, window.innerWidth - 72)
    const bottom = WERUN.clamp(drag.startBottom - dy, 8, window.innerHeight - 80)
    btn.style.right = right + 'px'
    btn.style.bottom = bottom + 'px'
  })
  btn.addEventListener('pointerup', (e) => {
    if (!drag) return
    const moved = drag.moved
    drag = null
    lastMoved = moved
    if (moved) {
      WERUN.store.set('coachFloat', { right: parseFloat(btn.style.right) || 18, bottom: parseFloat(btn.style.bottom) || 86 })
      return
    }
    e.stopPropagation()
    WERUN.go('coach')
  })
  // 键盘/程序化点击（不经过 pointer 事件）也能打开教练
  btn.addEventListener('click', () => {
    if (lastMoved) { lastMoved = false; return }
    WERUN.go('coach')
  })
}

/* ------------------------------------------------------------ 首屏门禁 */
WERUN.gates = function gates() {
  const s = WERUN.settings()
  if (!s.consent.accepted) {
    WERUN.sheet({
      title: '隐私与数据说明',
      body: `<div class="privacy-content">
        <p class="small" style="margin:0 0 8px"><b>WERUN 是本地优先应用：训练、计划与社区数据都保存在这台设备，不上传服务器。</b></p>
        <ul class="small" style="padding-left:18px;margin:0 0 10px">
          <li>FIT 解析、课表生成、图表绘制全部在浏览器内完成。</li>
          <li>外部请求只有你主动触发的天气（仅坐标）、地址搜索（仅城市名）与可选 AI 接口（仅文字与训练摘要，不含经纬度）。</li>
          <li>通知只在浏览器允许时发送本地提醒。</li>
          <li>你可以随时在「我的 → 隐私与数据」导出或清空全部数据。</li>
        </ul>
        <p class="muted-note">继续使用即表示你已阅读并同意上述说明；训练建议不构成医疗指导。</p>
      </div>`,
      actions: '<button class="btn ghost" data-later>稍后</button><button class="btn" data-agree>同意并继续</button>',
      onMount(el, close) {
        el.querySelector('[data-later]').onclick = () => close('later')
        el.querySelector('[data-agree]').onclick = () => {
          WERUN.saveSettings({ consent: { accepted: true, at: Date.now(), version: 1 } })
          close('ok')
          WERUN.gates()
        }
      },
    })
    return
  }
  if (!s.onboardingDone && !s.welcomeSeen) {
    WERUN.saveSettings({ welcomeSeen: true })
    WERUN.sheet({
      title: '欢迎使用 WERUN',
      body: `<p class="small" style="margin:0 0 8px">三步完成目标、近期训练与健康确认，之后每天只需要看今天这一节。</p>
        <ul class="small" style="padding-left:18px;margin:0 0 10px">
          <li>根据近期成绩安排配速，不靠感觉</li>
          <li>按可跑日期生成课表，可随时调整</li>
          <li>训练、计划、社区全部只存本机</li>
        </ul>`,
      actions: '<button class="btn ghost" data-skip>先自己看看</button><button class="btn" data-start>开始引导（约 1 分钟）</button>',
      onMount(el, close) {
        el.querySelector('[data-skip]').onclick = () => { close(); WERUN.toast('随时可以在「我的」里重新引导') }
        el.querySelector('[data-start]').onclick = () => { close(); WERUN.go('onboarding') }
      },
    })
  }
}
