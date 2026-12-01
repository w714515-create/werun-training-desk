/* =========================================================================
 * WERUN · 今日
 * 每日执行中枢：今天练什么 → 怎么跑 → 跑完反馈 → 进度如何
 * 对应竞品 pages/index/index（今日）
 * ========================================================================= */
'use strict'

const TODAY_DOW = ['周一', '周二', '周三', '周四', '周五', '周六', '周日']
const dayLabelOf = (idx, plan) => (Number(plan && plan.cfg && plan.cfg.cycleDays) || 7) === 7 ? TODAY_DOW[idx] : `D${idx + 1}`
const DAILY_KEY = 'daily.status'
const DECISION_KEY = 'decisions'
const DECISION_UNDO_KEY = 'decisions.undo'

const SESSION_TYPE_LABEL = {
  Q1: '质量课', Q2: '质量课', L: '长距离', E: '轻松跑', REST: '恢复日',
}

/** 当前计划在某天的课程；无计划返回 null */
WERUN.sessionFor = function sessionFor(date = new Date()) {
  const plan = typeof activePlan === 'function' ? activePlan() : null
  if (!plan) return null
  const hit = typeof planDayFor === 'function' ? planDayFor(plan, date) : null
  if (!hit) return null
  return { plan, week: hit.week, weekIdx: hit.weekIdx, dayIdx: hit.dayIdx, day: hit.week.days[hit.dayIdx], key: isoLocal(date) }
}

WERUN.sessionDuration = function sessionDuration(day) {
  if (!day || day.type === 'REST') return 0
  const km = Number(day.km) || 0
  const pace = day.pace === 'E' ? PACE.E[1] : (PACE[day.pace] || PACE.E[1])
  const run = km * pace
  const warm = day.type === 'Q1' || day.type === 'Q2' ? 14 * 60 : 0
  return Math.round(run + warm)
}

WERUN.phaseName = function phaseName(p) {
  return ({ base: '基础期', build: '强化期', peak: '比赛专项期', taper: '减量期' })[p] || p || '阶段未标注'
}

function dailyStatus() {
  const all = WERUN.store.get(DAILY_KEY, {}) || {}
  return all
}
function saveDailyStatus(dateKey, data) {
  const all = dailyStatus()
  all[dateKey] = data
  WERUN.store.set(DAILY_KEY, all)
  return all
}

/** 打卡趋势：最近 2 条与更早记录比较，≥2 项连续变差 → caution */
function checkinTrend() {
  const all = dailyStatus()
  const keys = Object.keys(all).sort()
  if (keys.length < 5) return { state: 'unknown', text: `连续记录满 5 天后才能看出趋势（已记 ${keys.length} 天）` }
  const recent = keys.slice(-2).map((k) => all[k])
  const baseline = keys.slice(0, -2).map((k) => all[k])
  const dims = [
    ['sleep', '睡眠', 1], ['fatigue', '疲劳', -1], ['soreness', '酸痛', -1],
    ['stress', '压力', -1], ['motivation', '意愿', 1],
  ]
  const median = (arr) => {
    const s = arr.slice().sort((a, b) => a - b)
    return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2
  }
  const bad = []
  for (const [key, label, dir] of dims) {
    const base = median(baseline.map((r) => Number(r[key])).filter((n) => Number.isFinite(n)))
    if (!Number.isFinite(base)) continue
    const worse = recent.every((r) => {
      const v = Number(r[key])
      return Number.isFinite(v) && (v - base) * dir <= -1
    })
    if (worse) bad.push(label)
  }
  if (bad.length >= 1) {
    return { state: 'caution', text: `${bad.join('、')}连续 2 天比你平时差` }
  }
  return { state: 'steady', text: '最近状态与平时相当' }
}

/** 连续训练天数（按活动日期，含手动记录） */
function trainingStreak() {
  const list = WERUN.metrics && WERUN.metrics.allRecords ? WERUN.metrics.allRecords() : ALL
  const days = new Set((list || []).map((a) => isoLocal(new Date((a.start || 0) * 1000))))
  let n = 0
  const d = new Date()
  // 今天没跑不算断
  if (!days.has(isoLocal(d))) d.setDate(d.getDate() - 1)
  while (days.has(isoLocal(d))) {
    n++
    d.setDate(d.getDate() - 1)
    if (n > 400) break
  }
  return n
}

/** 今天是否已打卡 */
function checkinFor(dateKey) {
  const c = typeof loadCheckins === 'function' ? loadCheckins() : {}
  return c[dateKey] || null
}

/* ------------------------------------------------------------------ 调整今天 */
function decisionLog() {
  return WERUN.store.get(DECISION_KEY, []) || []
}
function pushDecision(entry) {
  const log = decisionLog()
  log.unshift(entry)
  WERUN.store.set(DECISION_KEY, log.slice(0, 60))
}
function snapshotPlan(plan) {
  WERUN.store.set(DECISION_UNDO_KEY, { at: Date.now(), planId: plan.id, plan: JSON.parse(JSON.stringify(plan)) })
}
function undoLastDecision() {
  const snap = WERUN.store.get(DECISION_UNDO_KEY, null)
  if (!snap || !snap.plan) return false
  const store = loadPlanStore()
  const idx = (store.plans || []).findIndex((p) => p.id === snap.planId)
  if (idx < 0) return false
  store.plans[idx] = snap.plan
  savePlanStore(store)
  WERUN.store.del(DECISION_UNDO_KEY)
  return true
}

