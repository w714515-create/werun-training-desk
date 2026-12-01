/* =========================================================================
 * WERUN · 计划扩展
 * 计划总览 / 本周七日 / 训练依据与分析 / 安全审查 / 缺训与回归 / 课表库
 * 对应竞品 pages/plan/index（本周、完整计划、分析、课表库）
 * ========================================================================= */
'use strict'

const ABSENCE_KEY = 'plan.absence'
const RETURN_KEY = 'plan.return'

const ABSENCE_REASONS = [
  { id: 'sick', label: '🤒 生病', note: '发热、感冒等急性症状' },
  { id: 'injury', label: '🤕 伤痛', note: '疼痛影响步态或持续不缓解' },
  { id: 'travel', label: '🧳 出差 / 旅行', note: '没有训练条件' },
  { id: 'other', label: '📝 其他', note: '工作、家庭或其他安排' },
]

function loadAbsence() {
  return WERUN.store.get(ABSENCE_KEY, []) || []
}
function loadReturn() {
  return WERUN.store.get(RETURN_KEY, []) || []
}

function planWeekDays(plan, weekIdx) {
  const cycle = Number(plan.cfg && plan.cfg.cycleDays) || 7
  const start = mondayOnOrAfter(new Date(plan.cfg.startDate + 'T12:00:00'))
  const rows = []
  for (let i = 0; i < cycle; i++) {
    const date = addDays(start, weekIdx * cycle + i)
    const day = plan.list[weekIdx] && plan.list[weekIdx].days[i]
    rows.push({ date, day, idx: i })
  }
  return rows
}

function currentWeekIdx(plan) {
  const cycle = Number(plan.cfg && plan.cfg.cycleDays) || 7
  const start = mondayOnOrAfter(new Date(plan.cfg.startDate + 'T12:00:00'))
  const diff = Math.floor((WERUN.startOfDay(new Date()) - start) / (cycle * 86400000))
  return WERUN.clamp(diff, 0, Math.max(0, plan.list.length - 1))
}

function weekOverviewHtml(plan) {
  const today = new Date()
  const hit = planDayFor(plan, today)
  const wk = hit ? hit.week : plan.list[0]
  const wkIdx = hit ? hit.weekIdx : 0
  const prog = planProgress(plan, today)
  const quality = []
  for (const w of plan.list) {
    for (const d of w.days) if (d.type === 'Q1' || d.type === 'Q2') quality.push(d)
  }
  const nextQ = quality.find((d) => d.type === 'Q1' || d.type === 'Q2')
  const phase = WERUN.phaseName(wk.phase)
  return `<div class="grid g-3">
    ${WERUN.stat({ label: '当前阶段', value: `<span style="font-size:17px">${esc(phase)}</span>`, note: `共 ${plan.list.length} 周 · 当前第 ${wkIdx + 1} 周` })}
    ${WERUN.stat({ label: '本周安排', value: `${wk.km || 0}<small>km</small>`, note: `质量课 ${wk.days.filter((d) => d.type === 'Q1' || d.type === 'Q2').length} 次 · 长距离 ${wk.days.some((d) => d.type === 'L') ? '有' : '无'}` })}
    ${WERUN.stat({ label: '下一节质量课', value: `<span style="font-size:15px">${esc(nextQ ? nextQ.title : '本周暂无')}</span>`, note: nextQ ? '按计划推进，前一天保证睡眠' : '恢复或轻松跑' })}
  </div>
  <div class="card" style="margin-top:12px">
    <div class="card-row"><b>训练进度</b><span class="muted small">已完成 ${prog.done}/${prog.totalRun} 次</span></div>
    <div style="margin-top:10px">${WERUN.progress(prog.rate, { label: `计划完成率 · ${plan.list.length} 周`, max: 100 })}</div>
    <div class="hero-actions" style="margin-top:12px">
      <button class="btn ghost" data-px="reset">重置当前计划进度</button>
      <button class="btn ghost" data-nav="templates">我的课表库</button>
    </div>
  </div>`
}

function weekListHtml(plan) {
  const wkIdx = currentWeekIdx(plan)
  const rows = planWeekDays(plan, wkIdx)
  const c = loadCheckins()
  const todayKey = WERUN.todayKey()
  return `<div class="menu-list">${rows.map(({ date, day, idx }) => {
    if (!day) return ''
    const key = isoLocal(date)
    const done = c[key] && c[key].done
    const label = day.type === 'REST' ? '恢复日' : ({ Q1: '质量课', Q2: '质量课', L: '长距离', E: '轻松跑' })[day.type] || '训练'
    const dayName = WERUN.todayHelpers ? WERUN.todayHelpers.dayLabelOf(idx, plan) : TODAY_DOW[(date.getDay() + 6) % 7]
    return `<button class="menu-row" data-pday="${key}">
      <span class="mr-ic" style="font-variant-numeric:tabular-nums;min-width:44px;display:block">${dayName}</span>
      <span><span class="mr-t">${esc(day.title)}</span><br><span class="mr-s">${esc(label)}${day.km ? ' · ' + day.km + ' km' : ''}${day.pace && day.pace !== '—' ? ' · ' + paceLabel(day.pace) : ''}</span></span>
      <span class="mr-v">${key === todayKey ? '<span class="badge solid">今天</span>' : done ? '<span class="badge">已完成</span>' : WERUN.icon('chevron', 14)}</span>
    </button>`
  }).join('')}</div>`
}

