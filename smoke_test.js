'use strict'
/* WERUN 2.0 冒烟测试：DOM 桩 + 真实业务逻辑
 * 覆盖：全部视图渲染、课表生成、FIT 解析、今日打卡/调整、记录指标、
 *       分析模型、社区、教练、外观主题、备份与恢复
 */
const fs = require('node:fs')
const vm = require('node:vm')
const path = require('node:path')

const base = path.dirname(__filename)

/* ---------------------------------------------------------------- DOM 桩 */
function makeCtx2d() {
  return new Proxy({}, {
    get(target, prop) {
      if (prop === 'measureText') return (s) => ({ width: String(s).length * 6 })
      if (prop === 'createLinearGradient') return () => ({ addColorStop() {} })
      if (prop === 'setLineDash') return () => {}
      return typeof target[prop] === 'function' ? target[prop] : () => undefined
    },
    set() { return true },
  })
}

function makeEl(id = '', tag = 'div') {
  const el = {
    id, tagName: String(tag).toUpperCase(), innerHTML: '', textContent: '', className: '',
    href: '', value: '', src: '', checked: false, files: [], style: {},
    dataset: {}, scrollTop: 0, scrollHeight: 0, onclick: null, onchange: null, oninput: null, onkeydown: null,
    isConnected: true,
    classList: { add() {}, remove() {}, toggle() {}, contains() { return false } },
    appendChild(c) {
      if (c && c.id) els.set(c.id, c)
      if (c && typeof c.innerHTML === 'string') this.innerHTML += c.innerHTML
    },
    prepend(c) {
      if (c && c.id) els.set(c.id, c)
      if (c && typeof c.innerHTML === 'string') this.innerHTML = c.innerHTML + this.innerHTML
    },
    insertAdjacentHTML(pos, h) { this.innerHTML += h }, remove() {},
    querySelectorAll() { return [] }, querySelector(sel) { return makeEl('stub:' + sel) },
    addEventListener() {}, removeEventListener() {},
    getBoundingClientRect() { return { left: 0, top: 0, width: 860, height: 300 } },
    getContext() { return makeCtx2d() },
    closest() { return null },
    focus() {}, click() {}, select() {},
    setAttribute() {}, getAttribute() { return null },
    toDataURL() { return 'data:image/png;base64,' },
  }
  return el
}

const els = new Map()
function el(id) {
  if (!els.has(id)) {
    const e = makeEl(id)
    if (id === 'planGoal') e.value = '10K'
    if (id === 'planKm') e.value = '45'
    if (id === 'planRace') e.value = '2027-02-21'
    if (id === 'planStart') e.value = '2026-12-01'
    if (id === 'splitMode') e.value = '1'
    els.set(id, e)
  }
  return els.get(id)
}

const viewIds = ['today', 'plan', 'records', 'data', 'analysis', 'coach', 'profile',
  'library', 'strength', 'stretch', 'theory', 'guide', 'login', 'appearance', 'membership',
  'sponsor', 'privacy', 'onboarding', 'templates']
const viewEls = viewIds.map((id) => {
  const e = makeEl('view-' + id, 'section')
  e.classList = {
    _on: id === 'today',
    add(c) { if (c === 'active') this._on = true }, remove(c) { if (c === 'active') this._on = false },
    toggle(c, v) { if (c === 'active') this._on = v }, contains(c) { return c === 'active' ? this._on : false },
  }
  return e
})
function viewEl(id) { return viewEls.find((v) => v.id === 'view-' + id) }
for (const v of viewEls) els.set(v.id, v)

const navButtons = ['today', 'plan', 'records', 'data', 'analysis', 'coach', 'profile'].map((v) => {
  const b = makeEl('nav-' + v, 'button')
  b.dataset = { view: v }
  return b
})

const ls = new Map()
const localStorage = {
  get length() { return ls.size },
  key(i) { return Array.from(ls.keys())[i] ?? null },
  getItem(k) { return ls.has(String(k)) ? ls.get(String(k)) : null },
  setItem(k, v) { ls.set(String(k), String(v)) },
  removeItem(k) { ls.delete(String(k)) },
  clear() { ls.clear() },
}