const ADJUST_REASONS = ['下雨', '太累', '没时间', '身体不适', '其他']

function openAdjustSheet() {
  const hit = WERUN.sessionFor()
  if (!hit) { WERUN.toast('今天没有可调整的计划课程', { type: 'warn' }); return }
  const day = hit.day
  const undo = WERUN.store.get(DECISION_UNDO_KEY, null)
  const threeTimes = decisionLog().filter((d) => Date.now() - d.at < 14 * 86400000 && d.kind === 'downgrade').length >= 2
  const body = `
    <p class="small muted" style="margin:0 0 10px">当前课程：${esc(day.title)}${day.km ? ' · ' + day.km + ' km' : ''}（${esc(SESSION_TYPE_LABEL[day.type] || '训练课')}）</p>
    <label class="field-label">原因（可选）</label>
    <div class="scale-row" id="adjReason">${ADJUST_REASONS.map((r) => `<button type="button" data-reason="${esc(r)}">${esc(r)}</button>`).join('')}</div>
    <label class="field-label">怎么调整</label>
    <div class="menu-list" style="margin-top:2px">
      <button class="menu-row" data-adj="downgrade"><span class="mr-ic">${WERUN.icon('flame', 18)}</span><span><span class="mr-t">强度课换成轻松跑</span><br><span class="mr-s">保留训练习惯，同时降低今天的负荷</span></span></button>
      <button class="menu-row" data-adj="rest"><span class="mr-ic">${WERUN.icon('moon', 18)}</span><span><span class="mr-t">跳过这课，改为休息日</span><br><span class="mr-s">不补这节，下一次直接练后续课程</span></span></button>
      <button class="menu-row" data-adj="shift"><span class="mr-ic">${WERUN.icon('calendar', 18)}</span><span><span class="mr-t">今天不练，整体顺延一天</span><br><span class="mr-s">今天休息，当前及后续课程顺延一天</span></span></button>
      ${undo ? `<button class="menu-row" data-adj="undo"><span class="mr-ic">${WERUN.icon('refresh', 18)}</span><span><span class="mr-t">撤销上次课表调整</span><br><span class="mr-s">恢复最近一次被修改的课程</span></span></button>` : ''}
    </div>
    ${threeTimes ? `<p class="muted-note" style="margin-top:12px">两周内已多次调整强度课，计划可能偏重：可以让教练「帮我减量」或重新生成。</p>` : ''}
  `
  WERUN.sheet({
    title: '调整今天',
    body,
    actions: `<button class="btn ghost" data-cancel>取消</button>`,
    onMount(el, close) {
      let reason = ''
      el.querySelectorAll('[data-reason]').forEach((b) => {
        b.onclick = () => {
          reason = b.dataset.reason
          el.querySelectorAll('[data-reason]').forEach((x) => x.classList.toggle('on', x === b))
        }
      })
      el.querySelector('[data-cancel]').onclick = () => close()
      el.querySelectorAll('[data-adj]').forEach((b) => {
        b.onclick = async () => {
          const kind = b.dataset.adj
          close()
          await applyAdjust(kind, reason)
        }
      })
    },
  })
}

async function applyAdjust(kind, reason) {
  const hit = WERUN.sessionFor()
  if (!hit) { WERUN.toast('今天没有可调整的计划课程', { type: 'warn' }); return }
  const plan = hit.plan
  if (kind === 'undo') {
    const ok = undoLastDecision()
    toastRefresh(ok ? '已撤销上次课表调整' : '没有可撤销的课表调整')
    return
  }
  const label = {
    downgrade: '今天已切换为恢复执行版本',
    rest: '今天改为休息日，下一次直接练后续课程',
    shift: '已顺延一天，今天休息',
  }[kind]
  const ok = await WERUN.confirm({
    title: '确认调整课表？',
    body: kind === 'shift'
      ? '今天将改为休息，当前及后续课程整体顺延一天。'
      : kind === 'rest'
        ? '当前课程会改为休息日，并从下一课继续。'
        : '全程保持可轻松对话，不做原定强度主课。',
    ok: '确认调整',
  })
  if (!ok) return
  snapshotPlan(plan)
  const done = updateActivePlan((p) => {
    const today = new Date()
    const h = planDayFor(p, today)
    if (!h) return
    const d = h.week.days[h.dayIdx]
    if (kind === 'shift') {
      const start = new Date(p.cfg.startDate + 'T12:00:00')
      start.setDate(start.getDate() + 1)
      p.cfg.startDate = isoLocal(start)
      p.start = isoLocal(start)
      return
    }
    if (d.type === 'REST') return
    if (kind === 'downgrade') {
      d.type = 'E'
      d.pace = 'E'
      d.title = '轻松跑（今日调整）'
      d.km = Math.max(3, Math.round((d.km || 6) * 0.7 * 2) / 2)
      d.detail = 'E 配速轻松跑，全程可轻松对话；按身体感受随时结束'
    } else {
      d.type = 'REST'
      d.pace = '—'
      d.title = '休息（已跳过）'
      d.km = 0
      d.detail = '本节课已跳过，下一次直接练后续课程'
    }
    h.week.km = Math.round(h.week.days.reduce((s, x) => s + (x.km || 0), 0) * 10) / 10
  })
  pushDecision({ at: Date.now(), kind, reason, planId: plan.id, date: WERUN.todayKey() })
  if (done) toastRefresh(label)
  else WERUN.toast('暂时无法完成', { type: 'warn' })
}