function doseTrendHtml(plan) {
  const max = Math.max(...plan.list.map((w) => w.km), 1)
  return `<div class="trend-bars">${plan.list.map((w) => `<div class="trend-col" title="第 ${w.index} 周 · ${w.km} km"><div class="trend-bar" style="height:${Math.max(3, (w.km / max) * 100)}%"></div></div>`).join('')}</div>
    <div class="trend-x">${plan.list.map((w) => `<span>${w.index}</span>`).join('')}</div>
    <p class="muted-note" style="margin-top:8px">仅反映课表的估算剂量变化，不代表实际训练负荷或伤病风险。</p>`
}

function typeDistributionHtml(plan) {
  const m = planMetrics(plan)
  const total = m.totalKm || 1
  const rows = [
    ['轻松 / 有氧', m.byPace.E, 'var(--fg)'],
    ['阈值 / 节奏', m.byPace.T, 'var(--line-strong)'],
    ['间歇 / VO₂max', m.byPace.I, 'var(--warn)'],
    ['重复 / 速度', m.byPace.R, '#8a8a8a'],
    ['马拉松配速', m.byPace.M, '#c9c9c9'],
  ]
  return `<div class="card" style="padding:12px">
    <div style="display:flex;height:12px;border:1px solid var(--line);overflow:hidden">
      ${rows.map(([, v, c]) => `<div style="width:${(v / total) * 100}%;background:${c}"></div>`).join('')}
    </div>
    <div class="ff-legend" style="margin-top:10px">${rows.map(([n, v, c]) => `<span><i style="background:${c}"></i>${n} ${((v / total) * 100).toFixed(0)}%</span>`).join('')}</div>
  </div>`
}

function abilityProfile() {
  const preds = (PROFILE.fitness && PROFILE.fitness.predictions) || {}
  const items = []
  const ratio = { '5K': 1, '10K': 2.062, HM: 4.543, M: 9.407 }
  for (const [k, v] of Object.entries(preds)) {
    const sec = String(v).split(':').reduce((a, x) => a * 60 + Number(x), 0)
    const r = ratio[k]
    if (!sec || !r) continue
    const distKm = { '5K': 5, '10K': 10, HM: 21.097, M: 42.195 }[k]
    const pace = sec / distKm
    const vdot = typeof vdotFromThreshold === 'function' ? vdotFromThreshold(pace) : null
    items.push({ k, sec, pace, vdot })
  }
  if (items.length < 2) {
    return { text: '需要至少 2 个距离的成绩来诊断能力画像（如 5 公里 + 10 公里）。可在「我的 → 赛事成绩」里补充。', type: 'unknown', items }
  }
  const short = items.filter((i) => i.k === '5K' || i.k === '10K')
  const long = items.filter((i) => i.k === 'HM' || i.k === 'M')
  const avg = (arr) => arr.length ? arr.reduce((s, i) => s + (i.vdot || 0), 0) / arr.length : null
  const vShort = avg(short)
  const vLong = avg(long)
  let type = '均衡型'
  let advice = '保持均衡：按计划正常推进，质量课 T/I 交替即可。'
  if (vShort != null && vLong != null) {
    if (vShort - vLong >= 2) { type = '速度型'; advice = '优先补阈值（T）与长跑：每周 1 次阈值课 + 长距离占周量 25%–30%。' }
    else if (vLong - vShort >= 2) { type = '耐力型'; advice = '优先补 VO₂max（I）与速度（R）：每周 1 次间歇课 + 6×20 秒跨步。' }
  }
  return {
    text: `依据你填写的 ${items.length} 项成绩对比得出。${advice}`,
    type, vShort, vLong, items,
  }
}

function safetyHtml(plan) {
  const m = planMetrics(plan)
  const checks = planChecks(plan, m)
  const failed = checks.filter((c) => !c.ok)
  return `<div class="card">
    <div class="card-row"><b>训练安全审查</b>${failed.length ? `<span class="badge warn">${failed.length} 项风险</span>` : '<span class="badge solid">审查通过</span>'}</div>
    <div class="menu-list" style="margin-top:10px;border:none">
      ${checks.map((c) => `<div class="menu-row" style="cursor:default"><span class="mr-ic">${c.ok ? WERUN.icon('check', 16) : WERUN.icon('alert', 16)}</span><span class="mr-t" style="font-weight:500">${esc(c.text)}</span></div>`).join('')}
    </div>
    <p class="muted-note" style="margin-top:8px">${failed.length ? '计划存在结构性风险，可在「训练计划」页点「一键修正」自动降低质量课比例与跑量跳变。' : '当前计划未发现明显的结构性风险，仍请按身体状态调整。'}</p>
  </div>`
}

function absenceHtml() {
  const absence = loadAbsence()
  const ret = loadReturn()
  return `<div class="grid g-2">
    <div class="card">
      <div class="card-row"><b>缺训记录</b><span class="muted small">${absence.length} 条</span></div>
      <p class="small muted" style="margin:6px 0 10px">生病、伤痛或出差导致停训时记录，复训按实际状态评估，不把缺训天数直接当作已恢复。</p>
      <div class="hero-actions"><button class="btn ghost" data-px="absence">记录缺训并暂停</button>${absence.length ? '<button class="btn ghost" data-px="resume">提前恢复</button>' : ''}</div>
      ${absence.length ? `<p class="muted-note" style="margin-top:8px">最近：${esc(absence[0].reasonLabel)} · ${esc(absence[0].days)} · ${esc(absence[0].date)}</p>` : ''}
    </div>
    <div class="card">
      <div class="card-row"><b>回归评估</b>${ret.length ? `<span class="badge">${esc(ret[0].level)}</span>` : ''}</div>
      <p class="small muted" style="margin:6px 0 10px">发热、胸部不适或心血管警示症状会停止自动复跑建议；疼痛影响步态时先就医。</p>
      <div class="hero-actions"><button class="btn ghost" data-px="return">开始回归评估</button></div>
      ${ret.length ? `<p class="muted-note" style="margin-top:8px">最近结论：${esc(ret[0].text)}</p>` : ''}
    </div>
  </div>`
}