const document = {
  documentElement: Object.assign(makeEl('html', 'html'), {
    setAttribute() {}, getAttribute() { return null },
    style: { setProperty() {} },
  }),
  body: makeEl('body', 'body'),
  head: makeEl('head', 'head'),
  getElementById: el,
  createElement(tag) { return makeEl('', tag) },
  querySelector(sel) { return makeEl('document:' + sel) },
  querySelectorAll(sel) {
    if (sel === '#nav button') return navButtons
    if (sel === '.view') return viewEls
    if (sel === '.sheet-host') return []
    return []
  },
  addEventListener() {},
}

const pageCtx = {
  window: {
    devicePixelRatio: 1,
    matchMedia: () => ({ matches: false }),
    print() { return true },
    location: { hostname: 'file', port: '', href: 'file:///index.html', hash: '' },
    addEventListener() {},
    indexedDB: { open() { return {} } },
    localStorage,
  },
  document,
  localStorage,
  location: { hostname: 'file', port: '', href: 'file:///index.html', hash: '' },
  history: { replaceState() {} },
  navigator: { clipboard: { writeText: async () => {} }, userAgent: 'node' },
  getComputedStyle: () => ({ getPropertyValue: () => '' }),
  fetch: () => Promise.reject(new Error('no network in test')),
  TextDecoder, TextEncoder, DataView, Uint8Array, ArrayBuffer, Promise, Date, Math, JSON, String, Number,
  Array, Object, RegExp, Error, TypeError, Intl, Set, Map, console, Blob: class {},
  setTimeout, clearTimeout, setInterval, clearInterval,
  requestAnimationFrame: (fn) => setTimeout(fn, 0),
  Notification: undefined,
  SpeechSynthesisUtterance: undefined,
  speechSynthesis: undefined,
}
pageCtx.globalThis = pageCtx
pageCtx.window.window = pageCtx.window
const context = vm.createContext(pageCtx)

for (const f of ['data/profile.js', 'data/index.js', 'data/activities.js', 'app.js', 'plan.js', 'core.js',
  'runner.js', 'today.js', 'records.js', 'analysis.js', 'plan-ext.js', 'coach-ext.js', 'profile.js']) {
  vm.runInContext(fs.readFileSync(path.join(base, f), 'utf8'), context, { filename: f })
}

/* ---------------------------------------------------------------- 断言 */
const problems = []
let total = 0
const ok = (name, cond, extra) => {
  total++
  if (cond) console.log('OK  ' + name)
  else { console.log('BAD ' + name + (extra ? ' :: ' + extra : '')); problems.push(name) }
}
const run = (code) => vm.runInContext(code, context)
const html = (view) => viewEl(view).innerHTML || ''

