#!/usr/bin/env node
// DataScope check-dist：校验前端单文件产物（规格见需求文档 10.1.4）
// 用法：node web/scripts/check-dist.mjs [--strict]
//   --strict：所有告警升级为失败（CI 与 release 使用）
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)
const WEB_DIR = path.resolve(__dirname, '..')
const ROOT = path.resolve(WEB_DIR, '..')
const STRICT = process.argv.includes('--strict')
const DIST = path.join(WEB_DIR, 'dist', 'index.html')

const errors = []
const warnings = []

function err(msg) { errors.push(msg) }
function warn(msg) { warnings.push(msg) }

if (!fs.existsSync(DIST) || !fs.statSync(DIST).isFile()) {
  err(`前端产物不存在：${path.relative(ROOT, DIST)}，请先执行 make web`)
} else {
  const stat = fs.statSync(DIST)
  if (stat.size === 0) err(`前端产物为空：${path.relative(ROOT, DIST)}`)
  const html = fs.readFileSync(DIST, 'utf8')

  // 1. 颜色函数（Chrome 84 不支持 oklch()）
  if (/oklch\s*\(/i.test(html)) {
    err('产物包含 oklch() 颜色函数（Chrome 84 不支持），请检查样式源码')
  }

  // 2. 外链资源（允许 SVG 命名空间 xmlns）
  const extRes = [
    [/<(script|link|img|source|video|audio|iframe)\b[^>]*\b(?:src|href)\s*=\s*["']\s*https?:\/\//i, 'HTML 标签外链资源'],
    [/url\(\s*['"]?\s*https?:\/\//i, 'CSS url() 外链资源'],
    [/@import\s+(?:url\()?\s*['"]?\s*https?:\/\//i, 'CSS @import 外链'],
  ]
  for (const [re, label] of extRes) {
    const m = re.exec(html)
    if (m) err(`产物包含${label}：${m[0].slice(0, 120)}`)
  }

  // 单文件要求：不应存在外部脚本/样式引用（相对或绝对）
  if (/<script\b[^>]*\bsrc\s*=/i.test(html)) err('产物包含 <script src=...>，单文件产物应内联全部脚本')
  if (/<link\b[^>]*\brel\s*=\s*["']?stylesheet/i.test(html)) err('产物包含外部样式表 <link rel="stylesheet">，单文件产物应内联全部样式')
  const inlineScripts = html.match(/<script\b(?![^>]*\bsrc\s*=)[^>]*>[\s\S]*?<\/script>/gi) || []
  if (inlineScripts.length === 0) err('产物未找到内联脚本，单文件产物异常')

  // 3. Chrome 84 兼容性额外告警（--strict 下失败）
  const compatChecks = [
    [/:(is|where|has)\(/, 'CSS 选择器 :is()/:where()/:has()（Chrome 84 不支持）'],
    [/color-mix\(/, 'CSS color-mix()（Chrome 84 不支持）'],
    [/\?\?=|\|\|=|&&=/, 'JS 逻辑赋值运算符（Chrome 84 不支持）'],
    [/\.replaceAll\(/, 'String.prototype.replaceAll（Chrome 85+）'],
    [/\.at\(/, 'Array.prototype.at（Chrome 92+）'],
    [/Object\.hasOwn\(/, 'Object.hasOwn（Chrome 93+）'],
    [/structuredClone\(/, 'structuredClone（Chrome 98+）'],
  ]
  for (const [re, label] of compatChecks) {
    if (re.test(html)) warn(`产物可能包含 ${label}`)
  }

  // 4. 产物过期检查
  const srcCandidates = [
    path.join(WEB_DIR, 'src'),
    path.join(WEB_DIR, 'index.html'),
    path.join(WEB_DIR, 'vite.config.ts'),
    path.join(WEB_DIR, 'package.json'),
    path.join(WEB_DIR, 'tailwind.config.js'),
    path.join(WEB_DIR, 'postcss.config.js'),
    path.join(WEB_DIR, 'tsconfig.json'),
  ]
  let newest = null
  function scan(p) {
    if (!fs.existsSync(p)) return
    const st = fs.statSync(p)
    if (st.isDirectory()) {
      for (const name of fs.readdirSync(p)) {
        if (name === 'node_modules' || name === '.git') continue
        scan(path.join(p, name))
      }
    } else if (st.isFile()) {
      if (st.mtimeMs > stat.mtimeMs && (!newest || st.mtimeMs > newest.mtimeMs)) {
        newest = { file: p, mtime: st.mtimeMs }
      }
    }
  }
  srcCandidates.forEach(scan)
  if (newest) {
    warn(`前端产物已过期：${path.relative(ROOT, newest.file)} 比 ${path.relative(ROOT, DIST)} 更新，请执行 make web && make build（只执行 make build 可能把旧 bundle 编进二进制）`)
  }
}

const strictFail = STRICT && warnings.length > 0
for (const w of warnings) console.warn(`[check-dist] ⚠ ${w}${STRICT ? '（strict：视为失败）' : ''}`)
for (const e of errors) console.error(`[check-dist] ✖ ${e}`)
if (fs.existsSync(DIST)) {
  const kb = (fs.statSync(DIST).size / 1024).toFixed(1)
  console.log(`[check-dist] ${path.relative(ROOT, DIST)} (${kb} KB)${errors.length === 0 && !strictFail ? ' 校验通过' : ''}`)
}
if (errors.length > 0 || strictFail) {
  if (errors.length > 0) console.error(`[check-dist] 校验失败：${errors.length} 个错误${warnings.length ? `，${warnings.length} 个告警` : ''}`)
  process.exit(1)
}
if (warnings.length > 0) console.log(`[check-dist] 校验通过（${warnings.length} 个告警）`)
process.exit(0)
