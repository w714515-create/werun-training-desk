/* =========================================================================
 * WERUN · 数据分析
 * 运动状态、状态趋势、体能—疲劳模型、训练总量、成绩预测、周期趋势、热力日历
 * 对应竞品 pages/analysis/index
 * ========================================================================= */
'use strict'

function analysisDailyLoads(days) {
  const records = WERUN.metrics.allRecords()
  const today = WERUN.startOfDay(new Date())
  const out = []
  for (let i = days - 1; i >= 0; i--) {
    const d = addDays(today, -i)
    const key = isoLocal(d)
    let load = 0
    for (const a of records) {
      if (isoLocal(new Date((a.start || 0) * 1000)) === key) load += WERUN.metrics.activityLoad(a)
    }
    out.push({ date: d, key, load })
  }
  return out
}

function ewma(series, tau) {
  const k = 1 - Math.exp(-1 / tau)
  let v = 0
  return series.map((x) => {
    v = v + (x - v) * k
    return v
  })
}

/** 固定 τ 的体能—疲劳模型；若有成绩序列则做 τ 网格 + 最小二乘拟合 */
function fitnessFatigueModel() {
  const days = 60
  const loads = analysisDailyLoads(days)
  const series = loads.map((d) => d.load)
  const today = WERUN.startOfDay(new Date())
  // 成绩代理：当天跑步的等效 5K 速度（m/s），用于拟合
  const records = WERUN.metrics.allRecords()
  const perf = loads.map((d) => {
    let best = null
    for (const a of records) {
      if (isoLocal(new Date((a.start || 0) * 1000)) !== d.key) continue
      if (!a.distance || !a.duration || a.distance < 2000) continue
      const sec = (a.duration || 0) * Math.pow(5000 / a.distance, 1.06)
      if (sec > 0) best = best == null ? sec : Math.min(best, sec)
    }
    return best ? 5000 / best : null
  })
  const obs = []
  perf.forEach((p, i) => { if (p != null) obs.push({ i, p }) })
  let tau1 = 42
  let tau2 = 7
  let k = null
  let r2 = null
  if (obs.length >= 5) {
    let best = null
    for (let t1 = 21; t1 <= 63; t1 += 7) {
      for (let t2 = 4; t2 <= 15; t2 += 1) {
        const fit = ewma(series, t1)
        const fat = ewma(series, t2)
        const net = fit.map((v, i) => v - fat[i])
        const xs = obs.map((o) => net[o.i])
        const ys = obs.map((o) => o.p)
        const meanX = xs.reduce((a, b) => a + b, 0) / xs.length
        const meanY = ys.reduce((a, b) => a + b, 0) / ys.length
        let sxy = 0
        let sxx = 0
        let syy = 0
        for (let i = 0; i < xs.length; i++) {
          const dx = xs[i] - meanX
          const dy = ys[i] - meanY
          sxy += dx * dy
          sxx += dx * dx
          syy += dy * dy
        }
        if (!sxx) continue
        const kk = sxy / sxx
        const r = sxy / Math.sqrt(sxx * syy || 1)
        const score = r * r
        if (!best || score > best.score) best = { t1, t2, k: kk, score, r }
      }
    }
    if (best) {
      tau1 = best.t1
      tau2 = best.t2
      k = best.k
      r2 = Math.max(0, best.score)
    }
  }
  const fit = ewma(series, tau1)
  const fat = ewma(series, tau2)
  const net = fit.map((v, i) => v - fat[i])
  // 未来 7 天：假设休息（负荷 0）
  const future = []
  let fv = fit[fit.length - 1]
  let av = fat[fat.length - 1]
  for (let i = 1; i <= 7; i++) {
    fv = fv * Math.exp(-1 / tau1)
    av = av * Math.exp(-1 / tau2)
    future.push({ date: addDays(today, i), fit: fv, fat: av, net: fv - av })
  }
  void k
  return {
    loads, fit, fat, net, future, tau1, tau2, r2, fitted: obs.length >= 5 && r2 != null,
    points: obs.length,
  }
}

