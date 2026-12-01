/* =========================================================================
 * 训练计划模块（丹尼尔斯配速体系 + 周期化 + 目标成绩评估）
 * ========================================================================= */

const GOALS = {
  '400': { label: '400 米（田径）', kind: 'track', taper: 1, baseWeeks: 6, testDist: 300, testLabel: '300m' },
  '800': { label: '800 米（田径）', kind: 'track', taper: 1, baseWeeks: 6, testDist: 400, testLabel: '400m' },
  '1500': { label: '1500 米（田径）', kind: 'track', taper: 1, baseWeeks: 8, testDist: 1000, testLabel: '1000m' },
  '3000': { label: '3000 米（田径）', kind: 'track', taper: 1, baseWeeks: 8, testDist: 2000, testLabel: '2000m' },
  '5K': { label: '5 公里', kind: 'road', taper: 1, baseWeeks: 6, testDist: 5000, testLabel: '5K / 2K' },
  '10K': { label: '10 公里', kind: 'road', taper: 1, baseWeeks: 8, testDist: 5000, testLabel: '5K / 2K' },
  HM: { label: '半程马拉松', kind: 'road', taper: 2, baseWeeks: 10, testDist: 10000, testLabel: '10K / 1h' },
  M: { label: '全程马拉松', kind: 'road', taper: 2, baseWeeks: 12, testDist: 10000, testLabel: '10K / 1h' },
}

function roundHalf(x) { return Math.round(x * 2) / 2 }

/** 一周跑量求和：避免浮点误差（如 31.200000000000003）。 */
function kmSum(days) {
  const total = (days || []).reduce((s, d) => s + (Number(d.km) || 0), 0)
  return Math.round(total * 10) / 10
}

/** 快速开始模板：按目标直接预填参数。 */
const PLAN_TEMPLATES = [
  { id: 'first5k', name: '首次 5K', goal: '5K', weeks: 8, km: 25, days: [1, 3, 5], focus: 'balanced', recovery: true },
  { id: '5k', name: '5K 突破', goal: '5K', weeks: 10, km: 35, days: [1, 3, 5, 6], focus: 'balanced', recovery: false },
  { id: '10k', name: '10K 备赛', goal: '10K', weeks: 12, km: 40, days: [1, 3, 5, 6], focus: 'balanced', recovery: false },
  { id: 'hm', name: '半马备赛', goal: 'HM', weeks: 14, km: 50, days: [1, 3, 5, 6], focus: 'endurance', recovery: false },
  { id: 'm', name: '全马备赛', goal: 'M', weeks: 16, km: 65, days: [1, 3, 5, 6], focus: 'endurance', recovery: false },
  { id: '1500', name: '1500 专项', goal: '1500', weeks: 10, km: 35, days: [1, 3, 5], focus: 'speed', recovery: false },
]

/* ---------------- 近 90 天数据点与综合跑力值 ---------------- */

function recentBests() {
  const cutoff = Date.now() / 1000 - 90 * 86400
  const best = { b5: null, b10: null }
  for (const a of ALL) {
    if (!a.start || a.start < cutoff) continue
    const doc = docFor(a.id)
    if (!doc || !doc.records) continue
    const t5 = bestWindowTime(doc.records, 5000)
    if (t5 && (!best.b5 || t5 < best.b5.time)) best.b5 = { time: t5, date: a.start }
    const t10 = bestWindowTime(doc.records, 10000)
    if (t10 && (!best.b10 || t10 < best.b10.time)) best.b10 = { time: t10, date: a.start }
  }
  return best
}

/** 达到目标成绩所需的最短周数（周期化模型 + 提升幅度）。 */
function estimateWeeks(goal, currentSec, targetSec) {
  const spec = GOALS[goal]
  if (!currentSec || !targetSec || currentSec <= 0) return { weeks: spec.baseWeeks, improvePct: 0, feasible: true }
  const improvePct = Math.max(0, (1 - targetSec / currentSec) * 100)
  const extra = Math.ceil(improvePct / 1.5) * 2
  return { weeks: Math.min(30, spec.baseWeeks + extra), improvePct, feasible: true }
}

/** 在给定周数内可达到的目标成绩（用于「时间太短」时的建议）。 */
function feasibleTarget(goal, currentSec, weeks) {
  const spec = GOALS[goal]
  if (!currentSec) return null
  const room = Math.max(0, (weeks - spec.baseWeeks) / 2) * 1.5
  const pct = Math.min(12, room)
  return currentSec * (1 - pct / 100)
}

/* ---------------- 课表内容 ---------------- */

const TRACK_SESSIONS = {
  '400': {
    build: [
      { title: 'R 短跑课', detail: '热身 2km + 动态激活；8×200m R 配速（组间慢走 2 分钟）；放松 1km', pace: 'R', km: 6 },
      { title: '400m 专项', detail: '热身 2km；6×200m R 配速（组间慢走 2 分钟）+ 4×400m 接近 400m 比赛配速（组间慢走 4 分钟）；放松 1km', pace: 'R', km: 8 },
    ],
    peak: [
      { title: '比赛配速课', detail: '热身 2km；2×400m 比赛配速（组间休息 6 分钟）+ 4×200m R；放松 1km', pace: 'R', km: 8 },
    ],
  },
  '800': {
    build: [
      { title: 'I 间歇课', detail: '热身 2km；5×600m I 配速（组间慢跑 2.5 分钟）；放松 1km', pace: 'I', km: 8 },
      { title: 'R 速度课', detail: '热身 2km；6×400m R 配速（组间慢走 2 分钟）；放松 1km', pace: 'R', km: 8 },
    ],
    peak: [
      { title: '比赛配速课', detail: '热身 2km；3×600m 800m 比赛配速（组间休息 4 分钟）；放松 1km', pace: 'I', km: 8 },
    ],
  },
  '1500': {
    build: [
      { title: 'I 间歇课', detail: '热身 2km；4×800m I 配速（组间慢跑 3 分钟）；放松 1km', pace: 'I', km: 9 },
      { title: 'I + R 课', detail: '热身 2km；3×1000m I 配速（组间 3 分钟）+ 4×200m R；放松 1km', pace: 'I', km: 10 },
    ],
    peak: [
      { title: '比赛配速课', detail: '热身 2km；3×600m 1500m 比赛配速（组间慢跑 4 分钟）+ 2×400m R；放松 1km', pace: 'I', km: 9 },
    ],
  },
  '3000': {
    build: [
      { title: 'T 耐力课', detail: '热身 2km；2×2000m T 配速（组间 3 分钟慢跑）；放松 1km', pace: 'T', km: 10 },
      { title: 'I 间歇课', detail: '热身 2km；3×1000m I 配速（组间 3 分钟慢跑）；放松 1km', pace: 'I', km: 9 },
    ],
    peak: [
      { title: '比赛配速课', detail: '热身 2km；4×800m 3000m 比赛配速（组间慢跑 3 分钟）+ 2×200m R；放松 1km', pace: 'I', km: 10 },
    ],
  },
}

function qualityFor(goal, phase, weekIdx, focus) {
  const spec = GOALS[goal]
  const pick = (opts) => {
    if (focus === 'speed') {
      const i = opts.findIndex(o => o.pace === 'I' || o.pace === 'R')
      if (i >= 0) return opts[i]
    } else if (focus === 'endurance') {
      const i = opts.findIndex(o => o.pace === 'M' || o.pace === 'T')
      if (i >= 0) return opts[i]
    }
    return opts[weekIdx % opts.length]
  }
  if (spec.kind === 'track') {
    if (phase === 'base') return { title: '轻松跑 + 跨步', detail: 'E 配速 30–40 分钟 + 6×20 秒跨步（组间 1 分钟慢跑）', pace: 'E', km: 8 }
    const arr = phase === 'peak' ? TRACK_SESSIONS[goal].peak : TRACK_SESSIONS[goal].build
    return arr[weekIdx % arr.length]
  }
  const isShort = goal === '5K' || goal === '10K'
  if (phase === 'base') {
    return { title: '轻松跑 + 跨步', detail: 'E 配速 40–50 分钟 + 6–8×20 秒跨步（组间 1 分钟慢跑）', pace: 'E', km: 9 }
  }
  if (phase === 'build') {
    if (isShort) {
      return pick([
        { title: 'T 阈值课', detail: '热身 3km；3×2400m T 配速，组间 400m 慢跑；放松 2km', pace: 'T', km: 13 },
        { title: 'T 阈值课', detail: '热身 3km；2×3200m T 配速，组间 400m 慢跑；放松 2km', pace: 'T', km: 14 },
        { title: '4×4 VO2max 课', detail: '热身 3km；4×1200m（约 4 分钟）90–95% 最大心率，组间 400m 慢跑；放松 2km', pace: 'I', km: 13 },
      ])
    }
    return pick([
      { title: 'T 阈值课', detail: '热身 3km；3×2400m T 配速，组间 400m 慢跑；放松 2km', pace: 'T', km: 17 },
      { title: 'M 马配课', detail: '热身 3km；2×4000m M 配速，组间 400m 慢跑；放松 2km', pace: 'M', km: 18 },
      { title: 'T 长间歇', detail: '热身 3km；2×3200m T 配速，组间 400m 慢跑；放松 2km', pace: 'T', km: 18 },
    ])
  }
  if (phase === 'peak') {
    if (isShort) {
      const opts = [
        { title: 'I + R 组合课', detail: '热身 3km；4×800m I 配速（组间 400m 慢跑）+ 6×200m R 配速（组间 200m 慢走）；放松 2km', pace: 'I', km: 14 },
        { title: '15s/15s 课', detail: '热身 15 分钟；40–48 组 15 秒快（1500–2000 米配速）+ 15 秒慢跑（不完全恢复）；放松 10 分钟', pace: 'I', km: 12 },
      ]
      return opts[weekIdx % 2]
    }
    return { title: 'T 长间歇', detail: '热身 3km；3×4000m T 配速，组间 400m 慢跑；放松 2km', pace: 'T', km: 19 }
  }
  if (isShort) return { title: 'T 刺激课', detail: '热身 3km；2×2400m T 配速，组间 400m 慢跑；放松 2km', pace: 'T', km: 11 }
  return { title: 'T 刺激课', detail: '热身 3km；3×1600m T 配速，组间 400m 慢跑；放松 2km', pace: 'T', km: 12 }
}

function secondQualityFor(goal, phase) {
  const spec = GOALS[goal]
  if (spec.kind === 'track') {
    if (phase === 'base') return { title: '轻松跑', detail: 'E 配速 30–40 分钟', pace: 'E' }
    if (phase === 'taper') return { title: '轻松跑 + 跨步', detail: 'E 配速 30 分钟 + 4×20 秒跨步', pace: 'E' }
    return { title: '轻松跑 + 跨步', detail: 'E 配速 30–40 分钟 + 8×20 秒跨步（组间 1 分钟慢跑）', pace: 'E' }
  }
  const isShort = goal === '5K' || goal === '10K'
  if (phase === 'base') return { title: '轻松跑', detail: 'E 配速，可选 6×20 秒跨步', pace: 'E' }
  if (phase === 'build' || phase === 'peak') {
    if (isShort) return { title: '轻松跑 + 跨步', detail: 'E 配速 30–40 分钟 + 8×20 秒跨步（组间 1 分钟慢跑）', pace: 'E' }
    return { title: '双阈值课', detail: '上午：3×2400m T 配速（组间 400m 慢跑）；下午：4800m T 配速，保持乳酸稳定在亚阈区间', pace: 'T' }
  }
  return { title: '轻松跑 + 跨步', detail: 'E 配速 30 分钟 + 4×20 秒跨步', pace: 'E' }
}

function longDetailFor(goal, phase) {
  const spec = GOALS[goal]
  if (spec.kind === 'track') {
    if (phase === 'base') return 'E 配速 50–70 分钟'
    if (phase === 'build') return 'E 配速 60–80 分钟'
    if (phase === 'peak') return 'E 配速 50–70 分钟 + 4×20 秒跨步'
    return 'E 配速 40–50 分钟'
  }
  const isShort = goal === '5K' || goal === '10K'
  if (phase === 'base') return 'E 配速 60–90 分钟，保持轻松对话'
  if (phase === 'build') return isShort ? 'E 配速 70–90 分钟' : 'E 配速 80–100 分钟，最后 10–20 分钟提速到 M 配速'
  if (phase === 'peak') return isShort ? 'E 配速 60–80 分钟 + 最后 10 分钟提速' : 'E 配速 80–100 分钟，中段 30 分钟 M 配速'
  return 'E 配速 40–50 分钟'
}

function testSessionFor(goal) {
  const spec = GOALS[goal]
  if (spec.kind === 'track') {
    const d = spec.testDist
    return {
      title: `${d}m 测试`,
      detail: `热身 2km + 动态激活；${d}m 全力测试（记录成绩，用于重新校准 VDOT 与配速）；放松 2km`,
      pace: '—',
      km: Math.round((4 + d / 1000) * 2) / 2,
    }
  }
  if (spec.testDist === 5000) {
    return {
      title: '5K / 2K 测试',
      detail: '热身 2km；5K 计时测试（状态一般则改 2K 全力）；放松 2km，记录成绩用于校准配速',
      pace: '—',
      km: 9,
    }
  }
  return {
    title: '10K / 1h 测试',
    detail: '热身 2km；10K 计时测试（或 1 小时匀速跑）；放松 2km，记录成绩用于校准配速',
    pace: '—',
    km: 14,
  }
}

const DAY_NAMES = ['周一', '周二', '周三', '周四', '周五', '周六', '周日']

/** 根据「可选训练日」与「每周跑几次」挑选实际跑步日（质量课优先、长距离放周末）。 */
function pickRunDays(selected, sessions) {
  if (sessions >= selected.length) return selected.slice().sort((a, b) => a - b)
  const keep = []
  const keepSet = new Set()
  const add = (d) => { if (!keepSet.has(d)) { keep.push(d); keepSet.add(d) } }
  add(selected[0]) // 质量课日
  const weekend = selected.filter(d => d >= 5)
  const longDay = weekend.length ? weekend[weekend.length - 1] : selected[selected.length - 1]
  add(longDay) // 长距离日
  for (const d of selected) {
    if (keep.length >= sessions) break
    add(d)
  }
  return keep.sort((a, b) => a - b)
}

/** 生成一周的跑步日分配：{ idx, type }，type: Q1 / Q2 / L / E / REST(skipped)。 */
function weekdayPlan(cfg) {
  const selected = (cfg.days && cfg.days.length ? cfg.days : [1, 3, 5, 6]).slice().sort((a, b) => a - b)
  const sessions = Math.max(1, Math.min(cfg.sessions || selected.length, selected.length))
  const runDays = pickRunDays(selected, sessions)
  const runSet = new Set(runDays)
  const plan = []
  if (sessions === 1) {
    return selected.map(d => runSet.has(d) ? { idx: d, type: 'L' } : { idx: d, type: 'REST', skipped: true })
  }
  const q1Day = runDays[0]
  const weekend = runDays.filter(d => d >= 5)
  const longDay = weekend.length ? weekend[weekend.length - 1] : runDays[runDays.length - 1]
  let q2Day = -1
  if (sessions >= 3) {
    const candidates = runDays.filter(d => d !== q1Day && d !== longDay && Math.abs(d - q1Day) > 1)
    q2Day = candidates.length ? candidates[0] : -1
  }
  for (const d of selected) {
    if (!runSet.has(d)) { plan.push({ idx: d, type: 'REST', skipped: true }); continue }
    if (d === q1Day) plan.push({ idx: d, type: 'Q1' })
    else if (d === longDay) plan.push({ idx: d, type: 'L' })
    else if (d === q2Day) plan.push({ idx: d, type: 'Q2' })
    else plan.push({ idx: d, type: 'E' })
  }
  return plan
}

