'use strict'
/* 单文件打包：把 index.html 引用的 CSS / JS 全部内联，生成可离线双击运行的 HTML。
 * 用法：node build_single.js <输出文件>  [--web <网页版目录>]
 */
const fs = require('node:fs')
const path = require('node:path')

const root = __dirname
const out = process.argv[2] || path.join(root, '..', '导出', 'WERUN-单文件版.html')
const webIdx = process.argv.indexOf('--web')
const webDir = webIdx > 0 ? process.argv[webIdx + 1] : null

let html = fs.readFileSync(path.join(root, 'index.html'), 'utf8')

const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8')
const escapeScript = (code) => code.replace(/<\/script/gi, '<\\/script')

let cssInlined = 0
html = html.replace(/<link rel="stylesheet" href="([^"]+)">/g, (m, href) => {
  cssInlined++
  return `<style>\n/* ${href} */\n${read(href)}\n</style>`
})

let jsInlined = 0
const assets = []
html = html.replace(/<script src="([^"]+)"><\/script>/g, (m, src) => {
  jsInlined++
  assets.push(src)
  return `<script>\n/* ${src} */\n${escapeScript(read(src))}\n</script>`
})

html = html.replace('<body>', '<body>\n<script>window.__STANDALONE__ = true</script>')

fs.mkdirSync(path.dirname(out), { recursive: true })
fs.writeFileSync(out, html, 'utf8')
console.log(`single file: ${out}  (${(html.length / 1024).toFixed(0)} KB, css ${cssInlined}, js ${jsInlined})`)

if (webDir) {
  fs.mkdirSync(path.join(webDir, 'data'), { recursive: true })
  const local = ['index.html', 'styles.css', 'styles-app.css', 'app.js', 'plan.js', 'core.js', 'runner.js', 'today.js', 'records.js', 'analysis.js', 'plan-ext.js', 'coach-ext.js', 'profile.js', 'selftest.html']
  for (const f of local) {
    if (fs.existsSync(path.join(root, f))) fs.copyFileSync(path.join(root, f), path.join(webDir, f))
  }
  for (const f of ['profile.js', 'index.js', 'activities.js']) {
    fs.copyFileSync(path.join(root, 'data', f), path.join(webDir, 'data', f))
  }
  console.log(`web copy: ${webDir} (${local.length + 3} files)`)
}
