/* =========================================================================
 * WERUN · 爱跑教练
 * 概览（今日卡 / 提醒 / 状态仪表）+ 对话（规则引擎 + 可选自带 AI 接口）
 * 对应竞品 pages/coach/index
 * ========================================================================= */
'use strict'

const COACH_HISTORY_KEY = 'coach.history'
const COACH_MAX_HISTORY = 60

function coachHistory() {
  return WERUN.store.get(COACH_HISTORY_KEY, []) || []
}
function saveCoachHistory(list) {
  WERUN.store.set(COACH_HISTORY_KEY, list.slice(-COACH_MAX_HISTORY))
}

function coachContext() {
  const plan = typeof activePlan === 'function' ? activePlan() : null
  const hit = WERUN.sessionFor()
  const records = WERUN.metrics.allRecords()
  const a = WERUN.metrics.acwr(records)
  const fat = WERUN.metrics.fatigueIndex()
  const hrb = WERUN.metrics.hrBaseline(records)
  const trend = WERUN.todayHelpers ? WERUN.todayHelpers.checkinTrend() : { state: 'unknown', text: '' }
  const wk = weeklyVolume(7)
  const daily = (WERUN.todayHelpers && WERUN.todayHelpers.dailyStatus()) || {}
  const lastDailyKey = Object.keys(daily).sort().pop()
  return { plan, hit, records, a, fat, hrb, trend, wk, daily: lastDailyKey ? daily[lastDailyKey] : null }
}

function planSentence(ctx) {
  if (!ctx.plan) return '你还没有激活的训练计划，先去「计划」页生成一份，今天就知道该练什么了。'
  if (!ctx.hit) return '计划的时间范围已经结束，可以重新生成下一周期。'
  const d = ctx.hit.day
  if (d.type === 'REST') return `今天是恢复日（第 ${ctx.hit.weekIdx + 1} 周，${TODAY_DOW[ctx.hit.dayIdx]}），散步和拉伸即可，不需要补跑。`
  const dur = Math.round(WERUN.sessionDuration(d) / 60)
  return `今天（第 ${ctx.hit.weekIdx + 1} 周 ${TODAY_DOW[ctx.hit.dayIdx]}）是「${d.title}」：${d.km ? d.km + ' km，' : ''}${d.pace && d.pace !== '—' ? '配速 ' + paceLabel(d.pace) + '，' : ''}约 ${dur} 分钟。${d.detail || ''}`
}

function stateSentence(ctx) {
  const parts = []
  if (ctx.a.ratio != null) {
    const s = ACWR_STATE[ctx.a.state]
    parts.push(`ACWR ${ctx.a.ratio.toFixed(2)}（${s.label}）`)
  } else parts.push('训练历史还不足 3 周')
  if (ctx.fat) parts.push(`疲劳指数 ${ctx.fat.value}`)
  if (ctx.trend.state === 'caution') parts.push(ctx.trend.text)
  const load = PROFILE.load || {}
  if (load.ratio != null) parts.push(`高驰负荷比 ${load.ratio}`)
  return parts.join('，')
}

