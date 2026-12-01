/* =========================================================================
 * WERUN · 我的 / 外观 / 会员 / 赞助 / 隐私 / 引导 / 指南 / 训练库
 * 对应竞品 pages/profile、appearance、membership、sponsor、privacy-consent、
 * onboarding、guide、plan-templates
 * ========================================================================= */
'use strict'

const PROFILE_KEY = 'profile'
const GUIDE_KEY = 'guide'

const DEFAULT_PROFILE = {
  nickname: (PROFILE && PROFILE.nickname) || '跑者',
  bio: '',
  avatar: null,
  goal: '10K',
  targetTime: '',
  raceDate: '',
  weeklyKm: 45,
  days: [1, 3, 5, 6],
  sessions: 4,
  reminder: '20:00',
  risks: { heart: false, injury: false, doctor: false },
  joinedAt: null,
  onboardingStep: 0,
}

function userProfile() {
  const p = WERUN.store.get(PROFILE_KEY, {}) || {}
  return { ...DEFAULT_PROFILE, ...p }
}
function saveUserProfile(patch) {
  const next = { ...userProfile(), ...(patch || {}) }
  WERUN.store.set(PROFILE_KEY, next)
  return next
}

function profileStats() {
  const records = WERUN.metrics.allRecords()
  const km = records.reduce((s, r) => s + (r.distance || 0), 0) / 1000
  const checkins = typeof loadCheckins === 'function' ? loadCheckins() : {}
  const done = Object.keys(checkins).filter((k) => checkins[k] && checkins[k].done).length
  const streak = WERUN.todayHelpers ? WERUN.todayHelpers.trainingStreak() : 0
  const plan = typeof activePlan === 'function' ? activePlan() : null
  return { km, count: records.length, done, streak, plan }
}

/* ------------------------------------------------------------------ 我的 */
WERUN.views.profile = function renderProfile() {
  const el = $('view-profile')
  const p = userProfile()
  const s = WERUN.settings()
  const st = profileStats()
  const tier = { free: '本地版', supporter: '支持者', lifetime: '终身支持者' }[s.membership.tier] || '本地版'
  el.innerHTML = `
    ${WERUN.pageHead({
      eyebrow: 'PROFILE', title: '我的',
      desc: '账号、训练设置、会员、外观、手册、隐私与数据备份。所有数据都在这台设备上。',
    })}
    <div class="profile-hero">
      <div class="avatar">${p.avatar ? `<img src="${p.avatar}" alt="" />` : esc(String(p.nickname || '我').slice(0, 1))}</div>
      <div style="flex:1;min-width:180px">
        <div class="profile-name">${esc(p.nickname)}</div>
        <div class="profile-sub">${esc(tier)} · 目标 ${esc(p.goal)}${p.targetTime ? ' ' + esc(p.targetTime) : ''} · 加入 ${p.joinedAt ? isoLocal(new Date(p.joinedAt)) : isoLocal(new Date())}</div>
      </div>
      <div class="hero-actions"><button class="btn ghost" data-p="edit">编辑资料</button><button class="btn ghost" data-nav="onboarding">重新引导</button></div>
    </div>
    <div class="grid g-4" style="margin-top:12px">
      ${WERUN.stat({ label: '累计跑量', value: st.km.toFixed(1), unit: 'km', note: `${st.count} 次记录` })}
      ${WERUN.stat({ label: '完成打卡', value: st.done, unit: '天', note: `连续 ${st.streak} 天` })}
      ${WERUN.stat({ label: '当前计划', value: st.plan ? st.plan.list.length : '—', unit: st.plan ? '周' : '', note: st.plan ? esc(st.plan.name) : '尚未建立' })}
      ${WERUN.stat({ label: '综合跑力值', value: ABILITY.vdot.toFixed(1), note: 'VDOT' })}
    </div>

    <div class="menu-title">训练</div>
    <div class="menu-list">
      <button class="menu-row" data-nav="templates"><span class="mr-ic">${WERUN.icon('plan', 18)}</span><span><span class="mr-t">我的课表</span><br><span class="mr-s">保存的课表结构，可随时复用</span></span><span class="mr-v">${WERUN.icon('chevron', 16)}</span></button>
      <button class="menu-row" data-p="ability"><span class="mr-ic">${WERUN.icon('medal', 18)}</span><span><span class="mr-t">跑者能力画像</span><br><span class="mr-s">赛事成绩、弱项与训练方向</span></span><span class="mr-v">${WERUN.icon('chevron', 16)}</span></button>
      <button class="menu-row" data-p="hr"><span class="mr-ic">${WERUN.icon('heart', 18)}</span><span><span class="mr-t">心率与配速区间</span><br><span class="mr-s">最大心率、静息心率与 E/M/T/I/R</span></span><span class="mr-v">${WERUN.icon('chevron', 16)}</span></button>
      <button class="menu-row" data-p="reminder"><span class="mr-ic">${WERUN.icon('bell', 18)}</span><span><span class="mr-t">训练提醒</span><br><span class="mr-s">每晚固定时间提醒下一节课</span></span><span class="mr-v">${s.reminder.on ? esc(s.reminder.time) : '未开启'}</span></button>
      <button class="menu-row" data-nav="library"><span class="mr-ic">${WERUN.icon('library', 18)}</span><span><span class="mr-t">训练库</span><br><span class="mr-s">力量、拉伸、理论与使用指南</span></span><span class="mr-v">${WERUN.icon('chevron', 16)}</span></button>
    </div>

    <div class="menu-title">账号与数据</div>
    <div class="menu-list">
      <button class="menu-row" data-nav="login"><span class="mr-ic">${WERUN.icon('gps', 18)}</span><span><span class="mr-t">手表与数据源</span><br><span class="mr-s">高驰 COROS / 佳明 / 华为；FIT 导入</span></span><span class="mr-v">${WERUN.icon('chevron', 16)}</span></button>
      <button class="menu-row" data-p="backup"><span class="mr-ic">${WERUN.icon('shield', 18)}</span><span><span class="mr-t">备份与恢复</span><br><span class="mr-s">${s.lastBackupAt ? '上次备份 ' + isoLocal(new Date(s.lastBackupAt)) : '导出本机数据，换设备不丢'}</span></span><span class="mr-v">${WERUN.icon('chevron', 16)}</span></button>
      <button class="menu-row" data-nav="privacy"><span class="mr-ic">${WERUN.icon('lock', 18)}</span><span><span class="mr-t">隐私与数据</span><br><span class="mr-s">本地存储清单、导出与清理</span></span><span class="mr-v">${WERUN.icon('chevron', 16)}</span></button>
      <button class="menu-row" data-p="delete"><span class="mr-ic" style="color:var(--warn)">${WERUN.icon('trash', 18)}</span><span><span class="mr-t" style="color:var(--warn)">清空本机数据</span><br><span class="mr-s">计划、打卡、社区与设置</span></span><span class="mr-v">${WERUN.icon('chevron', 16)}</span></button>
    </div>

    <div class="menu-title">外观与支持</div>
    <div class="menu-list">
      <button class="menu-row" data-nav="appearance"><span class="mr-ic">${WERUN.icon('sun', 18)}</span><span><span class="mr-t">外观与动效</span><br><span class="mr-s">${esc((WERUN.themeOptions.find((t) => t.id === s.theme) || {}).name || '跟随系统')} · 字号 ${Math.round((s.fontScale || 1) * 100)}%</span></span><span class="mr-v">${WERUN.icon('chevron', 16)}</span></button>
      <button class="menu-row" data-nav="membership"><span class="mr-ic">${WERUN.icon('crown', 18)}</span><span><span class="mr-t">会员与额度</span><br><span class="mr-s">本地版全部功能免费；记录你的支持</span></span><span class="mr-v">${WERUN.icon('chevron', 16)}</span></button>
      <button class="menu-row" data-nav="sponsor"><span class="mr-ic">${WERUN.icon('gift', 18)}</span><span><span class="mr-t">赞助与邀请</span><br><span class="mr-s">赞助名单、邀请码与支持记录</span></span><span class="mr-v">${WERUN.icon('chevron', 16)}</span></button>
      <button class="menu-row" data-nav="guide"><span class="mr-ic">${WERUN.icon('book', 18)}</span><span><span class="mr-t">使用指南</span><br><span class="mr-s">第一次使用、记录、课表与常见问题</span></span><span class="mr-v">${WERUN.icon('chevron', 16)}</span></button>
      <button class="menu-row" data-p="about"><span class="mr-ic">${WERUN.icon('info', 18)}</span><span><span class="mr-t">关于 WERUN</span><br><span class="mr-s">版本 ${WERUN.version} · 本地优先 · 数据不上传</span></span><span class="mr-v">${WERUN.icon('chevron', 16)}</span></button>
    </div>
    <p class="muted-note" style="margin:18px 0 0">WERUN 训练台 ${WERUN.version} · 单机版，所有训练数据保存在本机浏览器；清除浏览器数据或更换设备前请先备份。</p>
  `
  el.querySelectorAll('[data-nav]').forEach((b) => { b.onclick = () => WERUN.go(b.dataset.nav) })
  el.querySelectorAll('[data-p]').forEach((b) => {
    b.onclick = () => {
      const k = b.dataset.p
      if (k === 'edit') openEditProfile()
      else if (k === 'ability') openAbilitySheet()
      else if (k === 'hr') { WERUN.go('coach'); setTimeout(() => { const h = document.querySelector('#view-coach #hrAge'); if (h) h.focus() }, 80) }
      else if (k === 'reminder') openReminderSheet()
      else if (k === 'backup') openBackupSheet()
      else if (k === 'delete') clearAllData()
      else if (k === 'about') openAbout()
    }
  })
}

