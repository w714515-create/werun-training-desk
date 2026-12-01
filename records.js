/* =========================================================================
 * WERUN · 记录
 * 运动记录总入口：记录列表、训练洞察、数据工具、手动添加、活动详情、训练复盘
 * 对应竞品 pages/records/index
 * ========================================================================= */
'use strict'

const WORKOUT_KEY = 'workouts'
const KCAL_PER_KG_KM = 1.036

function loadWorkouts() {
  const list = WERUN.store.get(WORKOUT_KEY, [])
  return Array.isArray(list) ? list : []
}
function saveWorkouts(list) {
  return WERUN.store.set(WORKOUT_KEY, list.slice(0, 500))
}

function synthWorkout(w) {
  const sec = Math.round((Number(w.minutes) || 0) * 60)
  const dist = Math.round((Number(w.km) || 0) * 1000)
  const paceSec = dist > 0 && sec > 0 ? Math.round(sec / (dist / 1000)) : null
  return {
    id: w.id,
    start: Math.round(new Date((w.date || WERUN.todayKey()) + 'T12:00:00').getTime() / 1000),
    startLocal: (w.date || WERUN.todayKey()) + 'T12:00:00',
    sport: 1, sportName: 'running', subSportName: '',
    device: w.source || '手动记录',
    duration: sec, durationFmt: fmtDur(sec),
    distance: dist, avgHr: w.avgHr || null, maxHr: w.maxHr || null,
    avgCadence: w.cadence || null, avgPace: paceSec ? fmtPace(paceSec) : '—',
    ascent: null, descent: null, calories: w.kcal || null,
    recordCount: 0, lapCount: 0, local: true,
    title: w.title || '', note: w.note || '', source: w.source || '手动记录',
  }
}

function allRecords() {
  return sortActs(ALL.concat(loadWorkouts().map(synthWorkout)))
}

WERUN.recentActivities = function recentActivities(n = 6) {
  return allRecords().slice(0, n)
}

WERUN.addWorkout = function addWorkout(w) {
  const list = loadWorkouts()
  const entry = {
    id: WERUN.uid('w'),
    date: w.date || WERUN.todayKey(),
    type: w.type || 'run',
    title: w.title || '训练',
    km: Math.round((Number(w.km) || 0) * 100) / 100,
    minutes: Math.round(Number(w.minutes) || 0),
    note: w.note || '',
    source: w.source || '手动记录',
    at: Date.now(),
    track: Array.isArray(w.track) ? w.track.slice(0, 4000) : [],
  }
  list.unshift(entry)
  if (!saveWorkouts(list)) { WERUN.toast('本机存储已满，训练记录未能保存，请先删除部分历史记录', { type: 'warn', ms: 5000 }); return null }
  WERUN.invalidate('records', 'today', 'analysis', 'profile')
  if (currentView === 'records') WERUN.views.records()
  if (currentView === 'today') WERUN.views.today()
  return entry.id
}

WERUN.openActivity = function openActivity(id) {
  const a = ALL.find((x) => x.id === id)
  if (a) {
    WERUN.go('data')
    setTimeout(() => { if (typeof selectActivity === 'function') selectActivity(a) }, 40)
    return
  }
  const w = loadWorkouts().find((x) => x.id === id)
  if (w) openWorkoutSheet(w)
}

/* ------------------------------------------------------------------ 指标 */
function activityLoad(a) {
  const min = (a.duration || 0) / 60
  if (!min) return 0
  const maxHr = typeof loadHrSettings === 'function' ? loadHrSettings().maxHr : 185
  const hr = a.avgHr || Math.round(maxHr * 0.72)
  return min * Math.pow(hr / maxHr, 2) * 10
}

function acwr(records) {
  const now = Date.now() / 1000
  let acute = 0
  let chronic = 0
  let earliest = now
  for (const a of records) {
    const age = now - (a.start || 0)
    if (age > 28 * 86400) continue
    earliest = Math.min(earliest, a.start || now)
    const load = activityLoad(a)
    if (age <= 7 * 86400) acute += load
    chronic += load
  }
  const chronicAvg = chronic / 4
  const historyDays = Math.round((now - earliest) / 86400)
  if (!chronicAvg) return { ratio: null, acute, chronic: chronicAvg, historyDays, state: 'insufficient' }
  const ratio = acute / chronicAvg
  const state = ratio >= 1.5 ? 'high' : ratio >= 1.3 ? 'elevated' : ratio >= 0.8 ? 'good' : 'low'
  return { ratio, acute, chronic: chronicAvg, historyDays, state }
}

