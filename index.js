/**
 * Defilade — Host half.
 *
 * Owns:
 *   1. the per-Session activation table (a small JSON file, never the profile manifest);
 *   2. a read-only view of the Defilade knowledge base, plus a health audit that can repair metadata;
 *   3. the workflow slot directory: list, import, create, retire;
 *   4. an experience digest built from the activating Session's own history;
 *   5. one agent tool and one prompt section that exist only for switched-on Sessions.
 *
 * The Client half talks to this file over the package-private HTTP prefix `/defilade/api`.
 */

import {
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { homedir } from 'node:os'

export const name = 'defilade'
export const inject = ['webServer', 'connection']

const API_PREFIX = '/defilade/api'
const DATA_DIR = join(homedir(), '.dsh', 'defilade-plugin')
const DEFAULT_STATE_FILE = join(DATA_DIR, 'state.json')
const DEFAULT_CONFIG_FILE = join(DATA_DIR, 'config.json')
const MAX_BOOK_CHARS = 24000
const MAX_SEARCH_HITS = 30
const MAX_DIGEST_HITS = 120
const MAX_DIGEST_MESSAGES = 600
const MAX_DIGEST_CHARS = 60000

const DEFILADE_KEYWORDS =
  /(defilade|demofront|mapgen|mapdoor|\.gd\b|\.pck|godot|gdscript|mod\.cfg|gdextension|class_name|反编译|注入|汉化|联机|蓝图|加密|字节码|assist|mod\s|mod$|mod作者|社区包)/i

/* ------------------------------------------------------------------ state */

function stateFile() {
  const custom = process.env.DEFILADE_STATE
  return custom && custom.trim() ? custom.trim() : DEFAULT_STATE_FILE
}

function configFile() {
  const custom = process.env.DEFILADE_CONFIG
  return custom && custom.trim() ? custom.trim() : DEFAULT_CONFIG_FILE
}

/** User-level settings kept outside any profile manifest; every field is optional. */
function readConfig() {
  try {
    const parsed = JSON.parse(readFileSync(configFile(), 'utf8').replace(/^\uFEFF/, ''))
    return parsed && typeof parsed === 'object' ? parsed : {}
  } catch {
    return {}
  }
}

let cache = null
let cacheStamp = -1

function fileStamp(file) {
  try {
    return statSync(file).mtimeMs
  } catch {
    return -1
  }
}

function currentState() {
  const file = stateFile()
  const stamp = fileStamp(file)
  if (cache && cacheStamp === stamp) return cache
  let parsed = null
  try {
    parsed = JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, ''))
  } catch {
    parsed = null
  }
  if (!parsed || typeof parsed !== 'object' || !parsed.sessions || typeof parsed.sessions !== 'object') {
    parsed = { version: 1, sessions: {} }
  }
  if (!parsed.sessions) parsed.sessions = {}
  cache = parsed
  cacheStamp = stamp
  return cache
}

function saveState() {
  const file = stateFile()
  mkdirSync(dirname(file), { recursive: true })
  // Plain UTF-8, no BOM: the same rule the profile manifests follow.
  writeFileSync(file, JSON.stringify(currentState(), null, 2) + '\n', 'utf8')
  cacheStamp = fileStamp(file)
}

function isEnabled(sessionId) {
  if (typeof sessionId !== 'string' || !sessionId) return false
  const entry = currentState().sessions[sessionId]
  return Boolean(entry && entry.on === true)
}

function setEnabled(sessionId, on) {
  if (typeof sessionId !== 'string' || !sessionId) return false
  if (on) currentState().sessions[sessionId] = { on: true, since: new Date().toISOString() }
  else delete currentState().sessions[sessionId]
  saveState()
  return true
}

function activeSessions() {
  return Object.entries(currentState().sessions)
    .filter(([, value]) => value && value.on === true)
    .map(([id, value]) => ({ id, since: typeof value.since === 'string' ? value.since : null }))
    .sort((a, b) => String(b.since || '').localeCompare(String(a.since || '')))
}

/* ------------------------------------------------------------ directories */

function sharedDirectory(ctx) {
  try {
    const workingDirectory = ctx.get('workingDirectory')
    const directory = workingDirectory && workingDirectory.defaultDirectory
    if (typeof directory === 'string' && directory) return directory
  } catch {
    /* service absent in this profile — fall through */
  }
  return process.cwd()
}

/** Every directory that could hold the books, most specific first. */
function knowledgeBaseCandidates(ctx) {
  const candidates = []
  const fromEnv = process.env.DEFILADE_KB
  if (fromEnv && fromEnv.trim()) candidates.push(fromEnv.trim())
  const configured = readConfig().knowledgeBase
  if (typeof configured === 'string' && configured.trim()) candidates.push(configured.trim())
  for (const base of [process.cwd(), sharedDirectory(ctx), homedir()]) {
    if (!base) continue
    candidates.push(join(base, 'defilade-kb'))
    candidates.push(join(base, 'defilade-mod-kb'))
  }
  return candidates
}

function knowledgeBaseDirectory(ctx) {
  const candidates = knowledgeBaseCandidates(ctx)
  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate
  }
  return candidates[0]
}

/** Draft inbox: the plan's `<workspace>/defilade-inbox`, next to the knowledge base. */
function inboxDirectory(ctx) {
  const configured = readConfig().inbox
  if (typeof configured === 'string' && configured.trim()) return configured.trim()
  const fromEnv = process.env.DEFILADE_INBOX
  if (fromEnv && fromEnv.trim()) return fromEnv.trim()
  const kb = knowledgeBaseDirectory(ctx)
  const parent = dirname(kb)
  if (parent && parent !== kb) return join(parent, 'defilade-inbox')
  return join(process.cwd(), 'defilade-inbox')
}

function digestDirectory(ctx) {
  return join(inboxDirectory(ctx), 'digests')
}

function workflowRoot(ctx) {
  const fromEnv = process.env.DEFILADE_WORKFLOWS
  if (fromEnv && fromEnv.trim()) return fromEnv.trim()
  const configured = readConfig().workflows
  if (typeof configured === 'string' && configured.trim()) return configured.trim()
  for (const base of [process.cwd(), sharedDirectory(ctx)]) {
    if (!base) continue
    const candidate = join(base, 'defilade-workflows')
    if (existsSync(candidate)) return candidate
  }
  return join(process.cwd(), 'defilade-workflows')
}