function openEditProfile() {
  const p = userProfile()
  WERUN.sheet({
    title: '编辑资料',
    body: `<label class="field-label">昵称</label><input id="epName" maxlength="20" value="${esc(p.nickname)}" />
      <label class="field-label">一句话简介</label><input id="epBio" maxlength="60" value="${esc(p.bio || '')}" placeholder="例如：目标半马破 1:30" />
      <label class="field-label">主目标距离</label>
      <select id="epGoal">${['800', '1500', '3000', '5K', '10K', 'HM', 'M'].map((g) => `<option value="${g}" ${p.goal === g ? 'selected' : ''}>${g === 'HM' ? '半马' : g === 'M' ? '全马' : g + (['800', '1500', '3000'].includes(g) ? ' 米' : ' 公里')}</option>`).join('')}</select>
      <label class="field-label">目标成绩（时:分:秒，可留空）</label>
      <input id="epTime" value="${esc(p.targetTime || '')}" placeholder="例如 40:00" />
      <label class="field-label">头像</label><input id="epAvatar" type="file" accept="image/*" />
      <p class="muted-note" style="margin-top:10px">资料只保存在本机，用于配速换算、提醒与社区署名。</p>`,
    actions: '<button class="btn ghost" data-cancel>取消</button><button class="btn" data-save>保存</button>',
    onMount(el, close) {
      let avatar = p.avatar || null
      const file = el.querySelector('#epAvatar')
      file.onchange = async () => {
        const f = (file.files || [])[0]
        if (!f) return
        try { avatar = (await WERUN.compressImage(f, { maxEdge: 240, quality: 0.85 })).dataUrl } catch (e) { WERUN.toast('头像读取失败', { type: 'warn' }) }
      }
      el.querySelector('[data-cancel]').onclick = () => close()
      el.querySelector('[data-save]').onclick = () => {
        saveUserProfile({
          nickname: (el.querySelector('#epName').value || '跑者').slice(0, 20),
          bio: el.querySelector('#epBio').value.slice(0, 60),
          goal: el.querySelector('#epGoal').value,
          targetTime: el.querySelector('#epTime').value.trim(),
          avatar,
        })
        close()
        WERUN.invalidate('profile')
        WERUN.views.profile()
        WERUN.toast('资料已保存')
      }
    },
  })
}

function openAbilitySheet() {
  const p = userProfile()
  const preds = (PROFILE.fitness && PROFILE.fitness.predictions) || {}
  const rows = Object.entries(preds).map(([k, v]) => {
    const distKm = { '5K': 5, '10K': 10, HM: 21.097, M: 42.195 }[k]
    const sec = String(v).split(':').reduce((a, x) => a * 60 + Number(x), 0)
    return `<div class="card-row"><span>${k} <span class="muted-note">${distKm} km</span></span><span><b>${esc(v)}</b> <span class="muted-note">${fmtPace(sec / distKm)}/km</span></span></div>`
  }).join('')
  WERUN.sheet({
    title: '跑者能力画像',
    body: `<p class="small muted" style="margin:0 0 10px">赛事成绩用于 VDOT 换算与配速处方；目标成绩与比赛日期在「计划」页填写。</p>
      ${rows || '<p class="small muted">暂无成绩数据。</p>'}
      <label class="field-label">目标成绩（主目标 ${esc(p.goal)}）</label>
      <input id="abTarget" value="${esc(p.targetTime || '')}" placeholder="例如 40:00" />
      <label class="field-label">比赛日期（可选）</label>
      <input id="abRace" type="date" value="${esc(p.raceDate || '')}" />
      <p class="muted-note" style="margin-top:10px">能力画像诊断（速度型 / 耐力型 / 均衡型）在「计划 → 训练依据与分析」中查看。</p>`,
    actions: '<button class="btn ghost" data-cancel>取消</button><button class="btn" data-save>保存</button>',
    onMount(el, close) {
      el.querySelector('[data-cancel]').onclick = () => close()
      el.querySelector('[data-save]').onclick = () => {
        saveUserProfile({ targetTime: el.querySelector('#abTarget').value.trim(), raceDate: el.querySelector('#abRace').value })
        close()
        WERUN.invalidate('plan')
        WERUN.toast('已保存，生成计划时会自动带入')
      }
    },
  })
}