function toastRefresh(text) {
  WERUN.invalidate('today', 'plan', 'overview')
  WERUN.toast(text)
  if (currentView === 'today') WERUN.views.today()
  else if (currentView === 'plan') WERUN.views.plan && WERUN.views.plan()
}

/* ------------------------------------------------------------------ 打卡 */
async function openCheckinSheet(mode = 'training') {
  const key = WERUN.todayKey()
  const existing = checkinFor(key)
  const daily = dailyStatus()[key]
  let env = null
  try {
    const cached = WERUN.store.get('weather.cache.today', null)
    if (cached && Date.now() - cached.at < 30 * 60 * 1000) env = cached.data
    else if (typeof fetchEnvByCoords === 'function' && typeof latestActivityCoords === 'function') {
      const c = latestActivityCoords()
      if (c) {
        env = await fetchEnvByCoords(c.lat, c.lon, c.name)
        WERUN.store.set('weather.cache.today', { at: Date.now(), data: env })
      }
    }
  } catch (e) { env = null }

  const isDaily = mode === 'daily'
  const rpe = (existing && existing.rpe) || (daily && daily.rpe) || 6
  const sleep = (existing && existing.sleep) || (daily && daily.sleep) || 3
  const sore = (existing && existing.soreness) || (daily && daily.soreness) || 2
  const body = isDaily
    ? `<p class="small muted" style="margin:0 0 4px">休息日也可以记录睡眠、疲劳和身体感受。30 秒，先记一笔。</p>
       <label class="field-label">睡眠质量</label>
       <div class="scale-row" data-scale="sleep">${[1, 2, 3, 4, 5].map((n) => `<button type="button" data-v="${n}" class="${n === sleep ? 'on' : ''}">${['很差', '较差', '一般', '不错', '很好'][n - 1]}</button>`).join('')}</div>
       <label class="field-label">全身疲劳</label>
       <div class="scale-row" data-scale="fatigue">${[1, 2, 3, 4, 5].map((n) => `<button type="button" data-v="${n}" class="${n === 3 ? 'on' : ''}">${['不累', '较轻', '一般', '较累', '很累'][n - 1]}</button>`).join('')}</div>
       <label class="field-label">腿部酸痛</label>
       <div class="scale-row" data-scale="soreness">${[1, 2, 3, 4, 5].map((n) => `<button type="button" data-v="${n}" class="${n === sore ? 'on' : ''}">${['没有', '轻微', '一般', '明显', '很强'][n - 1]}</button>`).join('')}</div>
       <label class="field-label">压力</label>
       <div class="scale-row" data-scale="stress">${[1, 2, 3, 4, 5].map((n) => `<button type="button" data-v="${n}" class="${n === 3 ? 'on' : ''}">${['轻松', '较小', '一般', '较大', '很大'][n - 1]}</button>`).join('')}</div>
       <label class="field-label">训练意愿</label>
       <div class="scale-row" data-scale="motivation">${[1, 2, 3, 4, 5].map((n) => `<button type="button" data-v="${n}" class="${n === 3 ? 'on' : ''}">${['不想动', '较低', '一般', '较高', '很想练'][n - 1]}</button>`).join('')}</div>
       <label class="field-label">补充（选填）</label>
       <textarea id="ckNote" rows="3" maxlength="120" placeholder="哪里不舒服、睡得怎样、有没有别的压力">${esc((daily && daily.note) || '')}</textarea>
       <p class="muted-note" style="margin-top:10px">${esc(checkinTrend().text)}</p>`
    : `<p class="small muted" style="margin:0 0 4px">完成训练后记录体感，后续课表会按疲劳降组、缩时或放宽配速。</p>
       <label class="field-label">RPE 体感疲劳（1–10）</label>
       <div class="rpe-scale" data-scale="rpe">${Array.from({ length: 10 }, (_, i) => `<button type="button" data-v="${i + 1}" class="${i + 1 === rpe ? 'on' : ''}">${i + 1}</button>`).join('')}</div>
       <div class="rpe-hint"><span>1 轻松</span><span>5 中等</span><span>10 极限</span></div>
       <div class="form-grid-2">
         <div><label class="field-label">昨晚睡眠质量</label>
           <div class="scale-row" data-scale="sleep">${[1, 2, 3, 4, 5].map((n) => `<button type="button" data-v="${n}" class="${n === sleep ? 'on' : ''}">${n}</button>`).join('')}</div></div>
         <div><label class="field-label">肌肉酸痛程度</label>
           <div class="scale-row" data-scale="soreness">${[1, 2, 3, 4, 5].map((n) => `<button type="button" data-v="${n}" class="${n === sore ? 'on' : ''}">${n}</button>`).join('')}</div></div>
         <div><label class="field-label">今日温度 (°C)</label><input id="ckTemp" type="number" step="0.1" value="${env && env.temp != null ? env.temp : (existing && existing.temp != null ? existing.temp : '')}" /></div>
         <div><label class="field-label">今日湿度 (%)</label><input id="ckHum" type="number" step="1" value="${env && env.humidity != null ? env.humidity : (existing && existing.humidity != null ? existing.humidity : '')}" /></div>
       </div>
       <label class="field-label">补充（选填）</label>
       <textarea id="ckNote" rows="3" maxlength="120" placeholder="哪里不舒服、睡得怎样、有没有别的压力">${esc((existing && existing.note) || '')}</textarea>
       <p class="muted-note" style="margin-top:10px">${env ? `已自动获取${esc(env.name || '当前位置')}天气：${env.temp != null ? env.temp + '°C' : '—'} · 湿度 ${env.humidity != null ? env.humidity + '%' : '—'}` : '自动天气获取失败，可手动填写温度与湿度。'}</p>`
  const opts = {
    title: isDaily ? '今天状态怎么样' : '完成当日训练',
    body,
    actions: `<button class="btn ghost" data-cancel>稍后再说</button><button class="btn" data-save>${isDaily ? '记录' : '完成并调整后续课表'}</button>`,
    onMount(el, close) {
      const values = { rpe, sleep, soreness: sore, fatigue: 3, stress: 3, motivation: 3 }
      el.querySelectorAll('[data-scale]').forEach((group) => {
        group.querySelectorAll('button').forEach((b) => {
          b.onclick = () => {
            group.querySelectorAll('button').forEach((x) => x.classList.toggle('on', x === b))
            values[group.dataset.scale] = Number(b.dataset.v)
          }
        })
      })
      el.querySelector('[data-cancel]').onclick = () => close(null)
      el.querySelector('[data-save]').onclick = () => {
        const note = (el.querySelector('#ckNote') || {}).value || ''
        const temp = Number((el.querySelector('#ckTemp') || {}).value)
        const humidity = Number((el.querySelector('#ckHum') || {}).value)
        close({ values, note, temp, humidity, env })
      }
    },
    onClose(v) { resolveResult(v || null) },
  }
  let resolveResult = () => {}
  const res = await new Promise((resolve) => {
    resolveResult = resolve
    WERUN.sheet(opts)
    // 兜底：遮罩/ESC 关闭时 onClose 已触发；60ms 后若弹层消失仍无结果则继续
    const t = setInterval(() => {
      if (!document.querySelector('.sheet-host')) { clearInterval(t); resolve(null) }
    }, 120)
  })
  if (!res) return
  if (isDaily) {
    saveDailyStatus(key, {
      ...res.values, rpe: res.values.rpe || rpe, note: res.note, at: Date.now(),
      sleep: res.values.sleep, fatigue: res.values.fatigue, soreness: res.values.soreness,
      stress: res.values.stress, motivation: res.values.motivation,
    })
    toastRefresh('今日状态已记录')
    return
  }
  const hit = WERUN.sessionFor()
  const rating = {
    rpe: res.values.rpe, feel: res.values.rpe >= 8 ? '偏难' : res.values.rpe <= 4 ? '太轻松' : '刚好',
    sleep: res.values.sleep, soreness: res.values.soreness,
    temp: Number.isFinite(res.temp) ? res.temp : null,
    humidity: Number.isFinite(res.humidity) ? res.humidity : null,
    note: res.note, at: Date.now(),
  }
  if (!hit) {
    // 休息日打卡：只存状态
    saveDailyStatus(key, { ...res.values, note: res.note, at: Date.now() })
    toastRefresh('已记录今天的状态')
    return
  }
  const ok = checkinToday('done', rating)
  if (!ok) { WERUN.toast('本地存储空间不足，本次训练反馈没有保存', { type: 'warn', ms: 5000 }); return }
  // 训练反馈同时写入每日状态，供「状态趋势 / 疲劳指数」使用
  saveDailyStatus(key, {
    sleep: rating.sleep, soreness: rating.soreness, fatigue: Math.max(1, Math.min(5, Math.round(rating.rpe / 2))),
    stress: 3, motivation: 3, rpe: rating.rpe, note: rating.note, at: Date.now(), fromTraining: true,
  })
  const notes = applyFatigueAdjust(rating)
  toastRefresh(notes.length ? `已记录 · 后续 ${notes.length} 节课已按体感降级` : '训练反馈已保存')
}