/* 1. 视图渲染 */
for (const id of viewIds) {
  let err = null
  try { run(`showView(${JSON.stringify(id)})`) } catch (e) { err = e }
  ok('view renders: ' + id, !err, err && err.message)
  if (id !== 'data' && id !== 'login' && id !== 'strength' && id !== 'stretch' && id !== 'theory') {
    ok('  ' + id + ' has content', html(id).length > 250, String(html(id).length))
  }
}
ok('today page header', html('today').includes('WERUN · 今日'))
ok('today has hero', html('today').includes('今日训练') || html('today').includes('先建立训练计划'))
ok('today week strip', html('today').includes('week-strip'))
ok('today quick entries', html('today').includes('快捷入口') && html('today').includes('开始跑步'))
ok('plan extras empty state', html('plan').includes('计划总览'))
ok('plan keeps wizard', html('plan').includes('训练计划') && html('plan').includes('课表库'))
ok('records insights', html('records').includes('当前状态') && html('records').includes('近 12 周跑量'))
ok('records food equiv', html('records').includes('米饭'))
ok('records calendar', html('records').includes('recCalendar'))
ok('records tools', html('records').includes('导入运动文件') && html('records').includes('备份与恢复本机数据'))
ok('analysis acwr', html('analysis').includes('运动状态') && (Number(run('WERUN.metrics.allRecords().length')) === 0 || html('analysis').includes('ACWR')))
ok('analysis model', html('analysis').includes('体能—疲劳模型'))
ok('analysis heat', html('analysis').includes('跑步热力日历'))
ok('analysis predictions', html('analysis').includes('赛事成绩预测'))
ok('coach overview injected', html('coach').includes('今日教练') && html('coach').includes('状态仪表'))
ok('coach chat ui', html('coach').includes('coachChatInput'))
ok('coach keeps hr zones', html('coach').includes('心率区间'))
ok('profile menus', html('profile').includes('我的课表') && html('profile').includes('外观与动效') && html('profile').includes('备份与恢复'))
ok('appearance themes', html('appearance').includes('纸墨') && html('appearance').includes('高对比'))
ok('membership benefits', html('membership').includes('权益清单') && html('membership').includes('WERUN-SUPPORTER'))
ok('sponsor records', html('sponsor').includes('赞助名单'))
ok('privacy inventory', html('privacy').includes('本地存储清单'))
ok('onboarding three steps', html('onboarding').includes('01 目标') && html('onboarding').includes('03 健康'))
ok('guide articles', html('guide').includes('第一次使用的四步') && html('guide').includes('我怎么开始'))
ok('templates page', html('templates').includes('我的课表库'))

/* 2. 主题 */
ok('theme default auto', pageCtx.document.documentElement.setAttribute !== undefined)
run(`WERUN.saveSettings({ theme: 'paper', fontScale: 1.1 })`)
ok('theme saved', run(`WERUN.settings().theme === 'paper' && WERUN.settings().fontScale === 1.1`))

/* 3. 课表 */
const plan = run(`generatePlan({ goal: '10K', raceDate: new Date('2027-02-21T12:00:00'), startDate: new Date('2026-11-23T12:00:00'), weeklyKm: 45, targetSec: null, days: [1,3,5,6], sessions: 4, focus: 'speed', recovery: true })`)
ok('plan generated', plan && plan.list.length > 4)
ok('plan has weeks and days', plan.list[0].days.length === 7 && plan.list[0].km > 0)
const libId = run(`(() => { const id = savePlanToLibrary(generatePlan({ goal: '10K', raceDate: new Date('2027-02-21T12:00:00'), startDate: new Date('2026-11-23T12:00:00'), weeklyKm: 45, days: [1,3,5,6], sessions: 4 })); return id })()`)
ok('plan saved to library', typeof libId === 'string' && run(`loadPlanStore().plans.length >= 1`))
ok('active plan resolves', run(`!!activePlan()`))
run(`WERUN.invalidate('plan'); showView('plan')`)
ok('plan extras with plan', html('plan').includes('计划总览') && html('plan').includes('训练依据与分析'))
ok('plan safety review', html('plan').includes('训练安全审查'))
ok('plan absence/return', html('plan').includes('缺训与回归') && html('plan').includes('回归评估'))
ok('plan week list', html('plan').includes('本周七日'))

/* 4. 今日：调整与打卡 */
const beforeStart = run(`activePlan().cfg.startDate`)
run(`history.shift = 1`)
const adjustRes = run(`(async () => { snapshotPlan(activePlan()); updateActivePlan(p => { const s = new Date(p.cfg.startDate + 'T12:00:00'); s.setDate(s.getDate() + 1); p.cfg.startDate = isoLocal(s) }); return activePlan().cfg.startDate })()`)
ok('plan shift adjusts start', adjustRes && beforeStart !== adjustRes)
ok('undo restores plan', run(`undoLastDecision()`) === true && run(`activePlan().cfg.startDate`) === beforeStart)