const ACWR_STATE = {
  low: { label: '负荷偏低', note: '可以逐步加量，每周 +5%–10%' },
  good: { label: '状态良好', note: '负荷与体能匹配，按计划推进' },
  elevated: { label: '负荷偏高', note: '注意恢复，别再叠加质量课' },
  high: { label: '过度训练风险', note: '本周降量 20%–30%，优先睡眠' },
  insufficient: { label: '数据积累中', note: '约需 3 周有效记录' },
}

function fatigueIndex() {
  const daily = (WERUN.todayHelpers && WERUN.todayHelpers.dailyStatus()) || {}
  const keys = Object.keys(daily).sort().slice(-7)
  if (!keys.length) return null
  let sum = 0
  let n = 0
  let lastAt = 0
  for (const k of keys) {
    const r = daily[k]
    const fatigue = Number(r.fatigue)
    const soreness = Number(r.soreness)
    const sleep = Number(r.sleep)
    if (Number.isFinite(fatigue)) { sum += fatigue * 20; n++ }
    if (Number.isFinite(soreness)) { sum += soreness * 5; n++ }
    if (Number.isFinite(sleep)) { sum += (5 - sleep) * 12.5; n++ }
    lastAt = Math.max(lastAt, r.at || 0)
  }
  if (!n) return null
  return { value: Math.round(sum / n), hoursAgo: lastAt ? Math.round((Date.now() - lastAt) / 3600000) : null }
}

function hrBaseline(records) {
  const runs = records.filter((a) => a.avgHr && a.avgPace && (a.distance || 0) >= 3000)
  if (runs.length < 6) return { state: 'insufficient', text: `同等配速样本不足（需 6 次以上，当前 ${runs.length} 次）` }
  const paceSec = (a) => {
    const m = /^(\d+):(\d+)$/.exec(String(a.avgPace || ''))
    return m ? Number(m[1]) * 60 + Number(m[2]) : null
  }
  const recent = runs.slice(0, 6)
  const base = runs.slice(6, 18)
  const diffs = []
  for (const r of recent) {
    const p = paceSec(r)
    if (!p) continue
    const peers = base.filter((b) => {
      const bp = paceSec(b)
      return bp && Math.abs(bp - p) <= 12
    })
    if (peers.length < 2) continue
    const peerHr = peers.reduce((s, b) => s + b.avgHr, 0) / peers.length
    diffs.push(r.avgHr - peerHr)
  }
  if (!diffs.length) return { state: 'insufficient', text: '近期缺少同等配速的历史样本' }
  const delta = diffs.reduce((a, b) => a + b, 0) / diffs.length
  const state = delta >= 5 ? 'alert' : delta >= 2.5 ? 'watch' : delta <= -2.5 ? 'improving' : 'stable'
  return {
    state, delta: Math.round(delta * 10) / 10, samples: diffs.length,
    text: `同等配速下平均心率比基线${delta >= 0 ? '高' : '低'} ${Math.abs(delta).toFixed(1)} bpm（${diffs.length} 组匹配样本）`,
    zone: { alert: '预警', watch: '需关注', stable: '稳定', improving: '改善中' }[state],
  }
}

const FOODS = [
  { name: '米饭', icon: '🍚', kcal: 174, unit: '碗' },
  { name: '鸡蛋', icon: '🥚', kcal: 70, unit: '个' },
  { name: '香蕉', icon: '🍌', kcal: 90, unit: '根' },
  { name: '全麦面包', icon: '🍞', kcal: 80, unit: '片' },
  { name: '牛奶', icon: '🥛', kcal: 130, unit: '杯（250ml）' },
  { name: '鸡胸肉', icon: '🍗', kcal: 165, unit: '100g' },
  { name: '苹果', icon: '🍎', kcal: 95, unit: '个' },
  { name: '可乐', icon: '🥤', kcal: 140, unit: '罐（330ml）' },
]

function recordKcal(a) {
  if (a.calories) return Math.round(a.calories)
  const km = (a.distance || 0) / 1000
  if (!km) return 0
  const kg = (PROFILE && PROFILE.weightKg) || 65
  return Math.round(km * kg * KCAL_PER_KG_KM)
}