/** 规则教练：本地意图识别 + 真实数据 */
function coachRuleReply(text) {
  const q = String(text || '').toLowerCase()
  const ctx = coachContext()
  const has = (...keys) => keys.some((k) => q.includes(k))

  if (has('你好', '在吗', 'hi', 'hello')) {
    return `你好，我是爱跑教练。我可以看你的课表、打卡、负荷和你的提问回答问题。${planSentence(ctx)}`
  }
  if (has('你能做什么', '会什么', '帮助', '怎么用')) {
    return [
      '我可以做这些事：',
      '· 解释今天/本周练什么，以及为什么这样安排',
      '· 根据你的 RPE、睡眠、酸痛和 ACWR 给降载/加量建议',
      '· 直接改课表：说「今天改成轻松跑」「今天休息」「整体顺延一天」「帮我减量 10%」',
      '· 解释配速与心率区间、比赛目标、补给与恢复',
      '· 指出风险：疼痛、胸闷、连续疲劳等会先建议停练或就医',
    ].join('\n')
  }
  if (has('改轻松', '轻松跑', '降级', '降低强度', '别练强度')) {
    if (ctx.hit && ctx.hit.day.type !== 'REST') {
      setTimeout(() => { if (typeof applyAdjust === 'function') void applyAdjust('downgrade', '教练建议') }, 120)
      return '好，我把今天这一节改成轻松跑：E 配速、全程可轻松对话，距离约为原主课的 70%。确认后生效，也可以在「今日 → 调整今天」里撤销。'
    }
    return '今天本来就是恢复日，不需要再降级。'
  }
  if (has('今天休息', '不练了', '改成休息', '休息日')) {
    if (ctx.hit && ctx.hit.day.type !== 'REST') {
      setTimeout(() => { if (typeof applyAdjust === 'function') void applyAdjust('rest', '教练建议') }, 120)
      return '好，今天改为休息日，不补这节，下一次直接练后续课程。记得记录今天的状态，方便我判断恢复情况。'
    }
    return '今天已经是休息日了。'
  }
  if (has('顺延', '推到明天', '改期', '挪到')) {
    setTimeout(() => { if (typeof applyAdjust === 'function') void applyAdjust('shift', '教练建议') }, 120)
    return '可以，今天休息、当前及后续课程整体顺延一天。确认后会从明天继续原进度。'
  }
  if (has('减量', '太多了', '练不动', '降低跑量')) {
    const plan = ctx.plan
    if (!plan) return '还没有计划可以调整。先到「计划」页生成课表。'
    updateActivePlan((p) => adjustPlan(p, 'vol-'))
    refreshPlanView()
    return '已把整份计划的跑量下调 10%，质量课保持但距离缩短。如果连续两周都觉得吃力，建议直接重新生成一份更保守的计划。'
  }
  if (has('加量', '增加跑量', '太少')) {
    if (!ctx.plan) return '还没有计划可以调整。'
    updateActivePlan((p) => adjustPlan(p, 'vol+'))
    refreshPlanView()
    return '已把整份计划跑量上调 10%。注意每周增幅别超过 10%，且每 3–4 周要有减量周。'
  }
  if (has('今天', '练什么', '课表', '安排') && !has('昨天')) {
    return planSentence(ctx)
  }
  if (has('状态', '负荷', '恢复', 'acwr', '疲劳')) {
    const advice = ctx.a.state === 'high' || ctx.a.state === 'elevated' || (ctx.fat && ctx.fat.value >= 70)
      ? '建议本周降量 20%–30%，质量课先改成轻松跑，睡眠优先。'
      : ctx.a.state === 'low'
        ? '负荷偏低，可以每周 +5%–10% 逐步加量，并加入 1 次质量课。'
        : '负荷与体能匹配，按计划推进即可。'
    return `${stateSentence(ctx)}。${advice}`
  }
  if (has('心率', 'zones', '最大心率') || (has('区间') && !has('配速'))) {
    const hr = loadHrSettings()
    return `按最大心率 ${hr.maxHr} bpm：E ${Math.round(hr.maxHr * 0.6)}–${Math.round(hr.maxHr * 0.7)}，M ${Math.round(hr.maxHr * 0.7)}–${Math.round(hr.maxHr * 0.8)}，T ${Math.round(hr.maxHr * 0.8)}–${Math.round(hr.maxHr * 0.9)}，I ${Math.round(hr.maxHr * 0.9)}–${Math.round(hr.maxHr * 0.98)}，R ${Math.round(hr.maxHr * 0.98)}–${hr.maxHr}。轻松跑应该能完整说句子。`
  }
  if (has('配速', 'pace', '速度')) {
    return `当前跑力值 ${ABILITY.vdot.toFixed(1)}：E ${fmtPace(PACE.E[0])}–${fmtPace(PACE.E[1])}/km，M ${fmtPace(PACE.M)}/km，T ${fmtPace(PACE.T)}/km，I ${fmtPace(PACE.I)}/km，R ${fmtPace(PACE.R)}/km。阈值配速是最值得守住的锚点。`
  }
  if (has('比赛', '目标', '成绩', '破', 'pb')) {
    const preds = (PROFILE.fitness && PROFILE.fitness.predictions) || {}
    const rows = Object.entries(preds).map(([k, v]) => `${k} ${v}`).join('，')
    return `当前预测：${rows || '暂无'}。目标的现实性取决于训练周期与近期成绩：把目标成绩写进「计划」页，我会按 VDOT 体系安排配速。比赛前 2 周开始减量，最后一周只保留少量强度刺激。`
  }
  if (has('睡', '失眠')) {
    const d = ctx.daily
    return `${d && d.sleep ? `你最近一次记录睡眠 ${d.sleep}/5。` : '最近还没有睡眠记录。'}睡眠不足会直接抬高同配速心率：优先保证 7–8 小时，质量课前一天不做高强度，下午后减少咖啡因。连续 2 天睡眠 ≤2/5 时，把质量课改成轻松跑。`
  }
  if (has('膝', '疼', '痛', '伤', '不舒服', '胸闷', '头晕', '心悸')) {
    return '先停下强度训练。判断标准：疼痛是否改变步态、是否持续超过 3 天、是否伴随肿胀；出现胸闷、头晕、心悸、异常气短应立即停止并就医。轻度不适可以先做 2–3 天交叉训练 + 力量，恢复无痛后再从轻松跑开始，不要直接回到间歇。'
  }
  if (has('吃', '饮食', '补给', '能量', '碳水')) {
    return '日常训练保证主食和蛋白质：跑量 40–60 km/周大约需要 5–7 g/kg 碳水。长距离 >90 分钟时每 45 分钟补 30–60 g 碳水，赛前 2–3 小时吃易消化主食。训练后 30–60 分钟内补充碳水 + 蛋白质（如 米饭 + 鸡蛋/牛奶）。'
  }
  if (has('热身', '拉伸', '放松')) {
    return '热身：10–12 分钟慢跑 + 动态拉伸（摆腿、弓步走、开合跳），质量课前加 4×20 秒跨步。放松：5–10 分钟慢跑降心率 + 静态拉伸 30 秒/组，重点小腿、髂胫束、髋屈肌；酸痛明显时用泡沫轴，但不要滚到骨头和急性疼痛处。'
  }
  if (has('周跑量', '多少公里', '跑多少')) {
    return `你近 7 天跑了 ${ctx.wk.km.toFixed(1)} km（${ctx.wk.count} 次）。${ctx.plan ? `当前计划本周目标 ${ctx.hit ? ctx.hit.week.km : '—'} km。` : ''}周跑量增长建议每周不超过 10%，每 3–4 周安排一个减量周（-20%~30%）。`
  }
  if (has('谢谢', '好的', '明白')) return '不客气。训练日志记得补 RPE 和身体感受，我才能更准地调整课表。'
  // 兜底：给出当前状态 + 可执行建议
  return `${planSentence(ctx)}\n\n当前状态：${stateSentence(ctx)}。\n\n你可以直接告诉我「今天改成轻松跑」「帮我减量」「我的配速区间」，或者问具体训练问题。`
}

