// 冒烟测试：加载 dsh-coros 插件，mock DSH 上下文，验证 apply() 注册路由且基础端点正常。
import { apply } from './index.js'

let passed = 0
let failed = 0
function ok(name, cond, detail = '') {
  if (cond) { passed++; console.log('OK  ' + name) }
  else { failed++; console.log('FAIL ' + name + (detail ? '  -> ' + detail : '')) }
}

const state = { handler: null }
const ctx = {
  credentials: {
    async readRecord() { return undefined },
    async modifyRecord() { return undefined },
    async set() {}, async unset() {}, async deleteRecord() {},
  },
  webServer: { register(opts) { state.handler = opts.handler; return () => {} } },
  timeout() { return () => {} },
  interval() { return () => {} },
  effect(fn) { try { fn() } catch { /* ignore */ } return () => {} },
}

try {
  apply(ctx)
  ok('apply() 不抛异常', true)
} catch (e) {
  ok('apply() 不抛异常', false, String(e))
}
ok('注册了 /coros 路由 handler', typeof state.handler === 'function')

function call(method, url, body) {
  return new Promise((resolve) => {
    let status = 0
    let ended = ''
    const req = { method, url }
    if (body !== undefined) req[Symbol.asyncIterator] = async function* () { yield Buffer.from(body) }
    const res = { writeHead(s) { status = s }, end(b) { ended = b === undefined ? '' : String(b) } }
    state.handler(req, res)
    setImmediate(() => setImmediate(() => resolve({ status, ended })))
  })
}

const st = await call('GET', '/coros/status')
ok('coros/status 200', st.status === 200, String(st.status))
let p = null; try { p = JSON.parse(st.ended) } catch { /* ignore */ }
ok('coros/status connected=false', p && p.connected === false, st.ended)

// 未 OAuth 连接时 mcp/call 应返回 JSON 错误（500），而非崩溃
const mc = await call('POST', '/coros/mcp/call', JSON.stringify({ name: 'queryUserInfo', arguments: {} }))
ok('mcp/call 未连接时返回 JSON', mc.ended.trim().startsWith('{'), mc.ended)

const nf = await call('GET', '/coros/does-not-exist')
ok('未知路由 404', nf.status === 404, String(nf.status))

console.log(`\n${passed} passed, ${failed} failed`)
if (failed > 0) process.exit(1)