function buildWeek(goal, phase, weekIdx, km, isTestWeek, cfg) {
  const cycle = Number(cfg.cycleDays) === 10 ? 10 : Number(cfg.cycleDays) === 3 ? 3 : 7
  const plan = cycle === 7 ? weekdayPlan(cfg) : null
  const focus = cfg.focus || 'balanced'
  const recovery = !!cfg.recovery
  let q1 = isTestWeek ? testSessionFor(goal) : qualityFor(goal, phase, weekIdx, focus)
  if (recovery && !isTestWeek && q1.pace !== 'E') {
    q1 = {
      title: '轻松跑 + 跨步（恢复优先）',
      detail: 'E 配速 40 分钟 + 6×20 秒跨步；本周按恢复优先降载，不安排质量课',
      pace: 'E',
      km: Math.max(5, Math.round((q1.km || 8) * 0.6)),
    }
  }
  let q2 = isTestWeek
    ? { title: '轻松跑 + 跨步', detail: 'E 配速 30 分钟 + 4×20 秒跨步', pace: 'E' }
    : secondQualityFor(goal, phase)
  let long = { title: '长距离', detail: longDetailFor(goal, phase), pace: 'E' }
  let volumeScale = 1
  // 训练体系：不同体系的质量课结构 / 强度侧重不同
  const system = cfg.system || 'daniels'
  if (system === 'maf') {
    q1 = { title: '低心率有氧跑', detail: '心率压在 (180−年龄) 以下，全程可轻松对话；不做速度刺激', pace: 'E', km: q1.km }
    q2 = { title: '低心率有氧跑', detail: '心率压在 (180−年龄) 以下，呼吸平稳', pace: 'E' }
    volumeScale = 0.92
  } else if (system === 'hiit') {
    q1 = { title: '短间歇（HIIT）', detail: 'I 配速 6×800 米，组间 2 分钟慢跑；低跑量、高质量', pace: 'I', km: (q1.km || 8) * 0.8 }
    q2 = { title: '重复跑', detail: 'R 配速 8×200 米，组间 200 米慢跑', pace: 'R' }
    long = { title: '轻松有氧跑', detail: 'E 配速 50–60 分钟，替代长距离', pace: 'E' }
    volumeScale = 0.82
  } else if (system === 'polarized') {
    q2 = { title: '轻松跑（极化 80/20）', detail: 'E 配速 40 分钟；本周只有一次高强度课', pace: 'E' }
    volumeScale = 1.03
  } else if (system === 'lydiard' && phase === 'base') {
    q1 = { title: '坡跑 / 协调跑', detail: 'E 配速 + 6×30 秒缓坡加速，注意动作经济；基础期优先有氧容量', pace: 'E', km: q1.km }
    q2 = { title: '轻松跑', detail: 'E 配速 40 分钟，保持有氧积累', pace: 'E' }
  } else if (system === 'hanson') {
    q1 = { title: '马拉松配速节奏跑', detail: 'M 配速 3×3 公里，组间 3 分钟慢跑', pace: 'M', km: Math.min(q1.km || 10, km * 0.32) }
    long = { title: '长距离（封顶）', detail: 'E 配速，最长不超过周跑量 24%；用中等量制造累积疲劳', pace: 'E' }
  } else if (system === 'canova' && (phase === 'peak' || phase === 'taper')) {
    q1 = { title: '专项比赛配速', detail: 'M/目标配速 2×5 公里，组间 5 分钟慢跑', pace: 'M', km: q1.km }
    q2 = { title: '专项耐力', detail: 'T 配速 2×15 分钟，组间 3 分钟慢跑', pace: 'T' }
  }
  if (volumeScale !== 1) km = km * volumeScale
  const to200 = (v) => Math.max(0.2, Math.round(v * 5) / 5) // 距离按 200 m 的整数倍
  const longRatio = system === 'hanson' ? 0.24 : phase === 'taper' ? 0.22 : 0.28
  const longKm = to200(roundHalf(km * longRatio))
  const q1Km = to200(Math.min(roundHalf(q1.km), roundHalf(km * 0.40)))
  const q2Km = to200(Math.min(roundHalf(km * 0.14), roundHalf(km * 0.40)))
  if (cycle !== 7) {
    // 3 / 10 天生理小周期：按固定模式排课，忽略星期几限制
    const pattern = cycle === 10
      ? ['Q1', 'E', 'E', 'Q2', 'REST', 'E', 'L', 'REST', 'E', 'E']
      : ['Q1', 'E', 'REST']
    const easyN = pattern.filter((x) => x === 'E').length
    const used = (pattern.includes('Q1') ? q1Km : 0) + (pattern.includes('Q2') ? q2Km : 0) + (pattern.includes('L') ? longKm : 0)
    const easyKm = easyN ? Math.max(0.5, roundHalf(Math.max(km - used, 2) / easyN)) : 0
    return pattern.map((type, idx) => {
      const label = `D${idx + 1}`
      if (type === 'REST') return { day: label, type: 'REST', title: '休息', detail: '未安排的训练日：完全休息或轻度活动', km: 0, pace: '—' }
      if (type === 'Q1') return { day: label, type: 'Q1', title: q1.title, detail: q1.detail, km: q1Km, pace: q1.pace }
      if (type === 'Q2') return { day: label, type: 'Q2', title: q2.title, detail: q2.detail, km: q2Km, pace: q2.pace }
      if (type === 'L') return { day: label, type: 'L', title: long.title, detail: long.detail, km: longKm, pace: 'E' }
      return { day: label, type: 'E', title: '轻松跑', detail: 'E 配速，轻松对话；可加 6–8×20 秒跨步', km: easyKm, pace: 'E' }
    })
  }
  const easyDays = plan.filter(d => d.type === 'E').length
  const hasLong = plan.some(d => d.type === 'L')
  const used = q1Km + q2Km + (hasLong ? longKm : 0)
  const remaining = Math.max(km - used, 2)
  const easyKm = easyDays ? Math.max(0.5, roundHalf(remaining / easyDays)) : 0
  const rows = []
  for (let idx = 0; idx < 7; idx++) {
    const p = plan.find(d => d.idx === idx)
    const name = DAY_NAMES[idx]
    if (!p) {
      rows.push({ day: name, type: 'REST', title: '休息', detail: '未安排的训练日：完全休息或轻度活动', km: 0, pace: '—' })
      continue
    }
    if (p.type === 'REST') {
      rows.push({
        day: name, type: 'REST', title: '休息',
        detail: p.skipped ? '已选为跑步日，但每周次数较少：把「每周跑几次」调到与所选天数一致即可安排跑步' : '休息',
        km: 0, pace: '—',
      })
      continue
    }
    if (p.type === 'Q1') rows.push({ day: name, type: 'Q1', title: q1.title, detail: q1.detail, km: q1Km, pace: q1.pace })
    else if (p.type === 'Q2') rows.push({ day: name, type: 'Q2', title: q2.title, detail: q2.detail, km: q2Km, pace: q2.pace })
    else if (p.type === 'L') rows.push({ day: name, type: 'L', title: '长距离', detail: longDetailFor(goal, phase), km: longKm, pace: 'E' })
    else rows.push({ day: name, type: 'E', title: '轻松跑', detail: 'E 配速，轻松对话；可加 6–8×20 秒跨步', km: easyKm, pace: 'E' })
  }
  return rows
}

function generatePlan(opts) {
  const spec = GOALS[opts.goal]
  if (!spec) return null
  const start = mondayOnOrAfter(opts.startDate)
  const race = opts.raceDate
  if (!start || isNaN(start.getTime()) || !race || isNaN(race.getTime())) return null
  const cycle = Number(opts.cycleDays) === 10 ? 10 : Number(opts.cycleDays) === 3 ? 3 : 7
  const totalDays = Math.round((race - start) / 86400000)
  const weeks = Math.max(4, Math.min(cycle === 7 ? 26 : 60, Math.round(totalDays / cycle)))
  const taper = Math.min(Math.max(1, Math.round((spec.taper * 7) / cycle)), Math.max(1, weeks - 4))
  const working = weeks - taper
  const base = Math.max(2, Math.round(working * 0.45))
  const build = Math.max(1, Math.round(working * 0.35))
  const peak = Math.max(1, working - base - build)
  const phaseOf = (i) => (i < base ? 'base' : i < base + build ? 'build' : i < base + build + peak ? 'peak' : 'taper')
  const growth = Math.pow(1.06, cycle / 7)

  // 测试周：第 1 周（基线）+ 每 4 周 + 减量前最后一周（指标测试）
  const testWeeks = new Set([0])
  const testGap = Math.max(2, Math.round((4 * 7) / cycle))
  for (let i = testGap; i <= working - 1; i += testGap) testWeeks.add(i)
  if (working >= 3) testWeeks.add(working - 1)

  const startKm = Math.max(15, Math.round(opts.weeklyKm))
  let v = startKm
  const list = []
  for (let i = 0; i < weeks; i++) {
    const phase = phaseOf(i)
    if (i === 0) v = startKm
    else if (phase === 'taper') v = Math.round(v * (i === weeks - taper ? 0.65 : 0.45))
    else if (i % 4 === 3) v = Math.round(v * 0.8)
    else v = Math.round(v * growth)
    v = Math.max(15, Math.min(Math.round(startKm * 1.5), v))
    if (opts.recovery) v = Math.round(v * 0.9)
    const isTest = testWeeks.has(i)
    const days = buildWeek(opts.goal, phase, i, v, isTest, {
      days: opts.days, sessions: opts.sessions, focus: opts.focus, recovery: opts.recovery,
      cycleDays: cycle, system: opts.system,
    })
    const km = kmSum(days)
    list.push({ index: i + 1, phase, km, start: addDays(start, i * cycle), days, test: isTest })
  }

  const bests = recentBests()
  const currentSec = targetFromAbility(opts.goal)
  const targetSec = opts.targetSec || currentSec
  const est = estimateWeeks(opts.goal, currentSec, targetSec)
  return {
    goal: opts.goal, start, race, weeks, cycleDays: cycle, system: opts.system || 'daniels',
    list, startKm, bests,
    days: opts.days, sessions: opts.sessions, focus: opts.focus || 'balanced', recovery: !!opts.recovery,
    currentSec, targetSec,
    cfg: {
      goal: opts.goal,
      startDate: isoLocal(start),
      raceDate: isoLocal(race),
      weeklyKm: Math.round(opts.weeklyKm),
      targetSec: opts.targetSec || null,
      days: opts.days || [],
      sessions: opts.sessions || 0,
      focus: opts.focus || 'balanced',
      recovery: !!opts.recovery,
      cycleDays: cycle,
      system: opts.system || 'daniels',
    },
    estWeeks: est.weeks,
    improvePct: est.improvePct,
    feasible: currentSec == null || targetSec == null || weeks >= est.weeks,
    suggestedTarget: feasibleTarget(opts.goal, currentSec, weeks),
  }
}

/* ---------------- 课表库 / 打卡 / 今日训练 ---------------- */

const PLAN_STORE_KEY = 'runcoach.plans'
const CHECKIN_KEY = 'runcoach.checkins'
const PHASE_NAMES = { base: '基础期', build: '强化期', peak: '比赛专项期', taper: '减量期' }

function loadPlanStore() {
  try { const raw = localStorage.getItem(PLAN_STORE_KEY); return raw ? JSON.parse(raw) : { current: null, plans: [] } } catch (e) { return { current: null, plans: [] } }
}
function savePlanStore(s) {
  try { localStorage.setItem(PLAN_STORE_KEY, JSON.stringify(s)); return true } catch (e) { return false }
}
function loadCheckins() {
  try { const raw = localStorage.getItem(CHECKIN_KEY); return raw ? JSON.parse(raw) : {} } catch (e) { return {} }
}
function saveCheckins(c) {
  try { localStorage.setItem(CHECKIN_KEY, JSON.stringify(c)); return true } catch (e) { return false }
}

function activePlan() {
  const s = loadPlanStore()
  return (s.plans || []).find(p => p.id === s.current) || null
}

function setCurrentPlan(id) {
  const s = loadPlanStore()
  s.current = id
  savePlanStore(s)
}

function savePlanToLibrary(plan) {
  const store = loadPlanStore()
  const name = `${GOALS[plan.goal].label} · ${isoLocal(plan.start)}~${isoLocal(plan.race)}`
  const id = 'p' + Date.now()
  store.plans = store.plans || []
  store.plans.unshift({ id, name, createdAt: Date.now(), cfg: plan.cfg, list: plan.list })
  store.current = id
  return savePlanStore(store) ? id : null
}

function deletePlanFromLibrary(id) {
  const store = loadPlanStore()
  store.plans = (store.plans || []).filter(p => p.id !== id)
  if (store.current === id) store.current = store.plans.length ? store.plans[0].id : null
  savePlanStore(store)
}

function updateActivePlan(mutator) {
  const store = loadPlanStore()
  const p = (store.plans || []).find(x => x.id === store.current)
  if (!p) return false
  mutator(p)
  return savePlanStore(store)
}

/* ---------- 训练记录同步 + 课表匹配（允许小幅偏差） ---------- */

function paceSecOf(pace) {
  if (!pace || pace === '—') return null
  if (pace === 'E') return PACE.E[1] // 轻松跑取慢端，匹配更宽松
  return PACE[pace] || null
}

function sameDay(a, b) {
  return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate()
}