function openReminderSheet() {
  const s = WERUN.settings()
  WERUN.sheet({
    title: '训练提醒',
    body: `<p class="small muted" style="margin:0 0 10px">每天固定时间提醒下一节课；需要浏览器允许通知。页面关闭后提醒不会触发。</p>
      <label class="field-label">提醒时间</label><input id="rmTime" type="time" value="${esc(s.reminder.time || '20:00')}" />
      <label class="field-label">当前状态</label>
      <div class="card-row"><span class="small">${s.reminder.on ? '已开启' : '未开启'}</span>
        <button class="switch ${s.reminder.on ? 'on' : ''}" id="rmToggle" aria-label="开关"></button></div>
      <p class="muted-note" style="margin-top:10px">提醒内容会自动带上「今天这一课」；22:00–07:00 不会弹教练提醒。</p>`,
    actions: '<button class="btn ghost" data-cancel>取消</button><button class="btn" data-save>保存</button>',
    onMount(el, close) {
      el.querySelector('[data-cancel]').onclick = () => close()
      el.querySelector('[data-save]').onclick = async () => {
        const time = el.querySelector('#rmTime').value || '20:00'
        const want = el.querySelector('#rmToggle').classList.contains('on')
        close()
        if (want) {
          const ok = await WERUN.reminder.enable(time)
          if (!ok) { WERUN.saveSettings({ reminder: { on: false, time } }); return }
          WERUN.toast(`已开启每日 ${time} 训练提醒`)
        } else {
          WERUN.reminder.disable()
          WERUN.toast('已关闭训练提醒')
        }
        WERUN.views.profile()
      }
    },
  })
}

function openBackupSheet() {
  const s = WERUN.settings()
  WERUN.sheet({
    title: '备份与恢复',
    body: `<div class="menu-list">
        <button class="menu-row" data-b="export"><span class="mr-ic">${WERUN.icon('download', 18)}</span><span><span class="mr-t">导出本机数据</span><br><span class="mr-s">计划、打卡、记录、社区、设置打包为 JSON</span></span></button>
        <button class="menu-row" data-b="import"><span class="mr-ic">${WERUN.icon('upload', 18)}</span><span><span class="mr-t">从备份恢复</span><br><span class="mr-s">选择之前导出的 JSON 文件</span></span></button>
      </div>
      <input id="bkFile" type="file" accept="application/json,.json" style="display:none" />
      <p class="muted-note" style="margin-top:10px">${s.lastBackupAt ? '上次备份：' + isoLocal(new Date(s.lastBackupAt)) : '还没有备份过。'}</p>
      <p class="muted-note">备份包含训练记录与计划，不含 FIT 原始文件；换设备后请重新导入 FIT。</p>`,
    actions: '<button class="btn ghost" data-close>关闭</button>',
    onMount(el, close) {
      el.querySelector('[data-close]').onclick = () => close()
      el.querySelector('[data-b="export"]').onclick = () => {
        const dump = WERUN.store.dump()
        download(`werun-backup-${WERUN.todayKey()}.json`, JSON.stringify(dump, null, 2), 'application/json')
        WERUN.saveSettings({ lastBackupAt: Date.now() })
        close()
        WERUN.toast('已导出备份')
      }
      const file = el.querySelector('#bkFile')
      el.querySelector('[data-b="import"]').onclick = () => file.click()
      file.onchange = async () => {
        const f = (file.files || [])[0]
        if (!f) return
        try {
          const dump = JSON.parse(await f.text())
          const n = WERUN.store.restore(dump, { merge: true })
          WERUN.applyTheme()
          for (const k of Object.keys(rendered)) rendered[k] = false
          close()
          WERUN.toast(`已恢复 ${n} 项本机数据`)
          WERUN.go('today')
        } catch (e) {
          WERUN.toast('备份文件格式不正确', { type: 'warn' })
        }
      }
    },
  })
}

function clearAllData() {
  WERUN.confirm({
    title: '清空本机数据？',
    body: '会删除计划、打卡、手动记录、社区与设置，无法恢复。内置的高驰 FIT 数据与导入文件不受影响。',
    ok: '继续', danger: true,
  }).then((ok) => {
    if (!ok) return
    WERUN.confirm({ title: '最后一次确认', body: '建议先导出备份。确定清空？', ok: '清空并重置', danger: true }).then((ok2) => {
      if (!ok2) return
      for (const k of WERUN.store.keys()) WERUN.store.del(k)
      for (const k of ['runcoach.plans', 'runcoach.checkins', 'runcoach.feel', 'runcoach.gear', 'runcoach.hr', 'runcoach.env']) {
        try { localStorage.removeItem(k) } catch (e) { /* ignore */ }
      }
      for (const k of Object.keys(rendered)) rendered[k] = false
      WERUN.applyTheme()
      WERUN.toast('已清空本机数据')
      WERUN.go('today')
    })
  })
}

function openAbout() {
  WERUN.sheet({
    title: '关于 WERUN',
    body: `<p class="small" style="margin:0 0 8px"><b>WERUN 训练台 ${WERUN.version}</b> · 本地优先的跑步训练应用。</p>
      <p class="small muted" style="margin:0 0 8px">所有训练数据保存在本机浏览器，不上传服务器；FIT 解析、课表生成、图表绘制均在本机完成。</p>
      <p class="small muted" style="margin:0 0 8px">功能对标 AimRun：今日执行、周期课表、记录与复盘、数据分析、教练对话、外观主题、会员与赞助信息。会员/支付/云同步等需要服务器的功能，本机版以本地能力替代。</p>
      <p class="small muted" style="margin:0">免责声明：本应用内容仅供参考，不构成医疗或专业训练指导。</p>`,
    actions: '<button class="btn ghost" data-close>关闭</button>',
    onMount(el, close) { el.querySelector('[data-close]').onclick = () => close() },
  })
}