/** 疲劳 → 后续质量课降级（竞品：疲劳中/高 → 组数/时长 −20%/−30%） */
function applyFatigueAdjust(rating) {
  const notes = []
  const plan = typeof activePlan === 'function' ? activePlan() : null
  if (!plan) return notes
  const high = rating.rpe >= 8 || rating.soreness >= 4 || rating.sleep <= 2
  if (!high) return notes
  const heavy = rating.rpe >= 9 || rating.soreness >= 5
  const factor = heavy ? 0.7 : 0.8
  const today = WERUN.startOfDay(new Date())
  let touched = 0
  updateActivePlan((p) => {
    let dayOffset = 0
    for (const week of p.list) {
      for (let i = 0; i < week.days.length; i++) {
        const d = week.days[i]
        const date = addDays(today, dayOffset)
        dayOffset++
        if (date <= today) continue
        if (d.type !== 'Q1' && d.type !== 'Q2') continue
        if (touched >= 2) break
        d.type = 'E'
        d.pace = 'E'
        d.title = '轻松跑（疲劳调整）'
        d.km = Math.max(3, Math.round((d.km || 6) * factor * 2) / 2)
        d.detail = heavy
          ? `按今日体感（RPE ${rating.rpe}、酸痛 ${rating.soreness}/5）降为恢复跑，距离 −30%；状态恢复后再补强度`
          : `按今日体感（RPE ${rating.rpe}）降为轻松跑，距离 −20%；不做原定强度主课`
        week.km = Math.round(week.days.reduce((s, x) => s + (x.km || 0), 0) * 10) / 10
        touched++
        notes.push(d.title)
      }
      if (touched >= 2) break
    }
  })
  return notes
}