/** 把已有训练记录（内置 + 导入）匹配到课表；距离/配速小幅偏低仍算完成。返回逐日结果。 */
function matchPlanToActivities(plan) {
  const start = mondayOnOrAfter(new Date(plan.cfg.startDate + 'T12:00:00'))
  const acts = ALL
    .filter(a => a.start)
    .map(a => ({ a, d: new Date(a.start * 1000) }))
  const c = loadCheckins()
  const results = []
  const today = new Date()
  const cycle = Number(plan.cfg && plan.cfg.cycleDays) === 10 ? 10 : Number(plan.cfg && plan.cfg.cycleDays) === 3 ? 3 : 7
  plan.list.forEach((w, wi) => w.days.forEach((d, di) => {
    if (d.type === 'REST') return
    const date = addDays(start, wi * cycle + di)
    const key = isoLocal(date)
    const targetKm = d.km || 5
    const targetPace = paceSecOf(d.pace)
    // 同一天或 ±1 天内的训练记录
    const near = acts.filter(x => {
      const diff = Math.abs(x.d - date) / 86400000
      return diff < 1.01 || (sameDay(x.d, date))
    })
    let best = null
    for (const x of near) {
      const km = (x.a.distance || 0) / 1000
      const distRatio = km / targetKm
      const actPace = parsePaceSec(x.a.avgPace)
      const paceRatio = (actPace && targetPace) ? actPace / targetPace : null
      const distOk = distRatio >= (d.type === 'Q1' || d.type === 'Q2' || d.type === 'L' ? 0.75 : 0.7)
      const paceOk = paceRatio == null || paceRatio <= (d.type === 'E' || d.type === 'L' ? 1.3 : 1.15)
      if (distOk && paceOk) { best = { a: x.a, km, actPace }; break }
    }
    if (best) {
      if (!c[key] || !c[key].done) {
        c[key] = {
          done: true, type: d.type, title: d.title,
          km: Math.round(best.km * 10) / 10, plan: plan.name,
          matched: true, activity: best.a.id,
          note: '自动匹配训练记录',
        }
      }
      results.push({ key, date, day: d, status: 'matched', km: best.km, actPace: best.actPace })
    } else if (key < isoLocal(today)) {
      results.push({ key, date, day: d, status: 'missed' })
    } else {
      results.push({ key, date, day: d, status: 'pending' })
    }
  }))
  saveCheckins(c)
  return results
}

function renderSyncResult(results) {
  const el = $('syncResult')
  if (!el) return
  const matched = results.filter(r => r.status === 'matched').length
  const missed = results.filter(r => r.status === 'missed').length
  const pending = results.filter(r => r.status === 'pending').length
  const rows = results
    .filter(r => r.status !== 'pending')
    .slice(-14)
    .map(r => `<tr><td>${r.key}</td><td>${esc(r.day.title)}</td><td>${r.day.km ? r.day.km + ' km' : '—'}</td>
      <td>${r.status === 'matched' ? '✓ 已匹配' : '未完成'}</td>
      <td>${r.status === 'matched' ? (r.km ? Math.round(r.km * 10) / 10 + ' km' : '—') : '—'}</td></tr>`)
    .join('')
  el.innerHTML = `<p class="small" style="margin:8px 0 6px">同步结果：匹配 ${matched} 次 · 未完成 ${missed} 次 · 待完成 ${pending} 次（距离 ≥ 课表 75%、配速不慢于 15% 视为完成；轻松跑/长距离放宽到 70% 与 30%）</p>` +
    (rows ? `<table class="tbl"><thead><tr><th>日期</th><th>课次</th><th>计划</th><th>状态</th><th>实际</th></tr></thead><tbody>${rows}</tbody></table>` : '<p class="muted small">没有可展示的历史课次。</p>')
}

function planDayFor(plan, date) {
  if (!plan || !plan.cfg || !plan.list || !plan.list.length) return null
  const cycle = Number(plan.cfg.cycleDays) === 10 ? 10 : Number(plan.cfg.cycleDays) === 3 ? 3 : 7
  const start = mondayOnOrAfter(new Date(plan.cfg.startDate + 'T12:00:00'))
  const d = new Date(date.getFullYear(), date.getMonth(), date.getDate())
  const diff = Math.round((d - start) / 86400000)
  if (diff < 0 || diff >= plan.list.length * cycle) return null
  const weekIdx = Math.floor(diff / cycle)
  const dayIdx = diff % cycle
  const week = plan.list[weekIdx]
  if (!week || !week.days[dayIdx]) return null
  return { week, weekIdx, dayIdx }
}

function planProgress(plan, today) {
  const c = loadCheckins()
  const cycle = Number(plan.cfg && plan.cfg.cycleDays) === 10 ? 10 : Number(plan.cfg && plan.cfg.cycleDays) === 3 ? 3 : 7
  const start = mondayOnOrAfter(new Date(plan.cfg.startDate + 'T12:00:00'))
  const todayKey = isoLocal(today)
  let done = 0, elapsedRun = 0, totalRun = 0
  plan.list.forEach((w, wi) => w.days.forEach((d, di) => {
    if (d.type === 'REST') return
    totalRun++
    const key = isoLocal(addDays(start, wi * cycle + di))
    if (key <= todayKey) {
      elapsedRun++
      if (c[key] && c[key].done) done++
    }
  }))
  return { done, elapsedRun, totalRun, rate: elapsedRun ? Math.round(done / elapsedRun * 100) : 0 }
}

function checkinToday(action, rating) {
  const plan = activePlan()
  if (!plan) return false
  const today = new Date()
  const hit = planDayFor(plan, today)
  if (!hit) return false
  const day = hit.week.days[hit.dayIdx]
  const c = loadCheckins()
  const key = isoLocal(today)
  const base = { done: true, type: day.type, title: day.title, km: Math.max(0, day.km || 0), plan: plan.name }
  if (rating && typeof rating === 'object') {
    if (rating.rpe) base.rpe = Number(rating.rpe)
    if (rating.feel) base.feel = String(rating.feel)
    if (rating.note) base.note = String(rating.note).slice(0, 120)
  }
  if (action === 'done') c[key] = base
  else if (action === 'easy') c[key] = { ...base, type: 'E', title: '轻松跑（自行调整）', km: Math.max(3, Math.round((day.km || 6) * 0.6)) }
  else c[key] = { ...base, type: 'REST', title: '休息', km: 0 }
  return saveCheckins(c)
}

function renderTodayCard() {
  const plan = activePlan()
  const today = new Date()
  if (!plan) {
    return `<div class="card">
      <div class="k">今日训练</div>
      <p class="small muted" style="margin:6px 0 8px">还没有激活的训练计划。先生成一份建议计划并保存到课表库，或在「训练计划」页选择已保存的课表。</p>
      <button class="btn" data-goto="plan">去生成计划</button>
    </div>`
  }
  const hit = planDayFor(plan, today)
  if (!hit) {
    const start = mondayOnOrAfter(new Date(plan.cfg.startDate + 'T12:00:00'))
    const todayKey = isoLocal(today)
    if (todayKey < isoLocal(start)) {
      const firstRunIdx = plan.list[0].days.findIndex(d => d.type !== 'REST')
      const firstRun = firstRunIdx >= 0 ? plan.list[0].days[firstRunIdx] : plan.list[0].days[0]
      const daysUntil = Math.round((start - today) / 86400000)
      return `<div class="card">
        <div class="k">今日训练</div>
        <p class="small" style="margin:6px 0 4px">计划「${esc(plan.name)}」将于 ${isoLocal(start)}（${DAY_NAMES[(start.getDay() + 6) % 7]}）开始，还有 ${daysUntil} 天。</p>
        <p class="small muted" style="margin:0 0 6px">第一周首日课表：${esc(firstRun.title)}${firstRun.km ? ' · ' + firstRun.km + ' km' : ''} —— ${esc(firstRun.detail)}</p>
        <p class="small muted" style="margin:0">开始前建议保持轻松跑，确保周一能正常开训。</p>
      </div>`
    }
    return `<div class="card"><div class="k">今日训练</div>
      <p class="small muted" style="margin:6px 0 0">计划「${esc(plan.name)}」的时间范围已结束。去「训练计划」生成新计划或选择其他课表。</p></div>`
  }
  const day = hit.week.days[hit.dayIdx]
  const prog = planProgress(plan, today)
  const key = isoLocal(today)
  const ck = loadCheckins()[key]
  const isRest = day.type === 'REST'
  return `<div class="card">
    <div style="display:flex;justify-content:space-between;align-items:center;gap:10px">
      <div class="k">今日训练 · 第 ${hit.weekIdx + 1} 周 ${DAY_NAMES[hit.dayIdx]} · ${esc(plan.name)}</div>
      <span class="chip ${ck && ck.done ? 'solid' : ''}">${ck && ck.done ? '已完成' : '待完成'}</span>
    </div>
    <h3 style="margin:8px 0 2px">${esc(day.title)}</h3>
    <p class="small muted" style="margin:0 0 4px">${day.pace === '—' ? '' : '配速 ' + paceLabel(day.pace) + ' · '}${day.km ? day.km + ' km' : ''} · ${phaseNameOf(hit.week.phase)}</p>
    <p class="small" style="margin:0 0 8px">${esc(day.detail)}</p>
    ${ck && ck.done ? '' : `<div style="display:flex;gap:8px;flex-wrap:wrap">
      <button class="btn" data-checkin="done">完成打卡</button>
      ${isRest ? '' : '<button class="btn ghost" data-checkin="easy">改为轻松跑</button>'}
      <button class="btn ghost" data-checkin="rest">今天休息</button>
    </div>
    <div id="rateForm" style="display:none;margin-top:10px;border-top:1px solid var(--line);padding-top:10px">
      <div class="form-row" style="gap:10px">
        <div class="field"><label>体感 RPE（1–10）</label>
          <select id="rateRpe">${Array.from({ length: 10 }, (_, i) => `<option value="${i + 1}" ${i + 1 === 6 ? 'selected' : ''}>${i + 1}</option>`).join('')}</select></div>
        <div class="field"><label>难度</label>
          <select id="rateFeel"><option>太轻松</option><option selected>刚好</option><option>偏难</option></select></div>
        <div class="field" style="flex:1;min-width:180px"><label>评价</label>
          <input id="rateNote" placeholder="例如：后程有点累 / 状态不错" /></div>
        <button class="btn" id="rateSave">保存评价</button>
      </div>
    </div>`}
    ${ck && ck.done ? `<p class="small muted" style="margin:8px 0 0">已完成${ck.rpe ? ` · RPE ${ck.rpe}${ck.feel ? ' · ' + esc(ck.feel) : ''}` : ''}${ck.note ? ` · “${esc(ck.note)}”` : ''}</p>` : ''}
    <p class="muted small" style="margin:10px 0 0">计划完成率 ${prog.rate}% · 已完成 ${prog.done}/${prog.elapsedRun} 次（计划共 ${prog.totalRun} 次）</p>
  </div>`
}

function phaseNameOf(p) { return PHASE_NAMES[p] || p }

function renderPlanLibrary() {
  const el = $('planLib')
  if (!el) return
  const store = loadPlanStore()
  if (!store.plans || !store.plans.length) {
    el.innerHTML = '<p class="muted small">还没有保存的课表。生成计划后点「保存到课表库」，保存份数不限。</p>'
    return
  }
  el.innerHTML = `<p class="small muted" style="margin:0 0 8px">已保存 ${store.plans.length} 份课表（不限份数）。</p>` +
    `<table class="tbl"><thead><tr><th>课表</th><th>周数</th><th>状态</th><th></th></tr></thead><tbody>` +
    store.plans.map(p => `<tr>
      <td>${esc(p.name)}</td>
      <td>${p.list.length} 周</td>
      <td>${p.id === store.current ? '<span class="chip solid">当前</span>' : ''}</td>
      <td style="text-align:right;white-space:nowrap">
        <button class="btn ghost" data-useplan="${esc(p.id)}" style="padding:2px 8px;font-size:11px">使用</button>
        <button class="btn ghost" data-delplan="${esc(p.id)}" style="padding:2px 8px;font-size:11px">删除</button>
      </td></tr>`).join('') + '</tbody></table>'
  el.querySelectorAll('[data-useplan]').forEach(b => {
    b.onclick = () => {
      setCurrentPlan(b.dataset.useplan)
      rendered.overview = false
      renderPlanLibrary()
    }
  })
  el.querySelectorAll('[data-delplan]').forEach(b => {
    b.onclick = () => {
      deletePlanFromLibrary(b.dataset.delplan)
      rendered.overview = false
      renderPlanLibrary()
    }
  })
}

/* ---------------- 计划分析 / 快速调整 / 记录 ---------------- */

function planMetrics(plan) {
  const runs = []
  plan.list.forEach((w) => w.days.forEach((d) => { if (d.type !== 'REST') runs.push({ w, d }) }))
  const totalKm = Math.round(plan.list.reduce((s, w) => s + w.km, 0) * 10) / 10
  const byPace = { E: 0, T: 0, I: 0, R: 0, M: 0 }
  for (const r of runs) {
    const p = Object.prototype.hasOwnProperty.call(byPace, r.d.pace) ? r.d.pace : 'E'
    byPace[p] += r.d.km || 0
  }
  const qualityCounts = plan.list.map(w => w.days.filter(d => d.type === 'Q1' || d.type === 'Q2').length)
  const longKm = runs.filter(r => r.d.type === 'L').reduce((s, r) => s + (r.d.km || 0), 0)
  const testWeeks = plan.list.filter(w => w.test).length
  return {
    runs, totalKm, avgKm: plan.list.length ? Math.round(totalKm / plan.list.length) : 0,
    byPace, qualityCounts, maxQuality: Math.max(0, ...qualityCounts),
    longKm, testWeeks, weeks: plan.list.length,
  }
}

function planChecks(plan, m) {
  const checks = []
  const pct = (v) => m.totalKm > 0 ? (v / m.totalKm * 100) : 0
  checks.push({ ok: m.maxQuality <= 2, text: `每周质量课最多 ${m.maxQuality} 次（上限 2 次）` })
  checks.push({ ok: pct(m.byPace.T) <= 10.5, text: `阈值 T 占比 ${pct(m.byPace.T).toFixed(1)}%（上限 10%）` })
  checks.push({ ok: pct(m.byPace.I) <= 8.5, text: `间歇 I 占比 ${pct(m.byPace.I).toFixed(1)}%（上限 8%）` })
  checks.push({ ok: pct(m.byPace.R) <= 5.5, text: `重复 R 占比 ${pct(m.byPace.R).toFixed(1)}%（上限 5%）` })
  const longPct = pct(m.longKm)
  checks.push({ ok: longPct >= 18 && longPct <= 35, text: `长距离占比 ${longPct.toFixed(1)}%（建议 20–35%）` })
  let jump = null
  for (let i = 1; i < plan.list.length; i++) {
    const prev = plan.list[i - 1].km, cur = plan.list[i].km
    if (prev > 0 && cur > prev * 1.12) { jump = i + 1; break }
  }
  checks.push({ ok: jump === null, text: jump === null ? '周跑量增幅均 ≤10%' : `第 ${jump} 周跑量增幅超过 10%` })
  const downCount = plan.list.filter((w, i) => i > 0 && w.km < plan.list[i - 1].km).length
  checks.push({ ok: downCount >= 1, text: `减量周 ${downCount} 个（每 3–4 周一次）` })
  checks.push({ ok: m.testWeeks >= 2, text: `测试周 ${m.testWeeks} 个（基线 / 指标 / 赛前）` })
  return checks
}