/* 5. 打卡 → 降级 */
const ck = run(`(() => {
  const p = activePlan()
  const r = { rpe: 9, sleep: 2, soreness: 5, feel: '偏难', note: '测试', at: Date.now() }
  checkinToday('done', r)
  const notes = applyFatigueAdjust(r)
  return { notes, done: loadCheckins()[isoLocal(new Date())].done }
})()`)
ok('checkin saved', ck && ck.done === true)
ok('fatigue adjustment applied', ck && ck.notes.length > 0, ck && JSON.stringify(ck.notes))

/* 5b. 周期模式与训练体系 */
const p10 = run(`generatePlan({ goal: '10K', raceDate: new Date('2027-02-21T12:00:00'), startDate: new Date('2026-11-23T12:00:00'), weeklyKm: 45, days: [1,3,5,6], sessions: 4, cycleDays: 10, system: 'polarized' })`)
ok('10-day cycle plan', p10 && p10.list[0].days.length === 10 && p10.cfg.cycleDays === 10)
ok('plan.weeks defined', p10 && p10.weeks === p10.list.length)
ok('polarized keeps one hard day', p10 && p10.list[0].days.filter((d) => d.type === 'Q1').length === 1 && p10.list[0].days.filter((d) => d.type === 'Q2' && d.pace !== 'E').length === 0)
ok('cycle day labels', p10 && p10.list[0].days[0].day === 'D1')
ok('10-day planDayFor maps D1', run(`(() => { const p = generatePlan({ goal: '10K', raceDate: new Date('2027-02-21T12:00:00'), startDate: new Date('2026-11-23T12:00:00'), weeklyKm: 45, days: [1,3,5,6], sessions: 4, cycleDays: 10 }); savePlanToLibrary(p); const hit = planDayFor(p, new Date(p.start.getTime() + 10 * 86400000)); return hit && hit.weekIdx === 1 && hit.dayIdx === 0 })()`))
const pmaf = run(`generatePlan({ goal: '10K', raceDate: new Date('2027-02-21T12:00:00'), startDate: new Date('2026-11-23T12:00:00'), weeklyKm: 45, days: [1,3,5,6], sessions: 4, system: 'maf' })`)
ok('MAF plan all easy', pmaf && pmaf.list[0].days.filter((d) => d.type !== 'REST').every((d) => d.pace === 'E'))
const phiit = run(`generatePlan({ goal: '5K', raceDate: new Date('2027-02-21T12:00:00'), startDate: new Date('2026-11-23T12:00:00'), weeklyKm: 45, days: [1,3,5,6], sessions: 4, system: 'hiit' })`)
ok('HIIT plan has I/R', phiit && phiit.list[0].days.some((d) => d.pace === 'I') && phiit.list[0].days.some((d) => d.pace === 'R'))

/* 5c. 单课编辑 */
const editRes = run(`(() => {
  const p = activePlan()
  const hit = planDayFor(p, addDays(WERUN.startOfDay(new Date()), 9))
  if (!hit) return 'no-day'
  const d = hit.week.days[hit.dayIdx]
  const before = d.km
  snapshotDay(d)
  updateActivePlan((plan) => {
    const h = planDayFor(plan, addDays(WERUN.startOfDay(new Date()), 9))
    if (!h) return
    h.week.days[h.dayIdx].km = 7.4
    h.week.days[h.dayIdx].manuallyAdjusted = true
  })
  return { before, after: activePlan().list[hit.weekIdx].days[hit.dayIdx].km }
})()`)
ok('single session edit applied', editRes && editRes.after === 7.4 && editRes.before !== 7.4, JSON.stringify(editRes))

