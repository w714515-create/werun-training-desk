/**
 * Host half of the COROS bundle.
 *
 * - Owns the COROS MCP OAuth login lifecycle: gateway discovery, dynamic client
 *   registration, CLI login session, token exchange and refresh (the same flow
 *   the official COROS headless login helper uses).
 * - Keeps tokens in the credential seam: a grant record plus the
 *   `COROS_ACCESS_TOKEN` key, which the bundled `dsh-mcp-client` row resolves
 *   through `${credential:COROS_ACCESS_TOKEN}` and reconnects with on updates.
 * - Serves a small same-origin HTTP API under `/coros` for the sidebar panel.
 */
import { createHash, randomBytes } from 'node:crypto'

const GLOBAL_GATEWAY = 'https://mcp.coros.com'
const MCP_URL = 'https://mcp.coros.com/mcp'
const REDIRECT_URI = 'http://127.0.0.1:43123/callback'
const SCOPE = 'openid offline_access mcp.tools'
const CLIENT_NAME = 'DSH COROS plugin'
const GRANT_KEY = 'dsh-coros/oauth'
const TOKEN_KEY = 'COROS_ACCESS_TOKEN'
const REFRESH_SKEW_MS = 5 * 60 * 1000
const REFRESH_INTERVAL_MS = 15 * 60 * 1000
const REQUEST_TIMEOUT_MS = 20000

export const inject = ['credentials', 'webServer', 'timer']