function svgLine(model) {
  const fitAll = model.fit.concat(model.future.map((f) => f.fit))
  const fatAll = model.fat.concat(model.future.map((f) => f.fat))
  const netAll = model.net.concat(model.future.map((f) => f.net))
  const norm = (arr) => {
    const min = Math.min(...arr)
    const max = Math.max(...arr)
    return arr.map((v) => (max === min ? 0.5 : (v - min) / (max - min)))
  }
  const w = 640
  const h = 150
  const x = (i, n) => (i / (n - 1)) * w
  const y = (v) => h - 10 - v * (h - 20)
  const path = (arr, n) => norm(arr).map((v, i) => `${i ? 'L' : 'M'}${x(i, n).toFixed(1)},${y(v).toFixed(1)}`).join(' ')
  const split = model.net.length - 1
  const sx = x(split, netAll.length)
  return `<svg viewBox="0 0 ${w} ${h}" width="100%" height="${h}" preserveAspectRatio="none" style="display:block">
    <line x1="${sx}" y1="0" x2="${sx}" y2="${h}" stroke="var(--line-strong)" stroke-dasharray="3 3" stroke-width="1"/>
    <line x1="0" y1="${y(0.5)}" x2="${w}" y2="${y(0.5)}" stroke="var(--line)" stroke-width="0.6"/>
    <path d="${path(fitAll, fitAll.length)}" fill="none" stroke="var(--fg)" stroke-width="1.6"/>
    <path d="${path(fatAll, fatAll.length)}" fill="none" stroke="var(--line-strong)" stroke-width="1.2" stroke-dasharray="4 3"/>
    <path d="${path(netAll, netAll.length)}" fill="none" stroke="var(--warn)" stroke-width="2"/>
  </svg>`
}

function dailyTrendBars() {
  const daily = (WERUN.todayHelpers && WERUN.todayHelpers.dailyStatus()) || {}
  const today = WERUN.startOfDay(new Date())
  const cells = []
  let recorded = 0
  for (let i = 13; i >= 0; i--) {
    const d = addDays(today, -i)
    const k = isoLocal(d)
    const r = daily[k]
    let score = null
    if (r) {
      recorded++
      const parts = []
      if (Number.isFinite(Number(r.sleep))) parts.push(Number(r.sleep) / 5)
      if (Number.isFinite(Number(r.fatigue))) parts.push(1 - Number(r.fatigue) / 5)
      if (Number.isFinite(Number(r.soreness))) parts.push(1 - Number(r.soreness) / 5)
      if (Number.isFinite(Number(r.stress))) parts.push(1 - Number(r.stress) / 5)
      if (Number.isFinite(Number(r.motivation))) parts.push(Number(r.motivation) / 5)
      if (parts.length) score = parts.reduce((a, b) => a + b, 0) / parts.length
    }
    cells.push(`<div class="trend-col" title="${k}${score != null ? ' · 状态 ' + Math.round(score * 100) : ''}">
      <div class="trend-bar ${score == null ? 'zero' : ''}" style="height:${score == null ? 3 : Math.max(4, Math.round(score * 100))}%"></div>
    </div>`)
  }
  return { html: cells.join(''), recorded }
}

function periodTrend(records, metric) {
  const today = WERUN.startOfDay(new Date())
  const monday = addDays(today, -((today.getDay() + 6) % 7))
  const weeks = []
  for (let i = 11; i >= 0; i--) {
    const ws = addDays(monday, -i * 7)
    const we = addDays(ws, 7)
    let km = 0
    let sec = 0
    let hr = 0
    let n = 0
    let hrN = 0
    for (const r of records) {
      const d = new Date((r.start || 0) * 1000)
      if (d >= ws && d < we) {
        km += (r.distance || 0) / 1000
        sec += r.duration || 0
        n++
        if (r.avgHr) { hr += r.avgHr; hrN++ }
      }
    }
    const pace = km > 0 && sec > 0 ? sec / km : null
    weeks.push({ ws, km, n, pace, hr: hrN ? hr / hrN : null })
  }
  if (metric === 'pace') {
    const vals = weeks.map((w) => (w.pace ? 1000 / w.pace : 0))
    const max = Math.max(...vals, 0.01)
    return {
      bars: weeks.map((w, i) => `<div class="trend-col" title="${isoLocal(w.ws)} · ${w.pace ? fmtPace(Math.round(w.pace)) + '/km' : '无数据'}"><div class="trend-bar ${w.pace ? '' : 'zero'}" style="height:${Math.max(2, (vals[i] / max) * 100)}%"></div></div>`).join(''),
      labels: weeks.map((w) => `<span>${String(w.ws.getMonth() + 1).padStart(2, '0')}/${String(w.ws.getDate()).padStart(2, '0')}</span>`).join(''),
      note: '柱越高＝配速越快。同距离配速变快＝有氧能力提升。',
    }
  }
  if (metric === 'hr') {
    const vals = weeks.map((w) => w.hr || 0)
    const max = Math.max(...vals, 1)
    return {
      bars: weeks.map((w, i) => `<div class="trend-col" title="${isoLocal(w.ws)} · ${w.hr ? Math.round(w.hr) + ' bpm' : '无数据'}"><div class="trend-bar ${w.hr ? '' : 'zero'}" style="height:${Math.max(2, (vals[i] / max) * 100)}%"></div></div>`).join(''),
      labels: weeks.map((w) => `<span>${String(w.ws.getMonth() + 1).padStart(2, '0')}/${String(w.ws.getDate()).padStart(2, '0')}</span>`).join(''),
      note: '同等配速下心率走低＝有氧能力提升；高温高湿会抬高心率。',
    }
  }
  const max = Math.max(...weeks.map((w) => w.km), 1)
  return {
    bars: weeks.map((w) => `<div class="trend-col" title="${isoLocal(w.ws)} · ${w.km.toFixed(1)} km"><div class="trend-bar ${w.km ? '' : 'zero'}" style="height:${Math.max(2, (w.km / max) * 100)}%"></div></div>`).join(''),
    labels: weeks.map((w) => `<span>${String(w.ws.getMonth() + 1).padStart(2, '0')}/${String(w.ws.getDate()).padStart(2, '0')}</span>`).join(''),
    note: '断层＝某周停跑；骤降需警惕疲劳，骤增需警惕负荷跳变。',
  }
}