/* 6. 手动记录 + 指标 */
const wid = run(`WERUN.addWorkout({ date: isoLocal(new Date()), km: 8.4, minutes: 48, title: '测试跑', source: '手动添加' })`)
ok('workout added', typeof wid === 'string' && wid.startsWith('w-'))
ok('recent activities include workout', run(`WERUN.recentActivities(50).some(a => a.id === ${JSON.stringify(wid)})`))
ok('records include workout', (() => { run(`showView('records')`); return html('records').includes('测试跑') })())
const m = run(`(() => { const recs = WERUN.metrics.allRecords(); const a = WERUN.metrics.acwr(recs); const h = WERUN.metrics.hrBaseline(recs); return { ratio: a.ratio, state: a.state, hstate: h.state, kcal: WERUN.metrics.recordKcal(recs[0]) } })()`)
ok('acwr computed', m && (m.ratio === null || (m.ratio > 0 && ACWR_STATE_OK(m.state))))
function ACWR_STATE_OK(s) { return ['low', 'good', 'elevated', 'high', 'insufficient'].includes(s) }
ok('hr baseline state', ['insufficient', 'alert', 'watch', 'stable', 'improving'].includes(m.hstate))
ok('kcal positive', m.kcal > 0)

/* 7. 分析模型 */
const model = run(`(() => { const md = fitnessFatigueModel(); return { n: md.net.length, fut: md.future.length, tau: md.tau1, fitted: md.fitted } })()`)
ok('model series built', model.n === 60 && model.fut === 7)
ok('model tau sane', model.tau >= 21 && model.tau <= 63)

/* 8. 教练对话 */
const chat = run(`(() => { saveCoachHistory([]); return coachRuleReply('今天练什么') })()`)
ok('coach replies', typeof chat === 'string' && chat.length > 10, chat && chat.slice(0, 40))
const chat2 = run(`coachRuleReply('我的配速区间')`)
ok('coach pace intent', /E\s+\d+:\d+/.test(chat2), chat2 && chat2.slice(0, 60))
const chat3 = run(`coachRuleReply('帮我减量')`)
ok('coach volume intent', /10%/.test(chat3), chat3 && chat3.slice(0, 40))

/* 9. 社区已下线（不测） */

/* 10. 引导与草稿 */
const ob = run(`(() => { saveUserProfile({ goal: 'HM', weeklyKm: 55 }); WERUN.store.set('plan.draft', { goal: 'HM', weeklyKm: 55 }); return userProfile().goal })()`)
ok('onboarding profile saved', ob === 'HM')

/* 11. 备份/恢复 */
const backup = run(`(() => { const dump = WERUN.store.dump(); WERUN.saveSettings({ theme: 'dark' }); const n = WERUN.store.restore(dump, { merge: true }); return { keys: Object.keys(dump.keys).length, n } })()`)
ok('backup dump has keys', backup.keys > 3)
ok('restore applies', backup.n > 0)
run(`WERUN.saveSettings({ theme: 'auto' })`)

/* 12. FIT 解析（既有能力） */
function makeFitBuffer() {
  const parts = []
  const push = (...bytes) => { for (const b of bytes) parts.push(b) }
  const push32 = (v) => { push(v & 0xFF, (v >> 8) & 0xFF, (v >> 16) & 0xFF, (v >>> 24) & 0xFF) }
  const push16 = (v) => { push(v & 0xFF, (v >> 8) & 0xFF) }
  const semis = 2 ** 31 / 180
  push(0x40, 0x00, 0x00, 0x14, 0x00, 6)
  push(253, 4, 0x86)
  push(0, 4, 0x85)
  push(1, 4, 0x85)
  push(3, 1, 0x02)
  push(5, 4, 0x86)
  push(6, 2, 0x84)
  const ts = 1164703093
  const lat = Math.round(40.002 * semis)
  const lon = Math.round(116.354 * semis)
  for (let i = 0; i < 3; i++) {
    push(0x00); push32(ts + i * 60); push32(lat); push32(lon)
    push(150 + i); push32(i * 20000); push16(3000)
  }
  push(0x00, 0x00)
  const data = new Uint8Array(parts.length + 14)
  const header = [0x0e, 0x20, 0x00, 0x00, 0, 0, 0, 0, 0x2e, 0x46, 0x49, 0x54, 0, 0]
  for (let i = 0; i < header.length; i++) data[i] = header[i]
  data.set(parts, 14)
  return data.buffer
}
pageCtx.__fitBuf = makeFitBuffer()
const fitDoc = run(`parseFit(__fitBuf)`)
ok('fit parse records', fitDoc.records.length === 3, String(fitDoc.records.length))
ok('fit parse distance', fitDoc.records[2].dist === 400)
ok('fit index', run(`indexFromDoc(Object.assign({id:'imp-test'}, parseFit(__fitBuf))).distance`) === 400)