function retestHtml(plan) {
  const start = mondayOnOrAfter(new Date(plan.cfg.startDate + 'T12:00:00'))
  const days = Math.floor((WERUN.startOfDay(new Date()) - start) / 86400000)
  const due = days >= 28
  const testWeeks = (plan.list || []).filter((w) => w.test).map((w) => `第 ${w.index} 周`)
  const manual = (plan.list || []).reduce((n, w) => n + w.days.filter((d) => d.manuallyAdjusted).length, 0)
  return `<div class="grid g-2">
    <div class="card">
      <div class="card-row"><b>${due ? '阶段复测已到期' : '阶段复测'}</b>${due ? '<span class="badge warn">已到期</span>' : '<span class="badge">未到期</span>'}</div>
      <p class="small muted" style="margin:6px 0 10px">计划已开始 ${Math.max(0, days)} 天；测试周安排在 ${testWeeks.join('、') || '—'}。建议用同距离测试或控制跑复核当前能力，复测结果只生成建议，不会自动改变训练强度。</p>
      <div class="hero-actions"><button class="btn ghost" data-px="ability">补充近期成绩</button></div>
    </div>
    <div class="card">
      <div class="card-row"><b>手动调整</b><span class="muted small">${manual ? manual + ' 处' : '无'}</span></div>
      <p class="small muted" style="margin:6px 0 10px">手动改课单独保存，不会改坏原计划；也可以一次还原为自动安排。${manual ? `当前有 ${manual} 节课被手动修改。` : '点任意一节课的「编辑这节课」可以改类型、距离、配速与说明。'}</p>
      <div class="hero-actions"><button class="btn ghost" data-px="restore" ${manual ? '' : 'disabled'}>还原全部手动调整</button></div>
    </div>
  </div>`
}

/* ------------------------------------------------------------------ 弹层：缺训 */
function openAbsenceSheet() {
  const plan = activePlan()
  if (!plan) { WERUN.toast('还没有激活的训练计划', { type: 'warn' }); return }
  WERUN.sheet({
    title: '记录缺训并暂停课程',
    body: `<label class="field-label">原因</label>
      <div class="scale-row" id="abReason">${ABSENCE_REASONS.map((r) => `<button type="button" data-r="${r.id}">${r.label}</button>`).join('')}</div>
      <label class="field-label">预计天数</label>
      <div class="scale-row" id="abDays">${['不超过 7 天', '8—14 天', '超过 14 天'].map((d) => `<button type="button" data-d="${d}">${d}</button>`).join('')}</div>
      <label class="field-label">说明（选填）</label>
      <textarea id="abNote" rows="3" placeholder="例如：发烧 3 天，已退烧"></textarea>
      <p class="muted-note" style="margin-top:10px">缺训课程会被跳过且不会堆到计划末尾；生病或伤痛的离训天数只用于记录，不代表已经恢复。</p>`,
    actions: '<button class="btn ghost" data-cancel>取消</button><button class="btn" data-save>记录并暂停课程</button>',
    onMount(el, close) {
      let reason = null
      let days = null
      el.querySelectorAll('#abReason [data-r]').forEach((b) => {
        b.onclick = () => { reason = b.dataset.r; el.querySelectorAll('#abReason button').forEach((x) => x.classList.toggle('on', x === b)) }
      })
      el.querySelectorAll('#abDays [data-d]').forEach((b) => {
        b.onclick = () => { days = b.dataset.d; el.querySelectorAll('#abDays button').forEach((x) => x.classList.toggle('on', x === b)) }
      })
      el.querySelector('[data-cancel]').onclick = () => close()
      el.querySelector('[data-save]').onclick = () => {
        if (!reason) { WERUN.toast('请选择原因', { type: 'warn' }); return }
        close()
        const r = ABSENCE_REASONS.find((x) => x.id === reason)
        const plan = activePlan()
        const log = loadAbsence()
        log.unshift({ date: WERUN.todayKey(), reason: reason, reasonLabel: r.label, days: days || '未填写', note: (el.querySelector('#abNote') || {}).value || '', at: Date.now() })
        WERUN.store.set(ABSENCE_KEY, log.slice(0, 40))
        // 顺延：把计划起点后移（缺训天数不明时按 1 天）
        const shift = days === '8—14 天' ? 10 : days === '超过 14 天' ? 14 : 3
        updateActivePlan((p) => {
          const start = new Date(p.cfg.startDate + 'T12:00:00')
          start.setDate(start.getDate() + shift)
          p.cfg.startDate = isoLocal(start)
          p.start = isoLocal(start)
        })
        WERUN.invalidate('plan', 'today')
        refreshPlanView()
        WERUN.toast(`已暂停课程，计划顺延 ${shift} 天；恢复前请完成回归评估`)
      }
    },
  })
}