function renderPlanAnalysis(plan) {
  const m = planMetrics(plan)
  const checks = planChecks(plan, m)
  const pct = (v) => m.totalKm > 0 ? (v / m.totalKm * 100) : 0
  const qualityN = m.runs.filter(r => r.d.type === 'Q1' || r.d.type === 'Q2').length
  return `<div class="card" style="margin-top:14px">
    <div class="k">计划分析（自动）</div>
    <p class="small muted" style="margin:6px 0 4px">共 ${m.weeks} 周 · 总跑量 ${Math.round(m.totalKm)} km（周均 ${m.avgKm} km）· 质量课 ${qualityN} 次 · 测试周 ${m.testWeeks} 个</p>
    <p class="small muted" style="margin:0 0 8px">强度分布（按距离）：E ${pct(m.byPace.E).toFixed(0)}% · M ${pct(m.byPace.M).toFixed(0)}% · T ${pct(m.byPace.T).toFixed(0)}% · I ${pct(m.byPace.I).toFixed(0)}% · R ${pct(m.byPace.R).toFixed(0)}%</p>
    <ul class="small" style="margin:0 0 10px;padding-left:18px">
      ${checks.map(c => `<li>${c.ok ? '✓' : '⚠'} ${esc(c.text)}</li>`).join('')}
    </ul>
    <div style="display:flex;gap:8px;flex-wrap:wrap">
      ${checks.some(c => !c.ok) ? '<button class="btn" id="autoFix">一键修正</button>' : '<span class="chip solid">结构合理</span>'}
      <button class="btn ghost" data-adj="vol-">跑量 −10%</button>
      <button class="btn ghost" data-adj="vol+">跑量 +10%</button>
      <button class="btn ghost" data-adj="quality-easy">质量课降为轻松跑</button>
    </div>
  </div>`
}

function adjustPlan(plan, action) {
  const to200 = (v) => Math.max(0.2, Math.round(v * 5) / 5)
  const scaleOf = action === 'vol+' ? 1.1 : 0.9
  if (action === 'vol-' || action === 'vol+') {
    plan.list.forEach(w => {
      w.days.forEach(d => { if (d.type !== 'REST') d.km = to200((d.km || 0) * scaleOf) })
      w.km = kmSum(w.days)
    })
    plan.adjusted = (plan.adjusted || '') + (action === 'vol+' ? ' 跑量 +10%' : ' 跑量 −10%')
  } else if (action === 'quality-easy') {
    plan.list.forEach(w => {
      w.days.forEach(d => {
        if (d.type === 'Q1' || d.type === 'Q2') {
          d.type = 'E'
          d.title = '轻松跑（质量课已降级）'
          d.detail = 'E 配速；本周质量课已降为轻松跑，注意恢复'
          d.pace = 'E'
          d.km = to200((d.km || 6) * 0.6)
        }
      })
      w.km = kmSum(w.days)
    })
    plan.adjusted = (plan.adjusted || '') + ' 质量课已降级'
  }
  return plan
}

function autoFixPlan(plan) {
  const to200 = (v) => Math.max(0.2, Math.round(v * 5) / 5)
  plan.list.forEach(w => {
    if (w.test) return
    const qs = w.days.filter(d => d.type === 'Q1' || d.type === 'Q2')
    qs.slice(2).forEach(d => {
      d.type = 'E'
      d.title = '轻松跑（自动降级）'
      d.detail = 'E 配速，控制强度'
      d.pace = 'E'
      d.km = to200((d.km || 6) * 0.6)
    })
    w.km = kmSum(w.days)
  })
  // T 占比过高：从后往前把部分 T 课降为 E，直到占比 ≤10%
  const m0 = planMetrics(plan)
  if (m0.byPace.T / Math.max(m0.totalKm, 1) > 0.105) {
    const tSessions = []
    plan.list.forEach(w => w.days.forEach(d => { if (d.pace === 'T' && d.km) tSessions.push({ w, d }) }))
    for (let i = tSessions.length - 1; i >= 0; i -= 2) {
      const { w, d } = tSessions[i]
      d.type = 'E'
      d.title = '轻松跑（自动降级）'
      d.detail = 'E 配速，控制强度'
      d.pace = 'E'
      d.km = to200((d.km || 6) * 0.6)
      w.km = w.days.reduce((s, dd) => s + (dd.km || 0), 0)
      const mm = planMetrics(plan)
      if (mm.byPace.T / Math.max(mm.totalKm, 1) <= 0.10) break
    }
  }
  // 跑量跳增：压到前一周 +10%
  for (let i = 1; i < plan.list.length; i++) {
    const prev = plan.list[i - 1].km, cur = plan.list[i]
    if (prev > 0 && cur.km > prev * 1.10) {
      const scale = Math.max(0.3, (prev * 1.10) / cur.km)
      cur.days.forEach(d => { if (d.type !== 'REST') d.km = to200((d.km || 0) * scale) })
      cur.km = kmSum(cur.days)
    }
  }
  plan.adjusted = (plan.adjusted || '') + ' 已自动修正结构'
  return plan
}

function renderPlanRecords() {
  const el = $('planRecords')
  if (!el) return
  const c = loadCheckins()
  const keys = Object.keys(c).sort().reverse().slice(0, 30)
  if (!keys.length) {
    el.innerHTML = '<p class="muted small">还没有打卡记录。去「概览 → 今日训练」完成打卡。</p>'
    return
  }
  el.innerHTML = `<table class="tbl"><thead><tr><th>日期</th><th>内容</th><th>距离</th><th>评价</th><th>课表</th></tr></thead><tbody>` +
    keys.map(k => {
      const r = c[k]
      const evalText = r.rpe ? `RPE ${r.rpe}${r.feel ? ' · ' + esc(r.feel) : ''}${r.note ? ' · ' + esc(r.note) : ''}` : ''
      return `<tr><td>${k}</td><td>${esc(r.title || r.type || '')}</td><td>${r.km ? r.km + ' km' : '—'}</td><td class="muted" style="max-width:240px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${evalText}</td><td class="muted">${esc(r.plan || '')}</td></tr>`
    }).join('') + '</tbody></table>'
}

