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
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { basename, dirname, extname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { homedir } from 'node:os'
import { createHash } from 'node:crypto'
import { spawnSync } from 'node:child_process'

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

/** Walk a Markdown text line by line, telling prose apart from fenced code. */
function splitFences(text) {
  const lines = String(text).split(/\r?\n/)
  const fence = new Array(lines.length).fill(false)
  const quoteInside = []
  let inFence = false
  let marker = ''
  for (let index = 0; index < lines.length; index += 1) {
    const trimmed = lines[index].trim()
    const opening = /^(`{3,}|~{3,})/.exec(trimmed)
    if (opening) {
      if (!inFence) {
        inFence = true
        marker = opening[1][0]
        fence[index] = true
        continue
      }
      if (opening[1][0] === marker) {
        inFence = false
        fence[index] = true
        continue
      }
    }
    fence[index] = inFence
    if (inFence && /^>\s/.test(trimmed)) quoteInside.push(index + 1)
  }
  return { lines, fence, unbalanced: inFence, quoteInside }
}

/** Title / version / updated, read from prose only — never from a code block. */
function readBookMeta(text) {
  const { lines, fence } = splitFences(text)
  let title = ''
  let version = null
  let updated = null
  for (let index = 0; index < lines.length; index += 1) {
    if (fence[index]) continue
    const trimmed = lines[index].trim()
    if (!title && trimmed.startsWith('# ') && !trimmed.startsWith('## ')) title = trimmed.slice(2).trim()
    if (!version) {
      const match = VERSION_RE.exec(trimmed)
      if (match) version = match[1]
    }
    if (!updated) {
      const match = UPDATED_RE.exec(trimmed)
      if (match) updated = match[1]
    }
    if (title && version && updated) break
  }
  return { title, version, updated }
}

/** Heading numbers a book exposes as §X.Y, used to check cross-book section references. */
function sectionNumbers(text) {
  const { lines, fence } = splitFences(text)
  const numbers = new Set()
  for (let index = 0; index < lines.length; index += 1) {
    if (fence[index]) continue
    const match = /^#{2,4}\s*(\d+(?:\.\d+)*)/.exec(lines[index].trim())
    if (match) numbers.add(match[1])
  }
  return numbers
}

const CN_DIGITS = { 零: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 }

/** 「十七」→ 17，unbounded (the old dictionary stopped at 十五). */
function chineseNumber(text) {
  const raw = String(text || '').trim()
  if (!raw) return -1
  if (/^\d+$/.test(raw)) return Number(raw)
  let total = 0
  let current = 0
  for (const char of raw) {
    if (CN_DIGITS[char] !== undefined) {
      current = CN_DIGITS[char]
      continue
    }
    if (char === '十') {
      total += (current || 1) * 10
      current = 0
      continue
    }
    if (char === '百') {
      total += (current || 1) * 100
      current = 0
      continue
    }
    return -1
  }
  return total + current
}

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
    const meta = readBookMeta(text)
    const numberMatch = /^(\d{1,2})/.exec(fileName)
    books.push({
      file: fileName,
      number: numberMatch ? Number(numberMatch[1]) : null,
      index: /^readme\.md$/i.test(fileName),
      title: meta.title || fileName.replace(/\.md$/i, ''),
      version: meta.version,
      updated: meta.updated,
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

/* --------------------------------------- local library: detect and build it */

const KB_SCHEMA_VERSION = 2
const LIBRARY_FILE = 'library.json'
const IMPORT_MARK = '.readonly'
const IMPORT_LIMIT_BOOKS = 200
const IMPORT_LIMIT_BYTES = 50 * 1024 * 1024
const INTEGRATE_THRESHOLD = 0.25

const DETECT_SKIP = new Set([
  'node_modules',
  '.git',
  '.godot',
  '.defilade-backups',
  '.trash',
  '.cache',
  'imports',
  '$RECYCLE.BIN',
  'System Volume Information',
  'AppData',
  'Library',
  'venv',
  'dist',
  'build',
])

function importsDirectory(ctx) {
  const configured = readConfig().imports
  if (typeof configured === 'string' && configured.trim()) return configured.trim()
  return join(knowledgeBaseDirectory(ctx), 'imports')
}

function readLibrary(directory) {
  const file = join(directory, LIBRARY_FILE)
  if (!existsSync(file)) return null
  try {
    return JSON.parse(readFileSync(file, 'utf8'))
  } catch {
    return null
  }
}

function writeLibrary(directory, patch) {
  const current = readLibrary(directory) || {
    id: createHash('sha256').update(`${directory}:${Date.now()}`).digest('hex').slice(0, 12),
    createdAt: new Date().toISOString(),
    label: basename(directory),
  }
  const next = { ...current, ...patch, schemaVersion: KB_SCHEMA_VERSION, updatedAt: new Date().toISOString() }
  try {
    writeFileSync(join(directory, LIBRARY_FILE), `${JSON.stringify(next, null, 2)}\n`, 'utf8')
  } catch {
    return current
  }
  return next
}

function writeConfig(patch) {
  let current = {}
  try {
    current = JSON.parse(readFileSync(configFile(), 'utf8'))
  } catch {
    current = {}
  }
  const next = { ...current, ...patch }
  try {
    mkdirSync(dirname(configFile()), { recursive: true })
    writeFileSync(configFile(), `${JSON.stringify(next, null, 2)}\n`, 'utf8')
  } catch {
    return current
  }
  cache = null
  cacheStamp = -1
  return next
}

function sanitizeSlug(value) {
  const text = String(value || '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}_-]+/gu, '-')
    .replace(/^-+|-+$/g, '')
  return text.slice(0, 40) || 'library'
}

function scoreLibraryDirectory(directory, entries) {
  const books = scanBooks(directory)
  if (!books.length) return null
  const evidence = []
  let score = 0
  const totalLines = books.reduce((sum, book) => sum + book.lines, 0)
  if (books.length >= 3) {
    score += 2
    evidence.push(`${books.length} 个 .md`)
  }
  if (books.length >= 10) {
    score += 3
    evidence.push('成规模（≥10 册）')
  }
  const numbered = books.filter(book => /^\d{1,2}-/.test(book.file)).length
  if (numbered >= 2) {
    score += 3
    evidence.push(`${numbered} 个编号文件`)
  }
  const index = books.find(book => book.index)
  if (index) {
    let head = ''
    try {
      head = readFileSync(join(directory, index.file), 'utf8').slice(0, 4000)
    } catch {
      head = ''
    }
    if (/索引|目录|册|books/i.test(head)) {
      score += 2
      evidence.push('README 带索引')
    }
  }
  if (books.some(book => book.version)) {
    score += 2
    evidence.push('带版本标记')
  }
  if (totalLines >= 500) {
    score += 2
    evidence.push(`${totalLines} 行`)
  }
  if (!score) return null
  const kind = score >= 5 ? 'kb' : books.length >= 3 ? 'notes' : 'repo-docs'
  return {
    path: directory,
    score,
    kind,
    books: books.length,
    lines: totalLines,
    numbered,
    title: index ? index.title : books[0].title,
    evidence,
    entries: entries ? entries.length : 0,
  }
}

/** Walk the usual places a person keeps notes and score every Markdown cluster. */
function detectKnowledgeBase(ctx, root) {
  const roots = []
  const push = value => {
    if (typeof value !== 'string' || !value.trim()) return
    const absolute = resolve(value.trim())
    if (!roots.includes(absolute)) roots.push(absolute)
  }
  push(root)
  if (!root || !String(root).trim()) {
    for (const candidate of knowledgeBaseCandidates(ctx)) push(candidate)
    const documents = join(homedir(), 'Documents')
    const desktop = join(homedir(), 'Desktop')
    for (const base of [process.cwd(), sharedDirectory(ctx), documents, desktop, homedir()]) push(base)
  }

  const seen = new Set()
  const results = []
  const queue = roots.map(path => ({ path, depth: 0 }))
  let budget = 6000
  while (queue.length && budget > 0) {
    const { path, depth } = queue.shift()
    const key = path.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    budget -= 1
    let entries = []
    try {
      entries = readdirSync(path, { withFileTypes: true })
    } catch {
      continue
    }
    const marked = entries.filter(entry => entry.isFile() && /\.md$/i.test(entry.name)).length
    if (marked) {
      const scored = scoreLibraryDirectory(path, entries)
      if (scored) results.push(scored)
    }
    if (depth >= 2) continue
    for (const entry of entries) {
      if (!entry.isDirectory()) continue
      if (entry.name.startsWith('.') || DETECT_SKIP.has(entry.name)) continue
      queue.push({ path: join(path, entry.name), depth: depth + 1 })
    }
  }
  results.sort((left, right) => right.score - left.score || right.books - left.books)
  return {
    ok: true,
    roots,
    scanned: seen.size,
    results: results.slice(0, 20),
    empty: results.length === 0,
  }
}

const HANDBOOK_TEMPLATE = `# 手册（总纲）

> 版本 1.0.0
> 更新 {{DATE}}

这是本机知识库的入口册。它只回答三件事：这套库服务什么、册子怎么编号、什么内容该写进来。

## 三条铁律

1. **先证据，后结论。** 每条结论后面写清是哪一次观察/哪一段代码/哪一个版本得出的；没有证据的推测单独放"待验证"。
2. **一册一主题。** 一个册子只讲一件事；跨主题的内容拆册，不要堆在一个文件里。
3. **被推翻的结论不删，标作废。** 用「已过时 · 不再启用」标注，保留原句，方便回溯为什么改。

## 编号与版本

- 文件名 \`NN-主题.md\`，NN 两位数字，按依赖顺序排列（总纲 01，环境 02，越往后越靠近具体工作）。
- 每册开头写 \`> 版本 X.Y.Z\`：X 换主题、Y 加章节、Z 修错别字。
- 每册开头写 \`> 更新 YYYY-MM-DD\`，体检会用这个日期判断册子是否过期。

## 这套库服务什么

{{SCOPE}}

## 册子结构

（运行一次体检与修复方案后，这里会自动补全索引。）
`

function ensureHandbook(directory) {
  const file = join(directory, '01-手册.md')
  if (existsSync(file)) return false
  const text = HANDBOOK_TEMPLATE.replace('{{DATE}}', today()).replace('{{SCOPE}}', '待填写：这套知识库覆盖的项目与范围。')
  writeFileSync(file, text, 'utf8')
  return true
}

function ensureReadme(directory) {
  const file = join(directory, 'README.md')
  if (!existsSync(file)) {
    const text = [
      '# 知识库',
      '',
      '> 由 dsh-defilade 生成。索引块由插件维护，块外内容可自由编辑。',
      '',
      '<!-- defilade:index:start -->',
      '<!-- defilade:index:end -->',
      '',
    ].join('\n')
    writeFileSync(file, text, 'utf8')
    return true
  }
  return false
}

/** Create a fresh library, or adopt an existing folder without moving a single file. */
function bootstrapKnowledgeBase(ctx, input) {
  const mode = input && input.mode === 'adopt' ? 'adopt' : 'new'
  const raw = input && typeof input.path === 'string' ? input.path.trim() : ''
  const target = raw ? resolve(raw) : knowledgeBaseDirectory(ctx)
  if (!target) return { ok: false, reason: 'no-path', detail: '没有可用的目标目录' }
  const existed = existsSync(target)
  if (mode === 'adopt' && !existed) {
    return { ok: false, reason: 'missing', detail: `目录不存在：${target}` }
  }
  const books = scanBooks(target)
  if (mode === 'adopt' && !books.length) {
    return { ok: false, reason: 'empty', detail: `${target} 里没有 Markdown 文件，改用 mode=new 新建` }
  }
  try {
    mkdirSync(target, { recursive: true })
    mkdirSync(join(target, 'imports'), { recursive: true })
  } catch (error) {
    return { ok: false, reason: 'no-access', detail: String((error && error.message) || error) }
  }
  const changes = []
  if (ensureHandbook(target)) changes.push('01-手册.md')
  if (ensureReadme(target)) changes.push('README.md')
  const library = writeLibrary(target, { label: basename(target) })
  try {
    rebuildIndex(target)
    changes.push('README 索引')
  } catch {
    /* index rebuild is best effort */
  }
  writeConfig({ knowledgeBase: target })
  return {
    ok: true,
    mode,
    path: target,
    created: !existed,
    books: scanBooks(target).filter(book => !book.index).length,
    changes,
    library,
  }
}

/* ------------------------------------------- other people's libraries: in/out */

function collectMarkdown(root, limit = 400) {
  const files = []
  const walk = (directory, depth) => {
    if (files.length >= limit || depth > 4) return
    let entries = []
    try {
      entries = readdirSync(directory, { withFileTypes: true })
    } catch {
      return
    }
    for (const entry of entries) {
      if (files.length >= limit) return
      if (entry.name.startsWith('.') || DETECT_SKIP.has(entry.name)) continue
      const full = join(directory, entry.name)
      if (entry.isDirectory()) walk(full, depth + 1)
      else if (/\.md$/i.test(entry.name)) files.push(full)
    }
  }
  walk(root, 0)
  return files
}

function psQuote(value) {
  return `'${String(value).replace(/'/g, "''")}'`
}

/** Expand a .zip into target. Uses the platform tool; no npm dependency. */
function expandArchive(archive, target) {
  if (extname(archive).toLowerCase() !== '.zip') {
    return { ok: false, reason: 'unsupported-archive', detail: '只支持 .zip；其它压缩包先解压成目录再导入' }
  }
  mkdirSync(target, { recursive: true })
  const command =
    process.platform === 'win32'
      ? {
          file: 'powershell.exe',
          args: [
            '-NoProfile',
            '-NonInteractive',
            '-Command',
            `Expand-Archive -LiteralPath ${psQuote(archive)} -DestinationPath ${psQuote(target)} -Force`,
          ],
        }
      : { file: 'unzip', args: ['-oq', archive, '-d', target] }
  const result = spawnSync(command.file, command.args, { windowsHide: true, timeout: 120000 })
  if (result.error || result.status !== 0) {
    return {
      ok: false,
      reason: 'expand-failed',
      detail: `解压失败：${(result.error && result.error.message) || (result.stderr && result.stderr.toString().slice(0, 200)) || 'unknown'}。改成目录再导入。`,
    }
  }
  return { ok: true }
}

/** Any .md anywhere under the directory? Empty shells left by a failed import have none. */
function hasMarkdownFile(directory) {
  let entries = []
  try {
    entries = readdirSync(directory, { withFileTypes: true, recursive: true })
  } catch {
    try {
      entries = readdirSync(directory, { withFileTypes: true })
    } catch {
      return false
    }
  }
  return entries.some(entry => entry.isFile() && /\.md$/i.test(entry.name))
}

/**
 * Remove imported folders that hold no Markdown at all — they only clutter the list and
 * can never take part in an integration. Every removal is logged to imports/.cleanup.json.
 */
function cleanEmptyImports(ctx) {
  const root = importsDirectory(ctx)
  if (!existsSync(root)) return { removed: [], checked: 0 }
  let names = []
  try {
    names = readdirSync(root, { withFileTypes: true })
  } catch {
    return { removed: [], checked: 0, error: 'no-access' }
  }
  const removed = []
  let checked = 0
  for (const entry of names) {
    if (!entry.isDirectory() || entry.name.startsWith('.')) continue
    checked += 1
    const path = join(root, entry.name)
    if (hasMarkdownFile(path)) continue
    let manifest = null
    try {
      manifest = JSON.parse(readFileSync(join(path, 'manifest.json'), 'utf8'))
    } catch {
      manifest = null
    }
    const record = {
      slug: entry.name,
      label: (manifest && manifest.label) || entry.name,
      source: (manifest && manifest.source) || null,
      declaredBooks: manifest ? manifest.books : null,
      removedAt: new Date().toISOString(),
      reason: '目录内没有任何 .md 文件',
    }
    try {
      rmSync(path, { recursive: true, force: true })
      removed.push(record)
    } catch (error) {
      removed.push({ ...record, reason: `删除失败：${String((error && error.message) || error)}`, failed: true })
    }
  }
  if (removed.length) {
    const logFile = join(root, '.cleanup.json')
    let log = []
    try {
      log = JSON.parse(readFileSync(logFile, 'utf8'))
      if (!Array.isArray(log)) log = []
    } catch {
      log = []
    }
    log.push(...removed)
    try {
      writeFileSync(logFile, `${JSON.stringify(log.slice(-200), null, 2)}\n`, 'utf8')
    } catch {
      /* the cleanup itself already happened */
    }
  }
  return { removed, checked }
}

/** Count .md files at any depth — used to tell "empty" from "only nested". */
function countMarkdown(directory) {
  let entries = []
  try {
    entries = readdirSync(directory, { withFileTypes: true, recursive: true })
  } catch {
    return 0
  }
  return entries.filter(entry => entry.isFile() && /\.md$/i.test(entry.name)).length
}

function listImports(ctx) {
  const root = importsDirectory(ctx)
  if (!existsSync(root)) return []
  let names = []
  try {
    names = readdirSync(root, { withFileTypes: true })
  } catch {
    return []
  }
  const items = []
  for (const entry of names) {
    if (!entry.isDirectory() || entry.name.startsWith('.')) continue
    const path = join(root, entry.name)
    let manifest = null
    try {
      manifest = JSON.parse(readFileSync(join(path, 'manifest.json'), 'utf8'))
    } catch {
      manifest = null
    }
    const books = scanBooks(path).filter(book => !book.index)
    const deepBooks = books.length ? 0 : countMarkdown(path)
    items.push({
      slug: entry.name,
      path,
      label: (manifest && manifest.label) || entry.name,
      importedAt: (manifest && manifest.importedAt) || null,
      source: (manifest && manifest.source) || null,
      books: books.length,
      deepBooks,
      nested: deepBooks > 0,
      empty: books.length === 0 && deepBooks === 0,
      lines: books.reduce((sum, book) => sum + book.lines, 0),
      readonly: existsSync(join(path, IMPORT_MARK)),
    })
  }
  items.sort((left, right) => String(right.importedAt).localeCompare(String(left.importedAt)))
  return items
}

/** Copy someone else's library into imports/<slug>-<hash>; never touches local books. */
function importLibrary(ctx, input) {
  const raw = input && typeof input.source === 'string' ? input.source.trim() : ''
  if (!raw) return { ok: false, reason: 'no-source', detail: '需要 source：目录、.zip 或单个 .md' }
  const source = resolve(raw)
  if (!existsSync(source)) return { ok: false, reason: 'missing', detail: `路径不存在：${source}` }
  const root = importsDirectory(ctx)
  try {
    mkdirSync(root, { recursive: true })
  } catch (error) {
    return { ok: false, reason: 'no-access', detail: String((error && error.message) || error) }
  }

  const hash = createHash('sha256').update(`${source}:${Date.now()}`).digest('hex').slice(0, 8)
  const label = (input && typeof input.label === 'string' && input.label.trim()) || basename(source).replace(/\.(zip|md)$/i, '')
  let slug = `${sanitizeSlug(label)}-${hash}`
  let destination = join(root, slug)
  let attempt = 2
  while (existsSync(destination)) {
    slug = `${sanitizeSlug(label)}-${hash}-${attempt}`
    destination = join(root, slug)
    attempt += 1
  }

  let staging = destination
  const stat = statSync(source)
  if (stat.isFile() && extname(source).toLowerCase() === '.zip') {
    staging = `${destination}.tmp`
    const expanded = expandArchive(source, staging)
    if (!expanded.ok) {
      try {
        rmSync(staging, { recursive: true, force: true })
      } catch {
        /* ignore */
      }
      return expanded
    }
  } else if (stat.isFile()) {
    mkdirSync(destination, { recursive: true })
    copyFileSync(source, join(destination, basename(source)))
    staging = destination
  } else {
    try {
      cpSync(source, destination, { recursive: true })
    } catch (error) {
      return { ok: false, reason: 'copy-failed', detail: String((error && error.message) || error) }
    }
  }

  const files = collectMarkdown(staging)
  if (!files.length) {
    try {
      rmSync(destination, { recursive: true, force: true })
      rmSync(staging, { recursive: true, force: true })
    } catch {
      /* ignore */
    }
    return { ok: false, reason: 'no-books', detail: '来源里没有 Markdown 文件' }
  }
  if (files.length > IMPORT_LIMIT_BOOKS) {
    return { ok: false, reason: 'too-many', detail: `导入 ${files.length} 个文件，超过上限 ${IMPORT_LIMIT_BOOKS}` }
  }
  let bytes = 0
  const manifestFiles = files.map(file => {
    const info = statSync(file)
    bytes += info.size
    return {
      name: file.slice(staging.length + 1).replace(/\\/g, '/'),
      sha256: createHash('sha256').update(readFileSync(file)).digest('hex').slice(0, 16),
      lines: readFileSync(file, 'utf8').split(/\r?\n/).length,
    }
  })
  if (bytes > IMPORT_LIMIT_BYTES) {
    return {
      ok: false,
      reason: 'too-large',
      detail: `体积 ${(bytes / 1048576).toFixed(1)} MB，超过上限 ${IMPORT_LIMIT_BYTES / 1048576} MB`,
    }
  }

  const manifest = {
    schemaVersion: KB_SCHEMA_VERSION,
    label,
    source,
    importedAt: new Date().toISOString(),
    books: files.length,
    lines: manifestFiles.reduce((sum, file) => sum + file.lines, 0),
    bytes,
    files: manifestFiles,
  }
  writeFileSync(join(destination, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`, 'utf8')
  writeFileSync(join(destination, IMPORT_MARK), '只读导入库：合并动作只读这里，永不写回。\n', 'utf8')
  if (staging !== destination) {
    try {
      rmSync(staging, { recursive: true, force: true })
    } catch {
      /* ignore */
    }
  }
  return { ok: true, slug, path: destination, label, books: files.length, lines: manifest.lines, bytes }
}

/** Prepare this machine's library for someone else to import. */
function exportLibrary(ctx, input) {
  const raw = input && typeof input.target === 'string' ? input.target.trim() : ''
  if (!raw) return { ok: false, reason: 'no-target', detail: '需要 target：导出目录' }
  const target = resolve(raw)
  const source = knowledgeBaseDirectory(ctx)
  if (!existsSync(source)) return { ok: false, reason: 'no-library', detail: `本机知识库不存在：${source}` }
  try {
    mkdirSync(target, { recursive: true })
  } catch (error) {
    return { ok: false, reason: 'no-access', detail: String((error && error.message) || error) }
  }
  let names = []
  try {
    names = readdirSync(source, { withFileTypes: true })
  } catch (error) {
    return { ok: false, reason: 'no-access', detail: String((error && error.message) || error) }
  }
  const copied = []
  for (const entry of names) {
    if (!entry.isFile() || !/\.(md|json)$/i.test(entry.name)) continue
    if (entry.name === 'library.json') continue
    try {
      copyFileSync(join(source, entry.name), join(target, entry.name))
      copied.push(entry.name)
    } catch {
      /* skip unreadable file */
    }
  }
  const books = scanBooks(source).filter(book => !book.index)
  const manifest = {
    schemaVersion: KB_SCHEMA_VERSION,
    label: (readLibrary(source) || {}).label || basename(source),
    exportedAt: new Date().toISOString(),
    books: books.length,
    lines: books.reduce((sum, book) => sum + book.lines, 0),
    files: copied,
  }
  writeFileSync(join(target, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`, 'utf8')
  return { ok: true, path: target, books: books.length, files: copied.length }
}

/* ------------------------------------------------ integrating several libraries */

const TOKEN_STOP = new Set([
  'the', 'and', 'for', 'with', 'that', 'this', 'from', '不是', '可以', '就是', '这个', '那个', '我们', '因为', '所以',
  '已经', '需要', '一个', '如果', '但是', '然后', '还是', '这样', '那样', '什么', '怎么', '没有', '现在', '时候',
])

function tokensOf(text) {
  const set = new Set()
  const lower = String(text || '').toLowerCase()
  for (const word of lower.match(/[a-z][a-z0-9_]{2,}/g) || []) {
    if (!TOKEN_STOP.has(word)) set.add(word)
  }
  for (const run of lower.match(/[\u4e00-\u9fa5]+/g) || []) {
    if (run.length === 1) {
      set.add(run)
      continue
    }
    for (let index = 0; index + 2 <= run.length; index += 1) set.add(run.slice(index, index + 2))
  }
  return set
}

function jaccard(left, right) {
  if (!left.size || !right.size) return 0
  let shared = 0
  for (const value of left) if (right.has(value)) shared += 1
  return shared / (left.size + right.size - shared)
}

function readBookText(directory, book) {
  try {
    return readFileSync(join(directory, book.file), 'utf8')
  } catch {
    return ''
  }
}

function contentLines(text) {
  return text
    .split(/\r?\n/)
    .map(line => line.replace(/^[\s>#*+\-0-9.、（）()]+/, '').replace(/\s+/g, ' ').trim())
    .filter(line => line.length >= 12)
    .filter(line => !/^\|/.test(line) && !/\|\s*\*{0,2}$/.test(line))
    .filter(line => !/^(版本|更新|来源|生成时间|状态|路径)\s*[:：]?\s/.test(line))
    .filter(line => !/^(https?:\/\/|`{3})/.test(line))
}

function lineKey(line) {
  return line.slice(0, 80).toLowerCase()
}

/** Every library that can take part in an integration, local one first. */
function librarySources(ctx) {
  const localPath = knowledgeBaseDirectory(ctx)
  const sources = [
    {
      slug: 'local',
      label: (readLibrary(localPath) || {}).label || basename(localPath),
      path: localPath,
      local: true,
      books: scanBooks(localPath).filter(book => !book.index),
    },
  ]
  for (const imported of listImports(ctx)) {
    sources.push({ ...imported, local: false, books: scanBooks(imported.path).filter(book => !book.index) })
  }
  return sources
}

/** Group imported books under the local book they overlap with, and flag conflicts. */
function buildIntegrationReport(ctx) {
  const sources = librarySources(ctx)
  const local = sources.find(source => source.local)
  const imported = sources.filter(source => !source.local)
  if (!local) return { ok: false, reason: 'no-library', detail: '本机没有知识库' }
  if (!imported.length) {
    return { ok: true, clusters: [], empty: true, note: '还没有导入别人的知识库：先「导入他人知识库」再整合。' }
  }

  const localIndex = local.books.map(book => {
    const text = readBookText(local.path, book)
    return {
      book,
      text,
      tokens: tokensOf(text.slice(0, 12000)),
      titleTokens: tokensOf(book.title),
      keys: new Set(contentLines(text).map(lineKey)),
    }
  })

  const incoming = []
  for (const source of imported) {
    for (const book of source.books) {
      const text = readBookText(source.path, book)
      incoming.push({
        source,
        book,
        text,
        tokens: tokensOf(text.slice(0, 12000)),
        titleTokens: tokensOf(book.title),
        keys: new Set(contentLines(text).map(lineKey)),
      })
    }
  }

  const clusters = []
  const claimed = new Set()
  for (const anchor of localIndex) {
    const matches = []
    for (const item of incoming) {
      const similarity =
        0.6 * jaccard(anchor.titleTokens, item.titleTokens) + 0.4 * jaccard(anchor.tokens, item.tokens)
      if (similarity < INTEGRATE_THRESHOLD) continue
      claimed.add(`${item.source.slug}/${item.book.file}`)
      matches.push({ item, similarity })
    }
    if (!matches.length) continue
    clusters.push(makeCluster(`cluster-${clusters.length + 1}`, anchor, matches))
  }

  const leftovers = incoming.filter(item => !claimed.has(`${item.source.slug}/${item.book.file}`))
  if (leftovers.length) {
    clusters.push(makeCluster(`cluster-${clusters.length + 1}`, null, leftovers.map(item => ({ item, similarity: 0 }))))
  }

  return {
    ok: true,
    threshold: INTEGRATE_THRESHOLD,
    sources: sources.map(source => ({ slug: source.slug, label: source.label, local: Boolean(source.local), books: source.books.length })),
    clusters,
    empty: clusters.length === 0,
  }
}

/** Split one book into heading blocks so an integration moves whole sections, never single lines. */
function splitByHeading(text) {
  const { lines, fence } = splitFences(text)
  const blocks = []
  let current = { heading: '', body: [] }
  const flush = () => {
    const body = current.body.join('\n').trim()
    if (body) blocks.push({ heading: current.heading, body })
  }
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index]
    const isHeading = !fence[index] && /^#{1,3}\s+/.test(line.trim())
    if (isHeading) {
      flush()
      current = { heading: line.trim().replace(/^#+\s*/, ''), body: [] }
      continue
    }
    current.body.push(line)
  }
  flush()
  return blocks
}

function makeCluster(id, anchor, matches) {
  const localKeys = anchor ? anchor.keys : new Set()
  const seen = new Set()
  const additions = []
  const conflicts = []
  const sectionBlocks = []
  let overlap = 0

  for (const { item, similarity } of matches) {
    const from = `${item.source.label}/${item.book.file}`
    for (const block of splitByHeading(item.text)) {
      const fresh = []
      for (const line of contentLines(block.body)) {
        const key = lineKey(line)
        if (!key || seen.has(key)) continue
        seen.add(key)
        if (localKeys.has(key)) {
          overlap += 1
          continue
        }
        const superseded = SUPERSEDED_CLAIMS.find(claim => claim.pattern.test(line))
        if (superseded) {
          conflicts.push({ line, reason: superseded.note, from, section: block.heading })
          continue
        }
        fresh.push(line)
        additions.push({ line, from, slug: item.source.slug, file: item.book.file, section: block.heading })
      }
      if (fresh.length) {
        sectionBlocks.push({
          heading: block.heading,
          from,
          slug: item.source.slug,
          file: item.book.file,
          body: block.body,
          freshLines: fresh.length,
          similarity: Number(similarity.toFixed(2)),
        })
      }
    }
  }

  return {
    id,
    title: anchor ? anchor.book.title : matches[0].item.book.title,
    local: anchor ? anchor.book.file : null,
    localNumber: anchor ? anchor.book.number : null,
    imports: matches.map(({ item, similarity }) => ({
      slug: item.source.slug,
      label: item.source.label,
      file: item.book.file,
      title: item.book.title,
      similarity: Number(similarity.toFixed(2)),
    })),
    overlap,
    additions: additions.slice(0, 400),
    conflicts: conflicts.slice(0, 50),
    sectionBlocks: sectionBlocks.slice(0, 40),
    action: conflicts.length ? 'conflict' : additions.length ? 'append' : 'skip',
    appendCount: additions.length,
    conflictCount: conflicts.length,
  }
}

function readIntegrateState(ctx) {
  const file = join(importsDirectory(ctx), '.integrated.json')
  if (!existsSync(file)) return {}
  try {
    return JSON.parse(readFileSync(file, 'utf8'))
  } catch {
    return {}
  }
}

function writeIntegrateState(ctx, state) {
  try {
    mkdirSync(importsDirectory(ctx), { recursive: true })
    writeFileSync(join(importsDirectory(ctx), '.integrated.json'), `${JSON.stringify(state, null, 2)}\n`, 'utf8')
  } catch {
    /* state is a convenience, not a requirement */
  }
}

/** Books of an imported library that produced no cluster at all — silent loss is a defect. */
function findUncoveredBooks(ctx, slugs, clusters) {
  const covered = new Set()
  for (const cluster of clusters) for (const item of cluster.imports) covered.add(`${item.slug}/${item.file}`)
  const missing = []
  for (const slug of slugs) {
    const imported = listImports(ctx).find(item => item.slug === slug)
    if (!imported) continue
    for (const book of scanBooks(imported.path).filter(book => !book.index)) {
      if (!covered.has(`${slug}/${book.file}`)) missing.push({ slug, file: book.file, lines: book.lines, title: book.title })
    }
  }
  return missing
}

function renderIntegrationReport(report, clusters, extra) {
  const lines = []
  const at = new Date().toISOString()
  const slugs = [...new Set(clusters.flatMap(cluster => cluster.imports.map(item => item.slug)))]
  const labels = [...new Set(clusters.flatMap(cluster => cluster.imports.map(item => item.label)))]
  const books = [...new Set(clusters.flatMap(cluster => cluster.imports.map(item => item.file)))]
  const totalLines = clusters.reduce((sum, cluster) => sum + cluster.additions.length, 0)

  lines.push(`# 整合报告：${labels.join('、') || '导入库'}`)
  lines.push('')
  lines.push(`> 生成 ${at} ｜ source: ${slugs.join(', ')}`)
  lines.push(`> 涉及 ${books.length} 个来册文件 ｜ 可并入条目 ${totalLines} 条 ｜ 冲突 ${clusters.reduce((sum, c) => sum + c.conflictCount, 0)} 条`)
  lines.push('')
  lines.push('这是一份**只读报告**。整合不会往知识库根目录写任何新册；原库已整份归档到 `外部参考/`，本文件落在 `_archive/`。')
  lines.push('')

  lines.push('## 一、建议并入（按本机目标册归组）')
  lines.push('')
  const withLocal = clusters.filter(cluster => cluster.local && cluster.appendCount)
  if (!withLocal.length) lines.push('- 没有可并入本机册的内容')
  for (const cluster of withLocal) {
    lines.push(`### → ${cluster.local}（${cluster.title}）`)
    lines.push('')
    lines.push(`相似度最高 ${cluster.imports[0] ? cluster.imports[0].similarity : '—'} ｜ 重叠 ${cluster.overlap} 条 ｜ 可并入 ${cluster.appendCount} 条 ｜ 冲突 ${cluster.conflictCount} 条`)
    lines.push('')
    for (const block of cluster.sectionBlocks.slice(0, 10)) {
      const heading = block.heading ? `§${block.heading}` : '（无标题段）'
      lines.push(`- ${block.file} ${heading} · 新条目 ${block.freshLines} 条 · 相似度 ${block.similarity}`)
    }
    lines.push('')
  }

  lines.push('## 二、建议新建册（本机没有同主题）')
  lines.push('')
  const orphans = clusters.filter(cluster => !cluster.local && cluster.appendCount)
  if (!orphans.length) lines.push('- 无')
  for (const cluster of orphans) {
    lines.push(`- ${cluster.title}：${cluster.appendCount} 条，来自 ${cluster.imports.map(item => item.file).join('、')}`)
    for (const block of cluster.sectionBlocks.slice(0, 6)) {
      lines.push(`  - ${block.file} ${block.heading ? `§${block.heading}` : '（无标题段）'} · ${block.freshLines} 条`)
    }
  }
  lines.push('')

  lines.push('## 三、与你现有结论冲突（需实测，不会自动写入）')
  lines.push('')
  const conflictRows = clusters.flatMap(cluster => cluster.conflicts)
  if (!conflictRows.length) lines.push('- 无')
  for (const row of conflictRows.slice(0, 30)) {
    lines.push(`- ${row.reason} ｜ ${row.line.slice(0, 90)} ｜ 来源 ${row.from}${row.section ? ` §${row.section}` : ''}`)
  }
  lines.push('')

  if (extra.missing && extra.missing.length) {
    lines.push('## 四、未产出任何条目的来册（必须人工确认，可能有内容被静默丢掉）')
    lines.push('')
    for (const item of extra.missing) lines.push(`- ${item.file}（${item.lines} 行）· ${item.title || ''}`)
    lines.push('')
  }

  lines.push('## 五、原库索引（供人直接读）')
  lines.push('')
  for (const cluster of clusters) {
    for (const item of cluster.imports) {
      lines.push(`- ${item.label} / ${item.file} · ${item.title} · 相似度 ${item.similarity}`)
    }
  }
  lines.push('')
  lines.push('## 六、归档位置')
  lines.push('')
  if (extra.copied.length) lines.push(`- 原库整份复制：\`外部参考/${extra.copied.join('`、`外部参考/')}\``)
  if (extra.skipped.length) lines.push(`- 已存在或跳过：${extra.skipped.map(item => item.slug).join('、')}`)
  lines.push(`- 本报告：\`_archive/integrate-${extra.stamp}/REPORT.md\``)
  lines.push('')
  return lines.join('\n')
}

/** Archive the source and leave one readable report; never writes a new book into the library root. */
function applyIntegration(ctx, picks, options) {
  const directory = knowledgeBaseDirectory(ctx)
  const report = buildIntegrationReport(ctx)
  if (!report.ok) return report
  const wanted = new Set((Array.isArray(picks) ? picks : []).filter(value => typeof value === 'string'))
  if (!wanted.size) return { ok: false, reason: 'nothing-picked', detail: '没有勾选任何簇' }

  const clusters = report.clusters.filter(cluster => wanted.has(cluster.id))
  if (!clusters.length) return { ok: false, reason: 'unknown-picks', detail: '勾选的簇不存在，重新生成报告' }
  const slugs = [...new Set(clusters.flatMap(cluster => cluster.imports.map(item => item.slug)))]
  const stamp = stampNow()
  const archiveDir = join(directory, '_archive', `integrate-${stamp}`)
  const referenceRoot = join(directory, '外部参考')

  try {
    mkdirSync(archiveDir, { recursive: true })
  } catch (error) {
    return { ok: false, reason: 'no-access', detail: String((error && error.message) || error) }
  }

  const copied = []
  const skipped = []
  for (const slug of slugs) {
    const imported = listImports(ctx).find(item => item.slug === slug)
    if (!imported) {
      skipped.push({ slug, reason: 'missing-import' })
      continue
    }
    const target = join(referenceRoot, slug)
    if (existsSync(target)) {
      skipped.push({ slug, reason: 'already-archived' })
      continue
    }
    try {
      cpSync(imported.path, target, {
        recursive: true,
        filter: source => !source.endsWith(IMPORT_MARK) && !source.endsWith('manifest.json'),
      })
      copied.push(slug)
    } catch (error) {
      skipped.push({ slug, reason: 'copy-failed', detail: String((error && error.message) || error) })
    }
  }

  const missing = findUncoveredBooks(ctx, slugs, clusters)
  const text = renderIntegrationReport(report, clusters, { copied, skipped, stamp, missing })
  const reportFile = join(archiveDir, 'REPORT.md')
  writeFileSync(reportFile, text, 'utf8')

  // Optional whole-section merge, only when explicitly asked.
  const merged = []
  if (options && options.merge) {
    const backupDir = join(directory, '.defilade-backups', `integrate-${stamp}`)
    for (const cluster of clusters) {
      if (!cluster.local) continue
      const target = join(directory, cluster.local)
      if (!existsSync(target)) continue
      const blocks = cluster.sectionBlocks.filter(block => block.freshLines > 0)
      if (!blocks.length) continue
      const body = blocks
        .map(block => {
          const heading = block.heading ? `### 并入 ${block.file} §${block.heading}` : `### 并入 ${block.file}`
          return `${heading}\n\n> 来源：${block.from} ｜ 相似度 ${block.similarity}\n\n${block.body}\n`
        })
        .join('\n')
      try {
        mkdirSync(backupDir, { recursive: true })
        copyFileSync(target, join(backupDir, cluster.local))
        const current = readFileSync(target, 'utf8')
        writeFileSync(
          target,
          `${current.trimEnd()}\n\n## 并入 · ${today()} · 来源 ${[...new Set(cluster.imports.map(item => item.label))].join('、')}\n\n${body}`,
          'utf8',
        )
        merged.push({ file: cluster.local, sections: blocks.length, lines: blocks.reduce((sum, block) => sum + block.freshLines, 0) })
      } catch (error) {
        skipped.push({ slug: cluster.local, reason: 'merge-failed', detail: String((error && error.message) || error) })
      }
    }
    if (merged.length) {
      try {
        rebuildIndex(directory)
      } catch {
        /* best effort */
      }
    }
  }

  const state = readIntegrateState(ctx)
  for (const slug of slugs) state[slug] = { at: new Date().toISOString(), report: reportFile, merge: Boolean(options && options.merge) }
  writeIntegrateState(ctx, state)
  writeLibrary(directory, { lastIntegratedAt: new Date().toISOString() })

  return {
    ok: true,
    report: reportFile,
    reference: referenceRoot,
    copied,
    skipped,
    missing,
    merged,
    applied: merged,
  }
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
/* ------------------------------------------------ audit: reference layer */

const LINK_RE = /\]\(([^)\s]+?\.md)(#[^)]*)?\)/g
const SECTION_REF_RE = /第\s*([一二三四五六七八九十百零两\d]+)\s*册[^\n。，]{0,14}?§\s*(\d+(?:\.\d+)*)/g
const TITLE_NUMBER_RE = /^(.*?)[（(]\s*第\s*([一二三四五六七八九十百零两\d]+)\s*册\s*[）)]\s*$/

function numberOfFile(file) {
  const match = /^(\d{1,2})/.exec(String(file || ''))
  return match ? Number(match[1]) : null
}

/** Links, cross-book section references, fences, numbering gaps, duplicate blocks. */
function auditDeep(directory, books, contents) {
  const issues = []
  const listed = books.filter(book => !book.index)
  const sections = new Map()
  for (const [file, text] of contents) sections.set(file, sectionNumbers(text))

  const byNumber = new Map()
  for (const book of listed) {
    if (book.number === null) continue
    if (/附/.test(book.file)) continue
    const bucket = byNumber.get(book.number) || []
    bucket.push(book.file)
    byNumber.set(book.number, bucket)
  }

  for (const book of listed) {
    const text = contents.get(book.file) || ''
    const { unbalanced, quoteInside } = splitFences(text)

    for (const match of text.matchAll(LINK_RE)) {
      const target = match[1]
      if (/^[a-z]+:/i.test(target)) continue
      const relative = target.replace(/^\.\//, '')
      if (!existsSync(join(directory, relative))) {
        issues.push({
          kind: 'broken-link',
          level: 'warn',
          file: book.file,
          title: book.title,
          detail: `链接指向不存在的 ${relative}`,
          target: relative,
        })
      }
    }

    if (unbalanced) {
      issues.push({ kind: 'fence-unbalanced', level: 'warn', file: book.file, title: book.title, detail: '代码围栏 ``` 数量为奇数，未闭合' })
    }
    if (quoteInside.length) {
      issues.push({
        kind: 'fence-quote',
        level: 'info',
        file: book.file,
        title: book.title,
        detail: `代码块内第 ${quoteInside.slice(0, 3).join('、')} 行混入 \`> \` 引用行，可能把代码截断`,
        lines: quoteInside,
      })
    }

    for (const match of text.matchAll(SECTION_REF_RE)) {
      const number = chineseNumber(match[1])
      const section = match[2]
      if (number <= 0) continue
      const targets = byNumber.get(number) || []
      if (!targets.length) continue
      if (targets.some(file => (sections.get(file) || new Set()).has(section))) continue
      const owner = [...sections.entries()]
        .filter(([file, set]) => set.has(section) && file !== book.file)
        .map(([file]) => file)
        .sort((left, right) => numberOfFile(left) - numberOfFile(right))[0]
      issues.push({
        kind: 'section-ref',
        level: 'warn',
        file: book.file,
        title: book.title,
        detail: `引用「第${match[1]}册 §${section}」，但第${match[1]}册没有这一节${owner ? `（§${section} 在 ${owner}）` : ''}`,
        number,
        section,
        candidate: owner || null,
      })
    }

    if (book.number !== null) {
      const match = TITLE_NUMBER_RE.exec(book.title || '')
      if (match) {
        const claimed = chineseNumber(match[2])
        if (claimed > 0 && claimed !== book.number) {
          issues.push({
            kind: 'title-number',
            level: 'warn',
            file: book.file,
            title: book.title,
            detail: `标题自称第 ${claimed} 册，文件名是 ${book.number}`,
            claimed,
            actual: book.number,
          })
        }
      }
    }
  }

  // Numbering gaps (attachments excluded).
  const numbers = [...byNumber.keys()].sort((left, right) => left - right)
  const top = numbers.length ? numbers[numbers.length - 1] : 0
  const holes = []
  for (let value = 1; value <= top; value += 1) if (!byNumber.has(value)) holes.push(value)
  if (holes.length) {
    issues.push({ kind: 'number-gap', level: 'info', file: '—', title: '册号连续性', detail: `编号 ${holes.join('、')} 空缺（共到 ${top}）`, holes })
  }

  // Index block: links inside it must exist, and every book must be listed.
  const readmeBook = books.find(book => book.index)
  if (readmeBook) {
    const text = contents.get(readmeBook.file) || ''
    const start = text.indexOf(INDEX_START)
    const end = text.indexOf(INDEX_END)
    if (start >= 0 && end > start) {
      const block = text.slice(start, end)
      const seen = new Set()
      for (const match of block.matchAll(LINK_RE)) {
        const target = match[1]
        if (/^[a-z]+:/i.test(target)) continue
        if (!existsSync(join(directory, target))) seen.add(target)
      }
      if (seen.size) {
        issues.push({
          kind: 'index-ghost',
          level: 'warn',
          file: readmeBook.file,
          title: 'README',
          detail: `索引块里 ${seen.size} 条链接指向不存在的文件：${[...seen].slice(0, 5).join('、')}${seen.size > 5 ? ' …' : ''}`,
          ghosts: [...seen],
        })
      }
      const missing = listed.filter(book => !block.includes(book.file))
      if (missing.length) {
        issues.push({
          kind: 'unindexed',
          level: 'info',
          file: readmeBook.file,
          title: 'README',
          detail: `索引块漏登 ${missing.length} 册：${missing.slice(0, 5).map(book => book.file).join('、')}${missing.length > 5 ? ' …' : ''}`,
          missing: missing.map(book => book.file),
        })
      }
    }
  }

  // Duplicate paragraphs across books (3-line windows, whitespace-normalised).
  const signatures = new Map()
  for (const [file, text] of contents) {
    const { lines, fence } = splitFences(text)
    const prose = lines.map((line, index) => (fence[index] ? '' : line.replace(/\s+/g, ' ').trim()))
    for (let index = 0; index + 3 <= prose.length; index += 1) {
      const window = prose.slice(index, index + 3).join('|')
      if (window.replace(/\|/g, '').length < 60) continue
      const bucket = signatures.get(window) || new Set()
      bucket.add(file)
      signatures.set(window, bucket)
    }
  }
  const duplicates = []
  let duplicatedWindows = 0
  for (const [window, files] of signatures) {
    if (files.size < 2) continue
    duplicatedWindows += 1
    if (duplicates.length < 5) duplicates.push({ snippet: window.split('|').find(Boolean) || '', files: [...files] })
  }
  if (duplicatedWindows) {
    issues.push({
      kind: 'duplicate-block',
      level: 'warn',
      file: '—',
      title: '跨册重复',
      detail: `${duplicatedWindows} 处 3 行片段在多个册子里重复出现`,
      duplicates,
    })
  }

  return issues
}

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

  issues.push(...auditDeep(directory, books, contents))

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
    },    profile: {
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
  'fix-link',
  'fix-section-ref',
  'fix-title-number',
  'fix-fence',
  'fix-fence-quote',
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
/** Find the book a dead link most likely meant: same name, same stem, same title. */
function findLinkCandidate(directory, target) {
  const books = scanBooks(directory)
  const base = basename(target).toLowerCase()
  const exact = books.find(book => book.file.toLowerCase() === base)
  if (exact) return exact.file
  const stem = basename(target).replace(/\.md$/i, '').replace(/^\d{1,2}-/, '').toLowerCase()
  if (!stem) return null
  const byStem = books.filter(book => book.file.replace(/\.md$/i, '').replace(/^\d{1,2}-/, '').toLowerCase() === stem)
  if (byStem.length === 1) return byStem[0].file
  const byTitle = books.filter(book => String(book.title || '').toLowerCase().includes(stem))
  if (byTitle.length === 1) return byTitle[0].file
  return null
}

function autoFixItem(issue, directory) {
  const reference = (/([^\s`|，、（）()"']+\.md)/.exec(issue.detail || '') || [])[1] || ''

  if (issue.kind === 'broken-link' && issue.target) {
    const candidate = findLinkCandidate(directory, issue.target)
    if (!candidate) return null
    return {
      kind: 'fix-link',
      file: issue.file,
      target: issue.target,
      value: candidate,
      title: '改指到现存册子',
      detail: `把链接 ${issue.target} 改成 ${candidate}`,
      steps: [`在 ${issue.file} 里把 ${issue.target} 换成 ${candidate}`, '改完点重建索引，让体检确认链接不再失效'],
      editable: true,
      level: 'warn',
      enabled: true,
    }
  }

  if (issue.kind === 'section-ref' && issue.candidate) {
    const ownerNumber = numberOfFile(issue.candidate)
    return {
      kind: 'fix-section-ref',
      file: issue.file,
      value: ownerNumber ? `第${ownerNumber}册` : issue.candidate,
      number: issue.number,
      section: issue.section,
      title: '修正节号引用',
      detail: `§${issue.section} 实际在 ${issue.candidate}，把「第${issue.number}册」改成 ${ownerNumber ? `第${ownerNumber}册` : issue.candidate}`,
      steps: [`在 ${issue.file} 里搜索 §${issue.section}，把前面的册号改成 ${ownerNumber ? `第${ownerNumber}册` : issue.candidate}`],
      editable: true,
      level: 'warn',
      enabled: true,
    }
  }

  if (issue.kind === 'title-number') {
    return {
      kind: 'fix-title-number',
      file: issue.file,
      value: `（第 ${issue.actual} 册）`,
      title: '对齐标题册号',
      detail: `标题写第 ${issue.claimed} 册，文件名是 ${issue.actual}，按文件名改标题`,
      steps: [`把 ${issue.file} 的一级标题尾部改成「（第 ${issue.actual} 册）」`],
      editable: true,
      level: 'warn',
      enabled: true,
    }
  }

  if (issue.kind === 'fence-unbalanced') {
    return {
      kind: 'fix-fence',
      file: issue.file,
      title: '补代码围栏',
      detail: '在文件末尾补一行 ``` 关闭未闭合的代码块',
      steps: ['在文件末尾补 ``` ', '确认代码块内的内容没有被当成正文'],
      editable: false,
      level: 'warn',
      enabled: true,
    }
  }

  if (issue.kind === 'fence-quote' && Array.isArray(issue.lines) && issue.lines.length) {
    return {
      kind: 'fix-fence-quote',
      file: issue.file,
      value: issue.lines.join(','),
      title: '移出被围栏吞掉的行',
      detail: `把代码块内第 ${issue.lines.slice(0, 5).join('、')} 行的 \`> …\` 移到围栏之后`,
      steps: ['把这几行从代码块里移出，放到代码块结束围栏之后', '确认代码本身完整'],
      editable: false,
      level: 'info',
      enabled: true,
    }
  }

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
    if (
      ![
        'broken-reference',
        'thin',
        'unnumbered',
        'index-ghost',
        'broken-link',
        'section-ref',
        'title-number',
        'fence-unbalanced',
        'fence-quote',
        'number-gap',
        'duplicate-block',
      ].includes(issue.kind)
    )
      continue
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
    if (typeof item.file !== 'string' || !item.ref) {
      if (typeof item.file === 'string') changes.push({ kind: item.kind, file: item.file, skipped: '缺少必要字段：ref' })
      continue
    }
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

  // Real repairs: rewrite a dead link, a wrong section reference, a mismatched title, a broken fence.
  const REPAIR_KINDS = ['fix-link', 'fix-section-ref', 'fix-title-number', 'fix-fence', 'fix-fence-quote']
  for (const item of wanted) {
    if (!item || !REPAIR_KINDS.includes(item.kind) || typeof item.file !== 'string') continue
    const missingField =
      item.kind === 'fix-link' && (!item.target || !item.value)
        ? 'target/value'
        : item.kind === 'fix-section-ref' && (!item.number || !item.section || !item.value)
          ? 'number/section/value'
          : item.kind === 'fix-fence-quote' && !item.value
            ? 'value'
            : ''
    if (missingField) {
      changes.push({ kind: item.kind, file: item.file, skipped: `缺少必要字段：${missingField}` })
      continue
    }
    const file = join(directory, item.file)
    if (!existsSync(file)) continue
    let text = ''
    try {
      text = readFileSync(file, 'utf8')
    } catch {
      continue
    }
    const before = text
    let next = text

    if (item.kind === 'fix-link' && item.target && item.value) {
      const from = String(item.target)
      const to = String(item.value)
      next = next.split(`](${from})`).join(`](${to})`)
      next = next.split(`](${from}#`).join(`](${to}#`)
    }

    if (item.kind === 'fix-section-ref' && item.number && item.section && item.value) {
      const section = String(item.section).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      const pattern = new RegExp(
        `第\\s*[一二三四五六七八九十百零两\\d]+\\s*册([^\\n。，§]{0,10}?)§\\s*${section}(?![0-9.])`,
        'g',
      )
      next = next.replace(pattern, `${item.value}$1§${item.section}`)
    }

    if (item.kind === 'fix-title-number' && item.value) {
      const lines = next.split(/\r?\n/)
      for (let index = 0; index < lines.length; index += 1) {
        if (!lines[index].startsWith('# ')) continue
        lines[index] = lines[index].replace(/[（(]\s*第\s*[一二三四五六七八九十百零两\d]+\s*册\s*[）)]\s*$/, String(item.value))
        break
      }
      next = lines.join('\n')
    }

    if (item.kind === 'fix-fence') {
      const opened = (next.match(/^(`{3,}|~{3,})/gm) || []).length
      if (opened % 2 === 1) next = `${next.replace(/\s*$/, '')}\n\`\`\`\n`
    }

    if (item.kind === 'fix-fence-quote' && item.value) {
      const wantedLines = new Set(String(item.value).split(',').map(value => Number(value)))
      const info = splitFences(next)
      const lines = info.lines.slice()
      const moved = []
      for (let index = 0; index < lines.length; index += 1) {
        if (!wantedLines.has(index + 1)) continue
        moved.push(lines[index].trim())
        lines[index] = ''
      }
      if (moved.length) {
        next = `${lines.join('\n').replace(/\n{3,}/g, '\n\n').replace(/\s*$/, '')}\n\n${moved.join('\n')}\n`
      }
    }

    if (next === before) continue
    backup(item.file)
    writeFileSync(file, next, 'utf8')
    changes.push({ kind: item.kind, file: item.file, value: item.value })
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
      library: readLibrary(knowledgeBase),
      cleanup: cleanEmptyImports(ctx),
      imports: listImports(ctx),
      importsPath: importsDirectory(ctx),
      empty: books.filter(book => !book.index).length === 0,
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

  if (tail === 'detect') {
    if (!requirePost(req, res)) return
    const body = await readJsonBody(req)
    sendJson(res, 200, detectKnowledgeBase(ctx, typeof body.root === 'string' ? body.root : ''))
    return
  }

  if (tail === 'bootstrap') {
    if (!requirePost(req, res)) return
    const body = await readJsonBody(req)
    const result = bootstrapKnowledgeBase(ctx, { path: body.path, mode: body.mode })
    sendJson(res, result.ok ? 200 : 400, result)
    return
  }

  if (tail === 'import') {
    if (!requirePost(req, res)) return
    const body = await readJsonBody(req)
    const result = importLibrary(ctx, { source: body.source, label: body.label })
    sendJson(res, result.ok ? 200 : 400, result)
    return
  }

  if (tail === 'export') {
    if (!requirePost(req, res)) return
    const body = await readJsonBody(req)
    const result = exportLibrary(ctx, { target: body.target })
    sendJson(res, result.ok ? 200 : 400, result)
    return
  }

  if (tail === 'integrate' || tail === 'integrate/apply') {
    if (!requirePost(req, res)) return
    const body = await readJsonBody(req)
    if (tail === 'integrate/apply' || body.confirm === true) {
      const result = applyIntegration(ctx, body.picks, { merge: body.merge === true })
      sendJson(res, result.ok ? 200 : 400, result)
      return
    }
    sendJson(res, 200, buildIntegrationReport(ctx))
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

  if (tail === 'update/check') {
    const force = url.searchParams.get('force') === '1'
    sendJson(res, 200, await checkUpdate(ctx, { force }))
    return
  }

  if (tail === 'update/download') {
    if (!requirePost(req, res)) return
    const body = await readJsonBody(req)
    const result = await downloadUpdate(ctx, body)
    sendJson(res, result.ok ? 200 : 400, result)
    return
  }

  if (tail === 'update/apply') {
    if (!requirePost(req, res)) return
    const body = await readJsonBody(req)
    const result = applyUpdate(ctx, body)
    sendJson(res, result.ok ? 200 : 400, result)
    return
  }

  if (tail === 'update/rollback') {
    if (!requirePost(req, res)) return
    const result = rollbackUpdate()
    sendJson(res, result.ok ? 200 : 400, result)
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
      enum: [
        'status',
        'list',
        'read',
        'search',
        'digest',
        'sync',
        'promote',
        'undo-promote',
        'prune',
        'audit',
        'fix',
        'slots',
        'capture',
        'detect',
        'bootstrap',
        'import',
        'export',
        'integrate',
        'version',
        'check-update',
        'update',
      ],
      description:
        'status: activation + knowledge base summary. list: every book with version and topic. read: one book by number or file name. search: keyword across all books. digest: write this conversation\'s Defilade-related experience into the draft inbox. promote: turn one draft into a numbered, indexed book of the library. audit: full-library health and currency check. fix: without `confirm` returns a repair plan (metadata, numbering, archiving, index); with `confirm: true` applies it after backing the files up. slots: workflow slots. capture: append `notes` to the draft inbox. detect: scan this machine for existing Markdown knowledge bases (pass `root` to narrow the scan). bootstrap: create (`mode: new`) or adopt (`mode: adopt`) a library at `path`. import: copy someone else\'s library (directory, .zip or one .md) into imports/ under `source`. export: copy this library to `target` so another person can import it. integrate: without `confirm` returns an integration report across the local and imported libraries; with `confirm: true` and `picks` applies the chosen clusters to local books.',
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
    root: { type: 'string', description: 'Directory to narrow the detect scan to; omit to scan the usual places.' },
    path: { type: 'string', description: 'Target directory for bootstrap. Omit to use the configured knowledge base.' },
    mode: { type: 'string', enum: ['new', 'adopt'], description: 'bootstrap: new creates a fresh library; adopt takes over an existing folder without moving files.' },
    source: { type: 'string', description: 'import: path to a directory, .zip or single .md holding someone else\'s library.' },
    target: { type: 'string', description: 'export: directory to write the shareable copy into.' },
    label: { type: 'string', description: 'import: human readable name for the imported library.' },
    picks: {
      type: 'array',
      items: { type: 'string' },
      description: 'integrate: cluster ids (from the report) to apply. Only these local books are touched.',
    },
    merge: {
      type: 'boolean',
      description: 'integrate: false (default) writes only a report plus an archive copy of the source library; true also merges the chosen clusters as whole sections into local books (backed up first).',
    },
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

      if (action === 'version') {
        const local = localPlugin()
        const state = readUpdateState()
        const lines = [
          '## 当前版本',
          `- ${local.name} v${local.version}`,
          `- 目录：${local.directory}`,
          `- 上次检查：${state.checkedAt || '从未'}`,
        ]
        if (state.installed) lines.push(`- 已安装更新：v${state.installed.version}（备份 ${state.installed.backup}）`)
        const downloaded = listDownloaded(String)
        if (downloaded.length) lines.push(`- 已下载待安装：${downloaded.join('、')}`)
        return { ok: true, text: lines.join('\n'), version: local.version }
      }

      if (action === 'check-update') {
        const result = await checkUpdate(ctx, { force: true })
        if (!result.ok) {
          return { ok: false, reason: 'check-failed', text: `检查失败：${result.error || '未知原因'}（仓库 ${result.repo}）` }
        }
        const lines = [
          '## 版本检查',
          `- 当前：v${result.current}`,
          `- 最新：v${result.latest}（来源 ${result.source}）`,
          result.hasUpdate ? '- 结论：有新版本' : '- 结论：已是最新',
        ]
        if (result.hasUpdate) {
          lines.push(`- 包：${result.asset ? result.asset.name : 'codeload tar.gz'}`)
          if (result.url) lines.push(`- 发布页：${result.url}`)
        }
        if (result.notes) lines.push('', ...result.notes.split('\n').slice(0, 8).map(line => `  ${line}`))
        return { ok: true, text: lines.join('\n'), latest: result.latest, hasUpdate: result.hasUpdate }
      }

      if (action === 'update') {
        if (input.confirm === true) {
          const applied = applyUpdate(ctx, { version: input.version, confirm: true })
          if (!applied.ok) return { ok: false, reason: applied.reason, text: `安装失败：${applied.detail || applied.reason}` }
          return {
            ok: true,
            text: [
              `## 已安装 v${applied.version}（原 v${applied.from}）`,
              `- 备份：${applied.backup}`,
              `- 替换：${applied.replaced.join('、')}`,
              `- ${applied.detail}`,
            ].join('\n'),
            version: applied.version,
          }
        }
        const checked = await checkUpdate(ctx, { force: true })
        if (!checked.ok) return { ok: false, reason: 'check-failed', text: `检查失败：${checked.error || '未知原因'}` }
        if (!checked.hasUpdate) return { ok: true, text: `## 已是最新\n- 当前 v${checked.current}，远端 v${checked.latest}` }
        const downloaded = await downloadUpdate(ctx, { version: checked.latest })
        if (!downloaded.ok) return { ok: false, reason: downloaded.reason, text: `下载失败：${downloaded.detail}` }
        const plan = applyUpdate(ctx, { version: checked.latest, confirm: false })
        return {
          ok: true,
          text: [
            `## 发现新版本 v${checked.latest}（当前 v${checked.current}）`,
            `- 已下载并校验：${downloaded.path}`,
            plan.blocker ? `- ⚠ ${plan.blocker}` : `- 可以安装：${plan.willOverwrite}`,
            '- 安装需要你确认：再调一次 update 并带 confirm=true',
          ].join('\n'),
          version: checked.latest,
        }
      }

      if (action === 'detect') {
        const result = detectKnowledgeBase(ctx, input.root)
        if (result.empty) {
          return { ok: true, text: `## 本机知识库识别\n- 扫描 ${result.scanned} 个目录，没有发现 Markdown 知识集群\n- 用 bootstrap（mode=new）新建一个，或把 root 指到你的笔记目录再扫一次`, results: [] }
        }
        const lines = result.results.map((item, index) => {
          const evidence = item.evidence.length ? ` · ${item.evidence.join(' / ')}` : ''
          return `${index + 1}. [${item.score}] ${item.path}（${item.books} 册 · ${item.lines} 行 · ${item.kind}）${evidence}`
        })
        return {
          ok: true,
          text: [`## 本机知识库识别（扫描 ${result.scanned} 个目录）`, ...lines, '', '最高分那条用 bootstrap（mode=adopt，path 填该路径）接管'].join('\n'),
          results: result.results,
        }
      }

      if (action === 'bootstrap') {
        const result = bootstrapKnowledgeBase(ctx, { path: input.path, mode: input.mode })
        if (!result.ok) return { ok: false, reason: result.reason, text: `生成失败：${result.detail || result.reason}` }
        return {
          ok: true,
          text: [
            `## 知识库已就绪（${result.mode === 'adopt' ? '接管已有目录' : '新建'}）`,
            `- 路径：${result.path}${result.created ? '（新建）' : ''}`,
            `- 册子：${result.books} 册`,
            `- 写入：${result.changes.length ? result.changes.join('、') : '无（已是完整结构）'}`,
            `- 已写入 config.json 的 knowledgeBase`,
          ].join('\n'),
          path: result.path,
        }
      }

      if (action === 'import') {
        const result = importLibrary(ctx, { source: input.source, label: input.label })
        if (!result.ok) return { ok: false, reason: result.reason, text: `导入失败：${result.detail || result.reason}` }
        return {
          ok: true,
          text: [
            '## 已导入他人知识库',
            `- 名称：${result.label}`,
            `- 位置：${result.path}`,
            `- 册子：${result.books} 个文件 · ${result.lines} 行 · ${(result.bytes / 1048576).toFixed(2)} MB`,
            '- 本机册未被改写；用 integrate 看整合报告',
          ].join('\n'),
          slug: result.slug,
        }
      }

      if (action === 'export') {
        const result = exportLibrary(ctx, { target: input.target })
        if (!result.ok) return { ok: false, reason: result.reason, text: `导出失败：${result.detail || result.reason}` }
        return {
          ok: true,
          text: `## 已导出\n- 位置：${result.path}\n- 册子：${result.books} 册 · ${result.files} 个文件\n- 对方用 import 指向这个目录即可`,
          path: result.path,
        }
      }

      if (action === 'integrate') {
        if (input.confirm === true) {
          const result = applyIntegration(ctx, input.picks, { merge: input.merge === true })
          if (!result.ok) return { ok: false, reason: result.reason, text: `整合失败：${result.detail || result.reason}` }
          const lines = [
            `## 整合已执行${input.merge === true ? '（含整段并入）' : '（只出报告，未改任何本机册）'}`,
            `- 报告：${result.report}`,
            result.copied.length ? `- 原库已归档：外部参考/${result.copied.join('、外部参考/')}` : '- 原库已存在归档，未重复复制',
            ...(result.merged && result.merged.length
              ? result.merged.map(item => `- ${item.file}：并入 ${item.sections} 段 / ${item.lines} 行`)
              : []),
            ...(result.missing && result.missing.length
              ? [`- ⚠ ${result.missing.length} 个来册没有产出任何条目，报告第四节已列出：${result.missing.slice(0, 3).map(item => item.file).join('、')}`]
              : []),
            ...(result.skipped.length ? result.skipped.map(item => `- 跳过 ${item.slug}：${item.reason}`) : []),
          ]
          return { ok: true, text: lines.join('\n'), applied: result.merged || [], report: result.report }
        }
        const report = buildIntegrationReport(ctx)
        if (!report.ok) return { ok: false, reason: report.reason, text: `整合报告失败：${report.detail || report.reason}` }
        if (report.empty) return { ok: true, text: `## 整合报告\n- ${report.note}`, clusters: [] }
        const lines = report.clusters.map(cluster => {
          const sources = cluster.imports.map(item => `${item.label}/${item.file}(${item.similarity})`).join('、')
          return `- [${cluster.id}] ${cluster.title}${cluster.local ? ` ← 本机 ${cluster.local}` : '（仅他人库）'} · 重叠 ${cluster.overlap} · 可并入 ${cluster.appendCount} · 冲突 ${cluster.conflictCount}\n  来源：${sources}`
        })
        return {
          ok: true,
          text: [
            `## 整合报告（阈值 ${report.threshold}）`,
            ...lines,
            '',
            '把要执行的那几条 id 传给 integrate 并带 confirm=true；冲突项不会自动写入。',
          ].join('\n'),
          clusters: report.clusters.map(cluster => ({ id: cluster.id, title: cluster.title, action: cluster.action, appendCount: cluster.appendCount, conflictCount: cluster.conflictCount })),
        }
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

/* ------------------------------------------------------- self update */

const PLUGIN_DIR = dirname(fileURLToPath(import.meta.url))
const UPDATE_FILE = join(DATA_DIR, 'update.json')
const UPDATE_ROOT = join(DATA_DIR, 'updates')
const UPDATE_CACHE_MS = 10 * 60 * 1000
const UPDATE_MAX_BYTES = 5 * 1024 * 1024
const UPDATE_TIMEOUT_MS = 20000
const DEFAULT_REPO = 'KoHcmaHmuH0610/dsh-defilade'

function updateRepoName(config) {
  const raw = String((config && config.updateRepo) || DEFAULT_REPO).trim()
  return /^[\w.-]+\/[\w.-]+$/.test(raw) ? raw : DEFAULT_REPO
}

function localPlugin() {
  let version = '0.0.0'
  let name = 'dsh-defilade'
  try {
    const pkg = JSON.parse(readFileSync(join(PLUGIN_DIR, 'package.json'), 'utf8'))
    version = String(pkg.version || version)
    name = String(pkg.name || name)
  } catch {
    /* keep defaults */
  }
  return { version, name, directory: PLUGIN_DIR }
}

function readUpdateState() {
  try {
    return JSON.parse(readFileSync(UPDATE_FILE, 'utf8'))
  } catch {
    return {}
  }
}

function writeUpdateState(patch) {
  try {
    mkdirSync(DATA_DIR, { recursive: true })
    const next = { ...readUpdateState(), ...patch, updatedAt: new Date().toISOString() }
    writeFileSync(UPDATE_FILE, `${JSON.stringify(next, null, 2)}\n`, 'utf8')
    return next
  } catch {
    return {}
  }
}

async function fetchJson(url) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), UPDATE_TIMEOUT_MS)
  try {
    const response = await fetch(url, {
      signal: controller.signal,
      headers: { accept: 'application/vnd.github+json', 'user-agent': 'dsh-defilade' },
    })
    if (!response.ok) return { ok: false, status: response.status, error: `HTTP ${response.status}` }
    return { ok: true, data: await response.json() }
  } catch (error) {
    return { ok: false, error: String((error && error.message) || error) }
  } finally {
    clearTimeout(timer)
  }
}

async function fetchBinary(url, target) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), UPDATE_TIMEOUT_MS * 3)
  try {
    const response = await fetch(url, { signal: controller.signal, headers: { 'user-agent': 'dsh-defilade' } })
    if (!response.ok) return { ok: false, reason: 'http-error', detail: `HTTP ${response.status}` }
    const declared = Number(response.headers.get('content-length') || 0)
    if (declared > UPDATE_MAX_BYTES) {
      return { ok: false, reason: 'too-large', detail: `包体积 ${(declared / 1048576).toFixed(1)} MB，超过 5 MB 上限` }
    }
    const buffer = Buffer.from(await response.arrayBuffer())
    if (buffer.length > UPDATE_MAX_BYTES) {
      return { ok: false, reason: 'too-large', detail: `包体积 ${(buffer.length / 1048576).toFixed(1)} MB，超过 5 MB 上限` }
    }
    writeFileSync(target, buffer)
    return { ok: true, bytes: buffer.length }
  } catch (error) {
    return { ok: false, reason: 'download-failed', detail: String((error && error.message) || error) }
  } finally {
    clearTimeout(timer)
  }
}

/** Compare the running version with the newest published release. */
async function checkUpdate(ctx, options) {
  const config = readConfig()
  const repo = updateRepoName(config)
  const local = localPlugin()
  const state = readUpdateState()
  const force = Boolean(options && options.force)

  if (!force && state.checkedAt && state.result && Date.now() - Date.parse(state.checkedAt) < UPDATE_CACHE_MS) {
    return { ...state.result, current: local.version, hasUpdate: state.result.latest ? compareVersions(state.result.latest, local.version) > 0 : false, cached: true }
  }

  let latest = null
  let notes = ''
  let url = ''
  let asset = null
  let source = 'release'
  let error = ''

  const release = await fetchJson(`https://api.github.com/repos/${repo}/releases/latest`)
  if (release.ok && release.data && release.data.tag_name) {
    latest = String(release.data.tag_name).replace(/^v/i, '')
    notes = String(release.data.body || '').slice(0, 400)
    url = String(release.data.html_url || '')
    const assets = Array.isArray(release.data.assets) ? release.data.assets : []
    const tgz = assets.find(item => /^dsh-defilade-.*\.tgz$/i.test(item.name)) || null
    if (tgz) asset = { name: tgz.name, url: tgz.browser_download_url, size: tgz.size }
  } else {
    source = 'raw'
    error = release.error || 'release-unavailable'
    const raw = await fetchJson(`https://raw.githubusercontent.com/${repo}/main/package.json`)
    if (raw.ok && raw.data && raw.data.version) latest = String(raw.data.version)
  }

  const hasUpdate = latest ? compareVersions(latest, local.version) > 0 : false
  const result = {
    ok: Boolean(latest),
    repo,
    current: local.version,
    latest,
    hasUpdate,
    notes,
    url,
    asset,
    source,
    error,
    checkedAt: new Date().toISOString(),
    directory: PLUGIN_DIR,
    installed: state.installed || null,
    pending: listDownloaded(target => target),
  }
  writeUpdateState({ checkedAt: result.checkedAt, result })
  return result
}

/** Versions already unpacked and verified under ~/.dsh/defilade-plugin/updates. */
function listDownloaded(mapper) {
  if (!existsSync(UPDATE_ROOT)) return []
  let names = []
  try {
    names = readdirSync(UPDATE_ROOT, { withFileTypes: true })
  } catch {
    return []
  }
  return names
    .filter(entry => entry.isDirectory() && !entry.name.startsWith('.'))
    .map(entry => mapper(entry.name))
    .filter(Boolean)
}

function updateReady(version) {
  const ready = join(UPDATE_ROOT, version, '.ready')
  if (!existsSync(ready)) return null
  try {
    return JSON.parse(readFileSync(ready, 'utf8'))
  } catch {
    return null
  }
}

/** Download one release and unpack it; never touches the plugin directory. */
async function downloadUpdate(ctx, input) {
  const version = String((input && input.version) || '').replace(/[^\d.]/g, '').replace(/\.+$/, '')
  if (!version) return { ok: false, reason: 'no-version', detail: '缺少目标版本号' }

  const state = readUpdateState()
  const info = state.result || (await checkUpdate(ctx, { force: true }))
  const repo = updateRepoName(readConfig())
  const dir = join(UPDATE_ROOT, version)

  try {
    mkdirSync(dir, { recursive: true })
  } catch (error) {
    return { ok: false, reason: 'no-access', detail: String((error && error.message) || error) }
  }

  const assetUrl = info && info.asset && info.asset.url ? info.asset.url : ''
  const sourceUrl = assetUrl || `https://codeload.github.com/${repo}/tar.gz/refs/tags/v${version}`
  const tgz = join(dir, '.download.tgz')
  const download = await fetchBinary(sourceUrl, tgz)
  if (!download.ok) {
    return { ok: false, reason: download.reason, detail: download.detail, source: assetUrl ? 'asset' : 'codeload' }
  }

  const extract = spawnSync('tar', ['-xzf', tgz, '-C', dir], { windowsHide: true, timeout: 120000 })
  if (extract.error || extract.status !== 0) {
    try {
      rmSync(dir, { recursive: true, force: true })
    } catch {
      /* ignore */
    }
    return {
      ok: false,
      reason: 'extract-failed',
      detail: String((extract.error && extract.error.message) || (extract.stderr && extract.stderr.toString().slice(0, 200)) || 'tar failed'),
    }
  }
  try {
    rmSync(tgz, { force: true })
  } catch {
    /* ignore */
  }

  // codeload tarballs wrap everything in one top-level directory; Release .tgz uses package/.
  let root = dir
  const entries = readdirSync(dir, { withFileTypes: true }).filter(entry => entry.isDirectory())
  if (!existsSync(join(root, 'package.json')) && entries.length === 1) root = join(dir, entries[0].name)

  const files = ['package.json', 'index.js', 'client.js', 'cordis.patch.yml']
  const missing = files.filter(name => !existsSync(join(root, name)))
  if (missing.length) {
    return { ok: false, reason: 'bad-package', detail: `解包后缺少 ${missing.join('、')}，root=${root}` }
  }
  let packed = null
  try {
    packed = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
  } catch {
    return { ok: false, reason: 'bad-package', detail: 'package.json 无法解析' }
  }
  if (String(packed.version) !== version) {
    return { ok: false, reason: 'version-mismatch', detail: `包内版本 ${packed.version} ≠ 目标 ${version}` }
  }

  const ready = { version, root: root.slice(dir.length + 1) || '.', name: packed.name, files, bytes: download.bytes, at: new Date().toISOString() }
  writeFileSync(join(dir, '.ready'), `${JSON.stringify(ready, null, 2)}\n`, 'utf8')
  writeUpdateState({ pending: listDownloaded(String) })
  return { ok: true, version, path: dir, root: ready.root, bytes: download.bytes, source: assetUrl ? 'asset' : 'codeload' }
}

function gitDirty(directory) {
  const result = spawnSync('git', ['status', '--porcelain'], { cwd: directory, windowsHide: true, timeout: 20000 })
  if (result.error || result.status !== 0) return { git: false, dirty: [] }
  const lines = String(result.stdout || '')
    .split(/\r?\n/)
    .map(line => line.trim())
    .filter(Boolean)
  return { git: true, dirty: lines }
}

function isLinkedInstall() {
  // A junction/symlink install resolves outside the profile; a registry install lives under profiles/<name>/node_modules.
  return !/[\\/]profiles[\\/][^\\/]+[\\/]node_modules[\\/]/i.test(PLUGIN_DIR)
}

/** Replace the plugin files with a downloaded version, after a backup. */
function applyUpdate(ctx, input) {
  const version = String((input && input.version) || '').replace(/[^\d.]/g, '').replace(/\.+$/, '')
  const ready = version ? updateReady(version) : null
  if (!ready) return { ok: false, reason: 'not-downloaded', detail: `没有已下载并校验过的 ${version || '(未指定)'} 版本，先点「下载」` }
  const confirm = Boolean(input && input.confirm)
  const config = readConfig()
  const linked = isLinkedInstall()
  const dirty = gitDirty(PLUGIN_DIR)

  if (!confirm) {
    return {
      ok: true,
      plan: true,
      version,
      directory: PLUGIN_DIR,
      linked,
      gitDirty: dirty.git ? dirty.dirty : null,
      willOverwrite: linked ? 'link 模式：会覆盖插件源码目录（保留 .git 与 .gitignore）' : '会覆盖 node_modules 内的插件副本',
      blocker:
        linked && dirty.git && dirty.dirty.length
          ? `插件目录有 ${dirty.dirty.length} 处未提交改动，先提交或清理再安装`
          : linked && config.allowDevOverwrite !== true
            ? '当前是 link 安装；要把 allowDevOverwrite 设为 true 才允许覆盖源码'
            : '',
    }
  }

  if (linked && config.allowDevOverwrite !== true) {
    return { ok: false, reason: 'dev-overwrite-disabled', detail: 'link 安装默认不覆盖源码：在 config.json 里把 allowDevOverwrite 设为 true，或把依赖换成正式版本' }
  }
  if (linked && dirty.git && dirty.dirty.length) {
    return { ok: false, reason: 'git-dirty', detail: `插件目录有未提交改动（${dirty.dirty.slice(0, 5).join(' / ')}），先提交再安装` }
  }

  const from = join(UPDATE_ROOT, version, ready.root)
  if (!existsSync(join(from, 'package.json'))) return { ok: false, reason: 'source-missing', detail: `下载目录不完整：${from}` }

  const current = localPlugin().version
  const backup = join(DATA_DIR, 'plugin-backups', `plugin-${current}-${stampNow()}`)
  try {
    mkdirSync(backup, { recursive: true })
    cpSync(PLUGIN_DIR, backup, {
      recursive: true,
      filter: source =>
        !/[\\/](node_modules|\.git|\.defilade-backups|updates|plugin-backups)([\\/]|$)/.test(source) && !source.endsWith('.tgz'),
    })
  } catch (error) {
    return { ok: false, reason: 'backup-failed', detail: String((error && error.message) || error) }
  }

  const replaced = []
  try {
    for (const name of readdirSync(from, { withFileTypes: true })) {
      if (name.name.startsWith('.')) continue
      const target = join(PLUGIN_DIR, name.name)
      const source = join(from, name.name)
      if (name.isDirectory()) {
        cpSync(source, target, { recursive: true })
      } else {
        copyFileSync(source, target)
      }
      replaced.push(name.name)
    }
  } catch (error) {
    return {
      ok: false,
      reason: 'replace-failed',
      detail: String((error && error.message) || error),
      backup,
      hint: '用「回滚」把备份还原回去',
    }
  }

  writeUpdateState({ installed: { version, at: new Date().toISOString(), backup, from: current } })
  return {
    ok: true,
    version,
    from: current,
    backup,
    replaced,
    restartRequired: true,
    detail: '已替换插件文件：刷新页面加载新前端；host 半需要重载插件（或重启 DSH）才生效',
  }
}

function rollbackUpdate() {
  const state = readUpdateState()
  const installed = state.installed
  if (!installed || !installed.backup || !existsSync(installed.backup)) {
    return { ok: false, reason: 'no-backup', detail: '没有可回滚的备份' }
  }
  const restored = []
  try {
    for (const name of readdirSync(installed.backup, { withFileTypes: true })) {
      if (name.name.startsWith('.')) continue
      const target = join(PLUGIN_DIR, name.name)
      const source = join(installed.backup, name.name)
      if (name.isDirectory()) cpSync(source, target, { recursive: true })
      else copyFileSync(source, target)
      restored.push(name.name)
    }
  } catch (error) {
    return { ok: false, reason: 'restore-failed', detail: String((error && error.message) || error) }
  }
  writeUpdateState({ installed: null })
  return { ok: true, restored, version: installed.from, restartRequired: true }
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