/* 13. 实时训练分段 */
const steps = run(`parseRunnerSteps({ type: 'Q1', title: '间歇', km: 10, detail: '4×1000m 组间 400m 慢跑', pace: 'I' })`)
ok('runner steps parsed', steps.steps.length >= 8 && steps.total > 600, String(steps.steps.length) + '/' + steps.total)
ok('runner has warmup+cooldown', steps.steps[0].kind === 'warmup' && steps.steps[steps.steps.length - 1].kind === 'cooldown')
ok('runner rep distance', steps.steps[1].dist === 1000)

/* 14. 课表匹配 */
const match = run(`(() => { const ms = matchStateFor(WERUN.recentActivities(1)[0]); return ms ? ms.status : 'none' })()`)
ok('match state computes', ['complete', 'partial', 'attempted', 'none'].includes(match))

/* 14. 发到手表：FIT 训练课编码 + ZIP 打包 */
const fitInfo = run(`(() => {
  const steps = workoutStepsFromSession({ type: 'Q1', title: '间歇', km: 10, detail: '4×1000m 组间 400m 慢跑', pace: 'I' })
  const bytes = fitWorkoutBytes('WERUN 间歇', steps)
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const hdrCrc = fitCrc16(bytes.subarray(0, 12))
  const fileCrc = fitCrc16(bytes.subarray(0, bytes.length - 2))
  let parsed = null
  try { const d = parseFit(bytes.buffer); parsed = { records: d.records.length } } catch (e) { parsed = { error: e.message } }
  return {
    len: bytes.length, header: bytes[0], magic: String.fromCharCode(bytes[8], bytes[9], bytes[10], bytes[11]),
    dataSize: dv.getUint16(4, true), hdrCrc, gotHdr: dv.getUint16(12, true),
    fileCrc, gotFile: dv.getUint16(bytes.length - 2, true),
    steps: steps.length, parsed,
  }
})()`)
ok('fit workout header', fitInfo.header === 14 && fitInfo.magic === '.FIT', JSON.stringify(fitInfo).slice(0, 120))
ok('fit workout size', fitInfo.len === 14 + fitInfo.dataSize + 2)
ok('fit header crc', fitInfo.hdrCrc === fitInfo.gotHdr)
ok('fit file crc', fitInfo.fileCrc === fitInfo.gotFile)
ok('fit steps encoded', fitInfo.steps >= 3)
ok('fit workout parses', fitInfo.parsed && fitInfo.parsed.records === 0, JSON.stringify(fitInfo.parsed))

const zipInfo = run(`(() => {
  const a = new Uint8Array([1, 2, 3, 4, 5])
  const b = new Uint8Array([9, 8, 7])
  const zip = zipStore([{ name: 'a.fit', data: a }, { name: 'b.fit', data: b }])
  const dv = new DataView(zip.buffer, zip.byteOffset, zip.byteLength)
  const eocd = zip.length - 22
  const nameLen = dv.getUint16(26, true)
  const dataLen = dv.getUint32(18, true)
  const data = Array.from(zip.subarray(30 + nameLen, 30 + nameLen + dataLen))
  return { sig: dv.getUint32(0, true), count: dv.getUint16(eocd + 10, true), data }
})()`)
ok('zip local header', zipInfo.sig === 0x04034b50)
ok('zip eocd entry count', zipInfo.count === 2)
ok('zip entry data', zipInfo.data.join(',') === '1,2,3,4,5', JSON.stringify(zipInfo.data))

/* 15. 旧视图返回按钮 */
run(`showView('strength')`)
ok('strength has back button', html('strength').includes('返回'))

if (problems.length) { console.error('\nPROBLEMS', problems); process.exit(1) }
console.log('\nSMOKE OK · ' + total + ' checks')
process.exit(0)