function renderPlan() {
  const el = $('view-plan')
  const wk = weeklyVolume(28)
  const defaultWeekly = Math.max(20, Math.round(wk.km / 4))
  const nextMon = mondayOnOrAfter(new Date())
  const defaultRace = addDays(nextMon, 12 * 7)
  const bests = recentBests()
  const ref5 = bests.b5 ? `${fmtDur(bests.b5.time)}（${dateOf(bests.b5.date)}）` : '—'
  const ref10 = bests.b10 ? `${fmtDur(bests.b10.time)}（${dateOf(bests.b10.date)}）` : '—'
  const state = {
    goal: '10K',
    days: [1, 3, 5, 6],
    sessions: 4,
    cycleDays: 7,
    focus: 'balanced',
    recovery: false,
    hms: { h: 0, m: 38, s: 0 },
    last: null,
    step: 1,
  }
  const planHr = loadHrSettings()
  const standalone = isStandalone()

  el.innerHTML = `
    <p class="eyebrow">PLAN BUILDER</p>
    <h1 style="margin:8px 0 4px">训练计划</h1>
    <p class="muted small">三步生成建议课表：① 目标 → ② 安排 → ③ 偏好。所有数值都是建议，可随时修改；生成次数不限，课表保存份数不限。依据：丹尼尔斯 E/M/T/I/R 配速、80/20 轻松跑、周期化减量、测试周校准。</p>
    <hr class="rule">
    <div class="wizard">
      <div class="steps" id="planSteps">
        <span class="step on" data-step="1">① 目标</span>
        <span class="step" data-step="2">② 安排</span>
        <span class="step" data-step="3">③ 偏好</span>
      </div>
      <div class="panel on" data-panel="1">
        <div class="field"><label>目标项目</label>
          <div id="goalPicker" style="display:flex;gap:6px;flex-wrap:wrap">
            ${Object.entries(GOALS).map(([k, g]) => `<button type="button" class="btn ghost goal-btn" data-goal="${k}" style="padding:5px 10px;font-size:12px">${g.label}</button>`).join('')}
          </div>
        </div>
        <div class="form-row" style="margin-top:10px">
          <div class="field"><label>比赛日期</label><input type="date" id="planRace" value="${isoLocal(defaultRace)}"></div>
          <div class="field"><label>开始日期（周一）</label><input type="date" id="planStart" value="${isoLocal(nextMon)}"></div>
        </div>
        <div class="field" style="margin-top:10px"><label>快速模板（可选，点一下直接生成）</label>
          <div id="planTemplates" style="display:flex;gap:6px;flex-wrap:wrap">
            ${PLAN_TEMPLATES.map(t => `<button type="button" class="btn ghost" data-tpl="${t.id}" style="padding:5px 10px;font-size:12px">${t.name}</button>`).join('')}
          </div>
        </div>
      </div>
      <div class="panel" data-panel="2">
        <div class="form-row">
          <div class="field" style="min-width:340px">
            <label>每周跑步日（选中的天都会安排跑步）</label>
            <div id="dayPicker" style="display:flex;gap:6px;flex-wrap:wrap">
              ${DAY_NAMES.map((d, i) => `<button type="button" class="btn ghost day-btn" data-day="${i}" style="padding:5px 10px;font-size:12px">${d}</button>`).join('')}
            </div>
          </div>
          <div class="field"><label>每周跑几次（默认 = 所选天数）</label>
            <input type="number" id="planSessions" min="1" max="7" value="4" style="min-width:90px"></div>
          <div class="field"><label>每周跑量 km（建议 ${defaultWeekly}）</label>
            <input type="number" id="planKm" min="10" max="200" value="${defaultWeekly}" style="min-width:110px"></div>
          <div class="field"><label>周期天数（小周期）</label>
            <select id="planCycle">
              <option value="3">3 天小周期</option>
              <option value="7" selected>7 天小周期（默认）</option>
              <option value="10">10 天小周期</option>
            </select></div>
        </div>
        <div class="form-row" style="margin-top:10px">
          <div class="field" style="min-width:320px">
            <label>目标成绩 · 时 : 分 : 秒（留空用参考值）</label>
            <div style="display:flex;align-items:center;gap:5px">
              <input type="number" id="targetH" min="0" max="9" value="0" style="width:52px;text-align:center" />
              <b style="font-size:16px">:</b>
              <input type="number" id="targetM" min="0" max="59" value="38" style="width:60px;text-align:center" />
              <b style="font-size:16px">:</b>
              <input type="number" id="targetS" min="0" max="59" value="0" style="width:60px;text-align:center" />
              <span id="targetPreview" class="small muted" style="margin-left:6px"></span>
            </div>
            <div style="display:flex;gap:8px;margin-top:6px">
              <input type="range" id="rangeH" min="0" max="9" step="1" style="flex:1" title="时" />
              <input type="range" id="rangeM" min="0" max="59" step="1" style="flex:1" title="分" />
              <input type="range" id="rangeS" min="0" max="59" step="1" style="flex:1" title="秒" />
            </div>
            <div class="small muted" style="display:flex;justify-content:space-between;margin-top:2px"><span>时</span><span>分</span><span>秒</span></div>
          </div>
          <button class="btn ghost" id="useRef">用参考成绩</button>
        </div>
      </div>
      <div class="panel" data-panel="3">
        <div class="form-row">
          <div class="field"><label>阶段侧重</label>
            <select id="planFocus">
              <option value="balanced" selected>均衡</option>
              <option value="speed">速度优先</option>
              <option value="endurance">耐力优先</option>
            </select>
          </div>
          <div class="field" style="min-width:200px"><label>训练体系</label>
            <select id="planSystem">
              <option value="daniels" selected>Daniels VDOT（默认）</option>
              <option value="pyramidal">金字塔 Pyramidal</option>
              <option value="polarized">极化 Polarized 80/20</option>
              <option value="lydiard">Lydiard 有氧基础</option>
              <option value="hanson">Hanson 累积疲劳</option>
              <option value="canova">Canova 专项耐力</option>
              <option value="maf">MAF 低心率</option>
              <option value="hiit">HIIT 速度</option>
            </select>
          </div>
          <label class="small muted" style="display:flex;align-items:center;gap:6px;padding-bottom:8px">
            <input type="checkbox" id="planRecovery" style="width:auto" /> 恢复优先（周跑量 −10%，质量课降为轻松跑）
          </label>
        </div>
        <p class="small muted" style="margin:10px 0 0">体系只改变质量课结构与强度侧重，不改变周期长度：Lydiard 基础期不排强度，Polarized 每周只保留一次高强度，HIIT 降低跑量、提高强度。</p>
      </div>
      <div class="actions">
        <button class="btn ghost" id="prevStep" style="display:none">上一步</button>
        <button class="btn" id="nextStep">下一步</button>
        <button class="btn" id="genPlan" style="display:none">生成建议计划</button>
        <button class="btn ghost" id="savePlan">保存到课表库</button>
        <button class="btn ghost" id="exportCsv">导出课表 CSV</button>
        <button class="btn" id="exportZip">${standalone ? '导出 FIT 课表（ZIP）' : 'COROS 发送课表到手表'}</button>
        <button class="btn ghost" id="syncRecords">同步训练记录</button>
        <button class="btn ghost" id="printPlan">打印 / 导出 PDF</button>
      </div>
      <div id="sendNote" class="small muted" style="margin-top:10px"></div>
    </div>
    <div class="card" style="margin-top:14px">
      <div class="k">心率参考（年龄 / 最大心率）</div>
      <p class="small muted" style="margin:6px 0 8px">按年龄估算最大心率（220−年龄），也可直接填实测值；区间用于课表的心率目标。</p>
      <div class="form-row" style="align-items:flex-end;gap:10px">
        <div class="field"><label>年龄</label><input type="number" id="planHrAge" min="10" max="100" value="${planHr.age}" style="min-width:90px"></div>
        <div class="field"><label>最大心率（留空=220−年龄）</label><input type="number" id="planHrMax" min="120" max="240" value="${planHr.maxHrSet ? planHr.maxHr : ''}" placeholder="${planHr.maxHr}" style="min-width:110px"></div>
        <button class="btn ghost" id="planHrSave">保存心率参考</button>
      </div>
      <p class="small muted" id="planHrZones" style="margin:8px 0 0"></p>
    </div>
    <div class="card" style="margin-top:14px">
      <div class="k">按：我的需求调整</div>
      <p class="small muted" style="margin:6px 0 8px">例如：「这周太累了，减量」「周三不能跑」「质量课改成轻松跑」「速度优先」「比赛推迟两周」「目标 18:30」。</p>
      <div class="form-row">
        <textarea id="planText" rows="2" style="flex:1;min-width:240px;padding:8px;border:1px solid var(--line-strong);border-radius:2px;font:inherit;background:var(--bg);color:var(--fg)"></textarea>
        <button class="btn" id="applyText">按：我的需求调整</button>
      </div>
      <div id="textResult" class="small muted" style="margin-top:8px"></div>
    </div>
    <p class="muted small" style="margin:10px 0 0">${standalone
      ? '导出 FIT：点「导出 FIT 课表（ZIP）」把整份课表导出为 ZIP，解压后每节课是一个 .fit 训练课文件，可导入高驰 / 佳明 / Garmin Connect / 其他支持 FIT 训练课的设备。也可用每节课后的「发到手表」单独导出。独立 HTML 版不支持一键直推。'
      : '发送到手表：走高驰官方 MCP 写工具（createScheduledWorkout）。需在 DSH 界面中打开本页并已「登录高驰」，点「COROS 发送课表到手表」即可一键创建课表并排期到日历（仅今天起 90 天内），高驰 App 同步后手表可见。佳明手表暂不支持一键发送（后续版本接入）。也可用每节课后的「发到手表」导出 FIT 训练课文件手动导入。'}</p>
    <p class="muted small" id="refTargetLine" style="margin:10px 0 0"></p>
    <div id="planOut"></div>
    <div id="syncResult"></div>
    <h2>课表库（不限份数）</h2>
    <div id="planLib"></div>
    <h2>训练记录（近 30 天打卡）</h2>
    <div id="planRecords"></div>
  `

  // 训练计划页的心率参考（与教练页共用 runcoach.hr）
  const planHrZoneText = () => {
    const h = loadHrSettings()
    const zs = [[0.6, 0.7, 'E'], [0.7, 0.8, 'M'], [0.8, 0.9, 'T'], [0.9, 0.98, 'I'], [0.98, 1.0, 'R']]
    return `最大心率 ${h.maxHr} bpm（${h.maxHrSet ? '手动填写' : '220−年龄 估算'}） · ` +
      zs.map(([lo, hi, n]) => `${n} ${Math.round(h.maxHr * lo)}–${Math.round(h.maxHr * hi)}`).join(' · ')
  }
  const planHrZonesEl = $('planHrZones')
  if (planHrZonesEl) planHrZonesEl.textContent = planHrZoneText()
  const planHrSaveBtn = $('planHrSave')
  if (planHrSaveBtn) planHrSaveBtn.onclick = () => {
    const prev = loadHrSettings()
    const s = {
      age: Number($('planHrAge').value) || 30,
      maxHr: Number($('planHrMax').value) || 0,
      restHr: prev.restHr,
      method: prev.method,
    }
    try { localStorage.setItem('runcoach.hr', JSON.stringify(s)) } catch (e) { /* ignore */ }
    const z = $('planHrZones')
    if (z) z.textContent = planHrZoneText()
  }

  const phaseLegend = { base: '基础期', build: '强化期', peak: '比赛专项期', taper: '减量期' }

  // ---- 步骤导航 ----
  const showStep = (n) => {
    state.step = n
    el.querySelectorAll('.step').forEach(s => s.classList.toggle('on', Number(s.dataset.step) === n))
    el.querySelectorAll('.panel').forEach(p => p.classList.toggle('on', Number(p.dataset.panel) === n))
    const isFirst = n === 1
    const isLast = n === 3
    $('prevStep').style.display = isFirst ? 'none' : ''
    $('nextStep').style.display = isLast ? 'none' : ''
    $('genPlan').style.display = isLast ? '' : 'none'
  }
  $('nextStep').onclick = () => showStep(Math.min(3, state.step + 1))
  $('prevStep').onclick = () => showStep(Math.max(1, state.step - 1))

  // ---- 目标项目 ----
  const syncGoals = () => {
    el.querySelectorAll('.goal-btn').forEach(b => {
      const on = b.dataset.goal === state.goal
      b.style.background = on ? 'var(--fg)' : ''
      b.style.color = on ? 'var(--fg-inverse)' : ''
    })
  }
  el.querySelectorAll('.goal-btn').forEach(b => {
    b.onclick = () => { state.goal = b.dataset.goal; syncGoals(); setRefTarget() }
  })
  syncGoals()

  // ---- 跑步日 ----
  const syncDayButtons = () => {
    el.querySelectorAll('.day-btn').forEach(b => {
      const d = Number(b.dataset.day)
      const on = state.days.includes(d)
      b.style.background = on ? 'var(--fg)' : ''
      b.style.color = on ? 'var(--fg-inverse)' : ''
    })
  }
  el.querySelectorAll('.day-btn').forEach(b => {
    b.onclick = () => {
      const d = Number(b.dataset.day)
      if (state.days.includes(d)) state.days = state.days.filter(x => x !== d)
      else state.days = state.days.concat([d]).sort((a, b) => a - b)
      if (!state.days.length) state.days = [d]
      state.sessions = state.days.length // 选中的天都安排跑步
      $('planSessions').value = String(state.sessions)
      syncDayButtons()
    }
  })
  syncDayButtons()
  $('planSessions').onchange = () => {
    state.sessions = Math.max(1, Math.min(Number($('planSessions').value) || state.sessions, state.days.length))
    $('planSessions').value = String(state.sessions)
  }

  // ---- 目标成绩 hh:mm:ss ----
  const hEl = $('targetH'), mEl = $('targetM'), sEl = $('targetS')
  const rH = $('rangeH'), rM = $('rangeM'), rS = $('rangeS')
  const preview = $('targetPreview')
  const clampInt = (v, lo, hi) => Math.max(lo, Math.min(hi, Math.round(Number(v) || 0)))
  const two = (n) => String(n).padStart(2, '0')
  const renderPreview = () => {
    const total = state.hms.h * 3600 + state.hms.m * 60 + state.hms.s
    preview.textContent = `${two(state.hms.h)}:${two(state.hms.m)}:${two(state.hms.s)}（${fmtDur(total)}）`
  }
  const syncInputs = () => {
    hEl.value = String(state.hms.h)
    mEl.value = String(state.hms.m)
    sEl.value = String(state.hms.s)
    rH.value = String(state.hms.h)
    rM.value = String(state.hms.m)
    rS.value = String(state.hms.s)
    renderPreview()
  }
  const setHMS = (h, m, s) => {
    state.hms.h = clampInt(h, 0, 9)
    state.hms.m = clampInt(m, 0, 59)
    state.hms.s = clampInt(s, 0, 59)
    syncInputs()
  }
  hEl.oninput = () => setHMS(hEl.value, state.hms.m, state.hms.s)
  mEl.oninput = () => setHMS(state.hms.h, mEl.value, state.hms.s)
  sEl.oninput = () => setHMS(state.hms.h, state.hms.m, sEl.value)
  rH.oninput = () => setHMS(rH.value, state.hms.m, state.hms.s)
  rM.oninput = () => setHMS(state.hms.h, rM.value, state.hms.s)
  rS.oninput = () => setHMS(state.hms.h, state.hms.m, rS.value)

  const setRefTarget = () => {
    if (!GOALS[state.goal]) return
    const ref = targetFromAbility(state.goal)
    if (ref != null) {
      const h = Math.floor(ref / 3600)
      const m = Math.floor((ref % 3600) / 60)
      const s = Math.round(ref % 60)
      setHMS(h, m, s)
    } else {
      setHMS(0, 0, 0)
    }
    $('refTargetLine').textContent = ref != null
      ? `参考目标成绩（综合跑力值 ${ABILITY.vdot.toFixed(1)} 推算）：${GOALS[state.goal].label} ${fmtDur(ref)}`
      : '无法推算参考成绩；请手动填写目标成绩。'
  }
  $('useRef').onclick = () => { setRefTarget(); $('refTargetLine').textContent += '（已填入）' }
  setRefTarget()

  // ---- 分析后的快速调整 ----
  const bindPlanAdjust = () => {
    el.querySelectorAll('[data-adj]').forEach(b => {
      b.onclick = () => {
        if (!state.last) return
        adjustPlan(state.last, b.dataset.adj)
        renderPlanOutput(state.last)
        bindPlanAdjust()
      }
    })
    const af = $('autoFix')
    if (af) af.onclick = () => {
      if (!state.last) return
      autoFixPlan(state.last)
      renderPlanOutput(state.last)
      bindPlanAdjust()
    }
  }

  // ---- 生成 ----
  const generateAndShow = () => {
    const race = new Date($('planRace').value + 'T12:00:00')
    const start = new Date($('planStart').value + 'T12:00:00')
    const km = Number($('planKm').value) || 40
    const total = state.hms.h * 3600 + state.hms.m * 60 + state.hms.s
    const typed = total > 0 ? total : null
    const sessions = Math.max(1, Math.min(Number($('planSessions').value) || state.sessions, state.days.length))
    state.sessions = sessions
    const focus = ($('planFocus') && $('planFocus').value) || 'balanced'
    const recovery = !!($('planRecovery') && $('planRecovery').checked)
    const cycleDays = Number($('planCycle') && $('planCycle').value) || 7
    const system = ($('planSystem') && $('planSystem').value) || 'daniels'
    const plan = generatePlan({
      goal: state.goal, raceDate: race, startDate: start, weeklyKm: km, targetSec: typed,
      days: state.days.slice(), sessions, focus, recovery, cycleDays, system,
    })
    if (plan) {
      state.last = plan
      renderPlanOutput(plan)
      renderPlanLibrary()
      bindPlanAdjust()
    } else {
      $('refTargetLine').textContent = '请检查比赛日期与开始日期后再生成。'
    }
  }
  $('genPlan').onclick = generateAndShow
  const applyTemplate = (t) => {
    state.goal = t.goal
    state.days = t.days.slice().sort((a, b) => a - b)
    state.sessions = state.days.length
    state.focus = t.focus || 'balanced'
    state.recovery = !!t.recovery
    const start = mondayOnOrAfter(new Date())
    $('planStart').value = isoLocal(start)
    $('planRace').value = isoLocal(addDays(start, t.weeks * 7))
    $('planKm').value = String(t.km)
    $('planSessions').value = String(state.sessions)
    $('planFocus').value = state.focus
    $('planRecovery').checked = state.recovery
    syncGoals()
    syncDayButtons()
    setRefTarget()
    generateAndShow()
    showStep(3)
    $('refTargetLine').textContent += `（已套用模板：${t.name}，${t.weeks} 周）`
  }
  el.querySelectorAll('[data-tpl]').forEach(b => {
    b.onclick = () => {
      const t = PLAN_TEMPLATES.find(x => x.id === b.dataset.tpl)
      if (t) applyTemplate(t)
    }
  })
  $('savePlan').onclick = () => {
    if (!state.last) {
      $('refTargetLine').textContent = '请先生成计划，再保存到课表库。'
      return
    }
    const id = savePlanToLibrary(state.last)
    $('refTargetLine').textContent = id
      ? '已保存到课表库（并设为当前课表）。去「概览」查看今日训练与打卡。'
      : '保存失败：浏览器本地存储不可用。'
    rendered.overview = false
    renderPlanLibrary()
  }
  $('printPlan').onclick = () => window.print()

  $('exportCsv').onclick = () => { if (state.last) downloadPlanCsv(state.last) }
  $('exportZip').onclick = () => {
    if (isStandalone()) {
      if (!state.last) {
        if ($('sendNote')) { $('sendNote').textContent = '请先生成或选择一份课表，再导出 FIT。'; $('sendNote').style.color = 'var(--warn)' }
        return
      }
      downloadPlanZip(state.last)
      if ($('sendNote')) {
        $('sendNote').textContent = '已导出 ZIP：解压后每节课是一个 .fit 训练课文件，可导入高驰 / 佳明 / Garmin Connect。'
        $('sendNote').style.color = ''
      }
      return
    }
    void corosSendToWatch()
  }

  /* ---- COROS 一键直推（官方 MCP 写工具 createScheduledWorkout，经 /coros/mcp/call） ---- */

  function corosDay(date) {
    const d = date instanceof Date ? date : new Date(date)
    const mm = String(d.getMonth() + 1).padStart(2, '0')
    const dd = String(d.getDate()).padStart(2, '0')
    return `${d.getFullYear()}${mm}${dd}`
  }

  function corosPaceWindow(pace) {
    if (!pace || pace === '—') return null
    if (pace === 'E' && Array.isArray(PACE.E)) {
      const lo = Math.max(120, Math.round(PACE.E[0]))
      const hi = Math.min(1499, Math.round(PACE.E[1]))
      return { intensityType: 2, intensityValueStart: Math.min(lo, hi), intensityValueEnd: Math.max(lo, hi) }
    }
    const sec = PACE[pace]
    if (sec == null) return null
    return { intensityType: 2, intensityValueStart: Math.max(120, sec - 8), intensityValueEnd: Math.min(1499, sec + 8) }
  }

  function corosCourseFromSession(day) {
    const pz = corosPaceWindow(day.pace)
    const sections = []
    sections.push({ sectionType: 1, targetType: 2, targetValue: 600 })
    const detail = day.detail || ''
    const repDist = detail.match(/(\d+)\s*[×x]\s*(\d+)\s*m/)
    const repTime = detail.match(/(\d+)\s*[×x]\s*(\d+)\s*分钟/)
    const recDist = detail.match(/组间\s*(\d+)\s*m/)
    const recTime = detail.match(/组间\s*(\d+)\s*(?:分钟|min)/)
    if (repDist) {
      const n = Math.max(1, Math.min(20, Number(repDist[1])))
      const m = Number(repDist[2])
      const rest = recDist ? Number(recDist[1]) : 400
      sections.push({ intervalGroup: true, repeats: n, sets: [
        Object.assign({ sectionType: 2, targetType: 1, targetValue: m }, pz),
        { sectionType: 3, targetType: 1, targetValue: rest },
      ] })
    } else if (repTime) {
      const n = Math.max(1, Math.min(20, Number(repTime[1])))
      const min = Number(repTime[2])
      const rest = recTime ? Number(recTime[1]) : 2
      sections.push({ intervalGroup: true, repeats: n, sets: [
        Object.assign({ sectionType: 2, targetType: 2, targetValue: min * 60 }, pz),
        { sectionType: 3, targetType: 2, targetValue: rest * 60 },
      ] })
    } else {
      const km = day.km || 5
      sections.push(Object.assign({ sectionType: 2, targetType: 1, targetValue: Math.round(km * 1000) }, pz))
    }
    sections.push({ sectionType: 4, targetType: 2, targetValue: 300 })
    return {
      courseName: (day.title || '训练').slice(0, 40),
      courseDescription: (day.detail || day.title || '训练').slice(0, 200),
      sportType: 1,
      sections,
    }
  }

  function corosJobsFromPlan(plan) {
    const jobs = []
    plan.list.forEach((w) => {
      w.days.forEach((d, di) => {
        if (d.type === 'REST') return
        const course = corosCourseFromSession(d)
        course.courseName = `W${w.index}·${d.day}·${course.courseName}`.slice(0, 40)
        jobs.push({ date: corosDay(addDays(w.start, di)), course })
      })
    })
    return jobs
  }

  function corosMcpText(data) {
    try {
      if (Array.isArray(data.content)) return data.content.map(c => c.text || '').join('\n')
    } catch (e) { /* ignore */ }
    return ''
  }

  async function corosMcpCall(name, args) {
    const res = await fetch(corosUrl('/coros/mcp/call'), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name, arguments: args || {} }) })
    if (!res.ok) throw new Error('HTTP ' + res.status)
    const data = await res.json()
    if (data && data.ok === false) throw new Error(data.error || 'MCP 调用失败')
    const text = corosMcpText(data)
    if (/workout created on/i.test(text)) return text
    throw new Error((text || 'MCP 调用失败').slice(0, 200))
  }

  async function corosSendToWatch() {
    const note = $('sendNote')
    if (!state.last) {
      if (note) { note.textContent = '请先生成或选择一份课表，再发送到手表。'; note.style.color = 'var(--warn)'; note.style.fontWeight = '600' }
      return
    }
    let st = null
    try { const r = await fetch(corosUrl('/coros/status'), { signal: corosAbort() }); if (r.ok) st = await r.json() } catch (e) { /* ignore */ }
    if (!st || !st.connected) {
      if (note) { note.textContent = '高驰未连接：请先在「登录 / 数据源」页点「登录高驰」完成授权，再回来点发送。'; note.style.color = 'var(--warn)'; note.style.fontWeight = '' }
      return
    }
    const today = corosDay(new Date())
    const limit = corosDay(addDays(new Date(), 90))
    const all = corosJobsFromPlan(state.last)
    const jobs = all.filter(j => j.date >= today && j.date <= limit)
    const skipped = all.length - jobs.length
    if (!jobs.length) {
      if (note) { note.textContent = '没有可发送的课次（COROS 只允许排期今天起 90 天内）。'; note.style.color = 'var(--warn)'; return }
    }
    if (note) {
      note.textContent = `正在通过高驰官方 MCP 创建并排期 ${jobs.length} 节课表（约需 1–3 分钟，请勿关闭页面）${skipped ? `；已跳过 ${skipped} 节超出 90 天范围` : ''}…`
      note.style.color = ''
      note.style.fontWeight = ''
    }
    let done = 0
    const errors = []
    for (const job of jobs) {
      try {
        await corosMcpCall('createScheduledWorkout', job)
        done += 1
        if (note) note.textContent = `已直推 ${done}/${jobs.length} 节课表…`
      } catch (e) {
        errors.push(`${job.date}: ${(e && e.message) || e}`)
      }
    }
    if (note) {
      if (errors.length) {
        note.textContent = `完成 ${done}/${jobs.length} 节，失败 ${errors.length} 节。${errors.slice(0, 5).join('；')}`
        note.style.color = 'var(--warn)'
      } else {
        note.textContent = `✅ 已直推 ${done} 节课表到 COROS，打开高驰 App 同步后即可在手表查看。`
        note.style.color = ''
      }
    }
  }
  $('syncRecords').onclick = () => {
    const plan = state.last || activePlan()
    if (!plan) {
      if ($('textResult')) $('textResult').textContent = '请先生成或选择一份课表。'
      return
    }
    const results = matchPlanToActivities(plan)
    renderSyncResult(results)
    rendered.overview = false
  }
  const parseAdjust = (txt) => {
    const t = String(txt || '')
    const acts = []
    const has = (...ws) => ws.some(w => t.includes(w))
    if (has('减量', '降载', '太累', '恢复优先', '少跑')) acts.push({ type: 'vol', factor: 0.85 })
    if (has('加量', '多跑', '提高跑量')) acts.push({ type: 'vol', factor: 1.1 })
    if (has('降级', '改成轻松', '不要强度', '别练强度', '轻松跑')) acts.push({ type: 'quality-easy' })
    if (has('速度优先', '速度', '间歇')) acts.push({ type: 'focus', value: 'speed' })
    if (has('耐力优先', '耐力', '长距离')) acts.push({ type: 'focus', value: 'endurance' })
    if (has('均衡')) acts.push({ type: 'focus', value: 'balanced' })
    const tm = t.match(/(\d{1,2}):(\d{2})/)
    if (tm && has('目标', '成绩')) acts.push({ type: 'target', sec: Number(tm[1]) * 60 + Number(tm[2]) })
    const wk = t.match(/推迟\s*(\d+)\s*周/)
    if (wk) acts.push({ type: 'raceShift', weeks: Number(wk[1]) })
    const dow = '一二三四五六日'
    const m = t.match(/周([一二三四五六日])[^。；,，]*?(不能|没空|不行|有事|请假)/)
    if (m) acts.push({ type: 'dropDay', idx: dow.indexOf(m[1]) })
    const add = t.match(/加(?:上|入|一个)?\s*周([一二三四五六日])/)
    if (add) acts.push({ type: 'addDay', idx: dow.indexOf(add[1]) })
    return acts
  }
  $('applyText').onclick = () => {
    const txt = ($('planText') && $('planText').value) || ''
    const acts = parseAdjust(txt)
    if (!state.last) { if ($('textResult')) $('textResult').textContent = '请先生成计划。'; return }
    if (!acts.length) {
      if ($('textResult')) $('textResult').textContent = '没识别到需求。可试试：减量 / 加量 / 质量课改轻松跑 / 速度优先 / 耐力优先 / 周X不能跑 / 比赛推迟两周 / 目标 18:30。'
      return
    }
    const done = []
    for (const a of acts) {
      if (a.type === 'vol') {
        adjustPlan(state.last, a.factor > 1 ? 'vol+' : 'vol-')
        done.push(a.factor > 1 ? '跑量 +10%' : '跑量 −10%')
      } else if (a.type === 'quality-easy') {
        adjustPlan(state.last, 'quality-easy')
        done.push('质量课降为轻松跑')
      } else if (a.type === 'focus') {
        state.focus = a.value
        $('planFocus').value = a.value
        generateAndShow()
        done.push('阶段侧重 ' + ({ balanced: '均衡', speed: '速度优先', endurance: '耐力优先' })[a.value])
      } else if (a.type === 'target') {
        setHMS(Math.floor(a.sec / 3600), Math.floor((a.sec % 3600) / 60), a.sec % 60)
        generateAndShow()
        done.push('目标成绩 ' + fmtDur(a.sec))
      } else if (a.type === 'raceShift') {
        const d = new Date($('planRace').value + 'T12:00:00')
        $('planRace').value = isoLocal(addDays(d, a.weeks * 7))
        generateAndShow()
        done.push('比赛日期后移 ' + a.weeks + ' 周')
      } else if (a.type === 'dropDay' && state.days.includes(a.idx)) {
        state.days = state.days.filter(x => x !== a.idx)
        state.sessions = state.days.length
        $('planSessions').value = String(state.sessions)
        syncDayButtons()
        generateAndShow()
        done.push('去掉周' + '一二三四五六日'[a.idx])
      } else if (a.type === 'addDay' && !state.days.includes(a.idx)) {
        state.days = state.days.concat([a.idx]).sort((x, y) => x - y)
        state.sessions = state.days.length
        $('planSessions').value = String(state.sessions)
        syncDayButtons()
        generateAndShow()
        done.push('加上周' + '一二三四五六日'[a.idx])
      }
    }
    renderPlanOutput(state.last)
    bindPlanAdjust()
    if ($('textResult')) $('textResult').textContent = '已调整：' + (done.join('、') || '无变化')
  }
  renderPlanLibrary()
  renderPlanRecords()
  // 先给一份基于默认参数的建议计划（不进入向导也能看到结果）
  generateAndShow()
}