function today() {
  const now = new Date()
  const pad = value => String(value).padStart(2, '0')
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`
}

function stampNow() {
  return new Date().toISOString().replace(/[:.]/g, '-')
}

/* ---------------------------------------------------------------- books */

const VERSION_RE = /版本\s*([0-9]+(?:\.[0-9]+){1,2})/
const UPDATED_RE = /更新\s*([0-9]{4}-[0-9]{2}-[0-9]{2})/

function scanBooks(directory) {
  if (!existsSync(directory)) return []
  let names = []
  try {
    names = readdirSync(directory)
  } catch {
    return []
  }
  const books = []
  for (const fileName of names) {
    if (!/\.md$/i.test(fileName)) continue
    const file = join(directory, fileName)
    let stat = null
    try {
      stat = statSync(file)
    } catch {
      continue
    }
    if (!stat.isFile()) continue
    let text = ''
    try {
      text = readFileSync(file, 'utf8')
    } catch {
      continue
    }
    const head = text.slice(0, 6000)
    const titleLine = head.split(/\r?\n/).find(line => line.startsWith('# ')) || ''
    const numberMatch = /^(\d{1,2})/.exec(fileName)
    books.push({
      file: fileName,
      number: numberMatch ? Number(numberMatch[1]) : null,
      index: /^readme\.md$/i.test(fileName),
      title: titleLine.replace(/^#\s*/, '').trim() || fileName.replace(/\.md$/i, ''),
      version: (VERSION_RE.exec(head) || [])[1] || null,
      updated: (UPDATED_RE.exec(head) || [])[1] || null,
      lines: text.split(/\r?\n/).length,
      bytes: stat.size,
    })
  }
  books.sort((a, b) => {
    if (a.index !== b.index) return a.index ? -1 : 1
    const left = a.number === null ? 999 : a.number
    const right = b.number === null ? 999 : b.number
    if (left !== right) return left - right
    return a.file.localeCompare(b.file)
  })
  return books
}

function findBook(directory, query) {
  if (typeof query !== 'string' || !query.trim()) return null
  const wanted = query.trim().toLowerCase()
  const books = scanBooks(directory)
  const exact = books.find(book => book.file.toLowerCase() === wanted)
  if (exact) return exact
  const byNumber = books.find(book => String(book.number) === wanted)
  if (byNumber) return byNumber
  return (
    books.find(book => book.file.toLowerCase().startsWith(wanted)) ||
    books.find(book => book.title.toLowerCase().includes(wanted)) ||
    null
  )
}

function readBook(directory, book) {
  const text = readFileSync(join(directory, book.file), 'utf8')
  if (text.length <= MAX_BOOK_CHARS) return { text, truncated: false }
  return { text: text.slice(0, MAX_BOOK_CHARS), truncated: true }
}

function searchBooks(directory, keyword) {
  const needle = String(keyword || '').toLowerCase()
  if (!needle) return []
  const hits = []
  for (const book of scanBooks(directory)) {
    if (book.index) continue
    let text = ''
    try {
      text = readFileSync(join(directory, book.file), 'utf8')
    } catch {
      continue
    }
    const lines = text.split(/\r?\n/)
    for (let index = 0; index < lines.length; index += 1) {
      const line = lines[index]
      if (!line || !line.toLowerCase().includes(needle)) continue
      hits.push({ file: book.file, version: book.version, line: index + 1, snippet: line.trim().slice(0, 220) })
      if (hits.length >= MAX_SEARCH_HITS) return hits
    }
  }
  return hits
}

function describeBooks(books) {
  return books
    .filter(book => !book.index)
    .map(book => {
      const version = book.version ? `v${book.version}` : '缺版本行'
      const updated = book.updated ? ` · 更新 ${book.updated}` : ''
      const number = book.number === null ? '--' : String(book.number).padStart(2, '0')
      return `${number} ${book.title} — ${version}${updated} · ${book.lines} 行`
    })
    .join('\n')
}

/* ---------------------------------------------------------------- audit */

const REFERENCE_RE = /(?<![\d-])\d{2}-[^\s`|，、（）()"']+\.md/g
const SUPERSEDED_NAME_RE = /被基线取代|已被取代|已取代|作废|停用|废弃|旧版/
const SUPERSEDED_BODY_RE = /(本册|本文|本文件|此册|这一册)[^\n]{0,14}(作废|停用|已被取代|被取代|不再维护)|(已被|被)[^\n]{0,12}(取代|替代)/
const STALE_DAYS = 14

const INDEX_START = '<!-- defilade:index:start -->'
const INDEX_END = '<!-- defilade:index:end -->'

function compareVersions(left, right) {
  const a = String(left || '0').split('.').map(Number)
  const b = String(right || '0').split('.').map(Number)
  for (let index = 0; index < Math.max(a.length, b.length); index += 1) {
    const diff = (a[index] || 0) - (b[index] || 0)
    if (diff !== 0) return diff
  }
  return 0
}

function dayDistance(from, to) {
  const start = Date.parse(`${from}T00:00:00Z`)
  const end = Date.parse(`${to}T00:00:00Z`)
  if (Number.isNaN(start) || Number.isNaN(end)) return 0
  return Math.round((end - start) / 86400000)
}

/** Full-library inspection: structure, currency against the newest book, and index drift. */
function auditKnowledgeBase(directory) {
  if (!existsSync(directory)) {
    return {
      ok: false,
      reason: 'kb-missing',
      directory,
      books: 0,
      issues: [],
      summary: { warn: 0, info: 0 },
      profile: { latestUpdated: null, latestVersion: null, numbered: 0, total: 0 },
    }
  }
  const books = scanBooks(directory)
  const issues = []
  const byNumber = new Map()
  const contents = new Map()
  const dated = []
  const versions = []

  for (const book of books) {
    if (book.index) continue
    if (!book.version && book.number !== null) {
      issues.push({ kind: 'missing-version', level: 'warn', file: book.file, title: book.title, detail: '首屏没有 `> 版本 X.Y.Z` 行' })
    }
    if (book.number === null) {
      issues.push({ kind: 'unnumbered', level: 'info', file: book.file, title: book.title, detail: '文件名没有编号前缀，不算正式册子' })
    }
    if (!book.updated) {
      issues.push({ kind: 'missing-updated', level: 'info', file: book.file, title: book.title, detail: '没有 `> 更新 YYYY-MM-DD` 行' })
    } else {
      dated.push(book)
    }
    if (book.version) versions.push({ file: book.file, version: book.version })
    if (book.lines < 20) {
      issues.push({ kind: 'thin', level: 'warn', file: book.file, title: book.title, detail: `只有 ${book.lines} 行` })
    }
    if (book.number !== null) {
      const list = byNumber.get(book.number) || []
      list.push(book.file)
      byNumber.set(book.number, list)
    }
    let text = ''
    try {
      text = readFileSync(join(directory, book.file), 'utf8')
    } catch {
      continue
    }
    contents.set(book.file, text)
    const head = text.slice(0, 6000)
    const frontMatter = text.slice(0, 1200)
    if (SUPERSEDED_NAME_RE.test(book.file) || SUPERSEDED_BODY_RE.test(frontMatter)) {
      issues.push({
        kind: 'superseded',
        level: 'warn',
        file: book.file,
        title: book.title,
        detail: '正文或文件名自我声明已被取代 / 停用，建议归档',
      })
    }
    const references = new Set()
    for (const line of text.split(/\r?\n/)) {
      if (line.includes('<!-- 引用已失效')) continue
      for (const reference of line.match(REFERENCE_RE) || []) references.add(reference)
    }
    for (const reference of references) {
      if (reference === book.file) continue
      if (!existsSync(join(directory, reference))) {
        issues.push({ kind: 'broken-reference', level: 'info', file: book.file, title: book.title, detail: `引用了不存在的 ${reference}` })
      }
    }
  }

  // Currency: everything is compared against the freshest book in the library.
  const latestUpdated = dated.map(book => book.updated).sort().pop() || null
  const latestVersion = versions.map(item => item.version).sort(compareVersions).pop() || null
  if (latestUpdated) {
    for (const book of dated) {
      const lag = dayDistance(book.updated, latestUpdated)
      if (lag >= STALE_DAYS) {
        issues.push({
          kind: 'stale',
          level: 'info',
          file: book.file,
          title: book.title,
          detail: `更新于 ${book.updated}，比全库最新进度（${latestUpdated}）落后 ${lag} 天，结论需按最新册复核`,
        })
      }
    }
  }

  for (const [number, files] of byNumber) {
    const main = files.filter(name => !/附/.test(name))
    if (main.length > 1) {
      issues.push({ kind: 'number-conflict', level: 'warn', file: main.join(' / '), title: `编号 ${number}`, detail: `编号 ${number} 被 ${main.length} 册同时占用` })
    }
  }

  const readmeBook = books.find(book => book.index)
  if (readmeBook) {
    let text = ''
    try {
      text = readFileSync(join(directory, readmeBook.file), 'utf8')
    } catch {
      text = ''
    }
    for (const book of books) {
      if (book.index) continue
      if (!text.includes(book.file)) {
        issues.push({ kind: 'unindexed', level: 'info', file: book.file, title: book.title, detail: 'README 索引没有登记这一册' })
      }
    }
    for (const reference of new Set(text.match(REFERENCE_RE) || [])) {
      if (!existsSync(join(directory, reference))) {
        issues.push({ kind: 'index-ghost', level: 'info', file: readmeBook.file, title: 'README', detail: `索引指向已不存在的 ${reference}` })
      }
    }
    if (!text.includes(INDEX_START)) {
      issues.push({ kind: 'index-block-missing', level: 'info', file: readmeBook.file, title: 'README', detail: '没有程序维护的全量索引区块（可一键重建）' })
    }
  }

  return {
    ok: true,
    directory,
    books: books.filter(book => !book.index).length,
    issues,
    summary: {
      warn: issues.filter(issue => issue.level === 'warn').length,
      info: issues.filter(issue => issue.level === 'info').length,
    },
    profile: {
      latestUpdated,
      latestVersion,
      numbered: books.filter(book => !book.index && book.number !== null).length,
      total: books.filter(book => !book.index).length,
    },
  }
}

/** Deterministic, idempotent library index kept inside README between two markers. */
function renderIndexBlock(directory) {
  const books = scanBooks(directory).filter(book => !book.index)
  const rows = books.map(book => {
    const number = book.number === null ? '--' : padNumber(book.number)
    const version = book.version ? `v${book.version}` : '—'
    return `| ${number} | [${book.file}](${book.file}) | ${book.title} | ${version} | ${book.updated || '—'} | ${book.lines} |`
  })
  return [INDEX_START, '| 编号 | 文件 | 标题 | 版本 | 更新 | 行数 |', '|---|---|---|---|---|---|', ...rows, INDEX_END].join('\n')
}

function rebuildIndex(directory) {
  const readme = join(directory, 'README.md')
  const block = renderIndexBlock(directory)
  let text = ''
  try {
    text = readFileSync(readme, 'utf8')
  } catch {
    text = '# 知识库\n'
  }
  const startAt = text.indexOf(INDEX_START)
  const endAt = text.indexOf(INDEX_END)
  if (startAt >= 0 && endAt > startAt) {
    text = text.slice(0, startAt) + block + text.slice(endAt + INDEX_END.length)
  } else {
    text = `${text.trimEnd()}\n\n## 全量索引（程序维护）\n\n${block}\n`
  }
  writeFileSync(readme, text, 'utf8')
  return { readme, rows: scanBooks(directory).filter(book => !book.index).length }
}


/** Replace an existing `> <label> …` line, or insert one into the front matter block. */
function upsertMetaLine(text, label, value) {
  const lines = text.split(/\r?\n/)
  const pattern = new RegExp(`^>\\s*${label}\\s`)
  for (let index = 0; index < lines.length; index += 1) {
    if (pattern.test(lines[index])) {
      lines[index] = `> ${label} ${value}`
      return lines.join('\n')
    }
  }
  const titleIndex = lines.findIndex(line => line.startsWith('# '))
  if (titleIndex < 0) {
    lines.unshift(`> ${label} ${value}`, '')
    return lines.join('\n')
  }
  let quoteEnd = -1
  for (let index = titleIndex + 1; index < Math.min(lines.length, titleIndex + 14); index += 1) {
    if (/^>/.test(lines[index])) quoteEnd = index
    else if (quoteEnd >= 0) break
  }
  if (quoteEnd >= 0) {
    lines.splice(quoteEnd + 1, 0, `> ${label} ${value}`)
  } else {
    lines.splice(titleIndex + 1, 0, '', `> ${label} ${value}`)
  }
  return lines.join('\n')
}

/* ------------------------------------------------------------- fix plan */

const PLAN_KINDS = [
  'add-version',
  'add-updated',
  'rename',
  'archive',
  'rebuild-index',
  'fix-reference',
  'drop-index-ghost',
  'renumber-file',
  'archive-thin',
]

function padNumber(value) {
  return String(value).padStart(2, '0')
}

/**
 * A proposal, never a write. Every executable item can be edited by the user
 * before it is applied; `manual` items are advice that needs a human decision.
 */
/** Step-by-step instructions for the issues a human has to decide. */
function manualSteps(issue) {
  const shared = '改完点「生成修复方案 → 重建全量索引」，让体检确认漂移消失'
  const referenced = (() => {
    const match = /(?:指向|引用了?)[^\n]*?([\w\u4e00-\u9fa5()（）\-—·.]+\.md)/.exec(issue.detail || '')
    return match ? match[1] : '该文件名'
  })()
  switch (issue.kind) {
    case 'unnumbered':
      return [
        `打开 ${issue.file}，判断它是正式册子还是速查表/脚本（后者可以留在根目录）`,
        '要转正：把文件名改成 `<NN>-原名.md`，NN 取当前最大编号 +1',
        shared,
      ]
    case 'broken-reference':
      return [
        `打开 ${issue.file}，搜索 \`${referenced}\``,
        '改成现存文件名，或删掉这句引用',
        shared,
      ]
    case 'index-ghost':
      return [
        `打开 README.md，定位到指向 ${referenced} 的那一行`,
        '删掉整行，或把链接改成现存册子的名字',
        shared,
      ]
    case 'thin':
      return [
        `打开 ${issue.file}，确认它是占位还是废弃`,
        '占位：补一节内容，或加 `> 状态：占位` 说明',
        '废弃：在方案里勾选该册的 `archive` 项归档',
      ]
    default:
      return []
  }
}

/** Turn a "needs a human" finding into an item the panel can apply after confirmation. */
function autoFixItem(issue, directory) {
  const reference = (/([^\s`|，、（）()"']+\.md)/.exec(issue.detail || '') || [])[1] || ''
  if (issue.kind === 'broken-reference' && reference) {
    return {
      kind: 'fix-reference',
      file: issue.file,
      ref: reference,
      title: '标注失效引用',
      detail: `在引用所在行尾加 HTML 注释 \`<!-- 引用已失效：${reference} -->\`，正文与链接不动`,
      steps: manualSteps(issue),
      editable: false,
      level: 'info',
      enabled: true,
    }
  }
  if (issue.kind === 'index-ghost' && reference) {
    return {
      kind: 'drop-index-ghost',
      file: issue.file,
      ref: reference,
      title: '删除失效索引行',
      detail: `README 里指向 ${reference} 的整行删除`,
      steps: manualSteps(issue),
      editable: false,
      level: 'info',
      enabled: true,
    }
  }
  if (issue.kind === 'unnumbered') {
    const number = nextBookNumber(directory)
    const target = `${padNumber(number)}-${issue.file}`
    return {
      kind: 'renumber-file',
      file: issue.file,
      value: target,
      title: '编号并归档为正式册',
      detail: `重命名为 ${target}（编号取当前最大 +1）`,
      steps: manualSteps(issue),
      editable: false,
      level: 'info',
      enabled: false,
    }
  }
  if (issue.kind === 'thin') {
    return {
      kind: 'archive-thin',
      file: issue.file,
      title: '归档过短册子',
      detail: '移入 _archive/，不再参与编号与索引',
      steps: manualSteps(issue),
      editable: false,
      level: 'warn',
      enabled: false,
    }
  }
  return null
}

function buildPlan(ctx) {
  const directory = knowledgeBaseDirectory(ctx)
  const audit = auditKnowledgeBase(directory)
  if (!audit.ok) {
    return { ok: false, reason: audit.reason, directory, items: [], notes: [], summary: { items: 0, manual: 0, files: 0 } }
  }
  const books = scanBooks(directory)
  const items = []
  const push = item => items.push({ key: `${item.kind}:${item.file}:${items.length}`, ...item })

  for (const issue of audit.issues) {
    if (issue.kind !== 'missing-version') continue
    push({
      kind: 'add-version',
      file: issue.file,
      title: '补版本行',
      detail: '首屏没有 `> 版本 X.Y.Z`，建议按项目线起点 1.0.0',
      value: '1.0.0',
      editable: true,
      level: 'warn',
      enabled: true,
    })
  }
  for (const issue of audit.issues) {
    if (issue.kind !== 'missing-updated') continue
    push({
      kind: 'add-updated',
      file: issue.file,
      title: '补更新日期',
      detail: '没有 `> 更新 YYYY-MM-DD`，建议写今天',
      value: today(),
      editable: true,
      level: 'info',
      enabled: true,
    })
  }

  // Numbering: the fattest book keeps the number, the rest become annexes of it.
  const groups = new Map()
  for (const book of books) {
    if (book.index || book.number === null) continue
    if (/附/.test(book.file)) continue
    const list = groups.get(book.number) || []
    list.push(book)
    groups.set(book.number, list)
  }
  for (const [number, list] of [...groups.entries()].sort((a, b) => a[0] - b[0])) {
    if (list.length <= 1) continue
    // The main book keeps the number: a review/baseline title wins, then the fattest book.
    const weight = book => {
      const named = /复盘|基线|总览|审计|导航|架构|全解/.test(book.file) ? 100000 : 0
      return named + book.lines
    }
    const sorted = list.slice().sort((a, b) => weight(b) - weight(a) || a.file.localeCompare(b.file))
    const keeper = sorted[0]
    for (const extra of sorted.slice(1)) {
      const suffix = extra.file.replace(/^\d{1,2}[-_. ]?/, '')
      const suggestion = `${padNumber(number)}-附-${suffix}`
      push({
        kind: 'rename',
        file: extra.file,
        title: '改编号 / 顺序',
        detail: `编号 ${padNumber(number)} 已被 ${keeper.file}（${keeper.lines} 行）占用；本册改为附录可保留编号语义，也可直接改成别的编号`,
        value: suggestion,
        editable: true,
        level: 'warn',
        enabled: true,
      })
    }
  }

  // Library-level consolidation: the managed index is always rebuildable.
  push({
    kind: 'rebuild-index',
    file: 'README.md',
    title: '重建全量索引',
    detail: `把 ${audit.books} 册按编号顺序写入 README 的受管区块（幂等，不覆盖正文）`,
    value: '',
    editable: false,
    level: 'info',
    enabled: true,
  })

  for (const issue of audit.issues) {
    if (issue.kind !== 'superseded') continue
    push({
      kind: 'archive',
      file: issue.file,
      title: '归档旧册',
      detail: `${issue.detail}；移入 _archive/ 后不再参与编号与索引`,
      value: '',
      editable: false,
      level: 'warn',
      enabled: false,
    })
  }

  // Numbering gaps: offer a continuous 01..N renumber, unchecked by default.
  const renamed = new Set(items.filter(item => item.kind === 'rename').map(item => item.file))
  const numbered = books.filter(book => !book.index && book.number !== null && !/附/.test(book.file) && !renamed.has(book.file))
  const seen = [...new Set(numbered.map(book => book.number))].sort((a, b) => a - b)
  const continuous = seen.length > 0 && seen.every((number, index) => number === index + 1)
  if (!continuous && numbered.length > 1) {
    const ordered = numbered.slice().sort((a, b) => a.number - b.number || a.file.localeCompare(b.file))
    ordered.forEach((book, index) => {
      const target = `${padNumber(index + 1)}-${book.file.replace(/^\d{1,2}[-_. ]?/, '')}`
      if (target === book.file) return
      push({
        kind: 'rename',
        file: book.file,
        title: '重排编号',
        detail: `把 ${book.file} 排到连续编号 ${padNumber(index + 1)}（顺序按当前编号）`,
        value: target,
        editable: true,
        level: 'info',
        enabled: false,
      })
    })
  }

  for (const issue of audit.issues) {
    if (!['broken-reference', 'thin', 'unnumbered', 'index-ghost'].includes(issue.kind)) continue
    const auto = autoFixItem(issue, directory)
    if (auto) push(auto)
    else
      push({
        kind: 'manual',
        file: issue.file,
        title: '需人工确认',
        detail: issue.detail,
        steps: manualSteps(issue),
        editable: false,
        manual: true,
        level: issue.level,
        enabled: false,
      })
  }

  const numbers = [...groups.keys()].sort((a, b) => a - b)
  const gaps = []
  for (let number = 1; number <= (numbers[numbers.length - 1] || 0); number += 1) {
    if (!groups.has(number)) gaps.push(padNumber(number))
  }
  const notes = []
  if (gaps.length) notes.push(`编号断档：${gaps.join('、')}（要用连续编号，就把 rename 项的目标文件名改成对应编号）`)
  notes.push('执行前会把受影响文件复制到 <知识库>/.defilade-backups/<时间戳>/；改完自动复检')
  if (items.some(item => item.kind === 'rename')) notes.push('重命名会同步替换其它册子与 README 里对该文件名的引用')

  const executable = items.filter(item => !item.manual)
  return {
    ok: true,
    directory,
    items,
    notes,
    profile: audit.profile,
    summary: {
      items: executable.length,
      manual: items.length - executable.length,
      files: new Set(executable.filter(item => item.kind !== 'rebuild-index').map(item => item.file)).size,
    },
  }
}

function normalizeBookName(name) {
  const text = String(name || '').trim()
  if (!text || text.length > 120) return ''
  if (!/\.md$/i.test(text)) return ''
  if (/[\\/:*?"<>|]/.test(text)) return ''
  if (text.startsWith('.')) return ''
  if (/\s{3,}/.test(text)) return ''
  return text
}

/** Apply the confirmed items: metadata first, then renames, then reference rewrites. */
function applyPlan(ctx, items) {
  const directory = knowledgeBaseDirectory(ctx)
  const known = new Map(scanBooks(directory).map(book => [book.file, book]))
  const wanted = (Array.isArray(items) ? items : []).map(item => {
    if (!item) return item
    if (item.kind === 'renumber-file') return { ...item, kind: 'rename' }
    if (item.kind === 'archive-thin') return { ...item, kind: 'archive' }
    return item
  })
  const backupDirectory = join(directory, '.defilade-backups', stampNow())
  const changes = []
  const renames = new Map()
  const backed = new Set()

  const backup = name => {
    if (backed.has(name)) return
    const file = join(directory, name)
    if (!existsSync(file)) return
    mkdirSync(backupDirectory, { recursive: true })
    copyFileSync(file, join(backupDirectory, name))
    backed.add(name)
  }

  for (const item of wanted) {
    if (!item || typeof item.file !== 'string') continue
    if (item.kind !== 'add-version' && item.kind !== 'add-updated') continue
    if (!known.has(item.file)) continue
    const file = join(directory, item.file)
    let text = ''
    try {
      text = readFileSync(file, 'utf8')
    } catch {
      continue
    }
    const before = text
    const value = typeof item.value === 'string' && item.value.trim() ? item.value.trim() : item.kind === 'add-version' ? '1.0.0' : today()
    if (item.kind === 'add-version') text = upsertMetaLine(text, '版本', value.replace(/^v/, ''))
    else text = upsertMetaLine(text, '更新', value)
    if (text === before) continue
    backup(item.file)
    writeFileSync(file, text, 'utf8')
    changes.push({ kind: item.kind, file: item.file, value })
  }

  // Mark dead references in place, or drop the dead row from the index.
  for (const item of wanted) {
    if (!item || (item.kind !== 'fix-reference' && item.kind !== 'drop-index-ghost')) continue
    if (typeof item.file !== 'string' || !item.ref) continue
    const file = join(directory, item.file)
    if (!existsSync(file)) continue
    let text = ''
    try {
      text = readFileSync(file, 'utf8')
    } catch {
      continue
    }
    let touched = false
    const lines = []
    for (const line of text.split(/\r?\n/)) {
      if (!line.includes(item.ref)) {
        lines.push(line)
        continue
      }
      if (item.kind === 'drop-index-ghost') {
        touched = true
        continue
      }
      if (line.includes('<!-- 引用已失效')) {
        lines.push(line)
        continue
      }
      lines.push(`${line} <!-- 引用已失效：${item.ref} -->`)
      touched = true
    }
    if (!touched) continue
    backup(item.file)
    writeFileSync(file, lines.join('\n'), 'utf8')
    changes.push({ kind: item.kind, file: item.file, ref: item.ref })
  }

  // Archive superseded books first, so they take no part in renumbering.
  for (const item of wanted) {
    if (!item || item.kind !== 'archive' || typeof item.file !== 'string') continue
    if (!known.has(item.file)) continue
    const archiveDirectory = join(directory, '_archive')
    mkdirSync(archiveDirectory, { recursive: true })
    let target = join(archiveDirectory, item.file)
    if (existsSync(target)) target = join(archiveDirectory, `${Date.now()}-${item.file}`)
    backup(item.file)
    renameSync(join(directory, item.file), target)
    changes.push({ kind: 'archive', from: item.file, file: join('_archive', basename(target)) })
  }

  // Renames run in two phases so a full 01..N renumber cannot collide with itself.
  const pending = []
  const targets = new Set()
  const sources = new Set(wanted.filter(item => item && item.kind === 'rename').map(item => item.file))
  for (const item of wanted) {
    if (!item || item.kind !== 'rename' || typeof item.file !== 'string') continue
    if (!known.has(item.file)) continue
    const target = normalizeBookName(item.value)
    if (!target) {
      changes.push({ kind: 'rename-skipped', file: item.file, reason: '目标文件名无效' })
      continue
    }
    if (targets.has(target)) {
      changes.push({ kind: 'rename-skipped', file: item.file, reason: `目标 ${target} 重复` })
      continue
    }
    if (target === item.file) continue
    if (existsSync(join(directory, target)) && !sources.has(target)) {
      changes.push({ kind: 'rename-skipped', file: item.file, reason: `目标 ${target} 已存在` })
      continue
    }
    targets.add(target)
    pending.push({ from: item.file, to: target })
  }
  const staged = []
  for (let index = 0; index < pending.length; index += 1) {
    const move = pending[index]
    const temp = `.defilade-staging-${index}-${Date.now()}.md`
    backup(move.from)
    renameSync(join(directory, move.from), join(directory, temp))
    staged.push({ from: move.from, to: move.to, temp })
  }
  for (const move of staged) {
    renameSync(join(directory, move.temp), join(directory, move.to))
    renames.set(move.from, move.to)
    changes.push({ kind: 'rename', from: move.from, file: move.to })
  }

  if (renames.size) {
    for (const book of scanBooks(directory)) {
      const file = join(directory, book.file)
      let text = ''
      try {
        text = readFileSync(file, 'utf8')
      } catch {
        continue
      }
      let next = text
      for (const [from, to] of renames) next = next.split(from).join(to)
      if (next === text) continue
      backup(book.file)
      writeFileSync(file, next, 'utf8')
      changes.push({ kind: 'references', file: book.file })
    }
  }

  // The managed index is rebuilt last, so it lists the final file names.
  if (wanted.some(item => item && item.kind === 'rebuild-index')) {
    backup('README.md')
    const result = rebuildIndex(directory)
    changes.push({ kind: 'rebuild-index', file: 'README.md', rows: result.rows })
  }

  const wrote = changes.filter(change => change.kind !== 'rename-skipped').length > 0
  return {
    ok: true,
    directory,
    changes,
    backupDirectory: wrote ? backupDirectory : null,
    remaining: auditKnowledgeBase(directory),
  }
}


/* ------------------------------------------------------------ workflows */

function sanitizeId(value) {
  const text = String(value || '').trim()
  if (!/^[A-Za-z0-9._-]{1,64}$/.test(text)) return ''
  if (text === '.' || text === '..') return ''
  return text
}

function scanWorkflows(ctx) {
  const root = workflowRoot(ctx)
  if (!existsSync(root)) return []
  let names = []
  try {
    names = readdirSync(root)
  } catch {
    return []
  }
  const workflows = []
  for (const entry of names) {
    if (entry.startsWith('.')) continue
    const directory = join(root, entry)
    try {
      if (!statSync(directory).isDirectory()) continue
    } catch {
      continue
    }
    const manifest = join(directory, 'workflow.json')
    if (!existsSync(manifest)) continue
    try {
      const parsed = JSON.parse(readFileSync(manifest, 'utf8').replace(/^\uFEFF/, ''))
      const files = readdirSync(directory).filter(name => name !== 'workflow.json')
      workflows.push({
        id: typeof parsed.id === 'string' && parsed.id ? parsed.id : entry,
        title: typeof parsed.title === 'string' && parsed.title ? parsed.title : entry,
        entry: typeof parsed.entry === 'string' ? parsed.entry : null,
        match: typeof parsed.match === 'string' ? parsed.match : null,
        directory,
        files,
        ok: true,
      })
    } catch (error) {
      workflows.push({ id: entry, title: entry, directory, files: [], ok: false, error: String((error && error.message) || error) })
    }
  }
  return workflows
}

function importWorkflow(ctx, sourcePath) {
  const source = typeof sourcePath === 'string' ? sourcePath.trim() : ''
  if (!source || !existsSync(source)) return { ok: false, reason: 'source-missing', detail: `找不到 ${source || '(空路径)'}` }
  let manifest = {}
  const manifestPath = join(source, 'workflow.json')
  if (existsSync(manifestPath)) {
    try {
      manifest = JSON.parse(readFileSync(manifestPath, 'utf8').replace(/^\uFEFF/, ''))
    } catch (error) {
      return { ok: false, reason: 'manifest-invalid', detail: String((error && error.message) || error) }
    }
  }
  const id = sanitizeId(manifest.id || basename(source))
  if (!id) return { ok: false, reason: 'invalid-id', detail: '目录名或 workflow.json 的 id 只能包含字母、数字、点、下划线、短横线' }
  const root = workflowRoot(ctx)
  mkdirSync(root, { recursive: true })
  const target = join(root, id)
  if (existsSync(target)) return { ok: false, reason: 'already-exists', detail: `槽位 ${id} 已存在` }
  cpSync(source, target, { recursive: true })
  if (!existsSync(join(target, 'workflow.json'))) {
    writeFileSync(
      join(target, 'workflow.json'),
      JSON.stringify({ id, title: typeof manifest.title === 'string' ? manifest.title : id, entry: manifest.entry || null }, null, 2) + '\n',
      'utf8',
    )
  }
  return { ok: true, id, directory: target }
}

function createWorkflow(ctx, input) {
  const id = sanitizeId(input && input.id)
  if (!id) return { ok: false, reason: 'invalid-id', detail: 'id 只能包含字母、数字、点、下划线、短横线（1–64 字符）' }
  const root = workflowRoot(ctx)
  const target = join(root, id)
  if (existsSync(target)) return { ok: false, reason: 'already-exists', detail: `槽位 ${id} 已存在` }
  mkdirSync(target, { recursive: true })
  const manifest = {
    id,
    title: typeof input.title === 'string' && input.title.trim() ? input.title.trim() : id,
    entry: typeof input.entry === 'string' && input.entry.trim() ? input.entry.trim() : null,
    match: typeof input.match === 'string' && input.match.trim() ? input.match.trim() : null,
    created: new Date().toISOString(),
  }
  writeFileSync(join(target, 'workflow.json'), JSON.stringify(manifest, null, 2) + '\n', 'utf8')
  if (typeof input.notes === 'string' && input.notes.trim()) {
    writeFileSync(join(target, 'README.md'), `# ${manifest.title}\n\n${input.notes.trim()}\n`, 'utf8')
  }
  return { ok: true, id, directory: target }
}

function removeWorkflow(ctx, id) {
  const clean = sanitizeId(id)
  if (!clean) return { ok: false, reason: 'invalid-id' }
  const root = workflowRoot(ctx)
  const target = join(root, clean)
  if (!existsSync(target)) return { ok: false, reason: 'not-found', detail: `槽位 ${clean} 不存在` }
  const trash = join(root, '.trash')
  mkdirSync(trash, { recursive: true })
  const destination = join(trash, `${stampNow()}-${clean}`)
  try {
    renameSync(target, destination)
  } catch (error) {
    return { ok: false, reason: 'rename-failed', detail: String((error && error.message) || error) }
  }
  return { ok: true, id: clean, retiredTo: destination }
}

/* --------------------------------------------------------- session digest */

function liveSession(ctx, sessionId) {
  try {
    const sessions = ctx.get('sessions')
    if (!sessions || typeof sessions.get !== 'function') return null
    return sessions.get(sessionId) || null
  } catch {
    return null
  }
}

function sessionLines(ctx, sessionId) {
  const session = liveSession(ctx, sessionId)
  if (!session) return null
  let messages = []
  try {
    messages = session.deriveMessages() || []
  } catch {
    messages = []
  }
  const lines = []
  for (const message of messages.slice(-MAX_DIGEST_MESSAGES)) {
    const role = message && message.role
    if (role !== 'user' && role !== 'assistant') continue
    const blocks = Array.isArray(message.content) ? message.content : Array.isArray(message.blocks) ? message.blocks : []
    for (const block of blocks) {
      if (!block) continue
      if (block.type === 'text' && typeof block.text === 'string') {
        for (const line of block.text.split(/\r?\n/)) {
          const trimmed = line.trim()
          if (trimmed) lines.push({ role, text: trimmed })
        }
      } else if (block.type === 'tool-call' && typeof block.name === 'string') {
        lines.push({ role: 'tool', text: `[tool:${block.name}]` })
      }
    }
  }
  return lines
}

function buildDigest(ctx, sessionId) {
  const lines = sessionLines(ctx, sessionId)
  if (!lines) {
    return { ok: false, reason: 'session-not-live', text: '这个会话当前不在运行，读不到历史消息。', hits: 0 }
  }
  const hits = []
  const seen = new Set()
  let chars = 0
  for (const line of lines) {
    if (line.role === 'tool') continue
    if (line.text.length < 12) continue
    if (!DEFILADE_KEYWORDS.test(line.text)) continue
    if (seen.has(line.text)) continue
    seen.add(line.text)
    hits.push(line)
    chars += line.text.length
    if (hits.length >= MAX_DIGEST_HITS || chars > MAX_DIGEST_CHARS) break
  }
  return { ok: true, sessionId, hits, chars, messageCount: lines.length }
}

function digestMarkdown(digest) {
  const header = [
    `# 会话经验草稿 · ${digest.sessionId}`,
    '',
    `> 生成 ${new Date().toISOString()} ｜ 来源会话：${digest.sessionId} ｜ 扫描 ${digest.messageCount} 行 ｜ 命中 ${digest.hits.length} 行`,
    '> 这是草稿：不改 01–11 册。确认后再并入项目线册子（编号 12+）。',
    '',
    '## 命中片段',
    '',
  ]
  const body = digest.hits.map(hit => `- [${hit.role}] ${hit.text}`)
  return header.concat(body, ['']).join('\n')
}

function writeDigest(ctx, sessionId) {
  const digest = buildDigest(ctx, sessionId)
  if (!digest.ok) return digest
  const directory = digestDirectory(ctx)
  mkdirSync(directory, { recursive: true })
  const short = String(sessionId).replace(/^session-/, '').slice(0, 8) || 'session'
  const file = join(directory, `${today()}-${short}.md`)
  const markdown = digestMarkdown(digest)
  writeFileSync(file, markdown, 'utf8')
  return { ok: true, file, directory, hits: digest.hits.length, chars: markdown.length, sessionId }
}

function listDigests(ctx) {
  const directory = digestDirectory(ctx)
  if (!existsSync(directory)) return []
  try {
    return readdirSync(directory)
      .filter(name => name.endsWith('.md'))
      .map(name => {
        const file = join(directory, name)
        let info = null
        try {
          info = statSync(file)
        } catch {
          info = null
        }
        return { name, file, bytes: info ? info.size : 0, updated: info ? info.mtime.toISOString() : null }
      })
      .sort((a, b) => String(b.name).localeCompare(String(a.name)))
  } catch {
    return []
  }
}

/* ------------------------------------------------------ digest promotion */

function safeTitle(text) {
  return String(text || '')
    .replace(/[\\/:*?"<>|]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 40)
}

function nextBookNumber(directory) {
  const numbers = scanBooks(directory)
    .filter(book => !book.index && book.number !== null)
    .map(book => book.number)
  return (numbers.length ? Math.max(...numbers) : 0) + 1
}

/** The library keeps exactly one conversation-experience book. */
function findExperienceBook(directory) {
  return scanBooks(directory).find(book => !book.index && /会话经验/.test(book.file)) || null
}

/**
 * The experience book is split by one cutoff marker: everything above is the
 * legacy generation (kept for the record, no longer in force), everything below
 * is the current generation written after the plugin/knowledge-base upgrade.
 */
const CUTOFF_RE = /<!--\s*defilade:experience:cutoff\s+(\S+)\s*-->/

function splitExperience(text) {
  const match = CUTOFF_RE.exec(text)
  if (!match) return { legacy: text, fresh: '', cutoff: null, head: text }
  const markerEnd = match.index + match[0].length
  return {
    legacy: text.slice(0, match.index),
    fresh: text.slice(markerEnd),
    cutoff: match[1],
    head: text.slice(0, markerEnd),
  }
}

function cutoffStamp() {
  return new Date().toISOString()
}

function cutoffLabel(stamp) {
  return String(stamp).replace('T', ' ').replace(/\.\d+Z$/, '').slice(0, 16)
}

function draftEntries(text) {
  return text.split(/\r?\n/).filter(line => /^-\s*\[[a-z]+\]/.test(line))
}

function entryKey(line) {
  return line
    .replace(/^-\s*\[[a-z]+\]\s*/, '')
    .replace(/\s*⚠[^\n]*$/, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 160)
}

/** Conclusions the library itself has already corrected; drafts repeating them get flagged. */
const SUPERSEDED_CLAIMS = [
  { pattern: /source_code[^\n]{0,24}(恒空|为空|返回空|null)/i, note: '有源工程后不再用 source_code 反推（12 册 §10）' },
  { pattern: /(必须|只能|唯一)[^\n]{0,14}(patch|改)[^\n]{0,10}(字节码|\.gdc)/i, note: '改数值不再必须 patch 字节码，改源码重导出即可（12 册 §10）' },
  { pattern: /resource_path[^\n]{0,20}(恒空|为空|不可用)/i, note: '重建工程的 .gd 有真实路径，只有发行版 .gdc 才空（12 册 §10）' },
  { pattern: /scripts\/world\/map_gen\.gd/, note: '重建工程里 map_gen.gd 在 scripts/misc/（12 册 §10）' },
  { pattern: /override\.cfg[^\n]{0,36}(注入\s*autoload|可用|生效)/i, note: '本项目禁用 override.cfg，注入 autoload 实测无效（README 硬事实 3）' },
  { pattern: /(扫描|dump)[^\n]{0,16}(反射|get_script_method_list)/i, note: '有源码后应以 src_scripts_index.tsv 为准，不再靠反射猜签名（01 册铁律 2）' },
]

/** The version this library is written against, read from the current books. */
function libraryTargetVersion(directory) {
  for (const name of ['01-手册.md', 'README.md']) {
    const file = join(directory, name)
    if (!existsSync(file)) continue
    const text = readFileSync(file, 'utf8').slice(0, 6000)
    const gameLine = /目标游戏[^\n]{0,80}?v?(\d+\.\d+\.\d+)/.exec(text)
    if (gameLine) return gameLine[1]
    const any = /v(\d+\.\d+\.\d+)/.exec(text)
    if (any) return any[1]
  }
  return ''
}

/**
 * Compare new draft lines against the library before they are written:
 * dead references, claims the library already corrected, and versions older than the target.
 */
function reviewEntries(directory, entries) {
  const target = libraryTargetVersion(directory)
  const clean = []
  const flagged = []
  const seen = new Set()
  for (const line of entries) {
    const key = entryKey(line)
    if (!key || seen.has(key)) continue
    seen.add(key)
    const references = new Set(key.match(/(?<![\d-])\d{2}-[^\s`|，、（）()"']+\.md/g) || [])
    const missing = [...references].filter(reference => !existsSync(join(directory, reference)))
    if (missing.length) {
      flagged.push({ line, reason: `引用的文件已不存在：${missing.join('、')}（可能已归档或改名）` })
      continue
    }
    const superseded = SUPERSEDED_CLAIMS.find(claim => claim.pattern.test(key))
    if (superseded) {
      flagged.push({ line, reason: `结论已被本库修正：${superseded.note}` })
      continue
    }
    if (target) {
      const versions = [...key.matchAll(/v(\d+\.\d+\.\d+)/g)].map(match => match[1])
      const older = versions.find(version => compareVersions(version, target) < 0)
      if (older) {
        flagged.push({ line, reason: `提到 v${older}，落后本库目标版本 v${target}` })
        continue
      }
    }
    clean.push(line)
  }
  return { clean, flagged }
}

/** Append only the new lines to the one experience book, then bump its minor version. */
function mergeIntoExperience(directory, book, draft, text) {
  const target = join(directory, book.file)
  let current = ''
  try {
    current = readFileSync(target, 'utf8')
  } catch (error) {
    return { ok: false, reason: 'read-failed', detail: String((error && error.message) || error) }
  }
  const known = new Set(draftEntries(current).map(entryKey))
  const incoming = draftEntries(text)
  const pending = []
  for (const line of incoming) {
    const key = entryKey(line)
    if (!key || known.has(key)) continue
    known.add(key)
    pending.push(line)
  }
  if (!pending.length) {
    return { ok: true, mode: 'merge', file: book.file, added: 0, flagged: 0, skipped: incoming.length, version: book.version }
  }
  const review = reviewEntries(directory, pending)
  const sessionTag =
    (/([0-9a-f]{8})[0-9a-f-]*\.md$/i.exec(draft.name) || [])[1] ||
    (/([0-9a-z]{6,10})\.md$/i.exec(draft.name) || [])[1] ||
    'draft'
  const split = splitExperience(current)
  const stamp = split.cutoff || cutoffStamp()
  const parts = String(book.version || '1.0.0').split('.').map(value => Number(value) || 0)
  const nextVersion = `${parts[0] || 1}.${(parts[1] || 0) + 1}.0`
  let content = split.cutoff
    ? current.trimEnd()
    : `${current.trimEnd()}\n\n<!-- defilade:experience:cutoff ${stamp} -->\n\n## 新版 · 自 ${cutoffLabel(stamp)} 起\n\n> 此线以上为旧版：只留档，不再参与检索、去重与标注。此线以下为当前版本。`
  if (review.clean.length) {
    content += `\n\n## 追加 · ${today()} · 会话 ${sessionTag}\n\n${review.clean.join('\n')}\n`
  }
  if (review.flagged.length) {
    const lines = review.flagged.map(item => `- ⚠ ${item.reason}\n  ${item.line}`).join('\n')
    content += `\n\n## 待核对 · ${today()} · 会话 ${sessionTag}\n\n> 下面几条与当前知识库冲突、或引用了已不存在的文件。确认后手工并入正文，或直接删掉。\n\n${lines}\n`
  }
  content = upsertMetaLine(content, '版本', nextVersion)
  content = upsertMetaLine(content, '更新', today())
  const backupDirectory = join(directory, '.defilade-backups', `undo-${stampNow()}`)
  mkdirSync(backupDirectory, { recursive: true })
  copyFileSync(target, join(backupDirectory, book.file))
  writeFileSync(target, content, 'utf8')
  return {
    ok: true,
    mode: 'merge',
    file: book.file,
    added: review.clean.length,
    flagged: review.flagged.length,
    skipped: incoming.length - pending.length,
    version: nextVersion,
    cutoff: stamp,
    backupFile: join(backupDirectory, book.file),
  }
}

/** Re-check the existing experience book against the library and mark stale lines in place. */
function annotateExperience(ctx) {
  const directory = knowledgeBaseDirectory(ctx)
  const book = findExperienceBook(directory)
  if (!book) return { ok: false, reason: 'no-book', detail: '知识库里没有会话经验册' }
  const target = join(directory, book.file)
  let text = ''
  try {
    text = readFileSync(target, 'utf8')
  } catch (error) {
    return { ok: false, reason: 'read-failed', detail: String((error && error.message) || error) }
  }
  const split = splitExperience(text)
  if (!split.cutoff) {
    return {
      ok: true,
      annotated: 0,
      scanned: 0,
      legacy: draftEntries(split.legacy).length,
      file: book.file,
      note: '还没有新版分界：先做一次整合，旧条目会整体停用再开始标注',
    }
  }
  const targetVersion = libraryTargetVersion(directory)
  let scanned = 0
  let annotated = 0
  const lines = split.fresh.split(/\r?\n/).map(line => {
    if (!/^-\s*\[[a-z]+\]/.test(line)) return line
    scanned += 1
    if (line.includes('⚠')) return line
    const key = entryKey(line)
    const references = new Set(key.match(/(?<![\d-])\d{2}-[^\s`|，、（）()"']+\.md/g) || [])
    const missing = [...references].filter(reference => !existsSync(join(directory, reference)))
    let reason = ''
    if (missing.length) {
      const archived = missing.filter(reference => existsSync(join(directory, '_archive', reference)))
      reason = `已失效 · 不再启用：${missing.join('、')}${
        archived.length ? ' 已归档到 _archive/，原册已不在现行知识库' : ' 已不在知识库（改名或删除）'
      }`
    } else {
      const superseded = SUPERSEDED_CLAIMS.find(claim => claim.pattern.test(key))
      if (superseded) reason = `已过时 · 不再启用：${superseded.note}`
      else if (targetVersion) {
        const older = [...key.matchAll(/v(\d+\.\d+\.\d+)/g)]
          .map(match => match[1])
          .find(version => compareVersions(version, targetVersion) < 0)
        if (older) reason = `已过时 · 不再启用：提到 v${older}，本库目标是 v${targetVersion}`
      }
    }
    if (!reason) return line
    annotated += 1
    return `${line}  ⚠ ${reason}`
  })
  if (!annotated) {
    return { ok: true, annotated: 0, scanned, legacy: draftEntries(split.legacy).length, file: book.file, cutoff: split.cutoff }
  }
  const backupDirectory = join(directory, '.defilade-backups', `undo-${stampNow()}`)
  mkdirSync(backupDirectory, { recursive: true })
  copyFileSync(target, join(backupDirectory, book.file))
  writeFileSync(target, split.head + lines.join('\n'), 'utf8')
  return {
    ok: true,
    annotated,
    scanned,
    legacy: draftEntries(split.legacy).length,
    file: book.file,
    cutoff: split.cutoff,
    backupFile: join(backupDirectory, book.file),
  }
}

/** One click: digest this conversation, merge it into the single book, then annotate stale lines. */
function syncExperience(ctx, sessionId) {
  const digest = sessionId ? writeDigest(ctx, sessionId) : { ok: false, reason: 'no-session', text: '没有可用的会话' }
  if (!digest.ok) return { ok: false, reason: digest.reason || 'digest-failed', detail: digest.text || '没有可整合的会话' }
  const merged = promoteDigest(ctx, digest.file)
  if (!merged.ok) return { ok: false, reason: merged.reason, detail: merged.detail, digest }
  const pruned = annotateExperience(ctx)
  const index = rebuildIndex(knowledgeBaseDirectory(ctx))
  return {
    ok: true,
    digest: { file: digest.file, hits: digest.hits },
    merge: merged,
    prune: pruned,
    indexed: index.rows,
  }
}

/** Turn one integrated draft into the single experience book (merge when it exists). */
function promoteDigest(ctx, requested) {
  const directory = knowledgeBaseDirectory(ctx)
  const drafts = listDigests(ctx)
  if (!drafts.length) return { ok: false, reason: 'no-draft', detail: '草稿区没有可用的草稿' }
  const draft =
    (typeof requested === 'string' && drafts.find(item => item.file === requested || item.name === requested)) || drafts[0]
  let text = ''
  try {
    text = readFileSync(draft.file, 'utf8')
  } catch (error) {
    return { ok: false, reason: 'read-failed', detail: String((error && error.message) || error) }
  }

  const existing = findExperienceBook(directory)
  let result = null
  if (existing) {
    result = mergeIntoExperience(directory, existing, draft, text)
    if (!result.ok) return result
  } else {
    const number = nextBookNumber(directory)
    const target = `${padNumber(number)}-会话经验.md`
    const review = reviewEntries(directory, draftEntries(text))
    let content = text.replace(/^#\s.*$/m, `# 会话经验（第 ${number} 册）`)
    content = content.replace(
      /^>\s*这是草稿[^\n]*$/m,
      '> 来源：会话经验草稿自动转正；本册是该知识库唯一的对话经验册，后续会话经验一律并入本册。',
    )
    if (review.flagged.length) {
      const lines = review.flagged.map(item => `- ⚠ ${item.reason}\n  ${item.line}`).join('\n')
      content += `\n\n## 待核对 · ${today()}\n\n> 下面几条与当前知识库冲突、或引用了已不存在的文件。确认后手工并入正文，或直接删掉。\n\n${lines}\n`
    }
    content = upsertMetaLine(content, '版本', '1.0.0')
    content = upsertMetaLine(content, '更新', today())
    writeFileSync(join(directory, target), content.trimEnd() + '\n', 'utf8')
    result = {
      ok: true,
      mode: 'create',
      file: target,
      number,
      added: review.clean.length,
      flagged: review.flagged.length,
      skipped: 0,
      version: '1.0.0',
      lines: content.split(/\r?\n/).length,
    }
  }

  const promoted = join(digestDirectory(ctx), '.promoted')
  mkdirSync(promoted, { recursive: true })
  try {
    renameSync(draft.file, join(promoted, draft.name))
  } catch {
    /* the draft stays in place when it cannot be moved */
  }
  const index = rebuildIndex(directory)
  return { ...result, draft: draft.name, indexed: index.rows }
}


function undoPromotion(ctx, file, backupFile) {
  const directory = knowledgeBaseDirectory(ctx)
  const name = normalizeBookName(file)
  if (!name) return { ok: false, reason: 'invalid-name', detail: `不是合法册子名：${file}` }
  const target = join(directory, name)
  if (backupFile && existsSync(backupFile)) {
    copyFileSync(backupFile, target)
    const index = rebuildIndex(directory)
    return { ok: true, mode: 'restore', file: name, from: backupFile, indexed: index.rows }
  }
  if (!existsSync(target)) return { ok: false, reason: 'not-found', detail: `没有 ${name}` }
  const trash = join(directory, '.defilade-backups', `undo-${stampNow()}`)
  mkdirSync(trash, { recursive: true })
  renameSync(target, join(trash, name))
  const index = rebuildIndex(directory)
  return { ok: true, mode: 'remove', removed: name, backup: trash, indexed: index.rows }
}

/* ------------------------------------------------------------- snapshot */

function snapshot(ctx, sessionId) {
  const knowledgeBase = knowledgeBaseDirectory(ctx)
  const books = scanBooks(knowledgeBase)
  const missingVersion = books.filter(book => !book.index && !book.version).map(book => book.file)
  return {
    ok: true,
    apiVersion: 2,
    stateFile: stateFile(),
    configFile: configFile(),
    session: { id: typeof sessionId === 'string' && sessionId ? sessionId : null, enabled: isEnabled(sessionId) },
    sessions: activeSessions(),
    knowledgeBase: {
      path: knowledgeBase,
      exists: existsSync(knowledgeBase),
      candidates: knowledgeBaseCandidates(ctx),
      books,
      missingVersion,
    },
    workflows: scanWorkflows(ctx),
    workflowRoot: workflowRoot(ctx),
    digests: listDigests(ctx),
    inbox: inboxDirectory(ctx),
  }
}

/* --------------------------------------------------------------- routes */

function sendJson(res, status, body) {
  res.statusCode = status
  res.setHeader('content-type', 'application/json; charset=utf-8')
  res.setHeader('cache-control', 'no-store')
  res.end(JSON.stringify(body))
}

async function readJsonBody(req) {
  const chunks = []
  let size = 0
  for await (const chunk of req) {
    size += chunk.length
    if (size > 262144) throw Object.assign(new Error('request body too large'), { status: 413 })
    chunks.push(chunk)
  }
  if (!chunks.length) return {}
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'))
  } catch {
    throw Object.assign(new Error('request body is not JSON'), { status: 400 })
  }
}

function rejection(ctx, req) {
  const connection = ctx.get('connection')
  if (!connection || typeof connection.requestRejection !== 'function') return 403
  return connection.requestRejection({ headers: req.headers })
}

function requirePost(req, res) {
  if (req.method === 'POST') return true
  sendJson(res, 405, { ok: false, error: 'POST required' })
  return false
}

async function route(ctx, req, res) {
  const blocked = rejection(ctx, req)
  if (blocked) {
    sendJson(res, blocked, { ok: false, error: 'unauthorized' })
    return
  }
  const url = new URL(req.url || '/', 'http://localhost')
  const tail = url.pathname.replace(/^\/defilade\/api\/?/, '').replace(/\/+$/, '')
  const sessionFromQuery = url.searchParams.get('session') || ''

  if (tail === 'state' || tail === '') {
    sendJson(res, 200, snapshot(ctx, sessionFromQuery))
    return
  }

  if (tail === 'toggle') {
    if (!requirePost(req, res)) return
    const body = await readJsonBody(req)
    const sessionId = typeof body.session === 'string' ? body.session : ''
    if (!sessionId) {
      sendJson(res, 400, { ok: false, error: 'session is required' })
      return
    }
    const on = body.enabled === true
    setEnabled(sessionId, on)
    const result = snapshot(ctx, sessionId)
    // Switching on integrates this conversation's own experience into a draft.
    if (on) {
      try {
        result.digest = writeDigest(ctx, sessionId)
      } catch (error) {
        result.digest = { ok: false, reason: 'digest-failed', detail: String((error && error.message) || error) }
      }
    }
    sendJson(res, 200, result)
    return
  }

  if (tail === 'digest') {
    if (!requirePost(req, res)) return
    const body = await readJsonBody(req)
    const sessionId = typeof body.session === 'string' ? body.session : ''
    if (!sessionId) {
      sendJson(res, 400, { ok: false, error: 'session is required' })
      return
    }
    const digest = writeDigest(ctx, sessionId)
    sendJson(res, digest.ok ? 200 : 409, { ...digest, digests: listDigests(ctx) })
    return
  }

  if (tail === 'digest/promote') {
    if (!requirePost(req, res)) return
    const body = await readJsonBody(req)
    const result = promoteDigest(ctx, body.file)
    sendJson(res, result.ok ? 200 : 400, result)
    return
  }

  if (tail === 'digest/sync') {
    if (!requirePost(req, res)) return
    const body = await readJsonBody(req)
    const sessionId = typeof body.session === 'string' ? body.session : ''
    sendJson(res, 200, syncExperience(ctx, sessionId))
    return
  }

  if (tail === 'digest/prune') {
    if (!requirePost(req, res)) return
    sendJson(res, 200, annotateExperience(ctx))
    return
  }

  if (tail === 'digest/promote/undo') {
    if (!requirePost(req, res)) return
    const body = await readJsonBody(req)
    const result = undoPromotion(ctx, body.file, typeof body.backupFile === 'string' ? body.backupFile : '')
    sendJson(res, result.ok ? 200 : 400, result)
    return
  }

  if (tail === 'audit') {
    const audit = auditKnowledgeBase(knowledgeBaseDirectory(ctx))
    sendJson(res, 200, audit)
    return
  }

  if (tail === 'plan') {
    sendJson(res, 200, buildPlan(ctx))
    return
  }

  if (tail === 'plan/apply') {
    if (!requirePost(req, res)) return
    const body = await readJsonBody(req)
    sendJson(res, 200, applyPlan(ctx, body.items))
    return
  }

  if (tail === 'workflows') {
    sendJson(res, 200, { ok: true, root: workflowRoot(ctx), workflows: scanWorkflows(ctx) })
    return
  }

  if (tail === 'workflows/import') {
    if (!requirePost(req, res)) return
    const body = await readJsonBody(req)
    const result = importWorkflow(ctx, body.path)
    sendJson(res, result.ok ? 200 : 400, { ...result, workflows: scanWorkflows(ctx) })
    return
  }

  if (tail === 'workflows/create') {
    if (!requirePost(req, res)) return
    const body = await readJsonBody(req)
    const result = createWorkflow(ctx, body)
    sendJson(res, result.ok ? 200 : 400, { ...result, workflows: scanWorkflows(ctx) })
    return
  }

  if (tail === 'workflows/remove') {
    if (!requirePost(req, res)) return
    const body = await readJsonBody(req)
    const result = removeWorkflow(ctx, body.id)
    sendJson(res, result.ok ? 200 : 400, { ...result, workflows: scanWorkflows(ctx) })
    return
  }

  sendJson(res, 404, { ok: false, error: 'unknown route' })
}

/* ------------------------------------------------------------ agent tool */

const TOOL_PARAMETERS = {
  type: 'object',
  properties: {
    action: {
      type: 'string',
      enum: ['status', 'list', 'read', 'search', 'digest', 'sync', 'promote', 'undo-promote', 'prune', 'audit', 'fix', 'slots', 'capture'],
      description:
        'status: activation + knowledge base summary. list: every book with version and topic. read: one book by number or file name. search: keyword across all books. digest: write this conversation\'s Defilade-related experience into the draft inbox. promote: turn one draft into a numbered, indexed book of the library. audit: full-library health and currency check. fix: without `confirm` returns a repair plan (metadata, numbering, archiving, index); with `confirm: true` applies it after backing the files up. slots: workflow slots. capture: append `notes` to the draft inbox.',
    },
    book: { type: 'string', description: 'Book number (`11`) or file name (`11-源工程基线.md`); used by read.' },
    keyword: { type: 'string', description: 'Keyword; used by search.' },
    kinds: {
      type: 'array',
      items: { type: 'string', enum: ['add-version', 'add-updated', 'rename', 'missing-version', 'missing-updated'] },
      description: 'Which plan items to apply with fix. Omit for every item except manual advice.',
    },
    confirm: {
      type: 'boolean',
      description: 'fix without confirm returns the proposal only; pass true only after the user approved that exact proposal.',
    },
    notes: { type: 'string', description: 'Markdown notes for capture — new experience worth keeping, with the evidence you saw.' },
    draft: { type: 'string', description: 'Draft file name inside the digest inbox; used by promote. Omit for the newest draft.' },
    backup: { type: 'string', description: 'Backup file path returned by promote; used by undo-promote to restore the pre-merge book.' },
  },
  required: ['action'],
  additionalProperties: false,
}

function createTool(ctx) {
  return {
    name: 'defilade',
    description:
      'Read and maintain the Defilade mod knowledge base for this workspace: book list with versions, one book, keyword search, experience digest, health audit, workflow slots. Only available in Sessions where the user switched Defilade on.',
    parameters: TOOL_PARAMETERS,
    output: {
      schema: {
        type: 'object',
        properties: {
          ok: { type: 'boolean' },
          text: { type: 'string' },
        },
        additionalProperties: true,
      },
      render(_args, value) {
        const text = value && typeof value.text === 'string' ? value.text : JSON.stringify(value ?? null, null, 2)
        return [{ type: 'text', text }]
      },
    },
    async execute(args, exec) {
      const input = args && typeof args === 'object' ? args : {}
      const sessionId = exec && exec.agent && exec.agent.id
      if (!isEnabled(sessionId)) {
        return {
          ok: false,
          reason: 'inactive',
          text: `本会话未开启 Defilade：用对话框上方的开关开启后，这里才能读取知识库。其他会话不受影响。\n（诊断：session=${String(sessionId || '(none)')}；已激活 ${Object.keys(currentState().sessions).length} 个会话）`,
          sessionId: String(sessionId || ''),
        }
      }
      const action = String(input.action || 'status')
      const directory = knowledgeBaseDirectory(ctx)

      if (action === 'status') {
        const books = scanBooks(directory)
        const view = snapshot(ctx, sessionId)
        const lines = [
          '## Defilade 状态',
          `- 知识库：${directory}`,
          `- 册子：${books.filter(book => !book.index).length} 册`,
          `- 缺版本行：${view.knowledgeBase.missingVersion.length ? view.knowledgeBase.missingVersion.join('、') : '无'}`,
          `- 已激活会话：${view.sessions.length} 个`,
          `- 工作流槽位：${view.workflows.length ? view.workflows.map(item => `${item.id}${item.ok ? '' : '(格式错误)'}`).join('、') : '空'}`,
          `- 草稿区：${view.inbox}（${view.digests.length} 份）`,
        ]
        return { ok: true, text: lines.join('\n'), knowledgeBase: directory }
      }

      if (action === 'list') {
        if (!existsSync(directory)) return { ok: false, reason: 'kb-missing', text: `知识库目录不存在：${directory}` }
        const books = scanBooks(directory)
        return { ok: true, text: `## 知识库册子（${directory}）\n${describeBooks(books)}`, count: books.filter(book => !book.index).length }
      }

      if (action === 'read') {
        if (!existsSync(directory)) return { ok: false, reason: 'kb-missing', text: `知识库目录不存在：${directory}` }
        const book = findBook(directory, input.book)
        if (!book) return { ok: false, reason: 'book-not-found', text: `没有找到册子：${input.book || '(未指定)'}` }
        const content = readBook(directory, book)
        const header = `## ${book.title}${book.version ? ` v${book.version}` : ' (缺版本行)'}\n`
        return {
          ok: true,
          text: header + content.text + (content.truncated ? '\n\n…(已截断，需完整内容请直接读文件)' : ''),
          file: book.file,
          truncated: content.truncated,
        }
      }

      if (action === 'search') {
        if (!existsSync(directory)) return { ok: false, reason: 'kb-missing', text: `知识库目录不存在：${directory}` }
        const hits = searchBooks(directory, input.keyword)
        if (!hits.length) return { ok: true, text: `没有命中：${input.keyword || '(未指定关键词)'}`, hits: [] }
        const text = hits.map(hit => `${hit.file}:${hit.line}  ${hit.snippet}`).join('\n')
        return { ok: true, text: `## 命中 ${hits.length} 条\n${text}`, hits }
      }

      if (action === 'digest') {
        const result = writeDigest(ctx, sessionId)
        if (!result.ok) return { ...result, text: result.text || `整合失败：${result.reason}` }
        return {
          ok: true,
          file: result.file,
          text: `已把本会话里 Defilade 相关经验整合成草稿：\n- 文件：${result.file}\n- 命中 ${result.hits} 行，${result.chars} 字符\n草稿不改 01–11 册；确认后再并入项目线。`,
        }
      }

      if (action === 'sync') {
        const result = syncExperience(ctx, sessionId)
        if (!result.ok) return { ok: false, reason: result.reason, text: `整合失败：${result.detail || result.reason}` }
        const merge = result.merge
        const prune = result.prune
        return {
          ok: true,
          text: [
            '## 会话经验已同步',
            `- 草稿：${result.digest.file}（命中 ${result.digest.hits} 行）`,
            merge.mode === 'merge'
              ? `- 并入：${merge.file}（新增 ${merge.added}，跳过重复 ${merge.skipped}，标注待核对 ${merge.flagged}，版本 → ${merge.version}）`
              : `- 新建：${merge.file}（编号 ${padNumber(merge.number)}，${merge.lines} 行）`,
            prune.ok
              ? `- 过期标注：扫描 ${prune.scanned} 条，标注 ${prune.annotated} 条${prune.note ? `（${prune.note}）` : ''}`
              : `- 过期标注：${prune.reason || '跳过'}`,
            `- README 索引已重建（${result.indexed} 册）`,
          ].join('\n'),
        }
      }

      if (action === 'promote') {
        const result = promoteDigest(ctx, input.draft)
        if (!result.ok) return { ok: false, reason: result.reason, text: `生成册子失败：${result.detail || result.reason}` }
        const headline =
          result.mode === 'merge'
            ? `已并入唯一的会话经验册：${result.file}（新增 ${result.added} 条，跳过重复 ${result.skipped} 条，标注待核对 ${result.flagged || 0} 条，版本 → ${result.version}）`
            : `已新建会话经验册：${result.file}（编号 ${padNumber(result.number)}，${result.lines} 行，标注待核对 ${result.flagged || 0} 条）`
        return {
          ok: true,
          mode: result.mode,
          file: result.file,
          added: result.added,
          skipped: result.skipped,
          version: result.version,
          backupFile: result.backupFile || '',
          text: `## 草稿已转正\n- ${headline}\n- README 索引已重建（${result.indexed} 册）\n- 原草稿已归档到 digests/.promoted/${result.draft}\n撤销：调 undo-promote（带 backup 可还原到合并前）。`,
        }
      }

      if (action === 'undo-promote') {
        const result = undoPromotion(ctx, input.book || input.draft, input.backup)
        if (!result.ok) return { ok: false, reason: result.reason, text: `撤销失败：${result.detail || result.reason}` }
        return {
          ok: true,
          text:
            result.mode === 'restore'
              ? `已还原：${result.file} 回到合并前的版本（来源 ${result.from}）\nREADME 索引已重建（${result.indexed} 册）。`
              : `已撤销：${result.removed}（备份在 ${result.backup}）\nREADME 索引已重建（${result.indexed} 册）。`,
        }
      }

      if (action === 'prune') {
        const result = annotateExperience(ctx)
        if (!result.ok) return { ok: false, reason: result.reason, text: `整理失败：${result.detail || result.reason}` }
        return {
          ok: true,
          annotated: result.annotated,
          text: result.annotated
            ? `## 会话经验整理\n- 扫描 ${result.scanned} 条，标注 ${result.annotated} 条（行尾追加 ⚠ 原因）\n- 文件：${result.file}\n- 备份：${result.backupFile}`
            : `## 会话经验整理\n- 扫描 ${result.scanned} 条，没有需要标注的内容`,
        }
      }

      if (action === 'audit') {
        const audit = auditKnowledgeBase(directory)
        if (!audit.ok) return { ok: false, reason: audit.reason, text: `知识库目录不存在：${directory}`, issues: [] }
        const text = audit.issues.length
          ? audit.issues.map(issue => `- [${issue.level}] ${issue.file}：${issue.detail}`).join('\n')
          : '- 没有发现问题'
        return {
          ok: true,
          issues: audit.issues,
          profile: audit.profile,
          text: `## 知识库体检（${audit.books} 册 · 最新进度 ${audit.profile.latestUpdated || '—'} · ${audit.summary.warn} 项警告 / ${audit.summary.info} 项提示）\n${text}`,
        }
      }

      if (action === 'fix') {
        const plan = buildPlan(ctx)
        if (!plan.ok) return { ok: false, reason: plan.reason, text: `知识库目录不存在：${directory}`, items: [] }
        const explicit = Array.isArray(input.kinds) && input.kinds.length > 0
        const asked = explicit
          ? input.kinds.map(kind => (kind === 'missing-version' ? 'add-version' : kind === 'missing-updated' ? 'add-updated' : kind))
          : PLAN_KINDS
        // Without an explicit kind list only the default-checked items run: renumbering and
        // archiving stay opt-in exactly as they are in the panel.
        const executable = plan.items.filter(item => !item.manual && asked.includes(item.kind) && (explicit || item.enabled !== false))
        if (input.confirm !== true) {
          const lines = executable.length
            ? executable
                .map(item => {
                  const detail = item.ref || item.value || (item.kind === 'rebuild-index' ? '受管区块' : '自动')
                  return `- [${item.kind}] ${item.file} → ${detail}`
                })
                .join('\n')
            : '- 没有可执行的项'
          const manualLines = plan.items
            .filter(item => item.manual)
            .map(item => [`- ${item.file}：${item.detail}`, ...(item.steps || []).map((step, index) => `  ${index + 1}) ${step}`)].join('\n'))
            .join('\n')
          return {
            ok: true,
            requiresConfirm: true,
            plan,
            text: `## 修复方案（尚未执行）\n${lines}${manualLines ? `\n\n需人工确认：\n${manualLines}` : ''}\n\n把方案给用户确认；确认后再调用一次 fix，并带 confirm=true。`,
          }
        }
        const result = applyPlan(ctx, executable)
        const after = result.remaining && result.remaining.summary
        const lines = result.changes.length
          ? result.changes
              .map(change => `- ${change.kind}：${change.from ? `${change.from} → ${change.file}` : change.file}`)
              .join('\n')
          : '- 没有实际改动'
        return {
          ok: true,
          changes: result.changes,
          backupDirectory: result.backupDirectory,
          text: `## 修复执行\n${lines}${result.backupDirectory ? `\n备份：${result.backupDirectory}` : ''}${after ? `\n复检：${after.warn} 项警告 / ${after.info} 项提示` : ''}`,
        }
      }

      if (action === 'slots') {
        const workflows = scanWorkflows(ctx)
        const text = workflows.length
          ? workflows.map(item => `- ${item.id}（${item.title}）${item.ok ? '' : `  ⚠ ${item.error}`}\n  ${item.directory}`).join('\n')
          : `槽位目录为空：${workflowRoot(ctx)}`
        return { ok: true, text: `## 工作流槽位（${workflowRoot(ctx)}）\n${text}`, workflows }
      }

      if (action === 'capture') {
        const notes = typeof input.notes === 'string' ? input.notes.trim() : ''
        if (!notes) return { ok: false, reason: 'notes-required', text: 'capture 需要 notes 参数（Markdown 片段）。' }
        const directoryInbox = inboxDirectory(ctx)
        mkdirSync(directoryInbox, { recursive: true })
        const file = join(directoryInbox, `capture-${today()}.md`)
        const header = existsSync(file) ? '' : `# 会话捕获 · ${today()}\n\n`
        const block = `\n## ${new Date().toISOString()} · ${String(sessionId).slice(0, 20)}\n\n${notes}\n`
        writeFileSync(file, (existsSync(file) ? readFileSync(file, 'utf8') : header) + block, 'utf8')
        return { ok: true, file, text: `已记入草稿：${file}` }
      }

      return { ok: false, reason: 'unknown-action', text: `未知 action：${action}` }
    },
  }
}

/* ---------------------------------------------------------------- apply */

export function apply(ctx) {
  // Re-read the activation table for this activation of the row.
  cache = null
  cacheStamp = -1
  currentState()

  ctx.effect(
    () =>
      ctx.webServer.register({
        kind: 'prefix',
        path: API_PREFIX,
        handler: async (req, res) => {
          try {
            await route(ctx, req, res)
          } catch (error) {
            if (res.headersSent) {
              res.end()
              return
            }
            sendJson(res, (error && error.status) || 500, { ok: false, error: String((error && error.message) || error) })
          }
        },
      }),
    'defilade: /defilade/api routes',
  )

  const tools = ctx.get('tools')
  if (tools && typeof tools.register === 'function') {
    ctx.effect(
      () =>
        tools.register(createTool(ctx), {
          when: context => isEnabled(context && context.agent && context.agent.id),
        }),
      'defilade: session-gated tool',
    )
  }

  // Switched-on Sessions get the knowledge base summary and the draft workflow in their prompt.
  const systemPrompt = ctx.get('systemPrompt')
  if (systemPrompt && typeof systemPrompt.section === 'function') {
    ctx.effect(
      () =>
        systemPrompt.section({
          name: 'defilade',
          order: 120,
          complete: false,
          text: context => {
            const scope = context && context.scope
            const sessionId = scope && typeof scope.id === 'string' ? scope.id : ''
            if (!isEnabled(sessionId)) return ''
            const directory = knowledgeBaseDirectory(ctx)
            const books = scanBooks(directory).filter(book => !book.index)
            return [
              '## Defilade 会话已开启',
              `- 知识库：${directory}（${books.length} 册，脚本索引 ${existsSync(directory) ? '可读' : '缺失'}）`,
              `- 草稿区：${inboxDirectory(ctx)}`,
              '- 工具 `defilade` 可用：status / list / read / search / digest / audit / fix / slots / capture。',
              '- `fix` 不带 confirm 只返回修复方案；用户确认后再带 confirm=true 执行（改前备份，可改编号与顺序）。',
              '- 本会话新出现的制作经验：用 `action=capture` 写草稿，或 `action=digest` 把本对话的相关片段整合成草稿。草稿不改 01–11 册，落地并入需用户确认。',
            ].join('\n')
          },
        }),
      'defilade: session prompt section',
    )
  }
}