/** 可选：用户自带兼容 OpenAI 的接口 */
async function coachAIReply(text) {
  const s = WERUN.settings().coach || {}
  if (!s.endpoint) return null
  const ctx = coachContext()
  const sys = [
    '你是 WERUN 跑步教练，语气克制、具体、可执行。',
    `跑者：${(PROFILE && PROFILE.nickname) || '跑者'}，年龄 ${(PROFILE && PROFILE.age) || '—'}，体重 ${(PROFILE && PROFILE.weightKg) || '—'}kg，综合跑力值 VDOT ${ABILITY.vdot.toFixed(1)}。`,
    `今日课表：${planSentence(ctx)}`,
    `当前状态：${stateSentence(ctx)}。`,
    '配速：E ' + fmtPace(PACE.E[0]) + '-' + fmtPace(PACE.E[1]) + '，T ' + fmtPace(PACE.T) + '，I ' + fmtPace(PACE.I) + '，R ' + fmtPace(PACE.R) + '（每公里）。',
    '限制：不要诊断疾病；出现胸闷/晕厥/心悸建议就医；回答控制在 300 字内，可用短列表。',
  ].join('\n')
  const history = coachHistory().slice(-6).map((m) => ({ role: m.role === 'me' ? 'user' : 'assistant', content: m.text }))
  const res = await fetch(s.endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(s.key ? { Authorization: 'Bearer ' + s.key } : {}) },
    body: JSON.stringify({ model: s.model || 'gpt-4o-mini', messages: [{ role: 'system', content: sys }, ...history, { role: 'user', content: text }], temperature: 0.5 }),
  })
  if (!res.ok) throw new Error('AI 接口 ' + res.status)
  const data = await res.json()
  const out = data.choices && data.choices[0] && data.choices[0].message && data.choices[0].message.content
  return out ? String(out).trim() : null
}