export function apply(ctx) {  /** In-memory CLI login session; only one at a time. */
  const pendingLogin = { value: null }

  function sanitizeError(error) {
    const message = error instanceof Error ? error.message : String(error)
    return message.slice(0, 300)
  }

  async function request(url, options = {}) {
    const timeoutMs = options.timeoutMs ?? REQUEST_TIMEOUT_MS
    const controller = new AbortController()
    const cancel = ctx.timeout(() => controller.abort(), timeoutMs)
    try {
      return await fetch(url, { ...options, signal: controller.signal })
    } finally {
      cancel()
    }
  }

  async function readJson(response) {
    try {
      return await response.json()
    } catch {
      return {}
    }
  }

  function pkceChallenge(verifier) {
    return createHash('sha256').update(verifier).digest('base64url')
  }

  /**
   * Resolve the gateway-selected issuer (e.g. https://mcpcn.coros.com) so the
   * login, token exchange, and refresh talk to the cluster serving this user.
   */
  async function discoverIssuer() {
    try {
      const response = await request(`${GLOBAL_GATEWAY}/.well-known/openid-configuration`)
      if (response.ok) {
        const payload = await readJson(response)
        if (typeof payload.issuer === 'string' && /^https:\/\//.test(payload.issuer)) {
          return payload.issuer.replace(/\/+$/, '')
        }
      }
    } catch {
      // fall through to the global gateway
    }
    return GLOBAL_GATEWAY
  }

  /** Dynamic OAuth client registration (no app registration needed). */
  async function registerClient(issuer) {
    const response = await request(`${issuer}/connect/register`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        client_name: CLIENT_NAME,
        redirect_uris: [REDIRECT_URI],
        grant_types: ['authorization_code', 'refresh_token'],
        response_types: ['code'],
        scope: SCOPE,
        token_endpoint_auth_method: 'none',
      }),
    })
    const payload = await readJson(response)
    if (!response.ok || typeof payload.client_id !== 'string' || payload.client_id === '') {
      throw new Error(`COROS client registration failed (HTTP ${response.status})`)
    }
    return payload.client_id
  }

  /** Begin the browser login: register a client and open a CLI login session. */
  async function startLogin() {
    const existing = await ctx.credentials.readRecord(GRANT_KEY)
    if (existing !== undefined && existing.kind === 'grant'
      && typeof existing.payload?.refreshToken === 'string') {
      return { state: 'connected' }
    }
    if (pendingLogin.value !== null) {
      return {
        state: 'pending',
        loginUrl: pendingLogin.value.loginUrl,
        expiresAt: pendingLogin.value.expiresAt,
      }
    }
    const issuer = await discoverIssuer()
    const clientId = await registerClient(issuer)
    const verifier = randomBytes(32).toString('base64url')
    const oauthState = randomBytes(24).toString('base64url')
    const response = await request(`${issuer}/api/v1/cli/login-sessions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ clientId }),
    })
    const payload = await readJson(response)
    for (const field of ['sessionId', 'pollToken', 'loginUrl', 'expiresAt']) {
      if (typeof payload[field] !== 'string' || payload[field] === '') {
        throw new Error(`COROS login session failed (HTTP ${response.status})`)
      }
    }
    const parsedExpiry = Number(payload.expiresAt) || Date.parse(payload.expiresAt)
    pendingLogin.value = {
      issuer,
      clientId,
      verifier,
      state: oauthState,
      sessionId: payload.sessionId,
      pollToken: payload.pollToken,
      loginUrl: payload.loginUrl,
      expiresAt: Number.isFinite(parsedExpiry) ? parsedExpiry : null,
    }
    return {
      state: 'pending',
      loginUrl: pendingLogin.value.loginUrl,
      expiresAt: pendingLogin.value.expiresAt,
    }
  }

  /** Complete the authorize + token exchange once the session is authorized. */
  async function finishLogin(pending, loginTicket) {
    const authorizeUrl = new URL(`${pending.issuer}/oauth2/authorize`)
    authorizeUrl.searchParams.set('response_type', 'code')
    authorizeUrl.searchParams.set('client_id', pending.clientId)
    authorizeUrl.searchParams.set('redirect_uri', REDIRECT_URI)
    authorizeUrl.searchParams.set('scope', SCOPE)
    authorizeUrl.searchParams.set('code_challenge', pkceChallenge(pending.verifier))
    authorizeUrl.searchParams.set('code_challenge_method', 'S256')
    authorizeUrl.searchParams.set('resource', MCP_URL)
    authorizeUrl.searchParams.set('state', pending.state)
    authorizeUrl.searchParams.set('login_ticket', loginTicket)

    const authorizeResponse = await request(authorizeUrl.toString(), { redirect: 'manual' })
    const location = authorizeResponse.headers.get('location')
    if (location === null || (authorizeResponse.status !== 302 && authorizeResponse.status !== 303)) {
      throw new Error('COROS authorization did not return a callback redirect')
    }
    let callback
    try {
      callback = new URL(location)
    } catch {
      throw new Error('COROS authorization callback is not a valid URL')
    }
    const code = callback.searchParams.get('code')
    const returnedState = callback.searchParams.get('state')
    if (code === null || code === '' || returnedState !== pending.state) {
      throw new Error('COROS authorization callback is missing code or state')
    }

    const tokenResponse = await request(`${pending.issuer}/oauth2/token`, {
      method: 'POST',
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        client_id: pending.clientId,
        code,
        redirect_uri: REDIRECT_URI,
        code_verifier: pending.verifier,
      }),
    })
    const tokenPayload = await readJson(tokenResponse)
    if (!tokenResponse.ok
      || typeof tokenPayload.access_token !== 'string'
      || typeof tokenPayload.refresh_token !== 'string') {
      throw new Error(`COROS token exchange failed (HTTP ${tokenResponse.status})`)
    }
    pendingLogin.value = null
    await storeTokens(pending.issuer, pending.clientId, tokenPayload)
  }

  /** Persist a token response: grant record first, then the live header key. */
  async function storeTokens(issuer, clientId, tokenPayload) {
    const expiresAt = Date.now() + Number(tokenPayload.expires_in ?? 3600) * 1000
    await ctx.credentials.modifyRecord(GRANT_KEY, async () => ({
      kind: 'grant',
      payload: {
        issuer,
        clientId,
        accessToken: tokenPayload.access_token,
        refreshToken: tokenPayload.refresh_token,
        expiresAt,
        savedAt: Date.now(),
      },
    }))
    await ctx.credentials.set(TOKEN_KEY, tokenPayload.access_token)
  }

  /** Poll the CLI login session; completes the flow when authorized. */
  async function pollLogin() {
    const pending = pendingLogin.value
    if (pending === null) return { state: 'none' }
    if (typeof pending.expiresAt === 'number' && Date.now() > pending.expiresAt) {
      pendingLogin.value = null
      return { state: 'expired' }
    }
    const response = await request(
      `${pending.issuer}/api/v1/cli/login-sessions/${pending.sessionId}/claim`,
      { method: 'POST', headers: { 'x-poll-token': pending.pollToken } },
    )
    const payload = await readJson(response)
    if (!response.ok) {
      throw new Error(`COROS login claim failed (HTTP ${response.status})`)
    }
    const status = String(payload.status ?? '').toLowerCase()
    if (status === 'pending') return { state: 'pending' }
    if (status === 'authorized') {
      if (typeof payload.loginTicket !== 'string' || payload.loginTicket === '') {
        throw new Error('COROS login authorized response is missing loginTicket')
      }
      await finishLogin(pending, payload.loginTicket)
      return { state: 'connected' }
    }
    pendingLogin.value = null
    if (status === 'expired') return { state: 'expired' }
    if (status === 'failed') return { state: 'failed', error: String(payload.errorCode ?? 'unknown_error') }
    if (status === 'claimed') return { state: 'failed', error: 'already_claimed' }
    return { state: 'failed', error: `unexpected_status:${status}` }
  }

  /**
   * Make sure the header key holds a usable token: refresh the grant when it
   * is close to expiry. Refresh runs inside modifyRecord so concurrent
   * rotations cannot lose one another's refresh token.
   */
  async function ensureFresh() {
    const record = await ctx.credentials.readRecord(GRANT_KEY)
    const payload = record?.kind === 'grant' ? record.payload : undefined
    if (record === undefined || payload === undefined
      || typeof payload.refreshToken !== 'string'
      || typeof payload.issuer !== 'string') {
      return 'none'
    }
    if (Date.now() < payload.expiresAt - REFRESH_SKEW_MS) {
      await ctx.credentials.set(TOKEN_KEY, String(payload.accessToken))
      return 'fresh'
    }
    await ctx.credentials.modifyRecord(GRANT_KEY, async (current) => {
      const currentPayload = current?.kind === 'grant' ? current.payload : undefined
      if (current === undefined || currentPayload === undefined) return undefined
      if (Date.now() < currentPayload.expiresAt - REFRESH_SKEW_MS) return undefined
      const tokenResponse = await request(`${currentPayload.issuer}/oauth2/token`, {
        method: 'POST',
        body: new URLSearchParams({
          grant_type: 'refresh_token',
          client_id: currentPayload.clientId,
          refresh_token: currentPayload.refreshToken,
        }),
      })
      const tokenPayload = await readJson(tokenResponse)
      if (!tokenResponse.ok || typeof tokenPayload.access_token !== 'string') {
        // Keep the stale record so the panel still reports the grant; the
        // user can reconnect through the UI.
        return undefined
      }
      const expiresAt = Date.now() + Number(tokenPayload.expires_in ?? 3600) * 1000
      return {
        kind: 'grant',
        payload: {
          issuer: currentPayload.issuer,
          clientId: currentPayload.clientId,
          accessToken: tokenPayload.access_token,
          refreshToken: typeof tokenPayload.refresh_token === 'string'
            ? tokenPayload.refresh_token
            : currentPayload.refreshToken,
          expiresAt,
          savedAt: Date.now(),
        },
      }
    })
    const after = await ctx.credentials.readRecord(GRANT_KEY)
    const afterPayload = after?.kind === 'grant' ? after.payload : undefined
    if (afterPayload !== undefined
      && typeof afterPayload.accessToken === 'string'
      && Date.now() < afterPayload.expiresAt - REFRESH_SKEW_MS) {
      await ctx.credentials.set(TOKEN_KEY, afterPayload.accessToken)
      return 'refreshed'
    }
    return 'stale'
  }

  /* ---------- MCP read-only proxy (sleep / HRV / training status) ---------- */

  const mcpState = { sessionId: null, id: 1 }

  async function mcpToken() {
    const record = await ctx.credentials.readRecord(GRANT_KEY)
    const payload = record?.kind === 'grant' ? record.payload : undefined
    return typeof payload?.accessToken === 'string' ? payload.accessToken : null
  }

  async function mcpPost(method, params) {
    const token = await mcpToken()
    if (token === null) throw new Error('COROS 未连接，请先登录')
    const isNotification = String(method).startsWith('notifications/')
    const id = isNotification ? undefined : mcpState.id++
    const body = JSON.stringify(isNotification
      ? { jsonrpc: '2.0', method, params }
      : { jsonrpc: '2.0', id, method, params })
    const headers = {
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
      authorization: `Bearer ${token}`,
    }
    if (mcpState.sessionId !== null) headers['mcp-session-id'] = mcpState.sessionId
    const response = await request(MCP_URL, { method: 'POST', headers, body })
    const sessionId = response.headers.get('mcp-session-id')
    if (sessionId !== null) mcpState.sessionId = sessionId
    const contentType = response.headers.get('content-type') ?? ''
    const text = await response.text()
    if (isNotification) return null
    let payload = null
    if (contentType.includes('text/event-stream')) {
      for (const line of text.split('\n')) {
        const trimmed = line.trim()
        if (!trimmed.startsWith('data:')) continue
        try {
          const parsed = JSON.parse(trimmed.slice(5).trim())
          if (parsed.id === id) { payload = parsed; break }
        } catch {
          // ignore malformed SSE chunks
        }
      }
      if (payload === null) {
        // servers may omit ids in SSE; take the last JSON-RPC message
        for (const line of text.split('\n').reverse()) {
          const trimmed = line.trim()
          if (!trimmed.startsWith('data:')) continue
          try {
            const parsed = JSON.parse(trimmed.slice(5).trim())
            if (parsed && (parsed.result !== undefined || parsed.error !== undefined)) { payload = parsed; break }
          } catch {
            // ignore
          }
        }
      }
    } else {
      try { payload = JSON.parse(text) } catch { payload = null }
    }
    if (payload === null) throw new Error(`MCP 无响应（HTTP ${response.status}）`)
    if (payload.error) throw new Error(payload.error.message ?? 'MCP 调用失败')
    return payload.result
  }

  async function mcpEnsureInit() {
    if (mcpState.sessionId !== null) return
    await mcpPost('initialize', {
      protocolVersion: '2025-03-26',
      capabilities: {},
      clientInfo: { name: 'dsh-coros', version: '1.0.0' },
    })
    await mcpPost('notifications/initialized', {}).catch(() => {})
  }

  async function mcpTools() {
    await mcpEnsureInit()
    return await mcpPost('tools/list', {})
  }

  async function mcpCall(name, args) {
    await mcpEnsureInit()
    return await mcpPost('tools/call', { name, arguments: args ?? {} })
  }

  async function status() {
    const record = await ctx.credentials.readRecord(GRANT_KEY)
    const payload = record?.kind === 'grant' ? record.payload : undefined
    const pending = pendingLogin.value
    return {
      connected: payload !== undefined && typeof payload.refreshToken === 'string',
      expiresAt: typeof payload?.expiresAt === 'number' ? payload.expiresAt : null,
      mcpUrl: MCP_URL,
      pending: pending === null
        ? null
        : { loginUrl: pending.loginUrl, expiresAt: pending.expiresAt },
    }
  }

  async function logout() {
    pendingLogin.value = null
    await ctx.credentials.deleteRecord(GRANT_KEY)
    await ctx.credentials.unset(TOKEN_KEY)
  }

  function cancelLogin() {
    pendingLogin.value = null
  }

  /**
   * Node-style handler for the /coros prefix. Resource routes only answer
   * GET/HEAD, so the panel's POST actions need the handler form.
   */
  function handleRequest(req, res) {
    let url
    try {
      url = new URL(req.url ?? '/', 'http://localhost')
    } catch {
      res.writeHead(400)
      res.end()
      return
    }
    const pathname = url.pathname
    const send = (data, statusCode = 200) => {
      const body = JSON.stringify(data)
      res.writeHead(statusCode, {
        'content-type': 'application/json',
        'content-length': Buffer.byteLength(body),
        'access-control-allow-origin': '*',
        'access-control-allow-headers': 'content-type',
        'access-control-allow-methods': 'GET,POST,OPTIONS',
      })
      res.end(body)
    }
    if (req.method === 'OPTIONS') {
      res.writeHead(204, {
        'access-control-allow-origin': '*',
        'access-control-allow-headers': 'content-type',
        'access-control-allow-methods': 'GET,POST,OPTIONS',
      })
      res.end()
      return
    }
    void (async () => {
      try {
        if (req.method === 'GET' && pathname === '/coros/status') {
          return send(await status())
        }
        if (req.method === 'POST' && pathname === '/coros/login/start') {
          return send(await startLogin())
        }
        if (req.method === 'POST' && pathname === '/coros/login/poll') {
          return send(await pollLogin())
        }
        if (req.method === 'POST' && pathname === '/coros/login/cancel') {
          cancelLogin()
          return send({ ok: true })
        }
        if (req.method === 'POST' && pathname === '/coros/logout') {
          await logout()
          return send({ ok: true })
        }
        if (req.method === 'GET' && pathname === '/coros/mcp/tools') {
          return send(await mcpTools())
        }
        if (req.method === 'POST' && pathname === '/coros/mcp/call') {
          const chunks = []
          for await (const chunk of req) chunks.push(chunk)
          const payload = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')
          if (typeof payload.name !== 'string' || payload.name === '') {
            return send({ ok: false, error: '缺少 tool name' }, 400)
          }
          return send(await mcpCall(payload.name, payload.arguments || {}))
        }
        res.writeHead(404)
        res.end('Not found')
        return undefined
      } catch (error) {
        console.error('[coros] request failed:', sanitizeError(error))
        return send({ ok: false, error: sanitizeError(error) }, 500)
      }
    })()
    return undefined
  }

  const disposeRoute = ctx.webServer.register({
    kind: 'prefix',
    path: '/coros',
    handler: handleRequest,
  })

  ctx.effect(() => disposeRoute, 'coros: web route')

  ctx.effect(() => {
    const run = () => {
      ensureFresh().catch((error) => {
        console.error('[coros] token refresh failed:', sanitizeError(error))
      })
    }
    void run()
    return ctx.interval(run, REFRESH_INTERVAL_MS)
  }, 'coros: token refresh')
}