function heatCalendar(records) {
  const today = WERUN.startOfDay(new Date())
  const monday = addDays(today, -((today.getDay() + 6) % 7))
  const weeks = 26
  const byDate = {}
  for (const r of records) {
    const k = isoLocal(new Date((r.start || 0) * 1000))
    byDate[k] = (byDate[k] || 0) + (r.distance || 0)
  }
  const values = Object.values(byDate)
  const max = Math.max(...values, 1)
  let cells = ''
  for (let w = weeks - 1; w >= 0; w--) {
    for (let d = 0; d < 7; d++) {
      const date = addDays(monday, -w * 7 + d)
      const k = isoLocal(date)
      const km = byDate[k] || 0
      const lvl = km <= 0 ? 0 : Math.min(4, 1 + Math.floor((km / max) * 3.4))
      cells += `<div class="heat-cell ${lvl ? 'l' + lvl : ''}" title="${k}${km ? ' · ' + fmtKm(km) + ' km' : ''}"></div>`
    }
  }
  return `<div class="heat-grid">${cells}</div>`
}

function predictionsHtml(records) {
  const preds = (PROFILE.fitness && PROFILE.fitness.predictions) || {}
  const rows = []
  const best = typeof recentBests === 'function' ? recentBests() : {}
  const base = best.b5 ? { dist: 5000, sec: best.b5.time, label: '近期最快 5K（' + dateOf(best.b5.date) + '）' } : null
  for (const [k, v] of Object.entries(preds)) {
    const dist = { '5K': 5000, '10K': 10000, HM: 21097, M: 42195 }[k]
    if (!dist) continue
    const sec = String(v).split(':').reduce((acc, x) => acc * 60 + Number(x), 0)
    const flag = base && dist > base.dist * 4 ? ' *' : ''
    rows.push(`<tr><td>${k}${flag}</td><td>${esc(v)}</td><td>${fmtPace(sec / (dist / 1000))}/km</td><td class="muted">${sec < 3600 ? Math.round(sec / 60) + ' 分' : (sec / 3600).toFixed(2) + ' 小时'}</td></tr>`)
  }
  if (base) {
    rows.push(`<tr><td colspan="4" class="muted" style="text-align:left;font-size:11px">基准：${esc(base.label)} ${WERUN.clockText(base.sec)}。等效成绩仅用于训练参考，长距离仍受耐力储备和补给影响；距离超过基准 4 倍标 * 属于大幅外推。</td></tr>`)
  }
  return rows.join('')
}