function chatBubblesHtml() {
  const list = coachHistory()
  if (!list.length) {
    return `<div class="bubble ai"><h4>爱跑教练</h4>${esc('你好，我是爱跑教练。今天的训练、状态、配速区间都可以问我；也可以直接说「今天改成轻松跑」「帮我减量」。')}<div class="bub-meta">本地规则 · 可在「我的 → 教练设置」接入自己的 AI 接口</div></div>`
  }
  return list.map((m) => `<div class="bubble ${m.role === 'me' ? 'me' : 'ai'}">${m.role === 'ai' ? `<h4>爱跑教练</h4>` : ''}${esc(m.text)}<div class="bub-meta">${WERUN.clockText(0).replace('0:00', '')}${new Date(m.at).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })}${m.rule ? ' · 规则' : m.rule === false ? ' · AI' : ''}</div></div>`).join('')
}

async function sendCoachMessage(text) {
  const value = String(text || '').trim()
  if (!value) return
  const list = coachHistory()
  list.push({ role: 'me', text: value, at: Date.now() })
  saveCoachHistory(list)
  renderCoachChat()
  const log = document.getElementById('coachChatLog')
  if (log) log.scrollTop = log.scrollHeight
  let reply = null
  let rule = true
  try {
    reply = await coachAIReply(value)
    if (reply) rule = false
  } catch (e) {
    WERUN.toast('AI 接口不可用，已用本地规则回答', { type: 'warn' })
  }
  if (!reply) reply = coachRuleReply(value)
  const l2 = coachHistory()
  l2.push({ role: 'ai', text: reply, at: Date.now(), rule })
  saveCoachHistory(l2)
  renderCoachChat()
  const log2 = document.getElementById('coachChatLog')
  if (log2) log2.scrollTop = log2.scrollHeight
}

function renderCoachChat() {
  const log = document.getElementById('coachChatLog')
  if (log) {
    log.innerHTML = chatBubblesHtml()
    log.scrollTop = log.scrollHeight
  }
}