function sourceTag(a) {
  if (a.local) return a.source || '手动记录'
  if (a.imported) return '手表导入'
  return 'COROS 官方数据'
}

function matchStateFor(a) {
  const plan = typeof activePlan === 'function' ? activePlan() : null
  if (!plan) return null
  const date = new Date((a.start || 0) * 1000)
  const hit = planDayFor(plan, date)
  if (!hit) return null
  const day = hit.week.days[hit.dayIdx]
  if (!day || day.type === 'REST') return null
  const km = (a.distance || 0) / 1000
  const target = Number(day.km) || 0
  if (!target) return { day, hit, status: 'partial', text: '已关联这堂课' }
  const ratio = km / target
  const status = ratio >= 0.9 ? 'complete' : ratio >= 0.6 ? 'partial' : 'attempted'
  return {
    day, hit, status, ratio,
    text: status === 'complete' ? '已匹配课表' : status === 'partial' ? `已关联第 ${hit.weekIdx + 1} 周 第 ${hit.dayIdx + 1} 天 · 部分完成` : '已尝试主课',
  }
}

/* ------------------------------------------------------------------ 页面 */
WERUN.views.records = function renderRecords() {
  const el = $('view-records')
  const records = allRecords()
  const plan = typeof activePlan === 'function' ? activePlan() : null
  const a = acwr(records)
  const fat = fatigueIndex()
  const hrb = hrBaseline(records)
  const totalKm = records.reduce((s, r) => s + (r.distance || 0), 0) / 1000
  const last30 = records.filter((r) => Date.now() / 1000 - (r.start || 0) < 30 * 86400).reduce((s, r) => s + (r.distance || 0), 0) / 1000
  const totalKcal = records.reduce((s, r) => s + recordKcal(r), 0)
  const activeDays = new Set(records.filter((r) => Date.now() / 1000 - (r.start || 0) < 183 * 86400).map((r) => isoLocal(new Date((r.start || 0) * 1000)))).size
  const state = ACWR_STATE[a.state]
  const food = FOODS[0]

  const weeks = []
  const today = WERUN.startOfDay(new Date())
  const monday = addDays(today, -((today.getDay() + 6) % 7))
  for (let i = 11; i >= 0; i--) {
    const ws = addDays(monday, -i * 7)
    const we = addDays(ws, 7)
    let km = 0
    let count = 0
    let sec = 0
    for (const r of records) {
      const d = new Date((r.start || 0) * 1000)
      if (d >= ws && d < we) { km += (r.distance || 0) / 1000; count++; sec += r.duration || 0 }
    }
    weeks.push({ start: ws, km, count, sec })
  }
  const maxKm = Math.max(...weeks.map((w) => w.km), 1)

  const rows = records.slice(0, 60).map((r) => {
    const match = matchStateFor(r)
    return `<div class="rec-item">
      <div class="rec-top">
        <span class="rec-date">${dateOf(r.start)}</span>
        <span class="rec-type">${esc(sportLabel(r))} · ${esc(sourceTag(r))}${r.local && r.title ? ' · ' + esc(r.title) : ''}</span>
        ${match ? `<span class="badge ${match.status === 'complete' ? 'solid' : ''}">${esc(match.text)}</span>` : ''}
      </div>
      <div class="rec-metrics">
        <span>距离 <b>${fmtKm(r.distance)}</b> km</span>
        <span>用时 <b>${r.durationFmt || '—'}</b></span>
        <span>配速 <b>${r.avgPace || '—'}</b></span>
        <span>心率 <b>${r.avgHr || '—'}</b></span>
        <span>消耗 <b>${recordKcal(r)}</b> kcal</span>
      </div>
      <div class="rec-actions">
        <button class="rec-link" data-view-act="${esc(r.id)}">查看详情</button>
        <button class="rec-link" data-review-act="${esc(r.id)}">训练复盘</button>
        ${r.local ? `<button class="rec-link" data-del-act="${esc(r.id)}">删除</button>` : '<span class="muted-note">原始 FIT 记录不可删除</span>'}
      </div>
    </div>`
  }).join('')

  el.innerHTML = `
    ${WERUN.pageHead({
      eyebrow: 'RECORDS', title: '记录与分析',
      desc: `查看活动、导入或同步手表记录。已有 ${records.length} 条记录，累计 ${totalKm.toFixed(1)} km。`,
      actions: `<div class="hero-actions"><button class="btn" data-r="start">开始跑步</button><button class="btn ghost" data-r="manual">手动添加</button><button class="btn ghost" data-nav="data">导入 FIT</button><button class="btn ghost" data-nav="analysis">详细分析</button></div>`,
    })}
    <div class="records-hero" style="margin-bottom:16px">
      <div class="rh-cell"><div class="k">当前状态</div><div class="v" style="font-size:16px">${esc(state.label)}</div><div class="n">${a.ratio != null ? 'ACWR ' + a.ratio.toFixed(2) : '训练历史 ' + a.historyDays + ' 天'}</div></div>
      <div class="rh-cell"><div class="k">近 7 天负荷</div><div class="v">${Math.round(a.acute)}</div><div class="n">近 7 天 ${last30 ? '' : ''}${weeks[11].km.toFixed(1)} km · ${weeks[11].count} 次</div></div>
      <div class="rh-cell"><div class="k">疲劳指数</div><div class="v">${fat ? fat.value : '—'}</div><div class="n">${fat ? (fat.hoursAgo != null ? fat.hoursAgo + ' 小时前记录' : '来自每日状态') : '记录每日状态后生成'}</div></div>
      <div class="rh-cell"><div class="k">心率基线</div><div class="v" style="font-size:16px">${hrb.zone || '—'}</div><div class="n">${esc(hrb.delta != null ? 'Δ' + (hrb.delta > 0 ? '+' : '') + hrb.delta + ' bpm' : hrb.text)}</div></div>
      <div class="rh-cell"><div class="k">近 30 天</div><div class="v">${last30.toFixed(1)}<small>km</small></div><div class="n">累计 ${totalKm.toFixed(1)} km</div></div>
      <div class="rh-cell"><div class="k">累计消耗</div><div class="v">${totalKcal}<small>kcal</small></div><div class="n">约 ${Math.round(totalKcal / 174)} 碗米饭</div></div>
      <div class="rh-cell"><div class="k">半年出勤</div><div class="v">${Math.round((activeDays / 183) * 100)}<small>%</small></div><div class="n">${activeDays} 天有记录</div></div>
    </div>

    <div class="grid g-2">
      <div class="card">
        <div class="card-row"><b>近 12 周跑量</b><span class="muted small">每周总跑量（km）</span></div>
        <div class="trend-bars" style="margin-top:12px">
          ${weeks.map((w) => `<div class="trend-col" title="${isoLocal(w.start)} · ${w.km.toFixed(1)} km"><div class="trend-bar ${w.km ? '' : 'zero'}" style="height:${Math.max(2, (w.km / maxKm) * 100)}%"></div></div>`).join('')}
        </div>
        <div class="trend-x">${weeks.map((w) => `<span>${String(w.start.getMonth() + 1).padStart(2, '0')}/${String(w.start.getDate()).padStart(2, '0')}</span>`).join('')}</div>
        <p class="muted-note" style="margin-top:8px">断层＝某周停跑；连续 2 周骤降需警惕疲劳或计划中断。</p>
      </div>
      <div class="card">
        <div class="card-row"><b>久坐能量换算</b><span class="muted small">累计 ${totalKcal} kcal</span></div>
        ${FOODS.map((f) => `<div class="food-row"><span><span class="food-icon">${f.icon}</span> ${f.name}</span><span>约 <b>${Math.round(totalKcal / f.kcal)}</b> ${f.unit}</span></div>`).join('')}
        <p class="muted-note" style="margin-top:8px">仅用于直观理解能量，不代表营养或减重建议。</p>
      </div>
    </div>

    <h2>训练记录</h2>
    <div class="card pad-sm" style="margin-bottom:10px">
      <div class="card-row"><span class="small muted">${hrb.zone ? '心率基线：' + esc(hrb.text) : esc(hrb.text)}</span>${hrb.zone ? `<span class="badge ${hrb.state === 'alert' ? 'warn' : ''}">${hrb.zone}</span>` : ''}</div>
      <div class="card-row"><span class="small muted">${esc(state.note)}</span><span class="muted-note">${fat ? '疲劳指数 ' + fat.value : ''}</span></div>
    </div>
    ${rows || WERUN.empty({ icon: 'records', title: '还没有训练记录', desc: '导入手表数据，或手动添加一次训练。', action: '<button class="btn ghost" data-r="manual">添加训练记录</button>' })}
    <div id="recMore" class="muted-note" style="margin-top:10px">${records.length > 60 ? `显示最近 60 条，共 ${records.length} 条` : ''}</div>

    <h2>数据工具</h2>
    <div class="menu-list">
      <button class="menu-row" data-nav="data"><span class="mr-ic">${WERUN.icon('upload', 18)}</span><span><span class="mr-t">导入运动文件</span><br><span class="mr-s">支持 FIT / FIT.GZ，浏览器内解析，不上传</span></span><span class="mr-v">${WERUN.icon('chevron', 16)}</span></button>
      <button class="menu-row" data-r="export"><span class="mr-ic">${WERUN.icon('download', 18)}</span><span><span class="mr-t">导出全部记录</span><br><span class="mr-s">JSON / CSV，含手动添加与导入记录</span></span><span class="mr-v">${WERUN.icon('chevron', 16)}</span></button>
      <button class="menu-row" data-r="backup"><span class="mr-ic">${WERUN.icon('shield', 18)}</span><span><span class="mr-t">备份与恢复本机数据</span><br><span class="mr-s">计划、打卡、社区、设置一次打包</span></span><span class="mr-v">${WERUN.icon('chevron', 16)}</span></button>
      <button class="menu-row" data-nav="login"><span class="mr-ic">${WERUN.icon('gps', 18)}</span><span><span class="mr-t">手表与云端连接</span><br><span class="mr-s">高驰 COROS / 佳明 Garmin / 华为运动健康</span></span><span class="mr-v">${WERUN.icon('chevron', 16)}</span></button>
    </div>
    <h2>训练热力日历</h2>
    <div class="card">
      <div class="cal-head">${['一', '二', '三', '四', '五', '六', '日'].map((x) => `<span>${x}</span>`).join('')}</div>
      <div class="calendar-grid" id="recCalendar"></div>
      <p class="muted-note" style="margin-top:8px">深色＝当天有记录；红框＝今天。点击有记录的日期查看当天活动。</p>
    </div>
  `

  // 记录手势
  el.querySelectorAll('[data-view-act]').forEach((b) => { b.onclick = () => WERUN.openActivity(b.dataset.viewAct) })
  el.querySelectorAll('[data-review-act]').forEach((b) => { b.onclick = () => openReview(b.dataset.reviewAct) })
  el.querySelectorAll('[data-del-act]').forEach((b) => {
    b.onclick = async () => {
      const ok = await WERUN.confirm({ title: '删除确认', body: '确定要删除这条训练记录吗？删除后无法恢复。', ok: '删除', danger: true })
      if (!ok) return
      const list = loadWorkouts().filter((x) => x.id !== b.dataset.delAct)
      saveWorkouts(list)
      WERUN.invalidate('records', 'today', 'analysis')
      WERUN.views.records()
      WERUN.toast('已删除')
    }
  })
  const r = (k) => el.querySelector('[data-r="' + k + '"]')
  if (r('start')) r('start').onclick = () => {
    const hit = WERUN.sessionFor()
    if (WERUN.runner) WERUN.runner.open(hit || { day: { type: 'E', title: '自由跑', km: 5, detail: '按体感完成', pace: 'E' } })
  }
  if (r('manual')) r('manual').onclick = openManualSheet
  if (r('export')) r('export').onclick = openExportSheet
  if (r('backup')) r('backup').onclick = () => WERUN.go('profile')

  // 日历
  const cal = document.getElementById('recCalendar')
  if (cal) {
    const byDate = {}
    for (const rec of records) {
      const k = isoLocal(new Date((rec.start || 0) * 1000))
      byDate[k] = (byDate[k] || 0) + (rec.distance || 0)
    }
    const cells = []
    for (let i = 83; i >= 0; i--) {
      const d = addDays(today, -i)
      const k = isoLocal(d)
      const has = byDate[k]
      cells.push(`<button class="cal-cell ${has ? 'has' : ''} ${k === WERUN.todayKey() ? 'today' : ''}" data-cal="${k}" title="${k}${has ? ' · ' + fmtKm(has) + ' km' : ''}"><span>${d.getDate()}</span></button>`)
    }
    cal.innerHTML = cells.join('')
    cal.querySelectorAll('[data-cal]').forEach((b) => {
      b.onclick = () => {
        const k = b.dataset.cal
        const items = records.filter((x) => isoLocal(new Date((x.start || 0) * 1000)) === k)
        if (!items.length) { WERUN.toast('这天没有记录'); return }
        WERUN.sheet({
          title: k,
          body: items.map((x) => `<div class="card pad-sm" style="margin-bottom:6px"><div class="card-row"><b>${esc(sportLabel(x))}</b><span>${fmtKm(x.distance)} km · ${x.durationFmt}</span></div></div>`).join(''),
          actions: '<button class="btn ghost" data-close>关闭</button>',
          onMount(s, close) { s.querySelector('[data-close]').onclick = () => close() },
        })
      }
    })
  }
}