/* ------------------------------------------------------------------ 弹层：回归 */
function openReturnSheet() {
  const questions = [
    { id: 'fever', text: '当前是否发热', warn: '发热时暂停训练，退热且症状改善后再评估。' },
    { id: 'chest', text: '是否有胸痛、胸闷或异常气短', warn: '出现胸部或心血管警示症状，停止训练并尽快接受医疗评估。' },
    { id: 'syncope', text: '是否有晕厥、明显心悸等警示症状', warn: '出现晕厥或明显心悸，先就医。' },
    { id: 'walk', text: '能否无加重步行 30 分钟', warn: '先完成至少 30 分钟且症状不加重的步行测试，再决定是否进阶。' },
    { id: 'gait', text: '疼痛是否改变步态', warn: '疼痛已影响动作，停止跑步并退回无痛活动阶段。' },
    { id: 'improve', text: '症状是否已稳定改善超过 24 小时', warn: '症状尚未稳定改善满 24 小时，保持当前阶段。' },
  ]
  WERUN.sheet({
    title: '回归评估',
    body: `<p class="small muted" style="margin:0 0 10px">请如实确认。发热、胸部不适或心血管警示症状会停止自动复跑建议。</p>
      ${questions.map((q) => `<label class="menu-row" style="cursor:pointer"><input type="checkbox" data-q="${q.id}" style="width:auto;margin-right:8px" /><span class="mr-t" style="font-weight:500">${esc(q.text)}</span></label>`).join('')}
      <p class="muted-note" style="margin-top:10px">全部勾选＝通过；任一未勾选＝需要退阶或暂停。本功能不能替代诊断。</p>`,
    actions: '<button class="btn ghost" data-cancel>取消</button><button class="btn" data-save>评估并调整后续课程</button>',
    onMount(el, close) {
      el.querySelector('[data-cancel]').onclick = () => close()
      el.querySelector('[data-save]').onclick = () => {
        const checked = {}
        el.querySelectorAll('[data-q]').forEach((c) => { checked[c.dataset.q] = c.checked })
        const failed = questions.filter((q) => !checked[q.id])
        close()
        let level, text
        if (!checked.fever) { level = '暂停'; text = '当前有发热，暂停训练；退热且症状改善后重新评估。' }
        else if (!checked.chest || !checked.syncope) { level = '停止跑步并寻求评估'; text = '出现胸部或心血管警示症状，停止训练并尽快接受医疗评估。' }
        else if (!checked.gait) { level = '退回上一阶段'; text = '疼痛已影响动作或超过可接受范围，停止跑步并退回无痛活动阶段。' }
        else if (!checked.walk) { level = '保持当前阶段'; text = '跑走测试未通过，退回步行阶段。' }
        else if (!checked.improve) { level = '保持当前阶段'; text = '症状尚未稳定改善满 24 小时，保持当前阶段，不因缺训天数直接复跑。' }
        else { level = '可以进阶一级'; text = '症状和功能标准通过，可进阶一级；本次训练后及次晨重新评估。' }
        const log = loadReturn()
        log.unshift({ date: WERUN.todayKey(), level, text, failed: failed.map((f) => f.text), at: Date.now() })
        WERUN.store.set(RETURN_KEY, log.slice(0, 20))
        if (level === '暂停' || level === '停止跑步并寻求评估' || level === '退回上一阶段') {
          updateActivePlan((p) => {
            const today = WERUN.startOfDay(new Date())
            let i = 0
            for (const w of p.list) {
              for (const d of w.days) {
                const date = addDays(today, i++)
                if (date < today || d.type === 'REST') continue
                d.title = '步行 30 分钟（回归阶段）'
                d.detail = '保持可以轻松对话的步行强度；过程中、结束后和次日早晨都不应出现症状加重。'
                d.type = 'E'; d.pace = '—'; d.km = 3
              }
            }
          })
          WERUN.toast('已暂停跑步，后续课程改为回归步行；请尽快就医评估', { type: 'warn', ms: 6000 })
        } else if (level === '保持当前阶段') {
          WERUN.toast('保持当前阶段，完成跑中、跑后和次晨反应记录后再进阶')
        } else {
          WERUN.toast('评估通过，可进阶一级；本次训练后及次晨重新评估')
        }
        WERUN.invalidate('plan', 'today')
        refreshPlanView()
      }
    },
  })
}

function refreshPlanView() {
  WERUN.invalidate('plan', 'today', 'records')
  if (currentView === 'plan') {
    const fn = WERUN.views.plan
    if (fn) fn()
  } else if (currentView === 'today') WERUN.views.today()
}