/* ------------------------------------------------------------------ 概览 */
function coachTodayCard() {
  const ctx = coachContext()
  if (!ctx.plan) {
    return `<div class="today-hero">
      <div class="hero-kicker"><span class="badge solid">今日教练</span><span class="badge">未建立计划</span></div>
      <div class="hero-title">先建立训练计划</div>
      <p class="hero-detail">有了课表，我才能结合你的状态给出具体建议。</p>
      <div class="hero-actions"><button class="btn" data-nav="plan">创建训练计划</button></div>
    </div>`
  }
  const d = ctx.hit ? ctx.hit.day : null
  if (!d) {
    return `<div class="card"><b>计划已结束</b><p class="small muted" style="margin:6px 0 0">生成下一周期，或按当前状态做几周轻松跑。</p></div>`
  }
  const isRest = d.type === 'REST'
  return `<div class="today-hero ${isRest ? 'rest' : ''}">
    <div class="hero-kicker"><span class="badge solid">今日教练</span><span class="badge">第 ${ctx.hit.weekIdx + 1} 周 · ${TODAY_DOW[ctx.hit.dayIdx]}</span>${isRest ? '<span class="badge">恢复日</span>' : ''}</div>
    <div class="hero-title">${esc(d.title)}</div>
    <p class="hero-detail">${esc(d.detail || '')}</p>
    <div class="hero-actions">
      ${isRest ? '<button class="btn ghost" data-coach="daily">记录今天状态</button>' : '<button class="btn" data-coach="start">开始跑步</button><button class="btn ghost" data-coach="done">完成打卡</button>'}
      <button class="btn ghost" data-coach="chat">问教练</button>
    </div>
  </div>`
}

function coachAlerts(ctx) {
  const alerts = []
  if (ctx.a.ratio != null && ctx.a.ratio >= 1.5) alerts.push({ level: 'critical', title: '负荷比偏高', body: `ACWR ${ctx.a.ratio.toFixed(2)}，本周优先恢复：跑量降 20%–30%，质量课改成轻松跑。`, action: '帮我减量' })
  if (ctx.fat && ctx.fat.value >= 70) alerts.push({ level: 'warn', title: '质量课前先确认恢复', body: `疲劳指数 ${ctx.fat.value}${ctx.hrb.delta != null ? `，同配速心率 ${ctx.hrb.delta > 0 ? '+' : ''}${ctx.hrb.delta} bpm` : ''}。先记录今天的身体状态，再决定是否降载。`, action: '记录状态' })
  if (ctx.trend.state === 'caution') alerts.push({ level: 'warn', title: '最近恢复信号偏弱', body: `${ctx.trend.text}。接下来这一节可以改成轻松跑，或把时长减掉三到五成。`, action: '改成轻松跑' })
  if (ctx.hit && (ctx.hit.day.type === 'Q1' || ctx.hit.day.type === 'Q2')) {
    const ck = typeof checkinFor === 'function' ? checkinFor(WERUN.todayKey()) : null
    if (!ck) alerts.push({ level: 'info', title: '今天有质量课', body: '花 30 秒记录睡眠、疲劳和酸痛，我再决定要不要按原强度执行。', action: '记录状态' })
  }
  if (!alerts.length) alerts.push({ level: 'info', title: '状态稳定', body: `按计划推进即可。${stateSentence(ctx)}。`, action: '' })
  return alerts.map((a) => `<div class="nudge ${a.level === 'critical' || a.level === 'warn' ? 'warn' : ''}">
    <div class="nudge-title">${esc(a.title)}</div>
    <div>${esc(a.body)}</div>
    ${a.action ? `<button class="btn ghost" style="margin-top:8px;padding:3px 10px;font-size:11.5px" data-coach-chat="${esc(a.action)}">${esc(a.action)}</button>` : ''}
  </div>`).join('')
}

function coachDashboard(ctx) {
  const cells = [
    ['综合跑力值', ABILITY.vdot.toFixed(1), 'VDOT'],
    ['近 7 天跑量', ctx.wk.km.toFixed(1), 'km'],
    ['ACWR', ctx.a.ratio != null ? ctx.a.ratio.toFixed(2) : '—', ACWR_STATE[ctx.a.state].label],
    ['疲劳指数', ctx.fat ? ctx.fat.value : '—', ctx.fat ? (ctx.fat.hoursAgo != null ? ctx.fat.hoursAgo + 'h 前' : '') : '记录状态后生成'],
    ['恢复状态', (PROFILE.recovery && PROFILE.recovery.percent) || '—', (PROFILE.recovery && PROFILE.recovery.level) || ''],
    ['本周完成率', (() => { const p = ctx.plan ? planProgress(ctx.plan, new Date()) : null; return p ? p.rate + '%' : '—' })(), '按计划统计'],
  ]
  return `<div class="grid g-3">${cells.map(([k, v, n]) => WERUN.stat({ label: k, value: v, note: esc(n) })).join('')}</div>`
}