/* ------------------------------------------------------------------ 手动添加 */
function openManualSheet() {
  const today = WERUN.todayKey()
  WERUN.sheet({
    title: '添加训练记录',
    body: `
      <label class="field-label">日期</label>
      <input id="mwDate" type="date" value="${today}" />
      <label class="field-label">类型</label>
      <select id="mwType">${['跑步', '跑步机', '场地跑', '越野跑', '徒步', '骑行'].map((t) => `<option>${t}</option>`).join('')}</select>
      <div class="form-grid-2">
        <div><label class="field-label">距离 (km)</label><input id="mwKm" type="number" step="0.01" min="0" placeholder="如 8.5" /></div>
        <div><label class="field-label">时长 (分钟)</label><input id="mwMin" type="number" step="1" min="0" placeholder="如 45" /></div>
      </div>
      <label class="field-label">地点 / 标题</label>
      <input id="mwTitle" placeholder="例如：江边 / 操场" />
      <label class="field-label">备注</label>
      <textarea id="mwNote" rows="3" placeholder="训练感受、路线等"></textarea>
    `,
    actions: '<button class="btn ghost" data-cancel>取消</button><button class="btn" data-save>添加</button>',
    onMount(el, close) {
      el.querySelector('[data-cancel]').onclick = () => close()
      el.querySelector('[data-save]').onclick = () => {
        const km = Number(el.querySelector('#mwKm').value) || 0
        const min = Number(el.querySelector('#mwMin').value) || 0
        if (!km && !min) { WERUN.toast('请至少填写距离或时长', { type: 'warn' }); return }
        const date = el.querySelector('#mwDate').value || today
        const title = el.querySelector('#mwTitle').value.trim() || el.querySelector('#mwType').value
        const note = el.querySelector('#mwNote').value.trim()
        close()
        const id = WERUN.addWorkout({
          date, km, minutes: min, title, type: 'run', note,
          source: el.querySelector('#mwType').value,
        })
        if (!id) return
        const matched = autoMatch(date, km, min)
        WERUN.toast(matched || '记录已保存' + (km || min ? '' : '，距离或用时不足'))
      }
    },
  })
}