/* ------------------------------------------------------------------ 单课编辑 */
WERUN.openDayEditor = function openDayEditor(dateKey) {
  const plan = activePlan()
  if (!plan) { WERUN.toast('还没有激活的计划', { type: 'warn' }); return }
  const date = new Date(dateKey + 'T12:00:00')
  const hit = planDayFor(plan, date)
  if (!hit) { WERUN.toast('没有找到这一天的课程', { type: 'warn' }); return }
  const day = hit.week.days[hit.dayIdx]
  const ck = loadCheckins()
  if (ck[dateKey] && ck[dateKey].done) { WERUN.toast('这节课已经完成，不能再修改课程内容', { type: 'warn' }); return }
  const types = [['E', '轻松跑'], ['L', '长距离'], ['Q1', '质量课 1'], ['Q2', '质量课 2'], ['REST', '休息']]
  WERUN.sheet({
    title: `编辑课程 · ${dateKey}`,
    body: `
      <label class="field-label">课程类型</label>
      <select id="deType">${types.map(([v, n]) => `<option value="${v}" ${day.type === v ? 'selected' : ''}>${n}</option>`).join('')}</select>
      <label class="field-label">课程名称</label>
      <input id="deTitle" value="${esc(day.title || '')}" />
      <div class="form-grid-2">
        <div><label class="field-label">距离 (km)</label><input id="deKm" type="number" step="0.2" min="0" value="${day.km || 0}" /></div>
        <div><label class="field-label">配速区</label>
          <select id="dePace">${['E', 'M', 'T', 'I', 'R', '—'].map((p) => `<option value="${p}" ${day.pace === p ? 'selected' : ''}>${p === '—' ? '按体感' : p + ' ' + paceLabel(p)}</option>`).join('')}</select></div>
      </div>
      <label class="field-label">执行说明</label>
      <textarea id="deDetail" rows="3">${esc(day.detail || '')}</textarea>
      <p class="muted-note" style="margin-top:10px">手动修改会单独保存，不会改坏原计划；修改后可用「还原全部手动调整」恢复自动安排。</p>`,
    actions: '<button class="btn ghost" data-cancel>取消</button><button class="btn" data-save>保存调整</button>',
    onMount(el, close) {
      el.querySelector('[data-cancel]').onclick = () => close()
      el.querySelector('[data-save]').onclick = () => {
        const type = el.querySelector('#deType').value
        const km = Math.max(0, Number(el.querySelector('#deKm').value) || 0)
        const pace = el.querySelector('#dePace').value
        const title = el.querySelector('#deTitle').value.trim() || '自定义课程'
        const detail = el.querySelector('#deDetail').value.trim()
        close()
        snapshotDay(day)
        updateActivePlan((p) => {
          const h = planDayFor(p, date)
          if (!h) return
          const d = h.week.days[h.dayIdx]
          d.type = type
          d.title = type === 'REST' ? '休息' : title
          d.km = type === 'REST' ? 0 : km
          d.pace = type === 'REST' ? '—' : pace
          d.detail = type === 'REST' ? (detail || '手动改为休息') : detail
          d.manuallyAdjusted = true
          h.week.km = Math.round(h.week.days.reduce((s, x) => s + (x.km || 0), 0) * 10) / 10
        })
        WERUN.invalidate('plan', 'today')
        refreshPlanView()
        WERUN.toast('课程已调整')
      }
    },
  })
}

function snapshotDay(day) {
  WERUN.store.set('plan.dayUndo', { at: Date.now(), day: JSON.parse(JSON.stringify(day)) })
}

WERUN.restoreAutoPlan = function restoreAutoPlan() {
  WERUN.confirm({ title: '还原全部手动调整？', body: '会清除所有手动改课，恢复生成时的自动安排；已完成课程的打卡记录不受影响。', ok: '全部还原', danger: true }).then((ok) => {
    if (!ok) return
    const plan = activePlan()
    if (!plan) return
    const regenerated = generatePlan({
      goal: plan.goal, raceDate: new Date(plan.cfg.raceDate + 'T12:00:00'), startDate: new Date(plan.cfg.startDate + 'T12:00:00'),
      weeklyKm: plan.cfg.weeklyKm, targetSec: plan.cfg.targetSec, days: plan.cfg.days, sessions: plan.cfg.sessions,
      focus: plan.cfg.focus, recovery: plan.cfg.recovery, cycleDays: plan.cfg.cycleDays, system: plan.cfg.system,
    })
    if (!regenerated) { WERUN.toast('还原失败', { type: 'warn' }); return }
    generatedPlanReplace(plan.id, regenerated)
    WERUN.invalidate('plan', 'today')
    refreshPlanView()
    WERUN.toast('已还原自动课表')
  })
}

function generatedPlanReplace(planId, fresh) {
  const store = loadPlanStore()
  const idx = (store.plans || []).findIndex((p) => p.id === planId)
  if (idx < 0) return false
  fresh.id = planId
  fresh.name = store.plans[idx].name
  store.plans[idx] = fresh
  return savePlanStore(store)
}

function sendWatchHtml() {
  const standalone = typeof isStandalone === 'function' && isStandalone()
  return `<div class="grid g-2">
    <div class="card">
      <div class="card-row"><b>高驰 COROS 一键直推</b><span class="badge">官方 MCP</span></div>
      <p class="small muted" style="margin:6px 0 10px">登录高驰后，把整份计划逐节创建并排期到 COROS 日历（仅今天起 90 天内）；高驰 App 同步后手表可见。授权在高驰官方页面完成，不经过密码。</p>
      <div class="hero-actions">
        <button class="btn" data-px="coros-send" ${standalone ? 'disabled title="单文件版无法直连 DSH，请用 FIT 导出"' : ''}>发送整份计划到高驰</button>
        <button class="btn ghost" data-px="coros-check">检查连接状态</button>
        <button class="btn ghost" data-nav="login">去登录高驰</button>
      </div>
      <div id="corosSendOut" class="muted-note" style="margin-top:8px">${standalone ? '当前是单文件版（file://）：无法访问本机 DSH，请用右侧 FIT 导出，或把网页版部署到 DSH 后使用直推。' : '需要 DSH 正在运行且已登录高驰；未连接时会提示先授权。'}</div>
    </div>
    <div class="card">
      <div class="card-row"><b>导出 FIT 文件</b><span class="badge">任意手表</span></div>
      <p class="small muted" style="margin:6px 0 10px">每节课导出一个 .fit 训练文件，包含热身、主课、组间恢复与放松步骤；可导入高驰、佳明等支持训练课的手表。</p>
      <div class="hero-actions">
        <button class="btn ghost" data-px="fit-zip">导出整份计划 FIT ZIP</button>
        <button class="btn ghost" data-px="fit-single">导出下一节课 FIT</button>
      </div>
      <p class="muted-note" style="margin-top:8px">也可以在上方每周课表里逐节点「发到手表」；ZIP 解压后按日期导入即可。</p>
    </div>
  </div>`
}