/* ------------------------------------------------------------------ 外观 */
WERUN.views.appearance = function renderAppearance() {
  const el = $('view-appearance')
  const s = WERUN.settings()
  el.innerHTML = `
    ${WERUN.pageHead({ eyebrow: 'APPEARANCE', title: '外观与动效', back: 'profile', desc: '选择主题、字号与动效；设置立即生效并保存在本机。' })}
    <h2>主题</h2>
    <div class="theme-grid">
      ${WERUN.themeOptions.map((t) => `<button class="theme-card ${s.theme === t.id ? 'on' : ''}" data-theme-pick="${t.id}">
        <div class="theme-swatch ${t.tone}">WERUN</div>
        <div class="theme-name">${esc(t.name)}</div>
        <div class="theme-note">${esc(t.note)}</div>
      </button>`).join('')}
    </div>
    <h2>字号</h2>
    <div class="scale-row" id="fontScale">
      ${[[0.9, '小'], [1, '标准'], [1.1, '大'], [1.2, '特大']].map(([v, n]) => `<button data-fs="${v}" class="${Number(s.fontScale) === v ? 'on' : ''}">${n} · ${Math.round(v * 100)}%</button>`).join('')}
    </div>
    <h2>动效</h2>
    <div class="card">
      <div class="card-row"><div><div class="mr-t">界面动效</div><div class="mr-s">弹层、进度与图表过渡；低配设备可关闭</div></div>
        <button class="switch ${s.motion ? 'on' : ''}" id="motionToggle" aria-label="动效开关"></button></div>
    </div>
    <h2>提醒</h2>
    <div class="card">
      <div class="card-row"><div><div class="mr-t">训练提醒</div><div class="mr-s">${s.reminder.on ? '每天 ' + esc(s.reminder.time) : '未开启'}</div></div>
        <button class="btn ghost" data-a="reminder">设置</button></div>
    </div>
    <p class="muted-note" style="margin-top:18px">纸墨主题在竞品中属于付费外观；本机版直接开放，不涉及支付。</p>
  `
  el.querySelectorAll('[data-theme-pick]').forEach((b) => {
    b.onclick = () => {
      WERUN.saveSettings({ theme: b.dataset.themePick })
      WERUN.views.appearance()
      WERUN.toast('已切换主题')
    }
  })
  el.querySelectorAll('[data-fs]').forEach((b) => {
    b.onclick = () => {
      WERUN.saveSettings({ fontScale: Number(b.dataset.fs) })
      WERUN.views.appearance()
    }
  })
  const mt = document.getElementById('motionToggle')
  if (mt) mt.onclick = () => {
    const next = !WERUN.settings().motion
    WERUN.saveSettings({ motion: next })
    WERUN.views.appearance()
  }
  const rm = el.querySelector('[data-a="reminder"]')
  if (rm) rm.onclick = openReminderSheet
  el.querySelectorAll('[data-back]').forEach((b) => { b.onclick = () => WERUN.go(b.dataset.back) })
}

/* ------------------------------------------------------------------ 会员 */
const MEMBERSHIP_BENEFITS = [
  ['AI 课表生成', '按成绩、日期与生活安排生成周期化课表'],
  ['AI 续接与调整', '说人话改课表：减量、换日、降级'],
  ['深度训练复盘', '逐段分析配速、心率漂移与下一步建议'],
  ['无限课表库', '保存任意多份课表结构并复用'],
  ['高级纸墨主题', '暖色纸底与衬线标题'],
  ['训练数据诊断', '异常负荷、连续疲劳与数据缺口提示'],
  ['云端同步', '多设备同步计划与记录（需服务器）'],
  ['会员徽章', '在「我的」页展示支持身份'],
  ['优先支持', '问题优先处理'],
  ['赛季成长报告', '12 周赛季与五维能力复盘'],
]

WERUN.views.membership = function renderMembership() {
  const el = $('view-membership')
  const s = WERUN.settings()
  const tier = s.membership.tier || 'free'
  el.innerHTML = `
    ${WERUN.pageHead({ eyebrow: 'MEMBERSHIP', title: '会员与额度', back: 'profile', desc: '本机版全部功能免费、无额度限制；这一页用于记录你是否愿意支持后续开发。' })}
    <div class="state-hero">
      <div>
        <div class="sh-label">当前身份</div>
        <div class="sh-state">${{ free: '本地版', supporter: '支持者', lifetime: '终身支持者' }[tier]}</div>
        <p class="sh-advice">本机版不销售订阅、不做自动续费；所有数据留在本机。若你在其他设备使用竞品会员，功能差异见下方清单。</p>
      </div>
      <div class="state-metrics">
        <div class="sm-cell"><div class="sm-k">AI 课表</div><div class="sm-v">不限</div></div>
        <div class="sm-cell"><div class="sm-k">深度复盘</div><div class="sm-v">不限</div></div>
        <div class="sm-cell"><div class="sm-k">课表库</div><div class="sm-v">不限</div></div>
      </div>
    </div>
    <h2>权益清单</h2>
    <div class="menu-list">
      ${MEMBERSHIP_BENEFITS.map(([t, d]) => `<div class="menu-row" style="cursor:default"><span class="mr-ic">${WERUN.icon('check', 16)}</span><span><span class="mr-t">${esc(t)}</span><br><span class="mr-s">${esc(d)}</span></span><span class="mr-v">${['云端同步', '会员徽章'].includes(t) ? '需服务器' : '本机可用'}</span></div>`).join('')}
    </div>
    <h2>支持与解锁</h2>
    <div class="card">
      <p class="small muted" style="margin:0 0 10px">输入支持者码可把身份标记为「支持者」（仅本机记录，无支付）。支持者码：<b>WERUN-SUPPORTER</b>。</p>
      <div class="form-row">
        <div class="field"><label>支持者码</label><input id="mCode" placeholder="WERUN-SUPPORTER" /></div>
        <button class="btn" data-m="activate">激活</button>
        ${tier !== 'free' ? '<button class="btn ghost" data-m="reset">恢复本地版</button>' : ''}
      </div>
      <p class="muted-note" style="margin-top:10px">竞品会员价格（供对照）：周卡 9.9 / 月卡 30 / 季卡 100 / 年卡 200；纸墨 4.9 买断；1 元 150 次 AI 加油包。本机版不收取任何费用。</p>
    </div>
  `
  el.querySelectorAll('[data-back]').forEach((b) => { b.onclick = () => WERUN.go(b.dataset.back) })
  const act = el.querySelector('[data-m="activate"]')
  if (act) act.onclick = () => {
    const code = (document.getElementById('mCode').value || '').trim().toUpperCase()
    if (code !== 'WERUN-SUPPORTER') { WERUN.toast('支持者码不正确', { type: 'warn' }); return }
    WERUN.saveSettings({ membership: { tier: 'supporter', since: Date.now(), code } })
    WERUN.views.membership()
    WERUN.toast('已标记为支持者，谢谢支持')
  }
  const reset = el.querySelector('[data-m="reset"]')
  if (reset) reset.onclick = () => { WERUN.saveSettings({ membership: { tier: 'free', since: null, code: null } }); WERUN.views.membership() }
}

