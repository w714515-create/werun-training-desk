/* =========================================================================
 * WERUN · 实时训练（语音领跑 + 分段计时 + GPS 实时配速）
 * 对应竞品：开始跑步 / 语音领跑 / GPS 跑步记录
 * ========================================================================= */
'use strict'

const RUN_VOICE_KEY = 'runner.voice'

function parseRunnerSteps(day, session) {
  const km = Number(day.km) || 0
  const paceSec = (type) => {
    if (type === 'E') return PACE.E[1]
    if (PACE[type]) return PACE[type]
    return PACE.E[1]
  }
  const steps = []
  const detail = String(day.detail || '')
  const isQuality = day.type === 'Q1' || day.type === 'Q2'
  const warmMin = isQuality ? 12 : km >= 12 ? 5 : 5
  const coolMin = isQuality ? 8 : 5
  steps.push({ kind: 'warmup', label: '热身', mins: warmMin, cue: '先慢下来，让身体进入状态', pace: 'E' })

  const repDist = detail.match(/(\d+)\s*[×x]\s*(\d+)\s*(?:m|米)/)
  const repTime = detail.match(/(\d+)\s*[×x]\s*(\d+)\s*(?:分钟|min)/)
  const recDist = detail.match(/组间\s*(\d+)\s*(?:m|米)/)
  const recTime = detail.match(/组间\s*(\d+)\s*(?:分钟|min|秒)/)
  const groupRest = detail.match(/组间\s*(\d+)\s*秒/)

  if (repDist) {
    const n = WERUN.clamp(Number(repDist[1]) || 1, 1, 20)
    const m = Number(repDist[2]) || 400
    const restSec = recDist ? Math.round((Number(recDist[1]) || 400) / (paceSec('E') / 1000)) : groupRest ? Number(groupRest[1]) : 90
    for (let i = 0; i < n; i++) {
      steps.push({
        kind: 'work', label: `第 ${i + 1}/${n} 组 · ${m} 米`, dist: m, cue: '进入目标配速，保持节奏稳定', pace: day.pace,
      })
      if (i < n - 1) steps.push({ kind: 'rest', label: `组间恢复 ${i + 1}/${n - 1}`, secs: restSec, cue: '放慢速度，调整呼吸', pace: 'E' })
    }
  } else if (repTime) {
    const n = WERUN.clamp(Number(repTime[1]) || 1, 1, 20)
    const mins = Number(repTime[2]) || 5
    const restSec = recTime ? Number(recTime[1]) * 60 : 120
    for (let i = 0; i < n; i++) {
      steps.push({ kind: 'work', label: `第 ${i + 1}/${n} 组 · ${mins} 分钟`, mins, cue: '进入本组，按当前能力配速稳定完成', pace: day.pace })
      if (i < n - 1) steps.push({ kind: 'rest', label: `组间恢复 ${i + 1}/${n - 1}`, secs: restSec, cue: '保持自然呼吸和稳定步频', pace: 'E' })
    }
  } else if (km > 0) {
    steps.push({
      kind: 'work',
      label: day.type === 'L' ? '长距离主课' : day.type === 'E' ? '轻松跑' : '主课',
      dist: Math.round(km * 1000),
      cue: day.type === 'L' ? '保持能对话的强度，注意补给' : '全程可轻松对话，不追配速',
      pace: day.pace || 'E',
    })
  } else {
    steps.push({ kind: 'work', label: '自由跑', mins: 30, cue: '按体感完成今天的训练', pace: 'E' })
  }
  steps.push({ kind: 'cooldown', label: '放松', mins: coolMin, cue: '逐渐放慢，让心率平稳下来', pace: 'E' })

  let cursor = 0
  for (const s of steps) {
    if (s.mins != null) s.secs = Math.round(s.mins * 60)
    else if (s.secs == null) s.secs = Math.round((s.dist || 0) / 1000 * paceSec(s.pace))
    s.start = cursor
    cursor += s.secs
  }
  return { steps, total: cursor }
}

function say(text, enabled) {
  if (!enabled) return
  if (!('speechSynthesis' in window)) { WERUN.toast('当前设备不支持语音播报，分段计时和倒计时仍然可用', { type: 'warn' }); return }
  try {
    const u = new SpeechSynthesisUtterance(text)
    u.lang = 'zh-CN'
    u.rate = 1
    window.speechSynthesis.cancel()
    window.speechSynthesis.speak(u)
  } catch (e) { /* ignore */ }
}

function haversine(a, b) {
  const R = 6371000
  const toRad = (d) => (d * Math.PI) / 180
  const dLat = toRad(b.lat - a.lat)
  const dLon = toRad(b.lon - a.lon)
  const x = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLon / 2) ** 2
  return 2 * R * Math.asin(Math.sqrt(x))
}