WERUN.views.analysis = function renderAnalysis() {
  const el = $('view-analysis')
  const records = WERUN.metrics.allRecords()
  const a = WERUN.metrics.acwr(records)
  const fat = WERUN.metrics.fatigueIndex()
  const hrb = WERUN.metrics.hrBaseline(records)
  const state = ACWR_STATE[a.state]
  const totalKm = records.reduce((s, r) => s + (r.distance || 0), 0) / 1000
  const totalSec = records.reduce((s, r) => s + (r.duration || 0), 0)
  const totalKcal = records.reduce((s, r) => s + WERUN.metrics.recordKcal(r), 0)
  const model = fitnessFatigueModel()
  const trend = dailyTrendBars()
  const activeDays = new Set(records.map((r) => isoLocal(new Date((r.start || 0) * 1000)))).size
  const active30 = new Set(records.filter((r) => Date.now() / 1000 - (r.start || 0) < 30 * 86400).map((r) => isoLocal(new Date((r.start || 0) * 1000)))).size

  el.innerHTML = `
    ${WERUN.pageHead({
      eyebrow: 'ANALYSIS', title: '数据分析', back: 'records',
      desc: '状态趋势、体能—疲劳模型、训练总量、成绩预测与周期趋势；全部基于本机 FIT 与打卡数据。',
      actions: `<div class="hero-actions"><button class="btn ghost" data-nav="data">逐次数据</button><button class="btn ghost" data-nav="plan">训练计划</button></div>`,
    })}

    <div class="state-hero">
      <div>
        <div class="sh-label">运动状态</div>
        <div class="sh-state">${a.ratio != null ? 'ACWR ' + a.ratio.toFixed(2) : '训练历史 ' + a.historyDays + ' 天'}</div>
        <span class="acwr-badge">${esc(state.label)}</span>
        <p class="sh-advice" style="margin:8px 0 0">${esc(state.note)}${a.ratio != null ? '。近 7 天负荷 ' + Math.round(a.acute) + '，周均负荷 ' + Math.round(a.chronic) + '。' : '。约需 3 周有效记录后才能判断负荷是否过快增长。'}</p>
      </div>
      <div class="state-metrics">
        <div class="sm-cell"><div class="sm-k">疲劳指数</div><div class="sm-v">${fat ? fat.value : '—'}</div><div class="sm-k">${fat ? (fat.hoursAgo != null ? fat.hoursAgo + 'h 前' : '') : '记录状态后生成'}</div></div>
        <div class="sm-cell"><div class="sm-k">心率基线</div><div class="sm-v" style="font-size:15px">${hrb.zone || '—'}</div><div class="sm-k">${hrb.delta != null ? (hrb.delta > 0 ? '+' : '') + hrb.delta + ' bpm' : ''}</div></div>
        <div class="sm-cell"><div class="sm-k">近 30 天出勤</div><div class="sm-v">${Math.round((active30 / 30) * 100)}%</div><div class="sm-k">${active30} 天有记录</div></div>
      </div>
    </div>

    <h2>状态趋势</h2>
    <div class="card">
      <div class="card-row"><b>近 14 天 · 已记 ${trend.recorded} 天</b><span class="muted small">柱高＝当日打分（睡眠/疲劳/酸痛/压力/意愿综合）</span></div>
      <div class="trend-bars" style="margin-top:12px">${trend.html}</div>
      <p class="muted-note" style="margin-top:8px">要看的是多项是否同时走低，而不是某一天的高低。连续 2 天多项变差时，下一节建议改成轻松跑或缩短时长。</p>
    </div>

    <h2>体能—疲劳模型</h2>
    <div class="card">
      <div class="card-row">
        <b>${model.fitted ? '个体拟合' : '固定 τ 模型'}</b>
        <span class="muted small">${model.fitted ? `τ 网格 + 最小二乘 · 体能 τ=${model.tau1}d / 疲劳 τ=${model.tau2}d` : `体能 τ=${model.tau1}d / 疲劳 τ=${model.tau2}d · 成绩样本不足，未做个体拟合`}</span>
      </div>
      <div class="ff-legend">
        <span><i style="background:var(--fg)"></i>体能</span>
        <span><i style="background:var(--line-strong);opacity:.45"></i>疲劳</span>
        <span><i style="background:var(--warn)"></i>净表现（体能−疲劳）</span>
        <span>虚线右侧为未来 7 天预测（假设休息）</span>
      </div>
      <div style="margin-top:10px">${svgLine(model)}</div>
      <p class="muted-note" style="margin-top:8px">${model.fitted ? `基于 ${model.points} 次跑步的等效成绩与负荷序列拟合（R² ${model.r2.toFixed(2)}）。` : '本机成绩样本不足，按固定 τ 展示负荷趋势；多跑几周后会自动个体拟合。'}体能上升、疲劳下降时净表现最好；模型用于观察趋势，不用于诊断伤病。</p>
    </div>

    <h2>训练总量</h2>
    <div class="grid g-4">
      ${WERUN.stat({ label: '总里程', value: totalKm.toFixed(1), unit: 'km', note: `${records.length} 次记录` })}
      ${WERUN.stat({ label: '总时长', value: Math.round(totalSec / 3600), unit: '小时', note: `平均每次 ${records.length ? Math.round(totalSec / records.length / 60) : 0} 分钟` })}
      ${WERUN.stat({ label: '总消耗', value: totalKcal, unit: 'kcal', note: `约 ${Math.round(totalKcal / 174)} 碗米饭` })}
      ${WERUN.stat({ label: '跑步次数', value: records.length, unit: '次', note: `出勤 ${activeDays} 天` })}
    </div>

    <h2>赛事成绩预测</h2>
    <div class="card" style="padding:0;overflow:hidden">
      <table class="tbl">
        <thead><tr><th>距离</th><th>预测成绩</th><th>对应配速</th><th>换算</th></tr></thead>
        <tbody>${predictionsHtml(records)}</tbody>
      </table>
    </div>
    <p class="muted-note" style="margin-top:6px">预测来自高驰体能快照与近期训练换算；等效成绩仅用于训练参考。</p>

    <h2>心率基线</h2>
    <div class="card">
      <div class="card-row"><b>${esc(hrb.text)}</b>${hrb.zone ? `<span class="badge ${hrb.state === 'alert' ? 'warn' : ''}">${hrb.zone}</span>` : ''}</div>
      <p class="muted-note" style="margin-top:8px">同等配速下心率比基线高 5 bpm 以上时，优先考虑疲劳、睡眠不足或近期停练；高温高湿会抬高同配速心率，请结合体感判断。</p>
    </div>

    <h2>周期趋势</h2>
    <div class="card">
      <div class="card-row"><b>趋势指标</b>${WERUN.segmented('trendMetric', [{ value: 'km', label: '跑量' }, { value: 'pace', label: '配速' }, { value: 'hr', label: '心率' }], 'km')}</div>
      <div id="trendBars" class="trend-bars" style="margin-top:12px"></div>
      <div id="trendX" class="trend-x"></div>
      <p id="trendNote" class="muted-note" style="margin-top:8px"></p>
    </div>

    <h2>跑步热力日历</h2>
    <div class="card">
      <div class="card-row"><b>近半年</b><span class="muted small">${activeDays} 天有记录 · 出勤 ${Math.round((activeDays / 183) * 100)}%</span></div>
      <div style="margin-top:10px">${heatCalendar(records)}</div>
      <div class="ff-legend"><span>颜色越深＝当天跑量越大；空白＝没有记录</span></div>
    </div>

    <h2>能力与训练区间</h2>
    <div class="grid g-4">
      ${WERUN.stat({ label: '综合跑力值', value: ABILITY.vdot.toFixed(1), note: 'VDOT · 多数据合成' })}
      ${WERUN.stat({ label: '阈值配速', value: fmtPace(T), unit: '/km', note: 'T 配速' })}
      ${WERUN.stat({ label: 'VO₂max', value: (PROFILE.fitness && PROFILE.fitness.vo2max) || '—', unit: 'ml/kg/min', note: '高驰体能快照' })}
      ${WERUN.stat({ label: '恢复状态', value: (PROFILE.recovery && PROFILE.recovery.percent) || '—', unit: '%', note: esc((PROFILE.recovery && PROFILE.recovery.level) || '') })}
    </div>
    <table class="tbl" style="margin-top:12px">
      <thead><tr><th>区间</th><th>配速</th><th>用途</th></tr></thead>
      <tbody>
        <tr><td>E 轻松跑</td><td>${fmtPace(PACE.E[0])}–${fmtPace(PACE.E[1])}/km</td><td class="muted">有氧基础、恢复</td></tr>
        <tr><td>M 马拉松</td><td>${fmtPace(PACE.M)}/km</td><td class="muted">马拉松配速</td></tr>
        <tr><td>T 阈值跑</td><td>${fmtPace(PACE.T)}/km</td><td class="muted">阈值 / 节奏跑</td></tr>
        <tr><td>I 间歇跑</td><td>${fmtPace(PACE.I)}/km</td><td class="muted">VO₂max 间歇</td></tr>
        <tr><td>R 重复跑</td><td>${fmtPace(PACE.R)}/km</td><td class="muted">速度 / 神经肌肉</td></tr>
      </tbody>
    </table>
    <p class="muted-note" style="margin-top:6px">跑力值来源：${esc(abilitySources())} → 综合 ${ABILITY.vdot.toFixed(1)}（VDOT 体系，离群剔除后加权；不是取单次最快）。</p>
  `

  el.querySelectorAll('[data-nav]').forEach((b) => { b.onclick = () => WERUN.go(b.dataset.nav) })
  const drawTrend = (metric) => {
    const t = periodTrend(records, metric)
    const bars = document.getElementById('trendBars')
    const x = document.getElementById('trendX')
    const note = document.getElementById('trendNote')
    if (bars) bars.innerHTML = t.bars
    if (x) x.innerHTML = t.labels
    if (note) note.textContent = t.note
  }
  drawTrend('km')
  WERUN.bindSegmented(el, 'trendMetric', drawTrend)
}