function renderPlanOutput(plan) {
  WERUN.lastPlan = plan
  const phaseName = { base: '基础期', build: '强化期', peak: '比赛专项期', taper: '减量期' }
  const goalName = GOALS[plan.goal].label
  const out = $('planOut')
  const totalKm = Math.round(plan.list.reduce((s, w) => s + w.km, 0) * 10) / 10
  const targetText = plan.targetSec != null ? fmtDur(plan.targetSec) : '—'
  const currentText = plan.currentSec != null ? fmtDur(plan.currentSec) : '数据不足'
  const improveText = plan.targetSec != null && plan.currentSec != null
    ? `（相对近 90 天能力提升 ${plan.improvePct.toFixed(1)}%）`
    : ''
  const feasibleText = plan.feasible
    ? `可用 ${plan.weeks} 周 ≥ 最短所需 ${plan.estWeeks} 周，目标可行。`
    : `可用 ${plan.weeks} 周 < 最短所需 ${plan.estWeeks} 周：时间太短，训练量无法支撑该目标。`
  const suggestText = !plan.feasible && plan.suggestedTarget != null
    ? `建议把目标成绩调整为 ${fmtDur(plan.suggestedTarget)}（按 ${plan.weeks} 周可达到），或把比赛日期后移 ${Math.max(1, plan.estWeeks - plan.weeks)} 周。`
    : ''
  const dayNames = (plan.days || []).map(d => DAY_NAMES[d]).join('、') || '—'
  const focusName = { balanced: '均衡', speed: '速度优先', endurance: '耐力优先' }[plan.focus || 'balanced'] || '均衡'
  const planCycle = Number(plan.cycleDays) || 7
  const systemName = {
    daniels: 'Daniels VDOT', pyramidal: '金字塔', polarized: '极化 80/20', lydiard: 'Lydiard 有氧基础',
    hanson: 'Hanson 累积疲劳', canova: 'Canova 专项耐力', maf: 'MAF 低心率', hiit: 'HIIT 速度',
  }[plan.system || 'daniels'] || 'Daniels VDOT'
  const scheduleText = planCycle === 7
    ? `跑步日 ${dayNames}（每周 ${plan.sessions || '—'} 次）`
    : `${planCycle} 天小周期（共 ${plan.weeks} 个周期，按生理日排课）`
  out.innerHTML = `
    <h2>${goalName} · ${plan.weeks} ${planCycle === 7 ? '周计划' : '周期计划'} <span class="muted" style="font-size:12px;font-weight:400">
      起 ${isoLocal(plan.start)} · 比赛 ${isoLocal(plan.race)} · ${scheduleText} · 体系 ${systemName} · 阶段侧重 ${focusName}${plan.recovery ? ' · 恢复优先' : ''} · 总跑量约 ${Math.round(totalKm)} km</span></h2>
    <div class="card" style="border:2px solid var(--fg);margin-bottom:14px">
      <div class="k">目标评估</div>
      <p class="small" style="margin:6px 0 2px">综合跑力值：<b>${ABILITY.vdot.toFixed(1)}</b>（${esc(abilitySources())}）</p>
      <p class="small" style="margin:6px 0 4px">参考目标能力：${currentText}；目标成绩：${targetText}${improveText}</p>
      <p class="small" style="margin:0 0 4px">最短时间预估：约 <b>${plan.estWeeks}</b> 周（按周期化模型：基础 ${GOALS[plan.goal].baseWeeks} 周 + 每 1.5% 提升约 2 周）</p>
      <p class="small" style="margin:0">${feasibleText} ${suggestText}</p>
    </div>
    <p class="muted small" style="margin-bottom:14px">起步周跑量 ${plan.startKm} km。计算依据：综合跑力值 ${ABILITY.vdot.toFixed(1)}（${esc(abilitySources())}），阈值配速 ${fmtPace(T)}/km；
      每周质量课不超过 2 次（T ≤ 周跑量 10%，I ≤ 8%，R ≤ 5%），长距离约占周跑量 28%；每第 4 周减量 20%，赛前 1–2 周减量。
      测试周：第 1 周基线测试、每约 4 周一次指标测试、减量前最后一次测试——测试成绩用于重新校准配速。${plan.adjusted ? `<br><b>已调整：</b>${esc(plan.adjusted.trim())}` : ''}${plan.envAdjusted && plan.envAdjusted.length ? `<br><b>环境调整：</b>${esc(plan.envAdjusted.join('；'))}` : ''}</p>
    ${renderPlanAnalysis(plan)}
    <p class="muted small" style="margin:0 0 12px">除轻松跑外，其余课次总距离均为 200 m 的整数倍（如 2,400 m、800 m），便于场地测量；跨步与 15s/15s 为时间/特殊计量。</p>
    ${plan.list.map(w => `
      <div class="week">
        <div class="week-head">
          <span class="w-no">第 ${String(w.index).padStart(2, '0')} ${Number(plan.cycleDays) === 7 || !plan.cycleDays ? '周' : '周期'}</span>
          <span class="w-range">${isoLocal(w.start)} ~ ${isoLocal(addDays(w.start, (Number(plan.cycleDays) || 7) - 1))}</span>
          <span class="chip ${w.phase === 'taper' ? 'solid' : ''}">${phaseName[w.phase]}</span>
          ${w.test ? '<span class="chip solid">测试周</span>' : ''}
          <span class="w-km">${w.km} km</span>
        </div>
        <table class="tbl">
          <thead><tr><th>日</th><th>内容</th><th>配速</th><th>距离</th><th>发到手表</th></tr></thead>
          <tbody>
            ${w.days.map(d => `<tr>
              <td>${d.day}</td>
              <td><span class="session-name">${esc(d.title)}</span><br><span class="muted" style="font-size:11.5px">${esc(d.detail)}</span></td>
              <td>${d.pace === '—' ? '—' : paceLabel(d.pace)}</td>
              <td>${d.km ? d.km + ' km' : '—'}</td>
              <td>${d.type !== 'REST' ? `<button class="btn ghost" data-fitw="${w.index - 1}" data-fitd="${esc(d.day)}" style="padding:2px 8px;font-size:11px" title="导出本节课 FIT 训练课文件">发到手表</button>` : '—'}</td>
            </tr>`).join('')}
          </tbody>
        </table>
      </div>`).join('')}
    <p class="muted small" style="margin-top:10px">课表为参考框架，依据《丹尼尔斯经典跑步训练法》《周期训练理论与方法》《挪威耐力》及专项笔记：轻松跑应占周跑量 70–80%（低强度有氧打底、避免无氧代偿）；质量课每周 ≤2 次，T 总量 ≤周跑量 10%，I ≤8%，R ≤5%；非轻松跑课次距离按 200 m 的整数倍安排（2,400 m / 800 m 等），方便场地测量；赛前 12 天完成最后一次大强度，之后只维持节奏与轻松跑（Magness）；赛季中的 5K 比赛可当作质量训练；力量每周 2 次、Plyometrics（超等长/弹跳）每周 2 次并渐进增加冲击量；每周至少 2 个轻松日中加 6–8×20 秒跨步。体感 RPE 明显偏高、恢复率 &lt; 70% 或晨脉升高 5+ 次/分时，把质量课改为轻松跑。</p>
  `
  // 每节课的「发到手表」：为当前这份课表逐个绑定，避免重复委托导致多次下载
  out.querySelectorAll('[data-fitw]').forEach((btn) => {
    btn.onclick = () => {
      const wi = Number(btn.dataset.fitw)
      const week = plan.list[wi]
      const day = week && week.days.find((d) => d.day === btn.dataset.fitd)
      if (!day || day.type === 'REST') return
      const name = `WERUN-第${wi + 1}周-${day.day}-${day.title}`
      downloadFitWorkout(name, workoutStepsFromSession(day))
    }
  })
  if (typeof CustomEvent === 'function') {
    document.dispatchEvent(new CustomEvent('werun:plan-updated'))
  }
}

/* =========================================================================
 * 力量模块
 * ========================================================================= */