/* ------------------------------------------------------------------ 赞助 */
const SPONSOR_RECORDS = [
  { name: '阿飞', amount: 30, at: '2026-11-12', note: '感谢课表' },
  { name: '小满', amount: 9.9, at: '2026-11-18', note: '半马破 1:50' },
  { name: '老周', amount: 100, at: '2026-11-24', note: '长期支持' },
  { name: '匿名跑者', amount: 5, at: '2026-11-29', note: '' },
]

function sponsorData() {
  const s = WERUN.settings().sponsor || {}
  return { code: s.code || null, joined: !!s.joined, invited: s.invited || 0 }
}

WERUN.views.sponsor = function renderSponsor() {
  const el = $('view-sponsor')
  const d = sponsorData()
  const total = SPONSOR_RECORDS.reduce((a, r) => a + r.amount, 0)
  el.innerHTML = `
    ${WERUN.pageHead({ eyebrow: 'SPONSOR', title: '赞助与邀请', back: 'profile', desc: '本机版不接受支付；这一页记录支持者名单、你的邀请码与分享方式。' })}
    <div class="today-hero">
      <div class="hero-kicker"><span class="badge solid">支持 WERUN</span><span class="badge">本机记录</span></div>
      <div class="hero-title">${SPONSOR_RECORDS.length} 位支持者 · 累计 ¥${total.toFixed(1)}</div>
      <p class="hero-detail">如果你觉得这套本地训练台有用，可以把它分享给朋友；赞助记录仅作展示，不产生真实交易。</p>
      <div class="hero-actions">
        <button class="btn" data-s="join">${d.joined ? '已加入赞助名单' : '加入赞助名单'}</button>
        <button class="btn ghost" data-s="share">分享邀请码</button>
      </div>
      ${d.code ? `<div class="hero-notes">你的邀请码：<b>${esc(d.code)}</b> · 已邀请 ${d.invited} 人</div>` : ''}
    </div>
    <h2>赞助名单</h2>
    <div class="menu-list">
      ${SPONSOR_RECORDS.map((r) => `<div class="menu-row" style="cursor:default"><span class="mr-ic">${WERUN.icon('gift', 16)}</span><span><span class="mr-t">${esc(r.name)}</span><br><span class="mr-s">${esc(r.note || '—')}</span></span><span class="mr-v">¥${r.amount} · ${esc(r.at)}</span></div>`).join('')}
      ${d.joined ? `<div class="menu-row" style="cursor:default"><span class="mr-ic">${WERUN.icon('check', 16)}</span><span><span class="mr-t">${esc(userProfile().nickname)}（你）</span><br><span class="mr-s">本机加入</span></span><span class="mr-v">支持者</span></div>` : ''}
    </div>
    <h2>规则</h2>
    <div class="card"><p class="small muted" style="margin:0">竞品赞助规则：首页顶部展示赞助入口与赞助记录；赞助名单由服务器维护。本机版没有服务器，名单为内置示例 + 本机加入记录；邀请码用于分享给朋友，统计仅保存在本机。</p></div>
  `
  el.querySelectorAll('[data-back]').forEach((b) => { b.onclick = () => WERUN.go(b.dataset.back) })
  const join = el.querySelector('[data-s="join"]')
  if (join) join.onclick = () => {
    const s = WERUN.settings()
    if (s.sponsor.joined) { WERUN.toast('你已经在本机赞助名单里'); return }
    const code = 'WR-' + String(userProfile().nickname || 'RUN').slice(0, 4).toUpperCase() + '-' + String(Date.now()).slice(-4)
    WERUN.saveSettings({ sponsor: { joined: true, code, invited: 0 } })
    WERUN.views.sponsor()
    WERUN.toast('已加入本机赞助名单')
  }
  const share = el.querySelector('[data-s="share"]')
  if (share) share.onclick = () => {
    const s = sponsorData()
    const text = `我在用 WERUN 训练台：本地优先、数据不上传的跑步课表与记录工具。邀请码 ${s.code || 'WERUN'}`
    WERUN.share({ title: 'WERUN 训练台', text })
  }
}

