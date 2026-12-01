'use strict'
// 本地静态服务器（仓库根目录即应用根目录）。
// 用法: node serve.js [port] [root]
const http = require('node:http')
const fs = require('node:fs')
const path = require('node:path')

const port = Number(process.argv[2] || 8787)
const root = path.resolve(process.argv[3] || __dirname)
const host = process.argv[4] || '127.0.0.1'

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
  '.ico': 'image/x-icon',
  '.fit': 'application/octet-stream',
  '.md': 'text/markdown; charset=utf-8',
}

const server = http.createServer((req, res) => {
  try {
    const parsed = new URL(req.url, 'http://localhost')
    let pathname = decodeURIComponent(parsed.pathname || '/')
    if (pathname === '/') pathname = '/index.html'
    const file = path.normalize(path.join(root, pathname))
    if (!file.startsWith(root)) {
      res.writeHead(403)
      res.end('Forbidden')
      return
    }
    fs.stat(file, (err, st) => {
      if (err || !st.isFile()) {
        res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' })
        res.end('Not found: ' + pathname)
        return
      }
      res.writeHead(200, {
        'content-type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream',
        'cache-control': 'no-store',
        'content-length': st.size,
      })
      fs.createReadStream(file).pipe(res)
    })
  } catch (e) {
    res.writeHead(500)
    res.end('Server error')
  }
})

server.listen(port, host, () => {
  console.log(`WERUN 训练台本地服务: http://${host}:${port}`)
  console.log('root:', root)
})
server.on('error', (e) => {
  console.error('listen failed:', e.message)
  process.exit(1)
})