const STRENGTH = [
  {
    id: 'base', name: '基础期（第 1–4 周）', freq: '每周 2 次：周一 / 周三（轻松跑之后）',
    note: '目标：建立动作模式与核心稳定，重量以能标准完成 10–12 次为准。',
    sessions: [
      {
        name: '力量 A · 下肢 + 核心',
        items: [
          ['动态热身 + 髋踝活动度', '5–8 分钟'],
          ['哥布林深蹲（哑铃/壶铃）', '3×10'],
          ['罗马尼亚硬拉', '3×10'],
          ['分腿蹲（原地）', '3×8/侧'],
          ['臀桥', '3×12'],
          ['死虫（对侧手脚）', '3×8/侧'],
          ['侧平板支撑', '3×30 秒/侧'],
        ],
      },
      {
        name: '力量 B · 后链 + 上肢',
        items: [
          ['单腿罗马尼亚硬拉', '2×8/侧'],
          ['保加利亚分腿蹲（自重）', '3×8/侧'],
          ['俯卧撑', '3×10–15'],
          ['单臂哑铃划船', '3×10/侧'],
          ['鸟狗式', '3×8/侧'],
          ['平板支撑', '3×40 秒'],
          ['提踵（双脚 → 单脚）', '3×12'],
        ],
      },
    ],
  },
  {
    id: 'build', name: '强化期（第 5 周起）', freq: '每周 2 次：安排在质量课当天（跑步后）或轻松跑日',
    note: '目标：最大力量与力量耐力。原则：强度 ≥ 60% 1RM 或 4×5–6 次；不要放在长距离前一天。',
    sessions: [
      {
        name: '力量 A · 最大力量',
        items: [
          ['动态热身 8 分钟', ''],
          ['深蹲（杠铃/哑铃）', '4×5'],
          ['罗马尼亚硬拉', '3×5–6'],
          ['分腿蹲（负重）', '4×6/侧'],
          ['台阶上蹬', '3×8/侧'],
          ['负重侧平板', '3×20 秒/侧'],
          ['平板支撑', '3×45 秒'],
        ],
      },
      {
        name: '力量 B · 力量耐力 + 核心',
        items: [
          ['高脚杯深蹲', '3×12'],
          ['单腿提踵', '4×12/侧'],
          ['台阶跳（低台阶）', '3×8'],
          ['Pallof press（抗旋转）', '3×10/侧'],
          ['死虫 + 大腿抬起', '3×10/侧'],
          ['单腿臀桥', '3×10/侧'],
        ],
      },
    ],
  },
  {
    id: 'taper', name: '比赛期（减量）', freq: '每周 1–2 次，低量维持',
    note: '目标：维持神经肌肉状态，不制造新疲劳。赛前 2–3 天只做动态激活与核心，不做下肢大重量。',
    sessions: [
      {
        name: '维持课（比赛周）',
        items: [
          ['动态热身', '5 分钟'],
          ['深蹲（约 70% 重量）', '2×5'],
          ['分腿蹲（自重）', '2×6/侧'],
          ['臀桥', '2×10'],
          ['核心：侧平板 + 死虫', '各 2 组'],
        ],
      },
    ],
  },
]

function renderStrength() {
  const el = $('view-strength')
  el.innerHTML = `
    <p class="eyebrow">STRENGTH</p>
    <h1 style="margin:8px 0 4px">力量训练</h1>
    <p class="muted small">抗阻训练提升跑步经济性并降低伤病率。与有氧同天时先跑后练；力量强度与质量课错开安排。</p>
    <hr class="rule">
    ${STRENGTH.map(block => `
      <h2>${block.name}</h2>
      <p class="muted small" style="margin:-6px 0 10px">${block.freq} · ${block.note}</p>
      <div class="grid g-2" style="margin-bottom:8px">
        ${block.sessions.map(s => `
          <div class="card">
            <h3 style="margin:0 0 8px">${esc(s.name)}</h3>
            <table class="tbl"><tbody>
              ${s.items.map(([name, dose]) => `<tr><td>${esc(name)}</td><td>${esc(dose)}</td></tr>`).join('')}
            </tbody></table>
          </div>`).join('')}
      </div>
      <hr class="rule">
    `).join('')}
    <h2>安排原则</h2>
    <table class="tbl">
      <tbody>
        <tr><th style="text-align:left">时间</th><td style="text-align:left">跑完再练力量，避免疲劳导致动作变形；每次 35–50 分钟足够。</td></tr>
        <tr><th style="text-align:left">频次</th><td style="text-align:left">每周 2 次即可维持进步；全马备赛后期可减为 1 次。</td></tr>
        <tr><th style="text-align:left">强度</th><td style="text-align:left">强化期 ≥ 60% 1RM；每组保留 1–2 次余力；质量课前 24 小时不做下肢大重量。</td></tr>
        <tr><th style="text-align:left">核心</th><td style="text-align:left">抗旋转与抗伸展（Pallof、平板、死虫）优先于仰卧起坐；核心稳定改善跑步经济性。</td></tr>
      </tbody>
    </table>
  `
}

/* =========================================================================
 * 拉伸放松模块
 * ========================================================================= */

const STRETCH_TABS = [
  {
    id: 'dynamic', name: '动态热身', intro: '训练前 8–12 分钟：升高体温、激活神经肌肉，不做长时间静态拉伸。',
    items: [
      { name: '高抬腿走', dose: '20 m × 2', steps: ['抬起膝盖至髋部高度', '落地轻、步频均匀', '手臂自然摆动'] },
      { name: '弓步转体', dose: '2×8/侧', steps: ['前跨成弓步', '同侧手臂向上向后打开胸椎', '保持骨盆稳定'] },
      { name: '腿摆动（前后/侧向）', dose: '2×10/侧', steps: ['扶墙单脚站立', '腿放松前后摆至幅度边缘', '再做侧向摆动'] },
      { name: 'A 字跨步走', dose: '20 m', steps: ['高抬腿向前迈', '落地点靠近身体中线', '躯干挺直'] },
      { name: '踢臀跑', dose: '20 m', steps: ['小步快频', '脚跟向后踢向臀部', '保持膝盖朝下'] },
      { name: '踝关节活动', dose: '2×10/侧', steps: ['踝绕环各方向', '扶墙做踝背屈压腿'] },
      { name: '侧向滑步', dose: '2×20 m', steps: ['低重心侧移', '双脚不交叉', '摆臂配合'] },
      { name: '渐进跨步（strides）', dose: '4×20 秒', steps: ['从慢到快的加速跑', '步频逐渐提高', '组间慢走 40 秒'] },
    ],
  },
  {
    id: 'static', name: '静态放松', intro: '训练后 8–10 分钟：温和静态拉伸，每处 2×30 秒，拉到轻微牵拉感即可。',
    items: [
      { name: '小腿 / 跟腱', dose: '2×30 秒/侧', steps: ['双手扶墙前后站立', '后脚跟压地、膝伸直', '身体前倾加深拉伸'] },
      { name: '股四头肌', dose: '2×30 秒/侧', steps: ['侧卧或站立扶墙', '手拉脚背靠近臀部', '骨盆前倾、膝盖朝下'] },
      { name: '髂胫束 / 髋外侧', dose: '2×30 秒/侧', steps: ['交叉腿站立', '身体向对侧侧屈', '髋部向放松侧推'] },
      { name: '臀肌（4 字）', dose: '2×30 秒/侧', steps: ['仰卧屈膝', '踝搭在对侧膝上', '抱小腿拉向胸口'] },
      { name: '腘绳肌', dose: '2×30 秒/侧', steps: ['坐姿单腿伸直', '躯干从髋部前屈', '背部保持平直'] },
      { name: '髋屈肌', dose: '2×30 秒/侧', steps: ['跪姿弓步前腿屈膝', '骨盆后倾、腹部收紧', '身体轻微前移'] },
      { name: '胸椎 / 呼吸', dose: '5 次深呼吸', steps: ['婴儿式跪伏', '吸气感受背部扩张', '缓慢呼出'] },
    ],
  },
  {
    id: 'release', name: '筋膜与触发点', intro: '每周 2–3 次、每次 10–15 分钟。强度控制在疼痛 4–6/10，避开骨突与急性肿胀处。',
    items: [
      { name: '泡沫轴 · 小腿', dose: '2×60 秒', steps: ['前后滚动小腿后侧', '遇紧绷处停留 20 秒', '踝关节可主动背屈'] },
      { name: '泡沫轴 · 大腿前侧', dose: '2×60 秒', steps: ['俯卧支撑滚动股四头肌', '避开膝关节', '左右交替'] },
      { name: '泡沫轴 · 髋外侧 / 阔筋膜', dose: '2×60 秒', steps: ['侧卧滚动大腿外侧', '上侧腿支撑分担重量', '从髋到膝上方'] },
      { name: '泡沫轴 · 臀肌', dose: '2×60 秒', steps: ['坐姿滚动臀部', '可单腿交叉增加压力', '前后左右缓慢移动'] },
      { name: '触发点球 · 足底', dose: '2×60 秒', steps: ['网球踩在足弓下', '缓慢前后滚动', '足趾抓握配合'] },
      { name: '触发点球 · 臀部（梨状肌）', dose: '2×60 秒/侧', steps: ['球放臀部外侧、坐地', '小幅度滚动寻找痛点', '找到后保持呼吸 20 秒'] },
      { name: '触发点球 · 内收肌', dose: '2×60 秒/侧', steps: ['俯卧球放大腿内侧', '小幅度滑动', '控制压力在可耐受范围'] },
    ],
  },
  {
    id: 'breath', name: '呼吸与放松', intro: '帮助神经系统从交感（训练）切换到副交感（恢复）。',
    items: [
      { name: '4-7-8 呼吸', dose: '4 轮', steps: ['吸气 4 秒', '屏息 7 秒', '呼气 8 秒'] },
      { name: '训练后慢走', dose: '5 分钟', steps: ['鼻吸口呼', '心率自然下降', '再做静态拉伸'] },
      { name: '睡前腹式呼吸', dose: '10 分钟', steps: ['仰卧，一手放腹部', '吸气腹部鼓起', '呼气缓慢延长'] },
    ],
  },
]

function renderStretch() {
  const el = $('view-stretch')
  el.innerHTML = `
    <p class="eyebrow">MOBILITY &amp; RECOVERY</p>
    <h1 style="margin:8px 0 4px">拉伸放松</h1>
    <p class="muted small">动态热身 → 训练 → 静态放松 → 筋膜释放 → 呼吸恢复，构成完整的训练前后流程。</p>
    <hr class="rule">
    <div class="tabs" id="stretchTabs">
      ${STRETCH_TABS.map((t, i) => `<button data-tab="${t.id}" class="${i === 0 ? 'on' : ''}">${t.name}</button>`).join('')}
    </div>
    ${STRETCH_TABS.map((t, i) => `
      <div class="subview ${i === 0 ? 'active' : ''}" id="stretch-${t.id}">
        <p class="muted small" style="margin-bottom:14px">${t.intro}</p>
        <div class="grid g-3">
          ${t.items.map(item => `
            <div class="lesson">
              <h4>${esc(item.name)}</h4>
              <ol>${item.steps.map(s => `<li>${esc(s)}</li>`).join('')}</ol>
              <div class="dose">${esc(item.dose)}</div>
            </div>`).join('')}
        </div>
      </div>`).join('')}
  `
  el.querySelectorAll('#stretchTabs button').forEach(b => {
    b.onclick = () => {
      el.querySelectorAll('#stretchTabs button').forEach(x => x.classList.toggle('on', x === b))
      el.querySelectorAll('.subview').forEach(v => v.classList.toggle('active', v.id === 'stretch-' + b.dataset.tab))
    }
  })
}

/* =========================================================================
 * 训练理论模块
 * ========================================================================= */