/* ------------------------------------------------------------------ 隐私 */
WERUN.views.privacy = function renderPrivacy() {
  const el = $('view-privacy')
  const s = WERUN.settings()
  const keys = WERUN.store.keys().filter((k) => k !== 'community')
  const sizes = keys.map((k) => {
    try { return [k, (localStorage.getItem('werun.' + k) || '').length] } catch (e) { return [k, 0] }
  }).filter(([, n]) => n > 0)
  const total = sizes.reduce((a, [, n]) => a + n, 0)
  el.innerHTML = `
    ${WERUN.pageHead({ eyebrow: 'PRIVACY', title: '隐私与数据', back: 'profile', desc: '本应用没有服务器：训练、计划与社区数据都保存在这台设备的浏览器里。' })}
    <div class="state-hero">
      <div>
        <div class="sh-label">数据位置</div>
        <div class="sh-state">仅本机</div>
        <p class="sh-advice">WERUN 不上传训练记录、位置与账号信息；FIT 解析与图表都在浏览器内完成。唯一的外部请求是你主动触发的天气、地图定位与可选 AI 接口。</p>
      </div>
      <div class="state-metrics">
        <div class="sm-cell"><div class="sm-k">本地存储</div><div class="sm-v">${(total / 1024).toFixed(1)}</div><div class="sm-k">KB · ${sizes.length} 项</div></div>
        <div class="sm-cell"><div class="sm-k">隐私同意</div><div class="sm-v" style="font-size:15px">${s.consent.accepted ? '已同意' : '未同意'}</div><div class="sm-k">${s.consent.at ? isoLocal(new Date(s.consent.at)) : ''}</div></div>
        <div class="sm-cell"><div class="sm-k">社区公开</div><div class="sm-v" style="font-size:15px">${s.privacy.sharePublic ? '公开' : '不公开'}</div><div class="sm-k">精确配速与轨迹</div></div>
      </div>
    </div>
    <h2>本地存储清单</h2>
    <div class="menu-list">
      ${sizes.sort((a, b) => b[1] - a[1]).map(([k, n]) => `<div class="menu-row" style="cursor:default"><span class="mr-ic">${WERUN.icon('shield', 14)}</span><span class="mr-t">${esc(k)}</span><span class="mr-v">${(n / 1024).toFixed(1)} KB</span></div>`).join('') || '<div class="menu-row" style="cursor:default">暂无本地数据</div>'}
    </div>
    <h2>数据控制</h2>
    <div class="menu-list">
      <button class="menu-row" data-pv="export"><span class="mr-ic">${WERUN.icon('download', 16)}</span><span class="mr-t">导出全部本机数据</span></button>
      <button class="menu-row" data-pv="consent"><span class="mr-ic">${WERUN.icon('lock', 16)}</span><span class="mr-t">${s.consent.accepted ? '撤回隐私同意' : '同意隐私说明'}</span></button>
    </div>
    <h2>隐私说明</h2>
    <div class="card">
      <p class="small" style="margin:0 0 6px"><b>我们收集什么</b>：不收集。所有数据由你在本机产生。</p>
      <p class="small" style="margin:0 0 6px"><b>外部请求</b>：天气（Open-Meteo，仅坐标）、地址搜索（仅城市名）、可选 AI 接口（仅你填写的文字与训练摘要，不含经纬度）。</p>
      <p class="small" style="margin:0 0 6px"><b>通知</b>：仅在浏览器允许时发送本地训练提醒。</p>
      <p class="small" style="margin:0"><b>删除</b>：可在上方清空数据，或直接清除浏览器站点数据。</p>
    </div>
  `
  el.querySelectorAll('[data-back]').forEach((b) => { b.onclick = () => WERUN.go(b.dataset.back) })
  el.querySelectorAll('[data-pv]').forEach((b) => {
    b.onclick = () => {
      const k = b.dataset.pv
      if (k === 'export') {
        download(`werun-data-${WERUN.todayKey()}.json`, JSON.stringify(WERUN.store.dump(), null, 2), 'application/json')
        WERUN.toast('已导出')
      } else if (k === 'consent') {
        WERUN.saveSettings({ consent: { accepted: !s.consent.accepted, at: Date.now(), version: 1 } })
        WERUN.views.privacy()
      }
    }
  })
}

/* ------------------------------------------------------------------ 引导 */
WERUN.views.onboarding = function renderOnboarding() {
  const el = $('view-onboarding')
  const p = userProfile()
  const state = { step: 1, goal: p.goal, target: p.targetTime || '', weeklyKm: p.weeklyKm || 45, sessions: p.sessions || 4, days: p.days || [1, 3, 5, 6], risks: p.risks || {} }
  const goals = [['800', '800 米'], ['1500', '1500 米'], ['3000', '3000 米'], ['5K', '5 公里'], ['10K', '10 公里'], ['HM', '半马'], ['M', '全马']]
  const step1 = `<div class="wizard panel on" data-step="1">
      <h3 style="margin-top:0">你的主目标</h3>
      <p class="small muted">目标决定配速处方与周期结构；之后可在「我的」里修改。</p>
      <div class="scale-row" id="obGoals">${goals.map(([g, n]) => `<button data-g="${g}" class="${state.goal === g ? 'on' : ''}">${n}</button>`).join('')}</div>
      <div class="form-row" style="margin-top:14px">
        <div class="field"><label>目标成绩（可留空）</label><input id="obTarget" value="${esc(state.target)}" placeholder="例如 40:00" /></div>
      </div>
    </div>`
  const step2 = `<div class="wizard panel" data-step="2">
      <h3 style="margin-top:0">近期训练</h3>
      <p class="small muted">按真实情况填写，课表会据此决定起始跑量与强度。</p>
      <div class="form-grid-2">
        <div><label class="field-label">近 6 周平均周跑量 (km)</label><input id="obKm" type="number" min="5" max="300" value="${state.weeklyKm}" /></div>
        <div><label class="field-label">每周跑几次</label><input id="obSessions" type="number" min="1" max="7" value="${state.sessions}" /></div>
      </div>
      <label class="field-label">训练日</label>
      <div class="scale-row" id="obDays">${['一', '二', '三', '四', '五', '六', '日'].map((n, i) => `<button data-d="${i}" class="${state.days.includes(i) ? 'on' : ''}">周${n}</button>`).join('')}</div>
    </div>`
  const step3 = `<div class="wizard panel" data-step="3">
      <h3 style="margin-top:0">健康与风险</h3>
      <p class="small muted">以下情况会阻止自动安排强度课；如已确诊请遵医嘱。</p>
      <label class="menu-row" style="cursor:pointer"><input type="checkbox" id="obHeart" ${state.risks.heart ? 'checked' : ''} style="width:auto;margin-right:8px" /><span class="mr-t" style="font-weight:500">有心血管疾病或医生限制运动</span></label>
      <label class="menu-row" style="cursor:pointer"><input type="checkbox" id="obInjury" ${state.risks.injury ? 'checked' : ''} style="width:auto;margin-right:8px" /><span class="mr-t" style="font-weight:500">近期有伤痛或持续疼痛</span></label>
      <label class="menu-row" style="cursor:pointer"><input type="checkbox" id="obDoctor" ${state.risks.doctor ? 'checked' : ''} style="width:auto;margin-right:8px" /><span class="mr-t" style="font-weight:500">正在恢复期，需要低强度计划</span></label>
      <p class="muted-note" style="margin-top:12px">本应用不提供医疗建议；出现胸闷、晕厥、心悸等症状请立即就医。</p>
    </div>`
  el.innerHTML = `
    ${WERUN.pageHead({ eyebrow: 'ONBOARDING', title: '先认识一下你', back: 'profile', desc: '三步，约 1 分钟。完成后会把这些信息带入课表生成。' })}
    <div class="wizard">
      <div class="steps"><span class="step on" data-s="1">01 目标</span><span class="step" data-s="2">02 近期训练</span><span class="step" data-s="3">03 健康</span></div>
      ${step1}${step2}${step3}
      <div class="actions">
        <button class="btn ghost" data-ob="back">上一步</button>
        <button class="btn" data-ob="next">继续</button>
        <button class="btn" data-ob="finish" style="display:none">完成并生成计划</button>
        <button class="btn ghost" data-ob="skip">跳过</button>
      </div>
    </div>
    <p class="muted-note">引导信息只保存在本机；可随时在「我的 → 编辑资料」修改。</p>
  `
  const show = (n) => {
    state.step = Math.min(3, Math.max(1, n))
    el.querySelectorAll('.wizard .panel').forEach((p) => p.classList.toggle('on', Number(p.dataset.step) === state.step))
    el.querySelectorAll('.steps .step').forEach((s) => s.classList.toggle('on', Number(s.dataset.s) === state.step))
    el.querySelector('[data-ob="back"]').style.display = state.step > 1 ? '' : 'none'
    el.querySelector('[data-ob="next"]').style.display = state.step < 3 ? '' : 'none'
    el.querySelector('[data-ob="finish"]').style.display = state.step === 3 ? '' : 'none'
    if (state.step === 2) {
      const km = el.querySelector('#obKm')
      const se = el.querySelector('#obSessions')
      if (km) km.onchange = () => { state.weeklyKm = Number(km.value) || 45 }
      if (se) se.onchange = () => { state.sessions = Number(se.value) || 4 }
    }
  }
  // 训练日按钮在渲染时就绑定，避免第一次进入第 2 步前点击无效
  el.querySelectorAll('#obDays [data-d]').forEach((b) => {
    b.onclick = () => {
      const d = Number(b.dataset.d)
      if (state.days.includes(d)) state.days = state.days.filter((x) => x !== d)
      else state.days = state.days.concat(d).sort()
      b.classList.toggle('on', state.days.includes(d))
    }
  })
  el.querySelectorAll('#obGoals [data-g]').forEach((b) => {
    b.onclick = () => {
      state.goal = b.dataset.g
      el.querySelectorAll('#obGoals button').forEach((x) => x.classList.toggle('on', x === b))
    }
  })
  el.querySelector('[data-ob="next"]').onclick = () => {
    if (state.step === 1) state.target = el.querySelector('#obTarget').value.trim()
    show(state.step + 1)
  }
  el.querySelector('[data-ob="back"]').onclick = () => show(state.step - 1)
  el.querySelector('[data-ob="skip"]').onclick = () => { WERUN.saveSettings({ onboardingDone: true }); WERUN.go('today') }
  el.querySelector('[data-ob="finish"]').onclick = () => {
    if (state.step === 1) state.target = el.querySelector('#obTarget').value.trim()
    const risks = {
      heart: el.querySelector('#obHeart').checked,
      injury: el.querySelector('#obInjury').checked,
      doctor: el.querySelector('#obDoctor').checked,
    }
    saveUserProfile({
      goal: state.goal, targetTime: state.target, weeklyKm: Number(state.weeklyKm) || 45,
      sessions: Number(state.sessions) || 4, days: state.days, risks, joinedAt: Date.now(),
    })
    WERUN.saveSettings({ onboardingDone: true })
    WERUN.store.set('plan.draft', {
      goal: state.goal, weeklyKm: Number(state.weeklyKm) || 45, sessions: Number(state.sessions) || 4,
      days: state.days, targetTime: state.target, recovery: risks.doctor || risks.injury,
    })
    WERUN.invalidate('plan', 'today', 'profile')
    WERUN.toast('已保存，去生成课表')
    WERUN.go('plan')
  }
  show(1)
  el.querySelectorAll('[data-back]').forEach((b) => { b.onclick = () => WERUN.go(b.dataset.back) })
}

