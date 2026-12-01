/**
 * WERUN 训练台 · Host 侧
 *
 * 通过 DSH 网页服务器托管 /werun/* 静态资源（index.html / app.js / plan.js /
 * styles.css / data/*.js），与高驰插件的 /coros/* 同源，登录与一键直推原生可用。
 */
import { readFileSync, statSync } from 'node:fs'
import { join, normalize, dirname, extname, relative, isAbsolute } from 'node:path'
import { fileURLToPath } from 'node:url'

const APP_DIR = join(dirname(fileURLToPath(import.meta.url)), 'app')

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.fit': 'application/octet-stream',
  '.md': 'text/markdown; charset=utf-8',
}

export const inject = ['webServer']

export function apply(ctx) {
  function handle(req, res) {
    let pathname
    try {
      pathname = decodeURIComponent(new URL(req.url ?? '/', 'http://localhost').pathname)
    } catch {
      res.writeHead(400)
      res.end('Bad request')
      return
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405, { 'content-type': 'text/plain; charset=utf-8' })
      res.end('Method not allowed')
      return
    }
    // 去掉 /werun 前缀，根路径默认到 index.html
    let rel = pathname
    if (rel === '/werun' || rel === '/werun/') rel = '/index.html'
    else if (rel.startsWith('/werun/')) rel = rel.slice('/werun'.length)
    else {
      res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' })
      res.end('Not found')
      return
    }
    const file = normalize(join(APP_DIR, rel))
    const inside = relative(APP_DIR, file)
    if (inside.startsWith('..') || isAbsolute(inside)) {
      res.writeHead(403, { 'content-type': 'text/plain; charset=utf-8' })
      res.end('Forbidden')
      return
    }
    try {
      const st = statSync(file)
      if (!st.isFile()) {
        res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' })
        res.end('Not found')
        return
      }
      const body = readFileSync(file)
      res.writeHead(200, {
        'content-type': MIME[extname(file).toLowerCase()] || 'application/octet-stream',
        'content-length': body.length,
        'cache-control': 'no-store',
      })
      if (req.method === 'HEAD') {
        res.end()
        return
      }
      res.end(body)
    } catch {
      res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' })
      res.end('Not found')
    }
  }

  const dispose = ctx.webServer.register({ kind: 'prefix', path: '/werun', handler: handle })
  ctx.effect(() => dispose, 'werun: static route')
}