function nextSessionOf(plan) {
  if (!plan) return null
  const today = WERUN.startOfDay(new Date())
  const cycle = Number(plan.cfg && plan.cfg.cycleDays) || 7
  const start = mondayOnOrAfter(new Date(plan.cfg.startDate + 'T12:00:00'))
  for (let wi = 0; wi < plan.list.length; wi++) {
    for (let di = 0; di < plan.list[wi].days.length; di++) {
      const d = plan.list[wi].days[di]
      if (d.type === 'REST') continue
      const date = addDays(start, wi * cycle + di)
      if (date >= today) return { day: d, date, week: plan.list[wi] }
    }
  }
  return null
}

function pushSingleFit() {
  const plan = activePlan()
  const next = nextSessionOf(plan)
  if (!plan || !next) { WERUN.toast('没有可导出的未来课程', { type: 'warn' }); return }
  const steps = workoutStepsFromSession(next.day)
  const bytes = fitWorkoutBytes(`${next.day.title}`, steps)
  const blob = new Blob([bytes], { type: 'application/octet-stream' })
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = `WERUN-${isoLocal(next.date)}-${String(next.day.title).replace(/[\\/:*?"<>|\s]/g, '_')}.fit`
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(a.href), 3000)
  WERUN.toast('已导出下一节课 FIT 文件')
}

async function checkCoros() {
  const out = document.getElementById('corosSendOut')
  if (!out) return
  out.textContent = '正在检查高驰连接…'
  try {
    if (typeof corosUrl !== 'function') throw new Error('当前环境不支持')
    const res = await fetch(corosUrl('/coros/status'), { signal: typeof corosAbort === 'function' ? corosAbort() : undefined })
    if (!res.ok) throw new Error('HTTP ' + res.status)
    const st = await res.json()
    if (st && st.connected) {
      out.textContent = `已连接高驰${st.expiresAt ? '，授权有效至 ' + new Date(st.expiresAt).toLocaleString() : ''}。可以发送整份计划。`
      out.style.color = ''
    } else {
      out.textContent = '尚未连接高驰：点「去登录高驰」完成官方授权后再回来发送。'
      out.style.color = 'var(--warn)'
    }
  } catch (e) {
    out.textContent = '无法连接本机 DSH（高驰插件）：' + (e && e.message ? e.message : e) + '。请确认 DSH 正在运行，或改用 FIT 导出。'
    out.style.color = 'var(--warn)'
  }
}

/* ------------------------------------------------------------------ 计划页增强 */
function planExtrasHtml() {
  const plan = activePlan() || WERUN.lastPlan
  if (!plan) {
    return `<h2>计划总览</h2>
      <div class="card"><p class="small muted" style="margin:0">还没有激活的训练计划。生成课表后，这里会显示阶段进度、本周七日与训练依据。</p></div>`
  }
  const profile = abilityProfile()
  const h = loadHrSettings()
  return `
    <h2>计划总览</h2>
    ${weekOverviewHtml(plan)}
    <h2>发送到手表</h2>
    ${sendWatchHtml()}
    <h2>${(Number(plan.cycleDays) || 7) === 7 ? '本周七日' : '本周期安排'}</h2>
    ${weekListHtml(plan)}
    <h2>训练依据与分析</h2>
    <div class="grid g-2">
      <div class="card">
        <div class="card-row"><b>周计划剂量趋势（估算）</b><span class="muted small">周跑量 km</span></div>
        <div style="margin-top:10px">${doseTrendHtml(plan)}</div>
      </div>
      <div class="card">
        <div class="card-row"><b>训练类型分布</b><span class="muted small">按距离占比</span></div>
        <div style="margin-top:10px">${typeDistributionHtml(plan)}</div>
      </div>
      <div class="card">
        <div class="card-row"><b>心率训练区间</b><span class="muted small">最大心率 ${h.maxHr} bpm</span></div>
        <table class="tbl" style="margin-top:10px">
          <thead><tr><th>区间</th><th>心率</th><th>配速</th></tr></thead>
          <tbody>
            <tr><td>E</td><td>${Math.round(h.maxHr * 0.6)}–${Math.round(h.maxHr * 0.7)}</td><td>${fmtPace(PACE.E[0])}–${fmtPace(PACE.E[1])}</td></tr>
            <tr><td>M</td><td>${Math.round(h.maxHr * 0.7)}–${Math.round(h.maxHr * 0.8)}</td><td>${fmtPace(PACE.M)}</td></tr>
            <tr><td>T</td><td>${Math.round(h.maxHr * 0.8)}–${Math.round(h.maxHr * 0.9)}</td><td>${fmtPace(PACE.T)}</td></tr>
            <tr><td>I</td><td>${Math.round(h.maxHr * 0.9)}–${Math.round(h.maxHr * 0.98)}</td><td>${fmtPace(PACE.I)}</td></tr>
            <tr><td>R</td><td>${Math.round(h.maxHr * 0.98)}–${h.maxHr}</td><td>${fmtPace(PACE.R)}</td></tr>
          </tbody>
        </table>
      </div>
      <div class="card">
        <div class="card-row"><b>能力画像</b><span class="badge">${esc(profile.type)}</span></div>
        <p class="small" style="margin:8px 0 4px">${esc(profile.text)}</p>
        <p class="muted-note">短期 VDOT ${profile.vShort != null ? profile.vShort.toFixed(0) : '—'} · 长距离 VDOT ${profile.vLong != null ? profile.vLong.toFixed(0) : '—'} · 当前综合 ${ABILITY.vdot.toFixed(1)}</p>
      </div>
    </div>
    <h2>安全审查</h2>
    ${safetyHtml(plan)}
    <h2>阶段复测</h2>
    ${retestHtml(plan)}
    <h2>缺训与回归</h2>
    ${absenceHtml()}
    <h2>导出与分享</h2>
    <div class="card">
      <p class="small muted" style="margin:0 0 10px">导出不影响本机数据；打印时会自动隐藏导航与按钮。</p>
      <div class="hero-actions">
        <button class="btn ghost" data-px="print">打印 / 另存为 PDF</button>
        <button class="btn ghost" data-px="json">导出 JSON</button>
        <button class="btn ghost" data-px="csv">导出 CSV</button>
        <button class="btn ghost" data-px="share">复制课表摘要</button>
      </div>
    </div>`
}