/* ------------------------------------------------------------------ 指南 */
const GUIDE_ARTICLES = [
  { cat: '第一次使用', q: '我怎么开始？', a: '① 在「计划」页选目标距离与比赛日期 → ② 选可跑日与每周次数 → ③ 生成课表并保存到课表库。之后每天打开「今日」，只执行今天这一节。' },
  { cat: '第一次使用', q: '没有比赛日期可以吗？', a: '可以。日期用于控制周期长度（4–26 周）；不填时会按 12 周安排，之后可随时在计划页调整。' },
  { cat: '第一次使用', q: '成绩怎么填？', a: '填最近 6 周内的实测成绩（5K/10K 最佳）。历史 PB 可以保留在资料里，但不建议直接当作今天的能力。' },
  { cat: '今日与执行', q: '今天不想练怎么办？', a: '打开「今日 → 调整今天」：可以强度课换轻松跑、跳过改为休息、或整体顺延一天；也支持撤销上一次调整。' },
  { cat: '今日与执行', q: '打卡要记什么？', a: 'RPE（1–10）、昨晚睡眠（1–5）、肌肉酸痛（1–5）、天气与备注。RPE≥8 或酸痛≥4 时，后续两节质量课会自动降级。' },
  { cat: '今日与执行', q: '休息日要补跑吗？', a: '不需要。休息日散步、拉伸即可；连续休息不建议超过 2 天，但缺训也不会堆到计划末尾。' },
  { cat: '记录与核销', q: '手表记录怎么进来？', a: '「记录 → 数据工具 → 导入运动文件」支持 FIT / FIT.GZ，在浏览器内解析，不上传。导入后会自动匹配当天课表。' },
  { cat: '记录与核销', q: '课表为什么没被标记完成？', a: '核销需要距离达到课表的 60% 以上且配速不显著慢于处方；课表匹配不上时可以在记录详情里手动确认关联。' },
  { cat: '记录与核销', q: 'GPS 跑步会记录什么？', a: '需要浏览器定位权限。记录距离、实时配速与轨迹草稿；暂停/继续会分段，退出前会保留未完成记录。' },
  { cat: '课表', q: '课表为什么每周跑量不一样？', a: '周期化训练：基础期递增，每 3–4 周一个减量周（-20%~30%），赛前减量。单周增幅超过 10% 会被安全审查标出。' },
  { cat: '课表', q: '质量课太多怎么办？', a: '计划页「计划分析 → 一键修正」会自动降低质量课比例并压平跑量跳变；也可以在教练里说「帮我减量」。' },
  { cat: '课表', q: '可以保存几份课表？', a: '本机不限份数。课表库存的是课程结构，不含日期与进度，复用时会从下周一开始重新排期。' },
  { cat: '教练', q: '教练能改课表吗？', a: '可以：说「今天改成轻松跑」「今天休息」「整体顺延一天」「帮我减量 10%」，教练会展示确认后执行，并支持撤销。' },
  { cat: '教练', q: '教练是 AI 吗？', a: '默认是本地规则引擎，结合你的课表、打卡与负荷数据回答，不联网。想接自己的 AI，在「我的 → 关于」下方的教练设置里填写兼容 OpenAI 的接口即可。' },
  { cat: '数据与隐私', q: '数据存在哪里？', a: '全部存在本机浏览器的 localStorage 与 IndexedDB。清除浏览器数据会丢失，建议在「我的 → 备份与恢复」定期导出 JSON。' },
  { cat: '数据与隐私', q: '会泄露我的位置吗？', a: '不会上传。天气请求只发送坐标给 Open-Meteo；地址搜索只发送城市名；AI 接口只发送文字与训练摘要，不含经纬度。' },
  { cat: '外观与提醒', q: '怎么换主题？', a: '「我的 → 外观与动效」：跟随系统 / 纯白 / 夜间 / 纸墨 / 高对比，另有字号与动效开关。' },
  { cat: '外观与提醒', q: '提醒为什么不响？', a: '需要浏览器通知权限，且页面保持打开；系统或浏览器可能限制后台通知。可在「我的 → 训练提醒」重新授权。' },
]