/** 保存记录后自动匹配当天课表并核销 */
function autoMatch(dateKey, km, minutes) {
  const plan = typeof activePlan === 'function' ? activePlan() : null
  if (!plan) return ''
  const date = new Date(dateKey + 'T12:00:00')
  const hit = planDayFor(plan, date)
  if (!hit) return ''
  const day = hit.week.days[hit.dayIdx]
  if (day.type === 'REST') return '记录已保存，今天是休息日'
  const target = Number(day.km) || 0
  if (target && km / target < 0.6) return '记录已保存，训练量不足，课程未标记完成'
  const ck = loadCheckins()
  const key = isoLocal(date)
  if (ck[key] && ck[key].done) return '记录已保存，今日课程此前已完成'
  const base = {
    done: true, type: day.type, title: day.title, km: Number(km) || Math.max(0, day.km || 0),
    plan: plan.name, match: 'auto', minutes: Number(minutes) || 0, at: Date.now(),
  }
  ck[key] = base
  if (!saveCheckins(ck)) return '记录已保存，但本地存储空间不足'
  WERUN.invalidate('today', 'plan', 'records')
  return '已保存并完成计划课程'
}

/* ------------------------------------------------------------------ 导出 */
function download(name, text, mime = 'text/plain') {
  const blob = new Blob([text], { type: mime + ';charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = name
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

function openExportSheet() {
  const records = allRecords()
  if (!records.length) { WERUN.toast('还没有可导出的记录', { type: 'warn' }); return }
  WERUN.sheet({
    title: '导出记录',
    body: `<p class="small muted" style="margin:0 0 10px">共 ${records.length} 条记录。CSV 可直接用 Excel 打开。</p>
      <div class="menu-list">
        <button class="menu-row" data-fmt="csv"><span class="mr-ic">${WERUN.icon('download', 18)}</span><span class="mr-t">导出 CSV 表格</span></button>
        <button class="menu-row" data-fmt="json"><span class="mr-ic">${WERUN.icon('download', 18)}</span><span class="mr-t">导出 JSON 数据</span></button>
      </div>`,
    actions: '<button class="btn ghost" data-close>关闭</button>',
    onMount(el, close) {
      el.querySelector('[data-close]').onclick = () => close()
      el.querySelectorAll('[data-fmt]').forEach((b) => {
        b.onclick = () => {
          if (b.dataset.fmt === 'csv') {
            const head = '日期,类型,来源,距离km,用时,配速,平均心率,消耗kcal\n'
            const rows = records.map((r) => [
              isoLocal(new Date((r.start || 0) * 1000)), sportLabel(r), sourceTag(r),
              ((r.distance || 0) / 1000).toFixed(2), r.durationFmt || '', r.avgPace || '', r.avgHr || '', recordKcal(r),
            ].join(',')).join('\n')
            download('werun-records.csv', head + rows, 'text/csv')
          } else {
            download('werun-records.json', JSON.stringify(records.map((r) => ({
              date: isoLocal(new Date((r.start || 0) * 1000)), sport: sportLabel(r), source: sourceTag(r),
              km: Math.round(((r.distance || 0) / 1000) * 100) / 100,
              minutes: Math.round((r.duration || 0) / 60), pace: r.avgPace, hr: r.avgHr, kcal: recordKcal(r),
            })), null, 2), 'application/json')
          }
          close()
          WERUN.toast('已开始下载')
        }
      })
    },
  })
}

/* ------------------------------------------------------------------ 记录详情 / 复盘 */
function openWorkoutSheet(w) {
  WERUN.sheet({
    title: '活动详情',
    body: `<div class="hero-kicker"><span class="badge solid">${esc(w.source || '手动记录')}</span><span class="badge">${esc(w.date)}</span></div>
      <div class="hero-title" style="font-size:18px">${esc(w.title || '训练')}</div>
      <div class="hero-metrics">
        <div class="hero-metric"><div class="hm-k">距离</div><div class="hm-v">${w.km || '—'}<small>km</small></div></div>
        <div class="hero-metric"><div class="hm-k">时长</div><div class="hm-v">${w.minutes || '—'}<small>分钟</small></div></div>
        <div class="hero-metric"><div class="hm-k">平均配速</div><div class="hm-v" style="font-size:15px">${w.km ? fmtPace(Math.round((w.minutes * 60) / w.km)) + '/km' : '—'}</div></div>
      </div>
      ${w.note ? `<p class="small muted">${esc(w.note)}</p>` : ''}
      ${w.track && w.track.length ? `<p class="muted-note">GPS 轨迹已保存 ${w.track.length} 个点</p>` : ''}`,
    actions: '<button class="btn ghost" data-close>关闭</button>',
    onMount(el, close) { el.querySelector('[data-close]').onclick = () => close() },
  })
}

function buildReview(a, doc) {
  const recs = (doc && doc.records) || []
  const km = (a.distance || 0) / 1000
  const facts = []
  facts.push(`本次 ${fmtKm(a.distance)} km，用时 ${a.durationFmt || '—'}，平均配速 ${a.avgPace || '—'}/km。`)
  if (a.avgHr) facts.push(`平均心率 ${a.avgHr} bpm${a.maxHr ? `，最高 ${a.maxHr} bpm` : ''}。`)
  if (a.avgCadence) facts.push(`平均步频 ${a.avgCadence} 步/分。`)
  if (a.ascent != null) facts.push(`累计爬升 ${a.ascent} m。`)
  const kcal = recordKcal(a)
  if (kcal) facts.push(`消耗约 ${kcal} kcal。`)
  let paceShape = ''
  if (recs.length > 10) {
    const half = Math.floor(recs.length / 2)
    const avgHalf = (arr) => {
      const v = arr.filter((r) => r.dist != null)
      if (v.length < 2) return null
      const p = (v[v.length - 1].t - v[0].t) / Math.max(1, (v[v.length - 1].dist - v[0].dist) / 1000)
      return p
    }
    const p1 = avgHalf(recs.slice(0, half))
    const p2 = avgHalf(recs.slice(half))
    if (p1 && p2) {
      const pct = ((p2 - p1) / p1) * 100
      paceShape = pct < -2 ? `后半程比前半程快 ${Math.abs(pct).toFixed(1)}%，配速分配积极，注意别在前半程过快透支。`
        : pct > 2 ? `后半程比前半程慢 ${pct.toFixed(1)}%，属于常见掉速；下次把前半程放慢 5–8 秒/km 更稳。`
          : '前后半程配速基本一致，节奏控制良好。'
    }
  }
  const paceSec = (() => {
    const m = /^(\d+):(\d+)$/.exec(String(a.avgPace || ''))
    return m ? Number(m[1]) * 60 + Number(m[2]) : null
  })()
  let intensity = ''
  if (paceSec) {
    const t = PACE.T
    if (paceSec >= PACE.E[0] - 15) intensity = '配速处于轻松有氧区间，属于基础耐力训练。'
    else if (paceSec <= t * 1.02 && paceSec >= t * 0.95) intensity = '配速接近乳酸阈，属于节奏/阈值训练，注意次日恢复。'
    else if (paceSec < t * 0.95) intensity = '配速明显高于阈值，属于高强度刺激，24–48 小时内不要再叠加质量课。'
    else intensity = '配速介于轻松与阈值之间，注意不要长期停留在「灰区」。'
  }
  const next = []
  if (intensity.includes('高强度')) next.push('明天安排轻松跑或完全休息，让这次刺激被吸收。')
  else if (intensity.includes('阈值')) next.push('次日以 E 配速 30–40 分钟恢复，避免连续阈值课。')
  else next.push('可以按计划继续，本周质量课保持 1–2 次。')
  if (paceShape.includes('慢')) next.push('下次同类训练尝试前慢后稳：前 1/3 比目标配速慢 5 秒/km。')
  if (a.avgHr && PROFILE.load && PROFILE.load.ratio >= 1.5) next.push('当前负荷比偏高，本周总量下调 20%。')
  next.push('记得补充今天的 RPE 与身体感受，后续课表会据此调整。')
  return {
    facts, paceShape, intensity, next,
    summary: `${fmtKm(a.distance)} km @ ${a.avgPace || '—'}/km，${intensity || '按计划完成训练'}${paceShape ? ' ' + paceShape : ''}`,
  }
}

function openReview(id) {
  const a = allRecords().find((x) => x.id === id)
  if (!a) return
  const doc = typeof docFor === 'function' ? docFor(a.id) : null
  const review = buildReview(a, doc)
  const body = `
    <div class="hero-kicker"><span class="badge solid">训练复盘</span><span class="badge">${esc(dateOf(a.start))}</span></div>
    <p class="small" style="margin:8px 0 12px">${esc(review.summary)}</p>
    <h3 style="margin-top:0">可验证训练事实</h3>
    <ul class="small" style="padding-left:18px">${review.facts.map((f) => `<li>${esc(f)}</li>`).join('')}</ul>
    <h3>训练依据</h3>
    <p class="small">${esc(review.intensity || '本机没有足够的逐点数据，仅按汇总指标判断。')}</p>
    ${review.paceShape ? `<p class="small">${esc(review.paceShape)}</p>` : ''}
    <h3>接下来怎么做</h3>
    <ul class="small" style="padding-left:18px">${review.next.map((f) => `<li>${esc(f)}</li>`).join('')}</ul>
    <p class="muted-note" style="margin-top:12px">本复盘由本地规则结合 FIT 派生指标生成，不上传经纬度；如需更深入的分析，可在「教练」里直接提问。</p>
  `
  WERUN.sheet({
    title: '训练复盘',
    body,
    actions: '<button class="btn ghost" data-close>关闭</button><button class="btn" data-checkin>补充体感</button>',
    onMount(el, close) {
      el.querySelector('[data-close]').onclick = () => close()
      el.querySelector('[data-checkin]').onclick = () => {
        close()
        if (WERUN.todayHelpers) WERUN.todayHelpers.openCheckinSheet('training')
      }
    },
  })
}

WERUN.metrics = { acwr, hrBaseline, fatigueIndex, activityLoad, recordKcal, allRecords, foodList: FOODS }