/* ------------------------------------------------------------------ 渲染 */
function heroHtml(plan, hit, ck) {
  if (!plan) {
    return `<div class="today-hero">
      <div class="hero-kicker"><span class="badge solid">今日训练</span><span class="badge">未建立计划</span></div>
      <div class="hero-title">先建立训练计划</div>
      <p class="hero-detail">确认近期训练和可跑日期，再生成课表。之后每天只需要看今天这一节。</p>
      <ul class="hero-steps">
        <li><span class="st-no">01</span><span>根据近期成绩安排配速，避免凭感觉练</span></li>
        <li><span class="st-no">02</span><span>按可跑日期安排训练，课表生成后仍可调整</span></li>
        <li><span class="st-no">03</span><span>每天只执行今天这一节，完成率自动统计</span></li>
      </ul>
      <div class="hero-actions" style="margin-top:16px">
        <button class="btn" data-nav="plan">创建训练计划</button>
        <button class="btn ghost" data-nav="records">查看训练记录</button>
      </div>
    </div>`
  }
  const day = hit.day
  const done = ck && ck.done
  const isRest = day.type === 'REST'
  if (isRest) {
    return `<div class="today-hero rest">
      <div class="hero-kicker"><span class="badge">恢复日</span><span class="badge">第 ${hit.weekIdx + 1} 周 · ${dayLabelOf(hit.dayIdx, hit.plan)}</span>${done ? '<span class="badge solid">已记录</span>' : ''}</div>
      <div class="hero-title">今天好好恢复</div>
      <p class="hero-detail">让身体吸收训练刺激，散步和轻度拉伸即可。今天不需要补跑。</p>
      <div class="hero-actions">
        <button class="btn ghost" data-today="daily">记录今天状态</button>
        <button class="btn ghost" data-nav="stretch">拉伸与放松</button>
        <button class="btn ghost" data-nav="plan">查看完整课表</button>
      </div>
      ${done && ck.note ? `<div class="hero-notes">今日状态：${esc(ck.note)}</div>` : ''}
    </div>`
  }
  const dur = WERUN.sessionDuration(day)
  const paceText = day.pace && day.pace !== '—' ? paceLabel(day.pace) : '按体感'
  return `<div class="today-hero">
    <div class="hero-kicker">
      <span class="badge solid">${esc(SESSION_TYPE_LABEL[day.type] || '训练课')}</span>
      <span class="badge">第 ${hit.weekIdx + 1} 周 · ${dayLabelOf(hit.dayIdx, hit.plan)}</span>
      <span class="badge">${esc(WERUN.phaseName(hit.week.phase))}</span>
      ${done ? '<span class="badge solid">今天 · 已完成</span>' : ''}
    </div>
    <div class="hero-title">${esc(day.title)}</div>
    <p class="hero-detail">${esc(day.detail || '')}</p>
    <div class="hero-metrics">
      <div class="hero-metric"><div class="hm-k">距离</div><div class="hm-v">${day.km ? day.km : '—'}<small>km</small></div></div>
      <div class="hero-metric"><div class="hm-k">配速</div><div class="hm-v" style="font-size:15px">${paceText}</div></div>
      <div class="hero-metric"><div class="hm-k">时长</div><div class="hm-v" style="font-size:15px">${dur ? Math.round(dur / 60) + '<small>分钟</small>' : '—'}</div></div>
      <div class="hero-metric"><div class="hm-k">本周目标</div><div class="hm-v">${hit.week.km || '—'}<small>km</small></div></div>
    </div>
    <div class="hero-actions">
      ${done ? `<button class="btn ghost" data-today="daily">补充今天状态</button><button class="btn ghost" data-nav="records">查看这次记录</button>`
        : `<button class="btn" data-today="start">开始跑步</button>
           <button class="btn ghost" data-today="done">完成打卡</button>`}
      <button class="btn ghost" data-today="adjust">调整今天</button>
      <button class="btn ghost" data-nav="plan">查看完整课表</button>
    </div>
    ${done ? `<div class="hero-notes">已完成${ck.rpe ? ` · RPE ${ck.rpe}` : ''}${ck.sleep ? ` · 睡眠 ${ck.sleep}/5` : ''}${ck.soreness ? ` · 酸痛 ${ck.soreness}/5` : ''}${ck.note ? ` · “${esc(ck.note)}”` : ''}</div>` : ''}
  </div>`
}