WERUN.views.guide = function renderGuide() {
  const el = $('view-guide')
  const cats = Array.from(new Set(GUIDE_ARTICLES.map((a) => a.cat)))
  const open = WERUN.store.get(GUIDE_KEY, { cat: '全部' }) || { cat: '全部' }
  const render = (cat, kw) => {
    const list = GUIDE_ARTICLES.filter((a) => (cat === '全部' || a.cat === cat) && (!kw || (a.q + a.a + a.cat).includes(kw)))
    return list.length ? list.map((a) => `<details class="card" style="margin-bottom:8px"><summary style="cursor:pointer;font-weight:600">${esc(a.q)} <span class="chip">${esc(a.cat)}</span></summary><p class="small" style="margin:8px 0 0">${esc(a.a)}</p></details>`).join('')
      : WERUN.empty({ icon: 'search', title: '没有匹配的条目', desc: '换个关键词，或把问题发给教练。' })
  }
  el.innerHTML = `
    ${WERUN.pageHead({
      eyebrow: 'MANUAL', title: '使用指南', back: 'library',
      desc: '第一次使用、记录与核销、课表、教练、数据隐私与常见问题。',
      actions: `<div class="hero-actions"><button class="btn ghost" data-nav="coach">问教练</button><button class="btn ghost" data-nav="onboarding">重新引导</button></div>`,
    })}
    <div class="chat-input" style="margin-bottom:12px">
      <input id="guideSearch" placeholder="搜索：导入、减量、提醒、GPS…" />
      <button class="btn ghost" data-g="clear">清空</button>
    </div>
    <div class="chip-row" id="guideCats">${['全部'].concat(cats).map((c) => `<button class="chip-btn ${open.cat === c ? 'on' : ''}" data-cat="${esc(c)}">${esc(c)}</button>`).join('')}</div>
    <div id="guideList">${render(open.cat, '')}</div>
    <h2>第一次使用的四步</h2>
    <div class="card">
      <ol class="small" style="padding-left:18px;margin:0">
        <li>在「我的」补全目标与近期成绩（或走一遍首次引导）。</li>
        <li>到「计划」生成周期课表，保存到课表库。</li>
        <li>每天打开「今日」执行今天这一节，完成后打卡。</li>
        <li>每周看一次「记录」与「分析」，按状态调整下一周。</li>
      </ol>
    </div>
  `
  el.querySelectorAll('[data-nav]').forEach((b) => { b.onclick = () => WERUN.go(b.dataset.nav) })
  el.querySelectorAll('[data-back]').forEach((b) => { b.onclick = () => WERUN.go(b.dataset.back) })
  const list = document.getElementById('guideList')
  const search = document.getElementById('guideSearch')
  const apply = () => {
    const kw = (search.value || '').trim()
    list.innerHTML = render(open.cat, kw)
  }
  search.oninput = apply
  el.querySelector('[data-g="clear"]').onclick = () => { search.value = ''; apply() }
  el.querySelectorAll('[data-cat]').forEach((b) => {
    b.onclick = () => {
      open.cat = b.dataset.cat
      WERUN.store.set(GUIDE_KEY, open)
      el.querySelectorAll('[data-cat]').forEach((x) => x.classList.toggle('on', x === b))
      apply()
    }
  })
}

/* ------------------------------------------------------------------ 训练库 */
WERUN.views.library = function renderLibrary() {
  const el = $('view-library')
  el.innerHTML = `
    ${WERUN.pageHead({ eyebrow: 'LIBRARY', title: '训练库', back: 'today', desc: '力量、拉伸、理论与使用指南；所有内容离线可用。' })}
    <div class="quick-grid">
      <button class="quick-card" data-nav="strength"><span class="qc-ic">${WERUN.icon('dumbbell', 22)}</span><span><div class="qc-t">力量训练</div><div class="qc-s">分阶段的抗阻与核心方案</div></span></button>
      <button class="quick-card" data-nav="stretch"><span class="qc-ic">${WERUN.icon('stretch', 22)}</span><span><div class="qc-t">拉伸与放松</div><div class="qc-s">动态热身、静态放松、筋膜释放</div></span></button>
      <button class="quick-card" data-nav="theory"><span class="qc-ic">${WERUN.icon('book', 22)}</span><span><div class="qc-t">训练理论</div><div class="qc-s">VDOT、周期、负荷、恢复 19 篇</div></span></button>
      <button class="quick-card" data-nav="guide"><span class="qc-ic">${WERUN.icon('info', 22)}</span><span><div class="qc-t">使用指南</div><div class="qc-s">第一次使用与常见问题</div></span></button>
    </div>
    <h2>本周力量建议</h2>
    <div class="card">
      <p class="small muted" style="margin:0 0 8px">质量课前一天不做下肢大重量；力量训练安排在轻松跑或恢复日，保留余力，不做到力竭。</p>
      <ul class="small" style="margin:0;padding-left:18px">
        <li>基础期：深蹲 / 硬拉 / 单腿硬拉 3×6–8，核心抗旋转 3×30 秒</li>
        <li>强化期：保加利亚分腿蹲 3×8，提踵 3×12，侧向弹力带 3×12</li>
        <li>赛前 2 周：只保留核心与髋部稳定，不做大重量</li>
      </ul>
    </div>
  `
  el.querySelectorAll('[data-nav]').forEach((b) => { b.onclick = () => WERUN.go(b.dataset.nav) })
  el.querySelectorAll('[data-back]').forEach((b) => { b.onclick = () => WERUN.go(b.dataset.back) })
}

/* ------------------------------------------------------------------ 旧视图加返回 */
for (const [id, fn, back] of [
  ['strength', renderStrength, 'library'],
  ['stretch', renderStretch, 'library'],
  ['theory', renderTheory, 'library'],
  ['login', renderLogin, 'profile'],
]) {
  WERUN.views[id] = function renderWithBack() {
    fn()
    const el = $('view-' + id)
    if (!el) return
    const b = document.createElement('button')
    b.className = 'page-back'
    b.dataset.back = back
    b.innerHTML = `${WERUN.icon('back', 16)}<span>返回</span>`
    b.onclick = () => WERUN.go(back)
    el.prepend(b)
  }
}