WERUN.runner = {
  open(session) {
    if (document.querySelector('.runner-host')) return
    const day = session && session.day ? session.day : { type: 'E', title: '自由跑', km: 5, detail: '按体感完成', pace: 'E' }
    const plan = parseRunnerSteps(day, session)
    const settings = WERUN.store.get(RUN_VOICE_KEY, { voice: true, gps: false })
    let voice = !!settings.voice
    let gpsOn = !!settings.gps
    let elapsed = 0
    let paused = false
    let finished = false
    let lastTick = Date.now()
    let watchId = null
    let track = []
    let distance = 0
    let speedWindow = []
    let spoken = new Set()
    let stepIndex = 0

    const host = document.createElement('div')
    host.className = 'runner-host'
    host.innerHTML = `
      <div class="runner-top">
        <div><div class="runner-phase">WERUN · ${esc(day.title || '训练')}</div><div class="small muted">${esc(SESSION_TYPE_LABEL[day.type] || '训练课')}${day.km ? ' · ' + day.km + ' km' : ''}</div></div>
        <div style="display:flex;gap:8px">
          <button class="btn ghost" data-r="voice">${voice ? '语音开' : '语音关'}</button>
          <button class="btn ghost" data-r="close">关闭</button>
        </div>
      </div>
      <div class="runner-body">
        <div class="runner-phase" id="rPhase">准备开始</div>
        <div class="runner-cue" id="rCue">按开始，跟随分段计时</div>
        <div class="runner-timer" id="rTimer">00:00</div>
        <div class="runner-sub">
          <span>总时长 <b id="rTotal">${WERUN.clockText(plan.total)}</b></span>
          <span>距离 <b id="rDist">0.00</b> km</span>
          <span>实时配速 <b id="rPace">—</b></span>
        </div>
        <div class="runner-progress"><div id="rProg" style="width:0%"></div></div>
        <div class="runner-actions">
          <button class="btn" id="rStart">开始</button>
          <button class="btn ghost" id="rPause" disabled>暂停</button>
          <button class="btn ghost" id="rSkip" disabled>跳段</button>
          <button class="btn ghost" id="rStop" disabled>结束</button>
        </div>
        <div class="runner-steps" id="rSteps"></div>
        <p class="muted-note">分段计时与语音播报按课表处方生成；GPS 实时配速需要在浏览器允许定位，室内可保持关闭。</p>
      </div>`
    document.body.appendChild(host)

    const $r = (id) => host.querySelector('#' + id)
    const stepsHost = $r('rSteps')
    const renderSteps = () => {
      stepsHost.innerHTML = plan.steps.map((s, i) => `<div class="runner-step ${i === stepIndex ? 'now' : i < stepIndex ? 'done' : ''}">
        <span style="min-width:26px;color:var(--muted)">${String(i + 1).padStart(2, '0')}</span>
        <span style="flex:1">${esc(s.label)}</span>
        <span class="muted">${s.secs ? WERUN.clockText(s.secs) : '—'}</span>
      </div>`).join('')
    }
    renderSteps()

    const setGps = async (on) => {
      gpsOn = on
      if (on) {
        if (!navigator.geolocation) { WERUN.toast('无法获取定位，已关闭实时配速', { type: 'warn' }); gpsOn = false; return }
        WERUN.toast('正在定位并记录轨迹…')
        watchId = navigator.geolocation.watchPosition((pos) => {
          const p = { lat: pos.coords.latitude, lon: pos.coords.longitude, t: Date.now() }
          if (track.length) {
            const d = haversine(track[track.length - 1], p)
            if (d < 60 && d > 1.5) distance += d
          }
          track.push(p)
          speedWindow.push({ t: p.t, d: distance })
          while (speedWindow.length > 2 && p.t - speedWindow[0].t > 30000) speedWindow.shift()
          const first = speedWindow[0]
          const dt = (p.t - first.t) / 1000
          if (dt > 5) {
            const v = (distance - first.d) / dt
            $r('rPace').textContent = v > 0.5 ? fmtPace(Math.round(1000 / v)) : '—'
          }
          $r('rDist').textContent = (distance / 1000).toFixed(2)
        }, () => { WERUN.toast('无法获取位置，实时配速已关闭', { type: 'warn' }) }, { enableHighAccuracy: true, maximumAge: 3000, timeout: 20000 })
      } else if (watchId != null) {
        navigator.geolocation.clearWatch(watchId)
        watchId = null
      }
    }

    const stopGps = () => { if (watchId != null && navigator.geolocation) navigator.geolocation.clearWatch(watchId); watchId = null }

    const voiceBtn = host.querySelector('[data-r="voice"]')
    voiceBtn.onclick = () => {
      voice = !voice
      voiceBtn.textContent = voice ? '语音开' : '语音关'
      WERUN.store.set(RUN_VOICE_KEY, { voice, gps: gpsOn })
      if (voice) say('语音领跑已开启', true)
    }
    host.querySelector('[data-r="close"]').onclick = () => {
      if (finished) { cleanup(); return }
      WERUN.confirm({ title: '结束语音领跑？', body: '当前计时进度会停止，本次课程不会自动标记为完成。', ok: '结束', danger: true }).then((ok) => {
        if (ok) { cleanup(); WERUN.toast('已结束本次领跑') }
      })
    }

    const cleanup = () => {
      stopGps()
      if ('speechSynthesis' in window) window.speechSynthesis.cancel()
      clearInterval(timer)
      host.remove()
    }

    const updateStep = () => {
      const s = plan.steps[stepIndex]
      if (!s) return
      $r('rPhase').textContent = `第 ${stepIndex + 1}/${plan.steps.length} 段 · ${s.kind === 'work' ? '主课' : s.kind === 'rest' ? '组间恢复' : s.kind === 'warmup' ? '热身' : '放松'}`
      $r('rCue').textContent = s.cue || s.label
      renderSteps()
      say(`第 ${stepIndex + 1} 段，${s.label}。${s.cue || ''}`, voice)
    }

    const tick = () => {
      if (paused || finished) { lastTick = Date.now(); return }
      const now = Date.now()
      const dt = Math.min(2, (now - lastTick) / 1000)
      lastTick = now
      elapsed += dt
      const s = plan.steps[stepIndex]
      if (!s) return
      const inStep = elapsed - s.start
      const remain = Math.max(0, s.secs - inStep)
      $r('rTimer').textContent = WERUN.clockText(inStep)
      $r('rProg').style.width = (elapsed / plan.total * 100).toFixed(2) + '%'
      $r('rTotal').textContent = WERUN.clockText(Math.max(0, plan.total - elapsed))
      const key = (suffix) => `${stepIndex}:${suffix}`
      if (remain <= 60 && remain > 0 && !spoken.has(key('60'))) { spoken.add(key('60')); say('还剩一分钟', voice) }
      if (remain <= 30 && remain > 0 && !spoken.has(key('30'))) { spoken.add(key('30')); say('还剩三十秒', voice) }
      if (remain <= 10 && remain > 0 && !spoken.has(key('10'))) { spoken.add(key('10')); say('十秒后切换', voice) }
      if (inStep >= s.secs) {
        stepIndex++
        if (stepIndex >= plan.steps.length) {
          finished = true
          clearInterval(timer)
          $r('rTimer').textContent = WERUN.clockText(plan.total)
          $r('rCue').textContent = '今天的分段训练已经完成，辛苦了。'
          $r('rProg').style.width = '100%'
          say('今天的分段训练已经完成，辛苦了。', voice)
          $r('rStart').textContent = '保存并完成'
          $r('rStart').disabled = false
          $r('rPause').disabled = true
          $r('rSkip').disabled = true
          $r('rStop').disabled = true
          return
        }
        updateStep()
      }
    }
    let timer = setInterval(tick, 250)

    $r('rStart').onclick = () => {
      if (finished) {
        const mins = Math.round(plan.total / 60)
        const km = day.km || Math.round(((plan.total / 60) * 60) / PACE.E[1] * 10) / 10
        if (WERUN.addWorkout) {
          WERUN.addWorkout({
            date: WERUN.todayKey(), type: 'run', title: day.title || '语音训练',
            km: Number(km) || 0, minutes: mins, note: '按语音分段完成训练', source: '语音领跑',
            track: gpsOn ? track : [],
          })
        }
        if (typeof openCheckinSheet === 'function') openCheckinSheet('training')
        cleanup()
        WERUN.toast('语音训练已保存')
        return
      }
      $r('rStart').textContent = '进行中'
      $r('rStart').disabled = true
      $r('rPause').disabled = false
      $r('rSkip').disabled = false
      $r('rStop').disabled = false
      lastTick = Date.now()
      updateStep()
      if (gpsOn) void setGps(true)
    }
    $r('rPause').onclick = () => {
      paused = !paused
      $r('rPause').textContent = paused ? '继续' : '暂停'
      if (paused) { say('计时已暂停', voice); $r('rCue').textContent = '计时已暂停' }
      else { lastTick = Date.now(); $r('rCue').textContent = plan.steps[stepIndex] ? plan.steps[stepIndex].cue : '' }
    }
    $r('rSkip').onclick = () => {
      if (finished) return
      const s = plan.steps[stepIndex]
      elapsed = s.start + s.secs
      stepIndex = Math.min(plan.steps.length - 1, stepIndex + 1)
      updateStep()
      WERUN.toast('已跳段')
    }
    $r('rStop').onclick = () => {
      WERUN.confirm({ title: '结束本次训练？', body: '计时会停止，已完成的分段会保留为本次记录。', ok: '结束并保存', danger: true }).then((ok) => {
        if (!ok) return
        const mins = Math.round(elapsed / 60)
        if (WERUN.addWorkout && mins >= 3) {
          WERUN.addWorkout({
            date: WERUN.todayKey(), type: 'run', title: day.title || '训练',
            km: Number(day.km) || 0, minutes: mins, note: '提前结束语音领跑', source: '语音领跑',
            track: gpsOn ? track : [],
          })
        }
        cleanup()
        if (mins >= 3 && typeof openCheckinSheet === 'function') openCheckinSheet('training')
      })
    }

    if (gpsOn) void setGps(true)
  },
}