function weekStripHtml(plan) {
  const today = WERUN.startOfDay(new Date())
  const monday = addDays(today, -((today.getDay() + 6) % 7))
  const c = checkinFor ? loadCheckins() : {}
  const byDay = {}
  for (const a of ALL) {
    const k = isoLocal(new Date((a.start || 0) * 1000))
    byDay[k] = (byDay[k] || 0) + (a.distance || 0)
  }
  const cells = []
  for (let i = 0; i < 7; i++) {
    const d = addDays(monday, i)
    const k = isoLocal(d)
    let session = null
    if (plan) {
      const hit = planDayFor(plan, d)
      if (hit) session = hit.week.days[hit.dayIdx]
    }
    const done = (c[k] && c[k].done) || (byDay[k] || 0) > 0
    const isToday = k === WERUN.todayKey()
    const cls = [
      'week-day',
      isToday ? 'today' : '',
      done ? 'done' : session && session.type !== 'REST' ? 'planned' : '',
      session && session.type === 'REST' ? 'rest' : '',
      d > today ? 'future' : '',
    ].filter(Boolean).join(' ')
    cells.push(`<button class="${cls}" data-weekday="${k}">
      <div class="wd-name">${TODAY_DOW[i]}</div>
      <div class="wd-date">${d.getDate()}</div>
      <div class="wd-dot"></div>
    </button>`)
  }
  return `<div class="week-strip">${cells.join('')}</div>`
}

function nudgeHtml(plan, hit, ck) {
  const trend = checkinTrend()
  const ratio = PROFILE.load ? PROFILE.load.ratio : null
  let tone = ''
  let title = '今天的建议'
  let text = ''
  if (!plan) {
    return `<div class="nudge"><div class="nudge-title">先建立计划再谈强度</div>生成计划后，今天这一节会自动出现在这里；没有计划时按身体感受轻松跑即可。</div>`
  }
  if (trend.state === 'caution') {
    tone = 'warn'
    title = '最近恢复信号偏弱'
    text = `${trend.text}。先把今天改成轻松跑，或把时长减掉三到五成；状态回来了再补强度。`
  } else if (ratio != null && ratio >= 1.5) {
    tone = 'warn'
    title = '负荷偏高，优先恢复'
    text = `负荷比 ${ratio}：本周跑量降到上周的 80%，质量课改为轻松跑，关注睡眠与心率。`
  } else if (hit && (hit.day.type === 'Q1' || hit.day.type === 'Q2') && !(ck && ck.done)) {
    title = '今天有质量课，先记 30 秒状态'
    text = '记录睡眠、疲劳和酸痛后再决定是否按原强度执行；体感差就改成轻松跑，不丢训练量。'
  } else if (hit && hit.day.type === 'REST') {
    title = '恢复日不补跑'
    text = '散步、拉伸、泡沫轴即可；明天再练，连续休息不超过 2 天。'
  } else {
    text = weeklyAdvice(weeklyVolume(7))
  }
  return `<div class="nudge ${tone}"><div class="nudge-title">${esc(title)}</div>${esc(text)}</div>`
}

function statsHtml(plan) {
  const wk = weeklyVolume(7)
  const prog = plan ? planProgress(plan, new Date()) : null
  const c = loadCheckins()
  const doneDays = Object.keys(c).filter((k) => c[k] && c[k].done).length
  const streak = trainingStreak()
  const ratio = PROFILE.load ? PROFILE.load.ratio : null
  return `<div class="grid g-4">
    ${WERUN.stat({ label: '近 7 天跑量', value: wk.km.toFixed(1), unit: 'km', note: `${wk.count} 次训练` })}
    ${WERUN.stat({ label: '本周完成率', value: prog ? prog.rate : '—', unit: prog ? '%' : '', note: prog ? `已完成 ${prog.done}/${prog.elapsedRun} 次` : '生成计划后统计' })}
    ${WERUN.stat({ label: '连续训练', value: streak, unit: '天', note: `累计打卡 ${doneDays} 天` })}
    ${WERUN.stat({ label: '负荷比', value: ratio != null ? ratio : '—', note: ratio >= 1.5 ? '偏高，注意恢复' : ratio != null && ratio < 0.8 ? '偏低，可逐步加量' : '处于稳定区间' })}
  </div>`
}

function recentHtml() {
  const list = ALL.slice(0, 4)
  if (!list.length) return WERUN.empty({ icon: 'chart', title: '还没有训练记录', desc: '导入手表数据或开始一次 GPS 记录，这里会显示最近的活动。', action: '<button class="btn ghost" data-nav="records">去记录</button>' })
  return `<div class="recent-list">${list.map((a) => `<div class="recent-row" data-act="${esc(a.id)}" style="cursor:pointer">
    <span class="rr-date">${dateOf(a.start)}</span>
    <span>${esc(sportLabel(a))}${a.distance ? ' · ' + fmtKm(a.distance) + ' km' : ''}</span>
    <span class="rr-pace">${a.avgPace ? a.avgPace + '/km' : '—'}</span>
    <span class="muted">${a.avgHr ? a.avgHr + ' bpm' : ''}</span>
  </div>`).join('')}</div>`
}