/* ------------------------------------------------------------------ 课表库 */
WERUN.views.templates = function renderTemplates() {
  const el = $('view-templates')
  const store = loadPlanStore()
  const plans = store.plans || []
  el.innerHTML = `
    ${WERUN.pageHead({
      eyebrow: 'TEMPLATES', title: '我的课表库', back: 'plan',
      desc: `保存课程结构和执行说明，不含日期、完成进度和训练反馈。当前 ${plans.length} 份，本机保存，不限份数。`,
      actions: `<button class="btn ghost" data-tpl="save">保存当前计划</button>`,
    })}
    ${plans.length ? plans.map((p) => {
      const runs = p.list ? p.list.reduce((s, w) => s + w.days.filter((d) => d.type !== 'REST').length, 0) : 0
      const quality = p.list ? p.list.reduce((s, w) => s + w.days.filter((d) => d.type === 'Q1' || d.type === 'Q2').length, 0) : 0
      return `<div class="rec-item" style="margin-bottom:8px">
        <div class="rec-top"><b>${esc(p.name)}</b>${store.current === p.id ? '<span class="badge solid">当前使用</span>' : ''}</div>
        <div class="rec-metrics"><span>${runs} 节训练</span><span>${quality} 节强度</span><span>周均 ${Math.round((p.list || []).reduce((s, w) => s + w.km, 0) / Math.max(1, (p.list || []).length))} km</span></div>
        <div class="rec-actions">
          <button class="rec-link" data-use="${esc(p.id)}">使用这份课表</button>
          <button class="rec-link" data-rename="${esc(p.id)}">改名</button>
          <button class="rec-link" data-tpl-json="${esc(p.id)}">导出</button>
          <button class="rec-link" data-tpl-del="${esc(p.id)}">删除</button>
        </div>
      </div>`
    }).join('') : WERUN.empty({ icon: 'plan', title: '课表库还是空的', desc: '在「训练计划」生成课表后点「保存到课表库」，即可在这里复用同一套课程结构。' })}
    <p class="muted-note" style="margin-top:10px">课表库保存的是课程结构，不含日期、完成进度与训练反馈；复用时会从下周一开始重新排期。</p>
  `
  el.querySelectorAll('[data-use]').forEach((b) => {
    b.onclick = () => {
      const store = loadPlanStore()
      const p = store.plans.find((x) => x.id === b.dataset.use)
      if (!p) { WERUN.toast('课表不存在', { type: 'warn' }); return }
      store.current = p.id
      savePlanStore(store)
      WERUN.invalidate('plan', 'today', 'templates')
      WERUN.toast(`已启用「${p.name}」`)
      WERUN.go('plan')
    }
  })
  el.querySelectorAll('[data-rename]').forEach((b) => {
    b.onclick = async () => {
      const store = loadPlanStore()
      const p = store.plans.find((x) => x.id === b.dataset.rename)
      if (!p) return
      const name = await WERUN.prompt({ title: '课表名称', label: '名称', value: p.name, ok: '保存' })
      if (!name) return
      p.name = name
      savePlanStore(store)
      WERUN.invalidate('templates', 'plan')
      WERUN.views.templates()
      WERUN.toast('名称已更新')
    }
  })
  el.querySelectorAll('[data-tpl-del]').forEach((b) => {
    b.onclick = async () => {
      const ok = await WERUN.confirm({ title: '删除这份课表？', body: '删除后无法恢复，但不会影响训练记录。', ok: '删除', danger: true })
      if (!ok) return
      const store = loadPlanStore()
      store.plans = store.plans.filter((x) => x.id !== b.dataset.tplDel)
      if (store.current === b.dataset.tplDel) store.current = store.plans[0] ? store.plans[0].id : null
      savePlanStore(store)
      WERUN.invalidate('templates', 'plan', 'today')
      WERUN.views.templates()
      WERUN.toast('课表已删除')
    }
  })
  el.querySelectorAll('[data-tpl-json]').forEach((b) => {
    b.onclick = () => {
      const p = (loadPlanStore().plans || []).find((x) => x.id === b.dataset.tplJson)
      if (!p) return
      download('werun-template.json', JSON.stringify({ name: p.name, goal: p.goal, weeks: p.list.length, plan: p }, null, 2), 'application/json')
      WERUN.toast('已开始下载')
    }
  })
  const saveBtn = el.querySelector('[data-tpl="save"]')
  if (saveBtn) saveBtn.onclick = () => {
    const p = activePlan()
    if (!p) { WERUN.toast('当前没有可保存的训练计划', { type: 'warn' }); return }
    savePlanToLibrary(p)
    WERUN.invalidate('templates', 'plan')
    WERUN.views.templates()
    WERUN.toast('已保存到课表库')
  }
}