function coachChatHtml() {
  return `<div class="card" style="padding:0">
    <div class="chat-log" id="coachChatLog" style="max-height:46vh;border:none">${chatBubblesHtml()}</div>
    <div style="padding:12px">
      <div class="chat-input">
        <input id="coachChatInput" placeholder="问：今天练什么 / 帮我减量 / 我的配速区间…" />
        <button class="btn" id="coachChatSend">发送</button>
      </div>
      <div class="chat-quick">
        ${['今天练什么', '我最近状态怎么样', '我的配速区间', '帮我减量 10%', '今天改成轻松跑', '膝盖不舒服怎么办'].map((q) => `<button class="chip-btn" data-coach-ask="${esc(q)}">${esc(q)}</button>`).join('')}
        <button class="chip-btn" data-coach="clear">清空对话</button>
      </div>
    </div>
  </div>`
}

/* ------------------------------------------------------------------ 注册 */
const baseCoachRender = renderCoach
WERUN.views.coach = function renderCoachV2() {
  baseCoachRender()
  const el = $('view-coach')
  if (!el) return
  const ctx = coachContext()
  const anchor = el.querySelector('h2')
  const host = document.createElement('div')
  host.id = 'coachV2'
  host.innerHTML = `
    ${coachTodayCard()}
    <h2>教练提醒</h2>
    <div style="display:grid;gap:8px">${coachAlerts(ctx)}</div>
    <h2>状态仪表</h2>
    ${coachDashboard(ctx)}
    <h2>和教练聊聊</h2>
    ${coachChatHtml()}
  `
  if (anchor && anchor.parentNode && anchor.parentNode.insertBefore) anchor.parentNode.insertBefore(host, anchor)
  else el.appendChild(host)

  host.querySelectorAll('[data-nav]').forEach((b) => { b.onclick = () => WERUN.go(b.dataset.nav) })
  host.querySelectorAll('[data-coach]').forEach((b) => {
    b.onclick = () => {
      const k = b.dataset.coach
      if (k === 'start') { const hit = WERUN.sessionFor(); if (WERUN.runner) WERUN.runner.open(hit || null) }
      else if (k === 'done') { if (WERUN.todayHelpers) WERUN.todayHelpers.openCheckinSheet('training') }
      else if (k === 'daily') { if (WERUN.todayHelpers) WERUN.todayHelpers.openCheckinSheet('daily') }
      else if (k === 'chat') { const input = document.getElementById('coachChatInput'); if (input) input.focus() }
      else if (k === 'clear') {
        WERUN.confirm({ title: '清空对话？', body: '本地对话历史将被删除。', ok: '清空', danger: true }).then((ok) => {
          if (!ok) return
          saveCoachHistory([])
          renderCoachChat()
        })
      }
    }
  })
  host.querySelectorAll('[data-coach-chat]').forEach((b) => {
    b.onclick = () => { void sendCoachMessage(b.dataset.coachChat) }
  })
  host.querySelectorAll('[data-coach-ask]').forEach((b) => {
    b.onclick = () => { void sendCoachMessage(b.dataset.coachAsk) }
  })
  const input = document.getElementById('coachChatInput')
  const send = document.getElementById('coachChatSend')
  if (input) input.onkeydown = (e) => { if (e.key === 'Enter') { void sendCoachMessage(input.value); input.value = '' } }
  if (send) send.onclick = () => { void sendCoachMessage(input.value); if (input) input.value = '' }
  renderCoachChat()
}