const THEORY = [
  {
    id: 'laws', title: '跑步法则与 8 项训练原则',
    summary: '丹尼尔斯总结的成功四要素（天资、内部动机、机遇、指导）与十条跑步法则，以及压力反应、针对性、压力适度等训练原则，是全部训练安排的地基。',
    points: [
      '压力反应：身体在压力后于恢复期变强——「休整是训练的一部分」，拿不准时选压力更小的那门课。',
      '针对性：受压力的组织才会变强；压力适度：过大压力造成削弱甚至崩溃，宁可少练也不硬顶。',
      '十条法则（节选）：每个跑者都有独特能力；预料状态起伏；训练要有收获（明白每次课的目的）；吃好睡好；生病受伤不训练；持续性比单次强度更重要。',
      '训练应当有目的：每次课先回答「这次训练的目的是什么？」——E 有氧、M 配速适应、T 阈值、I 最大摄氧量、R 速度与经济性。',
    ],
    source: '丹尼尔斯《丹尼尔斯经典跑步训练法》第 1–2 章',
  },
  {
    id: 'vdot', title: 'VDOT：用跑力定配速',
    summary: 'VDOT 是「有效最大摄氧量」，由比赛成绩反推，用来设定 E/M/T/I/R 五类训练配速；比赛成绩比实验室测试更能反映真实能力。',
    points: [
      'VDOT 越高，比赛成绩越好，与年龄、性别无关；用最近比赛或当前能力估算值查表。',
      '训练配速必须与当前 VDOT 匹配，不能拿旧赛季的最佳成绩当配速依据（尤其是 R 配速）。',
      '跑力会随训练变化：每 4–8 周用一次比赛或全力测试重新校准。',
      'VDOT 表来自「比赛时间」：能反映最大摄氧量、效率、门槛与心理状态，是比实验室数据更实用的锚点。',
    ],
    source: '丹尼尔斯《丹尼尔斯经典跑步训练法》第 5 章',
  },
  {
    id: 'types', title: '五类训练配速与处方',
    summary: 'E/M/T/I/R 各有生理目的、强度区间与周量上限；质量课每周不超过 2 次，配速与训练量必须匹配。',
    points: [
      'E 轻松跑（59–74% O2max / 65–78% 最大心率）：建立心肌与毛细血管、恢复；占总跑量 70% 以上，单次 ≥30 分钟。',
      'M 马拉松配速：比赛配速适应；T 阈值（≈88% O2max / 88–92% HRmax）：提升乳酸阈，总量 ≤ 周跑量 10%。',
      'I 间歇（≈97–100% O2max / 接近最大心率）：提升最大摄氧量与速度耐力，总量 ≤ 8%；R 重复（>最大摄氧量、速度训练）：跑步经济性与神经肌肉，总量 ≤ 5%。',
      '间歇恢复：I 用接近 1:1 的工作/恢复比，R 用充分恢复（约 1:2~1:3）；跨步（Strides）10–20 秒，组间 1 分钟，每周 2 次以上。',
      '质量课每周最多 2 次；T/I/R 的周量上限（10%/8%/5%）是硬约束，宁少勿多。',
    ],
    source: '丹尼尔斯《丹尼尔斯经典跑步训练法》第 4 章',
  },
  {
    id: 'season', title: '赛季四阶段与 2Q 计划',
    summary: '丹尼尔斯把赛季分为四个阶段：基础与防伤（B/FIP）→ 初级质量（IQ）→ 过渡性高质量（TQ）→ 最终质量（FQ，赛前状态）；2Q 计划每周两堂 Q 训练。',
    points: [
      '阶段一以 E 跑为主（占周跑量大部分），加轻量跨步与辅助训练；每周长距离占 25%–30%。',
      '阶段二加入 R 训练（每周两次、间隔轻松日）；阶段三以 I 训练为主；阶段四贴近比赛专项。',
      '2Q 计划：每周两堂 Q 课相隔 2–3 个 E 日；每周至少跑 6 天；轻松日中加 6–8 组跨步。',
      '比赛可替代当周 Q1；比赛后每 3–4 km 距离补 1 个 E 日；周跑量维持在峰值 P 的 80%–100%。',
      '马拉松 VDOT 取 10K 以上距离的比赛成绩；前 6 周用保守 VDOT（近期比赛值与目标值较低者），中段 +1，赛前再 +1。',
      '配速换算：T = M 配速 −约 9.4 秒/km；I = T 配速 −6 秒/400m；R = I 配速 −3 秒/200m。',
    ],
    source: '丹尼尔斯《丹尼尔斯经典跑步训练法》第 6、14 章',
  },
  {
    id: 'period', title: '周期化负荷管理',
    summary: '周期化通过大周期—中周期—小周期组织训练，用负荷的「刺激—保持—停训」三类关系与超量补偿，实现安全而持续的水平提升。',
    points: [
      '负荷突然大幅增加会让身体需要更长时间适应并增加过度训练风险；负荷应逐步增加、周期化调整。',
      '每年分准备期（一般/专项）、比赛期、过渡期；比赛期后重新评估训练模式与目标。',
      '训练变化性（量、强度、频率、练习选择）是产生适应的关键；单一模式长期重复会带来单调性过度训练。',
      '每 3–4 周设置减量周（降 20%–30% 量），让超量补偿发生；减量期内保留短促强度刺激。',
      '青少年与新手以多元化发展为主，随水平提高逐步提高专项化比例。',
    ],
    source: 'Bompa《周期训练理论与方法（第 6 版）》',
  },
  {
    id: 'norway', title: '挪威训练法与双阈值',
    summary: '挪威模式以 LT1/LT2 两个乳酸阈为锚点的三区系统：约 70% 一区、接近 30% 二区、仅 1–2% 三区；核心手段是「双阈值」与亚阈控制。',
    points: [
      '三区：轻松（一区）/ 中等强度（二区，LT1 与 LT2 之间）/ 高强度（三区，超过 LT2）；用乳酸测试而非单纯心率定位。',
      '挪威模型 vs 金字塔（75/20/5）与极化（80/5–15）：挪威把大量训练放在二区，尽量减少超过 LT2 的时间。',
      '双阈值：一天两次阈值训练（如上午 3×10 分钟 T、下午 20 分钟 T），控制乳酸稳定在亚阈区间，负担小、量大。',
      '亚阈强度（约 2.5–3.0 mmol/L）而非贴着 3.5–4.0 的临界点：生成小于清除，良性刺激线粒体与毛细血管。',
      '单次阈值净时长 30–40 分钟（不含热身放松）；新手拆成 5 分钟段+1 分钟走，6 组；有基础拉长到 6–7 分钟段、40 秒间歇。',
      '阈值课每周 1–2 次，间隔 ≥2 天；循序渐进增加总量。',
    ],
    source: '《挪威耐力》（布拉德·卡尔普）与相关笔记',
  },
  {
    id: 'energy', title: '供能系统与有氧代偿',
    summary: '三大供能系统同步参与；有氧能力不足时身体会本能启动无氧代偿（糖酵解过多），导致乳酸堆积、后程崩盘，且长期失衡会固化为代谢表型。',
    points: [
      '有氧地基（线粒体密度、毛细血管、脂肪氧化）决定「能用多少最大摄氧量维持匀速」。',
      '轻松跑配速过快、低强度积累不足 → 哪怕慢跑也无法稳定动员脂肪氧化，提前启动糖酵解、持续产乳酸。',
      '利迪亚德：有氧是所有中长跑的根基；有氧不足时身体本能启动无氧代偿，脂肪氧化能力受限。',
      '长期高负荷无恢复会带来结构性改变（心肌、呼吸肌、线粒体功能受损），减量也难以逆转。',
      '处方原则：80/20 或挪威 70/30 分配；先把低强度真的做低，再谈强度质量。',
    ],
    source: '《挪威耐力》与相关训练笔记',
  },
  {
    id: 'lactate', title: '乳酸阈与亚阈训练',
    summary: 'LT1（有氧阈）与 LT2（无氧阈 ≈4 mmol/L）之间是训练关键区间；传统贴着临界点的训练易带来「快肌退化的假性进步」。',
    points: [
      '乳酸阈的本质是生成与清除的动态平衡被打破：慢肌氧化利用能力 + 快肌外排转运能力（MCT1/MCT4）共同决定。',
      '亚阈训练（2.5–3.0 mmol/L）时生成小于清除，良性刺激线粒体与毛细血管生长，身体负担小。',
      '单次有效净时长 30–40 分钟；每周只安排 1 次，间隔两天以上，逐步加量。',
      '测试校准：用 30 分钟阈值测试（或高驰阈配）定期更新 T 配速，避免配速漂移。',
    ],
    source: '相关训练笔记（乳酸阈值生物学）',
  },
  {
    id: 'vo2max', title: '最大摄氧量训练：4×4 与 15s/15s',
    summary: 'VO2max 是有氧天花板：按菲克定律由心输出量（每搏量×心率）与动静脉氧差决定；高强度间歇提升每搏量，低强度慢跑改善肌肉用氧。',
    points: [
      '4×4 分钟法：热身 10 分钟；4×4 分钟 90–95% 最大心率（≈3K 全力配速，全程不掉速），组间 3 分钟慢跑；放松 5–10 分钟；新手每周 3 次、坚持 8–10 周。',
      '15s/15s 法（Magness）：15 秒快（1500–2000 米比赛配速、90–95% 最大心率）+ 15 秒慢跑，不完全恢复，40–48 组（约 24 分钟，快跑 12 分钟），可提升 5% 以上 VO2max。',
      '强度按心率实时调整；有氧基础薄弱者从 20–30 组开始。',
      '配合 80/20：80% 轻松跑、20% 高强度间歇；用 HRV 与晨脉动态调整课表（状态差把质量课顺延一天）。',
    ],
    source: '相关训练笔记（Nicholas / Steve Magness）',
  },
  {
    id: 'fivek', title: '5K 专项：少而精的高质量课',
    summary: '5K 是「全程贴着极限」的项目：高质量课每 10 天左右一次即可，练得太密只会透支；用更短更快的距离打底反哺 5K 配速。',
    points: [
      '不要只练 5K 本身：多练 800/1500/3000 米强度间歇，用更快的速度能力托住 5K 配速。',
      '适合「短间歇 + 慢速过渡」的变速训练，模拟比赛发酸、顶在极限的感觉，提前适应痛苦。',
      '赛前 12 天完成最后一次大强度，之后只做轻松慢跑与节奏维持；赛前几天只做低强度激活。',
      '赛季里的普通 5K 比赛可当作高质量训练跑，积累比赛节奏与抗压经验，不必每场都拼尽全力。',
      '专项强化课例：5×4×400（组内短休）、4×1600（慢于比赛配速）；后期 2×(1200+800+600)、4×(1200+400) 按比赛配速。',
    ],
    source: '训练笔记（Steve Magness / 专项强化期）',
  },
  {
    id: 'm1500', title: '1500/800 米：有氧、无氧与神经的复合',
    summary: '800/1500 是复合型项目：有氧、无氧与神经爆发缺一不可；有氧型选手后程「有力使不出」是无氧储备提前受限。',
    points: [
      '训练模型必须分层：有氧层（M 配速、T 阈值、10K 配速）+ 速度无氧层（400/800/1500/3000 配速）+ 冲刺与神经刺激。',
      '有氧型选手需针对性补强无氧容量与冲刺能力，否则决胜阶段无法突破。',
      '课例（Casado 周）：10×400m T（1 分钟间歇）、10×1000m VO2max（90 秒间歇）、18×100m 上坡冲刺、6×100m 跨步。',
      '乳酸生成训练（最大乳酸）：40–60 秒超极量（300–400m），组间 4–6 分钟，4–6 组，每周 1 次。',
      '力量与 Plyometrics 每周 2 次；赛前 2–3 天只做激活。',
    ],
    source: '训练笔记（1500 米专项、能量系统与冲刺）',
  },
  {
    id: 'plyo', title: 'Plyometrics 与肌腱弹性',
    summary: '跑步是以肌腱为主的弹性运动：落地时肌腱储能、蹬伸时回弹；过度堆大重量会破坏弹性做功节奏，Plyo 需单独设课。',
    points: [
      '每周固定 2 堂 Plyometrics 专项课，系统打磨肌腱弹性；轻量化超等长动作嵌入每次训练热身。',
      '必须渐进：从低强度、低冲击的双脚跳与落地控制开始，再过渡到跳深等高负荷；先教触地、缓冲、快速回弹，再上强度。',
      '过度最大力量导致下肢肌肉肥大与关节劳损；力量训练以提升抗伤病能力与效率为主，而非追 PB。',
      '下坡跑（2%–3% 缓坡）可练离心力量，但避免过陡与硬地，步频要快、落地要轻。',
    ],
    source: '训练笔记（Plyometrics 与肌腱弹性）',
  },
  {
    id: 'easy', title: '轻松跑主导与恢复',
    summary: '顶尖中长跑选手 70% 以上总跑量为低强度轻松跑：有氧打底、对抗高强度应激，是训练的「减法」。',
    points: [
      '轻松跑上调 PGC-1α 表达，提升线粒体密度与微循环毛细血管储量，筑牢有氧代谢底盘。',
      '低负荷慢跑加快代谢废物廓清、修复微损伤、下调皮质醇，避免过度训练综合征。',
      '恢复指标：恢复率 < 70%、晨脉 +5、HRV 下降时，把当天质量课改为轻松跑或顺延。',
      '睡眠是最强恢复手段；每周至少 1 天完全休息或极轻活动。',
    ],
    source: '《运动员恢复指南》《挪威耐力》与训练笔记',
  },
  {
    id: 'strength', title: '力量与同期训练',
    summary: '丹尼尔斯建议所有跑者每周加入阻力训练：比起直接改善成绩，力量训练更有效的作用是提高对抗伤病的能力，间接让你跑得更多更快。',
    points: [
      '同一天先跑步再力量；高强度下肢力量与质量课至少间隔 24 小时；不要放在长距离前一天。',
      '核心稳定（抗旋转、抗伸展：Pallof、平板、死虫）对跑步经济性收益明确。',
      '强化期力量强度 ≥ 60% 1RM 或 4×5–6 次；赛前减量期保留低量力量维持神经肌肉状态。',
      '同步有氧与力量存在干扰效应，但合理安排（分日、先跑后练、强度分开）完全可以兼得。',
    ],
    source: '丹尼尔斯《丹尼尔斯经典跑步训练法》第 15 章、《同期有氧和力量训练》《核心区训练》',
  },
  {
    id: 'stretch', title: '动态热身 vs 静态拉伸',
    summary: '训练前用动态动作激活肌肉与神经，训练后再做静态拉伸与放松；长时间静态拉伸会短暂降低力量与爆发力。',
    points: [
      '动态热身：高抬腿、弓步转体、腿摆动、A 字跨步、踢臀跑、踝活动、侧向滑步、渐进跨步。',
      '静态拉伸安排在训练后：每处 2×30 秒，轻微牵拉感即可。',
      '柔韧性是长期收益，但赛前不做长时间静态拉伸。',
    ],
    source: '《动态拉伸训练》',
  },
  {
    id: 'fascia', title: '筋膜、触发点与自我放松',
    summary: '肌筋膜是连续的结缔组织网络，过度紧张限制活动度；触发点疗法可作为缓解身体疼痛的实用工具，需与力量与动作控制训练配合。',
    points: [
      '泡沫轴与球类自我按压能短期改善活动度与疼痛耐受，强度以可耐受酸胀为准（4–6/10），单点停留 ≤60 秒。',
      '优先级：小腿、股四头肌、髋外侧、臀肌；触发点：足底、梨状肌、TFL、内收肌。',
      '按压后配合动态与力量练习，效果才可持续。',
    ],
    source: '《解剖列车》《触发点疗法》《体育运动中的筋膜松解术》',
  },
  {
    id: 'clock', title: '生物钟：什么时候训练最好',
    summary: '核心体温、激素与神经兴奋度有昼夜节律；下午至傍晚通常是运动表现的峰值时段。',
    points: [
      '多数人下午 4–7 点力量与耐力表现最好；晨跑适合轻松跑与习惯养成。',
      '比赛时间尽量匹配平时训练时间，减少状态波动。',
      '跨时区比赛提前数天按目标时区作息；睡眠是最强的恢复手段。',
    ],
    source: '《运动员时钟》',
  },
  {
    id: 'ability', title: '跑力值体系：综合数据评估能力',
    summary: '跑力值不是「最近最快一次」，而是把多来源数据换算到同一维度（VDOT）后加权合成的能力评估。',
    points: [
      '输入分三类：生理锚点（阈值配速，权重最高）、能力输出（5K/10K/半马/全马赛事预测）、训练数据（近 90 天 1K–10K 最佳分段，权重低）。',
      '训练不是比赛：训练分段按 98% 努力修正，长距离权重更低（长距离跑多为有氧，不代表全力能力）。',
      '合成时先剔除与中位数相差过大的离群值，再按权重平均，避免单次数据主导结论。',
      '合成结果用于推算参考目标成绩与全部训练配速，并随新数据自动更新。',
    ],
    source: '丹尼尔斯《经典跑步训练法》《周期训练理论与方法》',
  },
  {
    id: 'testing', title: '测试与校准：用数据闭环训练',
    summary: '训练计划必须定期用实测成绩校准，否则配速会逐渐偏离真实能力。',
    points: [
      '基线测试放在计划第 1 周：5K/2K（路跑）或 300–2000m（田径），成绩即当前真实能力。',
      '此后每 4 周做一次指标测试；减量前再做一次，用于确认状态与设定比赛配速。',
      '测试周把质量课改为测试，其余轻松跑照常；测试前 1 天完全休息或极轻活动。',
      '测试成绩用于重新校准 VDOT：若提升明显，下一阶段配速也应上调。',
    ],
    source: '《丹尼尔斯经典跑步训练法》《周期训练理论与方法》',
  },
]

function renderTheory() {
  const el = $('view-theory')
  el.innerHTML = `
    <p class="eyebrow">TRAINING THEORY</p>
    <h1 style="margin:8px 0 4px">训练理论</h1>
    <p class="muted small">十九篇理论笔记，提炼自《丹尼尔斯经典跑步训练法》《周期训练理论与方法（第6版）》《挪威耐力》与专项训练笔记，支撑数据、计划、力量与拉伸模块的设计。</p>
    <hr class="rule">
    ${THEORY.map(t => `
      <article class="theory">
        <h3>${esc(t.title)}</h3>
        <p class="small">${esc(t.summary)}</p>
        <ul>${t.points.map(p => `<li>${esc(p)}</li>`).join('')}</ul>
        <div class="src">参考：${esc(t.source)}</div>
      </article>`).join('')}
    <p class="muted small">未下载任何书籍的 PDF 副本；以上要点为公开训练科学整理，仅作训练参考，不替代专业教练与医疗建议。</p>
  `
}

/* =========================================================================
 * 初始化（导航与首屏由 core.js 的 WERUN.boot() 接管）
 * ========================================================================= */

void loadImported().then(() => {
  if (IMPORTED.length) {
    if (window.rendered) { for (const k of Object.keys(rendered)) rendered[k] = false }
    if (typeof showView === 'function' && currentView) showView(currentView)
  }
})