/* ------------------------------------------------------------------ 注册 */
const basePlanRender = renderPlan

function bindPlanExtras(host) {
  host.querySelectorAll('[data-nav]').forEach((b) => { b.onclick = () => WERUN.go(b.dataset.nav) })
  host.querySelectorAll('[data-pday]').forEach((b) => {
    b.onclick = () => {
      if (WERUN.todayHelpers && WERUN.todayHelpers.openDaySheet) WERUN.todayHelpers.openDaySheet(b.dataset.pday)
      else WERUN.go('today')
    }
  })
  host.querySelectorAll('[data-px]').forEach((b) => {
    b.onclick = () => {
      const k = b.dataset.px
      if (k === 'reset') {
        WERUN.confirm({ title: '重置当前计划进度？', body: '会清除本计划的打卡记录，训练记录不受影响。', ok: '确认重置', danger: true }).then((ok) => {
          if (!ok) return
          const plan = activePlan()
          if (!plan) return
          const c = loadCheckins()
          for (const key of Object.keys(c)) {
            if (c[key] && c[key].plan === plan.name) delete c[key]
          }
          saveCheckins(c)
          WERUN.invalidate('plan', 'today')
          refreshPlanView()
          WERUN.toast('计划进度已重置')
        })
      } else if (k === 'absence') openAbsenceSheet()
      else if (k === 'resume') {
        const log = loadAbsence()
        if (log.length) { log.shift(); WERUN.store.set(ABSENCE_KEY, log); refreshPlanView(); WERUN.toast('已提前恢复课表') }
      } else if (k === 'return') openReturnSheet()
      else if (k === 'ability') { if (typeof openAbilitySheet === 'function') openAbilitySheet() }
      else if (k === 'restore') WERUN.restoreAutoPlan()
      else if (k === 'coros-check') checkCoros()
      else if (k === 'coros-send') {
        const btn = document.getElementById('exportZip')
        if (btn) {
          btn.click()
          const out = document.getElementById('corosSendOut')
          if (out) { out.textContent = '已触发发送，进度见训练计划上方的发送说明。'; out.style.color = '' }
        } else WERUN.toast('找不到发送入口，请刷新后重试', { type: 'warn' })
      } else if (k === 'fit-zip') {
        const p = activePlan() || WERUN.lastPlan
        if (!p) { WERUN.toast('还没有可导出的计划', { type: 'warn' }); return }
        if (typeof downloadPlanZip !== 'function') { WERUN.toast('当前环境不支持导出', { type: 'warn' }); return }
        downloadPlanZip(p)
        WERUN.toast('已开始下载整份计划 FIT ZIP')
      } else if (k === 'fit-single') pushSingleFit()
      else if (k === 'print') window.print()
      else if (k === 'json') {
        const p = activePlan() || WERUN.lastPlan
        if (!p) return
        download('werun-plan.json', JSON.stringify(p, null, 2), 'application/json')
      } else if (k === 'csv') {
        const p = activePlan() || WERUN.lastPlan
        if (!p) return
        const rows = ['周,阶段,日期,星期,课程,类型,距离km,配速']
        const cycle = Number(p.cfg && p.cfg.cycleDays) || 7
        const start = mondayOnOrAfter(new Date(p.cfg.startDate + 'T12:00:00'))
        for (const w of p.list) {
          w.days.forEach((d, i) => {
            const date = addDays(start, (w.index - 1) * cycle + i)
            rows.push([w.index, phaseNameOf(w.phase), isoLocal(date), d.day || DAY_NAMES[i], `"${d.title}"`, d.type, d.km || 0, d.pace || ''].join(','))
          })
        }
        download('werun-plan.csv', rows.join('\n'), 'text/csv')
      } else if (k === 'share') {
        const p = activePlan() || WERUN.lastPlan
        if (!p) return
        const text = `WERUN 训练计划：${p.name || `${GOALS[p.goal].label} 计划`}，共 ${p.list.length} 周，总跑量约 ${Math.round(p.list.reduce((s, w) => s + w.km, 0))} km。`
        WERUN.copy(text)
      }
    }
  })
}

/** 只刷新计划页下半部分（生成/保存/切换课表后），不打断上方向导 */
WERUN.refreshPlanExtras = function refreshPlanExtras() {
  const host = document.getElementById('planExtras')
  if (!host) return
  host.innerHTML = planExtrasHtml()
  bindPlanExtras(host)
}

WERUN.views.plan = function renderPlanWithExtras() {
  basePlanRender()
  const el = $('view-plan')
  if (!el) return
  const host = document.createElement('div')
  host.id = 'planExtras'
  host.innerHTML = planExtrasHtml()
  el.appendChild(host)
  bindPlanExtras(host)
}

if (typeof document !== 'undefined' && document.addEventListener) {
  document.addEventListener('werun:plan-updated', () => {
    if (typeof currentView !== 'undefined' && currentView === 'plan') WERUN.refreshPlanExtras()
  })
}
