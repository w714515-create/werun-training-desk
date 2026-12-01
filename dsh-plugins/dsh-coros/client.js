/**
 * Client half of the COROS bundle: a left-sidebar panel entry that manages the
 * COROS MCP connection through the Host's /coros API.
 */
window.__ModuleLoader__.load({
  id: '@local/dsh-coros',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useEffect, useRef, useState } = React

    const NS = 'coros.panel'
    const PANEL_ID = 'coros'

    const zh = {
      panel: 'COROS',
      title: '高驰 COROS',
      subtitle: '连接高驰账号后，智能体可以读取你的训练与健康数据。',
      stateConnected: '已连接',
      stateNone: '未连接',
      expiresAt: '授权有效期至',
      toolsHint: '连接后，智能体将获得 mcp__coros__* 系列工具，可查询训练记录、睡眠与健康数据、训练计划等。',
      connect: '连接高驰',
      logout: '断开连接',
      pendingTitle: '在浏览器中完成高驰登录',
      pendingHint: '打开下方链接，登录高驰账号并完成授权后，本页会自动完成连接。',
      openLogin: '打开登录页面',
      copy: '复制链接',
      copied: '已复制',
      cancel: '取消登录',
      loading: '加载中…',
      errorPrefix: '连接高驰失败：',
      retry: '重试',
      countdown: '链接剩余有效时间',
    }

    const en = {
      panel: 'COROS',
      title: 'COROS',
      subtitle: 'Connect a COROS account so the agent can read your training and health data.',
      stateConnected: 'Connected',
      stateNone: 'Not connected',
      expiresAt: 'Authorization valid until',
      toolsHint: 'Once connected, the agent gains the mcp__coros__* tools for workouts, sleep and health data, and training plans.',
      connect: 'Connect COROS',
      logout: 'Disconnect',
      pendingTitle: 'Finish signing in to COROS in your browser',
      pendingHint: 'Open the link below, sign in to your COROS account, and this page finishes the connection automatically.',
      openLogin: 'Open sign-in page',
      copy: 'Copy link',
      copied: 'Copied',
      cancel: 'Cancel sign-in',
      loading: 'Loading…',
      errorPrefix: 'COROS connection failed: ',
      retry: 'Retry',
      countdown: 'Link expires in',
    }

    function CorosIcon(props) {
      const size = typeof props.size === 'number' ? props.size : 20
      return h('svg', {
        viewBox: '0 0 36 36',
        width: size,
        height: size,
        'aria-hidden': true,
        style: { display: 'block' },
      },
        h('rect', {
          x: 9, y: 10, width: 18, height: 16, rx: 4,
          fill: 'none', stroke: '#247bbf', strokeWidth: 2.2,
        }),
        h('path', {
          d: 'M14 10v-2.4M22 10v-2.4',
          stroke: '#247bbf', strokeWidth: 2.2, strokeLinecap: 'round', fill: 'none',
        }),
        h('path', {
          d: 'M12.5 19h2.6l1.4-2.8 2.4 5 1.4-3.2h2.7',
          fill: 'none', stroke: '#247bbf', strokeWidth: 2,
          strokeLinecap: 'round', strokeLinejoin: 'round',
        }),
      )
    }

    const PANEL_CSS = `
.coros-page { padding: 36px 40px; max-width: 620px; margin: 0 auto; display: flex; flex-direction: column; gap: 16px; }
.coros-head { display: flex; align-items: center; gap: 12px; }
.coros-head svg { flex: none; }
.coros-title { font-size: 18px; font-weight: 600; color: var(--dsw-alias-label-primary); margin: 0; }
.coros-subtitle { color: var(--dsw-alias-label-secondary); font-size: 13px; line-height: 1.6; margin: 4px 0 0; }
.coros-card { background: var(--dsw-alias-bg-layer-1); border: 1px solid var(--dsw-alias-border-l1); border-radius: 12px; padding: 18px 20px; }
.coros-status { display: flex; align-items: center; gap: 8px; font-size: 14px; font-weight: 600; color: var(--dsw-alias-label-primary); }
.coros-dot { width: 8px; height: 8px; border-radius: 50%; flex: none; }
.coros-dot-ok { background: var(--dsw-alias-state-success-primary); }
.coros-dot-none { background: var(--dsw-alias-state-idle-primary); }
.coros-dot-warn { background: var(--dsw-alias-state-warn-primary); }
.coros-meta { color: var(--dsw-alias-label-secondary); font-size: 13px; margin: 8px 0 0; }
.coros-hint { color: var(--dsw-alias-label-secondary); font-size: 13px; line-height: 1.7; margin: 12px 0 0; }
.coros-actions { display: flex; gap: 8px; flex-wrap: wrap; margin-top: 14px; }
.coros-btn { appearance: none; border: 1px solid var(--dsw-alias-border-l2); background: var(--dsw-alias-bg-layer-2); color: var(--dsw-alias-label-primary); border-radius: 8px; padding: 8px 14px; font-size: 13px; line-height: 1.4; cursor: pointer; }
.coros-btn:hover { border-color: var(--dsw-alias-brand-primary); }
.coros-btn:disabled { opacity: 0.55; cursor: default; }
.coros-btn-primary { background: var(--dsw-alias-brand-primary); border-color: var(--dsw-alias-brand-primary); color: #fff; }
.coros-url { display: block; font-family: ui-monospace, SFMono-Regular, Consolas, monospace; font-size: 12px; color: var(--dsw-alias-label-secondary); background: var(--dsw-alias-bg-layer-2); border: 1px solid var(--dsw-alias-border-l1); border-radius: 8px; padding: 10px 12px; word-break: break-all; margin: 12px 0 0; }
.coros-error { color: var(--dsw-alias-state-error-primary); font-size: 13px; margin: 8px 0 0; }
`

    function CorosPanel({ t }) {
      const [status, setStatus] = useState({ ready: false, connected: false, expiresAt: null, pending: null, error: null })
      const [busy, setBusy] = useState(false)
      const [now, setNow] = useState(Date.now())
      const [copied, setCopied] = useState(false)
      const pendingRef = useRef(null)
      pendingRef.current = status.pending

      const refresh = React.useCallback(async () => {
        try {
          const response = await fetch('/coros/status')
          if (!response.ok) throw new Error(`HTTP ${response.status}`)
          const data = await response.json()
          setStatus({
            ready: true,
            connected: data.connected === true,
            expiresAt: typeof data.expiresAt === 'number' ? data.expiresAt : null,
            pending: data.pending ?? null,
            error: null,
          })
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error)
          setStatus(prev => ({ ...prev, ready: true, error: message }))
        }
      }, [])

      React.useEffect(() => { void refresh() }, [refresh])

      // One-second ticker for the link countdown while a login is pending.
      React.useEffect(() => {
        if (!status.pending) return undefined
        const id = setInterval(() => setNow(Date.now()), 1000)
        return () => clearInterval(id)
      }, [status.pending])

      // Poll the Host while a login is pending; stop once it settles.
      React.useEffect(() => {
        if (!status.pending) return undefined
        const id = setInterval(async () => {
          try {
            const response = await fetch('/coros/login/poll', { method: 'POST' })
            if (!response.ok) return
            const data = await response.json()
            if (data.state !== 'pending') {
              await refresh()
            }
          } catch {
            // keep polling; the next tick retries
          }
        }, 3000)
        return () => clearInterval(id)
      }, [status.pending, refresh])

      const post = async (path) => {
        const response = await fetch(path, { method: 'POST' })
        if (!response.ok) throw new Error(`HTTP ${response.status}`)
        return await response.json()
      }

      const start = async () => {
        setBusy(true)
        try {
          const data = await post('/coros/login/start')
          if (data.state === 'connected') {
            await refresh()
          } else if (data.state === 'pending' && typeof data.loginUrl === 'string') {
            setStatus({
              ready: true,
              connected: false,
              expiresAt: null,
              pending: { loginUrl: data.loginUrl, expiresAt: typeof data.expiresAt === 'number' ? data.expiresAt : null },
              error: null,
            })
          } else {
            throw new Error(data.error ?? 'unexpected state')
          }
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error)
          setStatus(prev => ({ ...prev, error: message }))
        } finally {
          setBusy(false)
        }
      }

      const logout = async () => {
        setBusy(true)
        try {
          await post('/coros/logout')
          await refresh()
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error)
          setStatus(prev => ({ ...prev, error: message }))
        } finally {
          setBusy(false)
        }
      }

      const cancel = async () => {
        try {
          await post('/coros/login/cancel')
          await refresh()
        } catch {
          await refresh()
        }
      }

      const openLogin = () => {
        const pending = pendingRef.current
        if (pending && typeof pending.loginUrl === 'string') {
          window.open(pending.loginUrl, '_blank', 'noopener')
        }
      }

      const copyUrl = async () => {
        const pending = pendingRef.current
        if (!pending || typeof pending.loginUrl !== 'string') return
        try {
          await navigator.clipboard.writeText(pending.loginUrl)
          setCopied(true)
          setTimeout(() => setCopied(false), 1500)
        } catch {
          // clipboard unavailable; the user can still select the text
        }
      }

      const formatTime = (epochMs) => {
        if (typeof epochMs !== 'number') return ''
        return new Date(epochMs).toLocaleString()
      }

      const renderBody = () => {
        if (!status.ready) {
          return h('div', { className: 'coros-card' },
            h('p', { className: 'coros-hint' }, t('loading')),
          )
        }
        if (status.error) {
          return h('div', { className: 'coros-card' },
            h('p', { className: 'coros-error' }, t('errorPrefix') + status.error),
            h('div', { className: 'coros-actions' },
              h('button', { type: 'button', className: 'coros-btn', onClick: () => void refresh() }, t('retry')),
            ),
            h('p', { className: 'coros-hint' }, t('toolsHint')),
          )
        }
        if (status.connected) {
          return h('div', { className: 'coros-card' },
            h('div', { className: 'coros-status' },
              h('span', { className: 'coros-dot coros-dot-ok' }),
              t('stateConnected'),
            ),
            status.expiresAt !== null
              ? h('p', { className: 'coros-meta' }, `${t('expiresAt')} ${formatTime(status.expiresAt)}`)
              : null,
            h('p', { className: 'coros-hint' }, t('toolsHint')),
            h('div', { className: 'coros-actions' },
              h('button', {
                type: 'button', className: 'coros-btn', disabled: busy,
                onClick: () => void logout(),
              }, t('logout')),
            ),
          )
        }
        if (status.pending) {
          const remainingMs = Math.max(0, (status.pending.expiresAt ?? 0) - now)
          const minutes = Math.floor(remainingMs / 60000)
          const seconds = Math.floor((remainingMs % 60000) / 1000)
          return h('div', { className: 'coros-card' },
            h('div', { className: 'coros-status' },
              h('span', { className: 'coros-dot coros-dot-warn' }),
              t('pendingTitle'),
            ),
            h('p', { className: 'coros-hint' }, t('pendingHint')),
            h('code', { className: 'coros-url' }, status.pending.loginUrl),
            status.pending.expiresAt !== null
              ? h('p', { className: 'coros-meta' },
                `${t('countdown')} ${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`)
              : null,
            h('div', { className: 'coros-actions' },
              h('button', { type: 'button', className: 'coros-btn coros-btn-primary', onClick: openLogin }, t('openLogin')),
              h('button', { type: 'button', className: 'coros-btn', onClick: () => void copyUrl() },
                copied ? t('copied') : t('copy')),
              h('button', { type: 'button', className: 'coros-btn', onClick: () => void cancel() }, t('cancel')),
            ),
          )
        }
        return h('div', { className: 'coros-card' },
          h('div', { className: 'coros-status' },
            h('span', { className: 'coros-dot coros-dot-none' }),
            t('stateNone'),
          ),
          h('p', { className: 'coros-hint' }, t('toolsHint')),
          h('div', { className: 'coros-actions' },
            h('button', {
              type: 'button', className: 'coros-btn coros-btn-primary', disabled: busy,
              onClick: () => void start(),
            }, t('connect')),
          ),
        )
      }

      return h('div', { className: 'coros-page' },
        h('style', null, PANEL_CSS),
        h('div', { className: 'coros-head' },
          h(CorosIcon, { size: 28 }),
          h('div', null,
            h('h1', { className: 'coros-title' }, t('title')),
            h('p', { className: 'coros-subtitle' }, t('subtitle')),
          ),
        ),
        renderBody(),
      )
    }

    return {
      inject: ['slots', 'locale'],
      apply(ctx) {
        ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'coros: locale dictionaries')
        const t = ctx.locale.bind(NS)
        ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
          name: 'sidebar.panellist',
          id: PANEL_ID,
          order: 20,
          locale: NS,
          label: () => t('panel'),
        }, CorosIcon))
        ctx.slots.inject('main', () => ctx.slots.register({
          name: 'main',
          key: PANEL_ID,
          locale: NS,
          inject: () => ({ t }),
        }, CorosPanel))
      },
    }
  },
})