WERUN.views.today = function renderToday() {
  const el = $('view-today')
  const plan = typeof activePlan === 'function' ? activePlan() : null
  const hit = WERUN.sessionFor()
  const key = WERUN.todayKey()
  const ck = checkinFor(key)
  const trend = checkinTrend()
  const d = new Date()
  const weekNo = hit ? `第 ${hit.weekIdx + 1} 周 · ` : ''
  el.innerHTML = `
    <div class="today-top">
      <div class="today-greet">
        <p class="eyebrow">WERUN · 今日</p>
        <h1>${WERUN.greeting()}，${esc((PROFILE && PROFILE.nickname) || '跑者')}</h1>
        <div class="today-meta">
          <span class="small muted">${isoLocal(d)} ${weekdayName(d)}</span>
          ${plan ? `<span class="badge">${esc(plan.name || '训练计划')}</span><span class="badge">${weekNo}${hit ? dayLabelOf(hit.dayIdx, plan) : ''}</span>` : '<span class="badge">未建立计划</span>'}
          ${trend.state === 'caution' ? '<span class="badge warn">状态需关注</span>' : ''}
        </div>
      </div>
      <div class="hero-actions">
        <button class="btn ghost" data-nav="analysis">${WERUN.icon('analysis', 16)} 数据分析</button>
        <button class="btn ghost" data-nav="coach">问教练</button>
      </div>
    </div>
    <hr class="rule">
    ${heroHtml(plan, hit, ck)}
    <h2>本周</h2>
    ${weekStripHtml(plan)}
    <div id="todayWeekNote" class="muted-note" style="margin-top:6px">${plan ? `计划共 ${(plan.list || []).length} 周，本周目标 ${hit ? hit.week.km : '—'} km` : '还没有激活的计划；先创建课表，之后每天只看今天这一节。'}</div>
    <h2>进度</h2>
    ${statsHtml(plan)}
    <h2>今日建议</h2>
    ${nudgeHtml(plan, hit, ck)}
    <div id="todayWeather" style="margin-top:12px"></div>
    <div class="weather-strip" style="margin-top:10px;justify-content:space-between">
      <span><b>支持 WERUN</b> · 本机版全部功能免费，数据不上传</span>
      <button class="rec-link" data-nav="sponsor">赞助名单 / 邀请码</button>
    </div>
    <h2>最近活动</h2>
    ${recentHtml()}
    <h2>快捷入口</h2>
    <div class="quick-grid">
      <button class="quick-card" data-today="start"><span class="qc-ic">${WERUN.icon('gps', 20)}</span><span><div class="qc-t">开始跑步</div><div class="qc-s">GPS 实时配速与分段</div></span></button>
      <button class="quick-card" data-today="done"><span class="qc-ic">${WERUN.icon('check', 20)}</span><span><div class="qc-t">完成打卡</div><div class="qc-s">RPE / 睡眠 / 酸痛</div></span></button>
      <button class="quick-card" data-nav="records"><span class="qc-ic">${WERUN.icon('records', 20)}</span><span><div class="qc-t">训练记录</div><div class="qc-s">趋势、热量与复盘</div></span></button>
      <button class="quick-card" data-nav="analysis"><span class="qc-ic">${WERUN.icon('analysis', 20)}</span><span><div class="qc-t">数据分析</div><div class="qc-s">负荷、趋势与成绩预测</div></span></button>
      <button class="quick-card" data-nav="library"><span class="qc-ic">${WERUN.icon('library', 20)}</span><span><div class="qc-t">训练库</div><div class="qc-s">力量 / 拉伸 / 理论</div></span></button>
      <button class="quick-card" data-nav="profile"><span class="qc-ic">${WERUN.icon('settings', 20)}</span><span><div class="qc-t">设置</div><div class="qc-s">外观、提醒与备份</div></span></button>
    </div>
  `

  el.querySelectorAll('[data-today]').forEach((b) => {
    b.onclick = () => {
      const act = b.dataset.today
      if (act === 'done') openCheckinSheet('training')
      else if (act === 'daily') openCheckinSheet('daily')
      else if (act === 'adjust') openAdjustSheet()
      else if (act === 'start') {
        if (hit && hit.day.type !== 'REST' && WERUN.runner) WERUN.runner.open(hit)
        else WERUN.toast('今天是恢复日；如仍要跑，可在开始后自由计时。')
      }
    }
  })
  el.querySelectorAll('[data-weekday]').forEach((b) => {
    b.onclick = () => openDaySheet(b.dataset.weekday)
  })
  el.querySelectorAll('[data-act]').forEach((row) => {
    row.onclick = () => WERUN.openActivity(row.dataset.act)
  })
  el.querySelectorAll('[data-nav]').forEach((b) => {
    b.onclick = () => WERUN.go(b.dataset.nav)
  })
  async function fillWeather() {
    const host = document.getElementById('todayWeather')
    if (!host) return
    host.innerHTML = '<div class="weather-strip"><span class="ws-icon">' + WERUN.icon('refresh', 16) + '</span><span class="ws-sub">正在获取天气…</span></div>'
    try {
      const env = await (async () => {
        const cached = WERUN.store.get('weather.cache.today', null)
        if (cached && Date.now() - cached.at < 30 * 60 * 1000) return cached.data
        const c = typeof latestActivityCoords === 'function' ? latestActivityCoords() : null
        if (!c || typeof fetchEnvByCoords !== 'function') return null
        const data = await fetchEnvByCoords(c.lat, c.lon, c.name)
        WERUN.store.set('weather.cache.today', { at: Date.now(), data })
        return data
      })()
      if (!host.isConnected) return
      if (!env) { host.innerHTML = ''; return }
      const desc = WERUN.weather.describe(env.weatherCode)
      const advice = WERUN.weather.advice({ temperature_2m: env.temp, relative_humidity_2m: env.humidity, precipitation: 0, wind_speed_10m: env.wind })
      host.innerHTML = `<div class="weather-strip">
        <span class="ws-icon">${WERUN.icon(WERUN.weather.icon(env.weatherCode), 18)}</span>
        <span class="ws-main">${env.temp != null ? env.temp + '°C' : '—'} · ${esc(desc)}</span>
        <span class="ws-sub">湿度 ${env.humidity != null ? env.humidity + '%' : '—'}${env.aqi != null ? ' · AQI ' + env.aqi : ''}${env.elevation != null ? ' · 海拔 ' + env.elevation + ' m' : ''}</span>
        <span class="ws-advice">${esc(advice.text)}</span>
        <button class="rec-link" data-env-adjust>按环境调整课表</button>
      </div>`
      const btn = host.querySelector('[data-env-adjust]')
      if (btn) btn.onclick = () => applyEnvToPlan(env)
    } catch (e) {
      if (host.isConnected) host.innerHTML = '<div class="weather-strip"><span class="ws-sub">天气获取失败，可手动记录温度与湿度。</span></div>'
    }
  }
  void fillWeather()
}

function applyEnvToPlan(env) {
  if (!env || typeof applyEnvAdjust !== 'function' || typeof updateActivePlan !== 'function') return
  const plan = activePlan()
  if (!plan) { WERUN.toast('还没有可调整的计划', { type: 'warn' }); return }
  const before = plan.envAdjusted ? plan.envAdjusted.slice() : []
  let notes = null
  const ok = updateActivePlan((p) => {
    p.envAdjusted = null
    notes = applyEnvAdjust(p, env)
  })
  if (ok) {
    void before
    toastRefresh(notes && notes.notes && notes.notes.length ? '已按环境调整课表：' + notes.notes.join('；') : '当前环境不需要调整课表')
  } else WERUN.toast('调整失败', { type: 'warn' })
}

/** 单日详情弹层 */
function openDaySheet(dateKey) {
  const date = new Date(dateKey + 'T12:00:00')
  const plan = activePlan()
  const hit = plan && planDayFor(plan, date)
  const day = hit ? hit.week.days[hit.dayIdx] : null
  const ck = checkinFor(dateKey)
  const acts = ALL.filter((a) => isoLocal(new Date((a.start || 0) * 1000)) === dateKey)
  const body = `
    <div class="hero-kicker" style="margin-bottom:8px">
      <span class="badge">${weekdayName(date)}</span>
      ${day ? `<span class="badge solid">${esc(SESSION_TYPE_LABEL[day.type] || '训练课')}</span>` : '<span class="badge">无计划</span>'}
      ${ck && ck.done ? '<span class="badge">已完成</span>' : ''}
    </div>
    <div class="hero-title" style="font-size:18px">${esc(day ? day.title : '没有安排课程')}</div>
    <p class="small muted">${esc(day ? day.detail : '这一天没有排课；休息或自由活动即可。')}</p>
    ${day && day.type !== 'REST' ? `<div class="hero-metrics">
      <div class="hero-metric"><div class="hm-k">距离</div><div class="hm-v">${day.km || '—'}<small>km</small></div></div>
      <div class="hero-metric"><div class="hm-k">配速</div><div class="hm-v" style="font-size:14px">${day.pace !== '—' ? paceLabel(day.pace) : '按体感'}</div></div>
      <div class="hero-metric"><div class="hm-k">时长</div><div class="hm-v" style="font-size:14px">${Math.round(WERUN.sessionDuration(day) / 60)}<small>分钟</small></div></div>
    </div>` : ''}
    ${acts.length ? `<h3>当天记录</h3>${acts.map((a) => `<div class="card pad-sm" style="margin-bottom:6px"><div class="card-row"><b>${esc(sportLabel(a))}</b><span>${fmtKm(a.distance)} km · ${a.durationFmt || '—'} · ${a.avgPace || '—'}/km</span></div></div>`).join('')}` : ''}
  `
  WERUN.sheet({
    title: dateKey,
    body,
    actions: `<button class="btn ghost" data-close>关闭</button>${day && day.type !== 'REST' && !(ck && ck.done) ? '<button class="btn ghost" data-edit>编辑这节课</button>' : ''}${day && day.type !== 'REST' ? '<button class="btn" data-do>去完成</button>' : ''}`,
    onMount(el, close) {
      el.querySelector('[data-close]').onclick = () => close()
      const edit = el.querySelector('[data-edit]')
      if (edit) edit.onclick = () => { close(); if (WERUN.openDayEditor) WERUN.openDayEditor(dateKey) }
      const doBtn = el.querySelector('[data-do]')
      if (doBtn) doBtn.onclick = () => { close(); openCheckinSheet('training') }
    },
  })
}

/* 供其他模块使用 */
WERUN.todayHelpers = { openCheckinSheet, openAdjustSheet, openDaySheet, checkinTrend, dailyStatus, saveDailyStatus, applyFatigueAdjust, trainingStreak, dayLabelOf }
