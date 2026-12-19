/**
 * Defilade lesson pipeline.
 *
 * Reads every readable session transcript on this machine, mines mistakes / methods /
 * facts / decisions out of them, decides which knowledge book each one belongs to,
 * flags the ones the current library has already superseded, and writes the survivors
 * back into the library — all without an LLM and without touching an existing book
 * until the user confirms.
 *
 * Transports:
 *   ~/.dsh/sessions/<workspace-slug>/<uuid>/session.v4.jsonl.zstd
 *   The file is a concatenation of zstd frames, so it is decoded frame by frame.
 */

import { copyFileSync, cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { createHash } from 'node:crypto'
import { zstdDecompressSync } from 'node:zlib'

const FRAME_MAGIC = [0x28, 0xb5, 0x2f, 0xfd]
const MAX_TRANSCRIPT_LINES = 4000
const MAX_TRANSCRIPT_CHARS = 400000
const MAX_SOURCE_BYTES = 20 * 1024 * 1024
const MAX_LESSONS = 400
const MIN_TEXT = 12
const MAX_TEXT = 400
const STALE_CACHE_MS = 6 * 60 * 60 * 1000

const PITFALL_WORDS = /失败|报错|崩溃|白屏|无效|踩坑|又坏|回退|不行|炸了|挂了|没生效|不生效|走不通|还是不行|别用|不要用|坑/
const METHOD_WORDS = /流程|步骤|先[^。，]{0,16}再|正确做法|规范|约定|链路|顺序|必须|统一走|最佳实践|应该/
const FACT_WORDS = /v\d+\.\d+|0x[0-9a-fA-F]{6,}|\.gd\b|\.pck\b|\.json\b|\.tscn\b|[A-Za-z]:\\|addons[\\/]|res:\/\/|§\s*\d/
const DECISION_WORDS = /结论|最终|确认下来|定了|就此定|确定使用|决定用/
const NOISE_WORDS = /^(好的|嗯|收到|明白|继续|谢谢|ok|okay|yes|no|可以|行)$/i
const STACK_LINE = /^\s*at\s+\S+|^\s*File ".*", line \d+/
/** Harness-injected boilerplate that shows up inside user messages. */
const INJECTED = /system-reminder|Current runtime context|project_instructions|armor:prelude|armor:postlude|AGENTS\.md|workspace instructions|DeepSeek Harness implementation checkout|<available_skills>/i
/** Anything worth keeping should touch the actual subject matter. */
const DOMAIN = /Defilade|\.gd\b|\.pck\b|模组|注入|香草|koh|联机|断肢|观战|翻译|源工程|addons|godot|叛军|统一框架/i

/* ------------------------------------------------------------- decoding */

export function decodeZstdFrames(buffer) {
  if (!buffer || !buffer.length) return ''
  const starts = []
  for (let i = 0; i + 4 <= buffer.length; i += 1) {
    if (
      buffer[i] === FRAME_MAGIC[0] &&
      buffer[i + 1] === FRAME_MAGIC[1] &&
      buffer[i + 2] === FRAME_MAGIC[2] &&
      buffer[i + 3] === FRAME_MAGIC[3]
    ) {
      starts.push(i)
    }
  }
  if (!starts.length) {
    try {
      return zstdDecompressSync(buffer).toString('utf8')
    } catch {
      return ''
    }
  }
  let text = ''
  for (let index = 0; index < starts.length; index += 1) {
    const slice = buffer.subarray(starts[index], index + 1 < starts.length ? starts[index + 1] : buffer.length)
    try {
      text += zstdDecompressSync(slice).toString('utf8')
    } catch {
      /* one damaged frame must not sink the transcript */
    }
  }
  return text
}

function blockText(block) {
  if (!block || typeof block !== 'object') return ''
  if (block.type === 'text' && typeof block.text === 'string') return block.text
  if (block.type === 'tool-call' && typeof block.name === 'string') return `[tool:${block.name}]`
  return ''
}

export function parseTranscript(text) {
  const lines = []
  for (const raw of text.split('\n')) {
    const line = raw.trim()
    if (!line) continue
    let row = null
    try {
      row = JSON.parse(line)
    } catch {
      continue
    }
    if (!row || typeof row !== 'object') continue
    if (row.type === 'user/message') {
      const blocks = row.data && Array.isArray(row.data.content) ? row.data.content : []
      const body = blocks.map(blockText).filter(Boolean).join('\n')
      if (body) lines.push({ role: 'user', text: body, at: row.time || null })
    } else if (row.type === 'assistant/message') {
      const message = row.data && row.data.message ? row.data.message : null
      const blocks = message && Array.isArray(message.content) ? message.content : []
      const body = blocks
        .filter(block => block && block.type !== 'reasoning')
        .map(blockText)
        .filter(Boolean)
        .join('\n')
      if (body) lines.push({ role: 'assistant', text: body, at: row.time || null })
    }
  }
  return lines
}

/** Keep the head (context) and the tail (conclusions) when a transcript is huge. */
function clampLines(lines) {
  if (lines.length <= MAX_TRANSCRIPT_LINES) {
    const joined = lines.reduce((sum, line) => sum + line.text.length, 0)
    if (joined <= MAX_TRANSCRIPT_CHARS) return lines
  }
  const head = lines.slice(0, Math.floor(MAX_TRANSCRIPT_LINES / 2))
  const tail = lines.slice(-Math.floor(MAX_TRANSCRIPT_LINES / 2))
  const merged = [...head, ...tail]
  let chars = 0
  const kept = []
  for (const line of merged) {
    chars += line.text.length
    if (chars > MAX_TRANSCRIPT_CHARS) break
    kept.push(line)
  }
  return kept
}

/* --------------------------------------------------------- conversations */

function sessionsRoot() {
  const home = process.env.USERPROFILE || process.env.HOME || ''
  return home ? join(home, '.dsh', 'sessions') : ''
}

function cacheDirectory(dataDir) {
  return join(dataDir, 'transcripts')
}

function readCache(cacheFile, signature) {
  try {
    const cached = JSON.parse(readFileSync(cacheFile, 'utf8'))
    if (
      cached &&
      cached.signature === signature &&
      cached.conversation &&
      Array.isArray(cached.conversation.lines)
    ) {
      return cached
    }
  } catch {
    /* miss */
  }
  return null
}

/**
 * Enumerate every session transcript on disk and decode it (with an mtime cache).
 * Returns one entry per transcript directory, never throws.
 */
export function readTranscripts(options) {
  const dataDir = options.dataDir
  const root = sessionsRoot()
  if (!root || !existsSync(root)) return { ok: false, reason: 'no-sessions', conversations: [] }
  const cacheDir = cacheDirectory(dataDir)
  try {
    mkdirSync(cacheDir, { recursive: true })
  } catch {
    /* cache is optional */
  }

  const conversations = []
  let slugs = []
  try {
    slugs = readdirSync(root, { withFileTypes: true }).filter(entry => entry.isDirectory())
  } catch {
    return { ok: false, reason: 'no-sessions', conversations: [] }
  }

  for (const slug of slugs) {
    const slugPath = join(root, slug.name)
    let dirs = []
    try {
      dirs = readdirSync(slugPath, { withFileTypes: true }).filter(entry => entry.isDirectory())
    } catch {
      continue
    }
    for (const dir of dirs) {
      const dirPath = join(slugPath, dir.name)
      const file = join(dirPath, 'session.v4.jsonl.zstd')
      if (!existsSync(file)) continue
      let info = null
      try {
        info = statSync(file)
      } catch {
        continue
      }
      const signature = `${info.size}:${info.mtimeMs}`
      const cacheFile = join(cacheDir, `${dir.name}.json`)
      const cached = readCache(cacheFile, signature)
      if (cached) {
        conversations.push(cached.conversation)
        continue
      }
      let lines = []
      let error = ''
      try {
        if (info.size > MAX_SOURCE_BYTES) {
          const fd = readFileSync(file)
          const half = Math.floor(MAX_SOURCE_BYTES / 2)
          const text = decodeZstdFrames(fd.subarray(0, half)) + decodeZstdFrames(fd.subarray(fd.length - half))
          lines = parseTranscript(text)
        } else {
          lines = parseTranscript(decodeZstdFrames(readFileSync(file)))
        }
      } catch (failure) {
        error = String((failure && failure.message) || failure)
      }
      const conversation = {
        id: dir.name.startsWith('session-') ? dir.name : `session-${dir.name}`,
        slug: slug.name,
        cwd: decodeWorkspaceSlug(slug.name),
        file,
        bytes: info.size,
        createdAt: null,
        lines: clampLines(lines),
        readable: !error && lines.length > 0,
        reason: error || (lines.length ? '' : '没有可提取的对话行'),
      }
      try {
        writeFileSync(cacheFile, JSON.stringify({ signature, conversation }), 'utf8')
      } catch {
        /* cache is optional */
      }
      conversations.push(conversation)
    }
  }

  conversations.sort((left, right) => String(right.bytes).localeCompare(String(left.bytes)))
  return { ok: true, conversations }
}

/** `--D-deep--` -> `D:\deep`; unknown shapes are returned verbatim. */
function decodeWorkspaceSlug(slug) {
  const match = /^--(.+)--$/.exec(String(slug || ''))
  if (!match) return slug
  const inner = match[1]
  return inner.replace(/-/g, ':').replace(/^([A-Za-z]):\\?/, '$1:\\').replace(/\\+/g, '\\')
}

/** Conversations for the panel, with activation state resolved. */
export function listConversations(options) {
  const result = readTranscripts(options)
  const activated = new Set(Object.keys((options.state && options.state.sessions) || {}))
  const conversations = result.conversations.map(entry => ({
    id: entry.id,
    cwd: entry.cwd,
    bytes: entry.bytes,
    lines: entry.lines.length,
    readable: entry.readable,
    reason: entry.reason,
    activated: activated.has(entry.id),
  }))
  const stale = [...activated].filter(id => !conversations.some(entry => entry.id === id))
  return {
    ok: result.ok,
    reason: result.reason || '',
    total: conversations.length,
    readable: conversations.filter(entry => entry.readable).length,
    activated: conversations.filter(entry => entry.activated).length,
    stale,
    conversations,
  }
}

/* ------------------------------------------------------------- extraction */

function lessonKey(text) {
  return createHash('sha1').update(String(text).replace(/\s+/g, ' ').trim().toLowerCase()).digest('hex').slice(0, 12)
}

function isNoise(text) {
  if (text.length < MIN_TEXT) return true
  if (NOISE_WORDS.test(text)) return true
  if (STACK_LINE.test(text)) return true
  if (/^```/.test(text)) return true
  if (/^\[tool:/.test(text)) return true
  if (INJECTED.test(text)) return true
  if (/^<[a-z-]+>/i.test(text)) return true
  if (/^#{1,6}\s/.test(text)) return true
  if (!DOMAIN.test(text)) return true
  return false
}

/** Split prose into claim-sized sentences; long blobs are not lessons. */
function sentencesOf(text) {
  const cleaned = String(text)
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`[^`]*`/g, match => match.slice(1, -1))
    .replace(/<[^>]{1,80}>/g, ' ')
  return cleaned
    .split(/(?<=[。！？!?；;])\s*|\n+/)
    .map(part => part.replace(/\s+/g, ' ').trim())
    .filter(part => part.length >= 16 && part.length <= 160)
}

function classify(text) {
  if (PITFALL_WORDS.test(text)) return 'pitfall'
  if (DECISION_WORDS.test(text)) return 'decision'
  if (METHOD_WORDS.test(text)) return 'method'
  if (FACT_WORDS.test(text)) return 'fact'
  return ''
}

/** "错在哪 / 怎么做 / 事实 / 结论" — sentence-sized claims, keyed and merged. */
export function extractLessons(conversations, options) {
  const keep = new Set((options && options.kinds) || ['pitfall', 'method', 'fact', 'decision'])
  const byKey = new Map()
  for (const conversation of conversations) {
    if (!conversation.readable) continue
    for (const line of conversation.lines) {
      for (const sentence of sentencesOf(line.text)) {
        if (isNoise(sentence)) continue
        const kind = classify(sentence)
        if (!kind || !keep.has(kind)) continue
        const key = lessonKey(sentence)
        const existing = byKey.get(key)
        if (existing) {
          if (!existing.evidence.includes(conversation.id)) existing.evidence.push(conversation.id)
          existing.weight = existing.evidence.length
          continue
        }
        byKey.set(key, {
          key,
          kind,
          text: sentence,
          role: line.role,
          at: line.at,
          sessionId: conversation.id,
          cwd: conversation.cwd,
          evidence: [conversation.id],
          weight: 1,
        })
      }
    }
  }
  // Mistakes and methods are what a library is for; plain facts backfill the quota.
  const quota = { pitfall: 140, method: 120, decision: 80, fact: 60 }
  const buckets = { pitfall: [], method: [], decision: [], fact: [] }
  for (const lesson of byKey.values()) {
    if (buckets[lesson.kind]) buckets[lesson.kind].push(lesson)
  }
  const rank = { pitfall: 0, decision: 1, method: 2, fact: 3 }
  for (const kind of Object.keys(buckets)) {
    buckets[kind].sort((left, right) => right.weight - left.weight || rank[left.kind] - rank[right.kind])
  }
  const picked = []
  for (const kind of ['pitfall', 'method', 'decision', 'fact']) {
    picked.push(...buckets[kind].slice(0, quota[kind]))
  }
  picked.sort((left, right) => right.weight - left.weight || rank[left.kind] - rank[right.kind])
  return picked.slice(0, MAX_LESSONS)
}

/* -------------------------------------------------------------- matching */

function tokensOf(text) {
  const out = new Set()
  const cleaned = String(text || '').toLowerCase()
  for (const match of cleaned.matchAll(/[a-z][a-z0-9_.-]{2,}/g)) out.add(match[0])
  for (const match of cleaned.matchAll(/[\u4e00-\u9fa5]{2,}/g)) {
    const run = match[0]
    for (let i = 0; i < run.length - 1; i += 1) out.add(run.slice(i, i + 2))
  }
  return out
}

function overlap(left, right) {
  if (!left.size || !right.size) return 0
  let hit = 0
  for (const token of left) if (right.has(token)) hit += 1
  return hit / Math.min(left.size, right.size)
}

function versionIn(text) {
  const match = /v?(\d+)\.(\d+)(?:\.(\d+))?/.exec(String(text || ''))
  if (!match) return null
  return [Number(match[1]), Number(match[2]), Number(match[3] || 0)]
}

function versionCmp(left, right) {
  for (let i = 0; i < 3; i += 1) {
    if ((left[i] || 0) !== (right[i] || 0)) return (left[i] || 0) - (right[i] || 0)
  }
  return 0
}

/** Subject areas that map straight onto an existing book number. */
const BOOK_HINTS = [
  { number: 4, label: '注入', pattern: /注入|pck|bootstrap|autoload|工程清单|散装脚本|接管启动/i },
  { number: 11, label: '联机', pattern: /联机|同步|lan_patch|主机|客机|端口|房间/i },
  { number: 12, label: '翻译', pattern: /翻译|localize|zh\.json|locale|渲染|字体/i },
  { number: 9, label: '安装器', pattern: /安装器|安装|收据|事务|所有权|卸载|卸载残留/i },
  { number: 21, label: '排障', pattern: /排障|失败签名|日志|证据|报错|崩溃/i },
  { number: 5, label: '工程化', pattern: /打包|分发|工程化|bundle|安装包/i },
  { number: 31, label: '版本规则', pattern: /版本|发版|更新规则|验收|白名单/i },
  { number: 14, label: '玩法', pattern: /断肢|观战|spectator|dismember|叛军/i },
  { number: 28, label: '世代', pattern: /香草|官方版|世代|四合一/i },
  { number: 29, label: '框架', pattern: /统一框架|框架包|模组系列/i },
]

function hintFor(text, byNumber) {
  for (const hint of BOOK_HINTS) {
    if (!hint.pattern.test(text)) continue
    const book = byNumber.get(hint.number)
    if (book) return { book, label: hint.label }
  }
  return null
}

/** Build the routing plan: which book, which section, and what the library already knows. */
export function planLessons(context) {
  const { books, lessons } = context
  const prepared = books
    .filter(book => !book.index)
    .map(book => {
      const sections = Array.isArray(book.sections) ? book.sections : []
      const text = `${book.title}\n${sections.map(section => section.heading).join('\n')}`
      return {
        file: book.file,
        number: book.number,
        title: book.title,
        path: book.path,
        tokens: tokensOf(text),
        sections: sections.map(section => ({ heading: section.heading, tokens: tokensOf(section.heading), body: section.body || '' })),
        body: book.body || '',
      }
    })
  const byNumber = new Map(prepared.filter(book => book.number !== null).map(book => [book.number, book]))

  const byBook = new Map()
  const groups = new Map()
  const stale = []
  const conflicts = []
  const unassigned = []

  for (const lesson of lessons) {
    const tokens = tokensOf(lesson.text)
    const hint = hintFor(lesson.text, byNumber)
    let best = null
    let bestScore = 0
    for (const book of prepared) {
      const score = overlap(tokens, book.tokens)
      if (score > bestScore) {
        bestScore = score
        best = book
      }
    }

    // Already present anywhere in the library?
    const duplicate = prepared.find(book => book.body.includes(lesson.text.slice(0, 40)))
    if (duplicate) {
      stale.push({ ...lesson, reason: `库中已有相同条目：${duplicate.file}`, action: 'skip' })
      continue
    }

    if (hint) {
      best = hint.book
      bestScore = Math.max(bestScore, 0.4)
    }

    if (!best || bestScore < 0.1) {
      unassigned.push({ ...lesson, score: Number(bestScore.toFixed(2)) })
      continue
    }

    // A newer version of the same fact in the library supersedes this lesson.
    const incoming = versionIn(lesson.text)
    if (incoming) {
      const superseded = prepared
        .map(book => ({ book, version: versionIn(book.title) }))
        .filter(entry => entry.version && versionCmp(entry.version, incoming) > 0 && overlap(tokens, entry.book.tokens) > 0.3)
      if (superseded.length) {
        stale.push({ ...lesson, reason: `库中已更新到 ${superseded[0].book.file}，版本更高`, action: 'skip' })
        continue
      }
    }

    const heading = hint ? `${hint.label} · ${KIND_LABEL[lesson.kind] || '经验'}` : headingFor(lesson)
    const groupKey = `${best.file}::${heading}`
    if (!groups.has(groupKey)) groups.set(groupKey, { book: best, heading, lessons: [] })
    groups.get(groupKey).lessons.push(lesson)
  }

  // One section decision per (book, topic, kind) group — keeps the library from growing
  // a hundred one-line sections. A group only joins an existing section when that
  // section's heading actually names the topic; body similarity alone is too blunt.
  for (const group of groups.values()) {
    const label = group.heading.includes(' · ') ? group.heading.split(' · ')[0] : ''
    let section = label
      ? group.book.sections.find(candidate => candidate.heading.trim().startsWith(label) && candidate.heading.length <= label.length + 6)
      : null
    if (!section && !label) {
      const merged = tokensOf(group.lessons.map(lesson => lesson.text).join(' '))
      let bestScore = 0
      for (const candidate of group.book.sections) {
        const score = overlap(merged, candidate.tokens)
        if (score > bestScore && score >= 0.5) {
          bestScore = score
          section = candidate
        }
      }
    }
    const action = section ? 'append' : 'newSection'
    const heading = section ? section.heading : group.heading
    for (const lesson of group.lessons) {
      pushItem(byBook, group.book.file, { book: group.book.file, action, heading, item: lesson, score: 0 })
    }
  }

  return {
    books: [...byBook.values()],
    stale,
    conflicts,
    unassigned,
    newBooks: buildNewBooks(unassigned),
  }
}

function pushItem(map, file, entry) {
  if (!map.has(file)) map.set(file, { file, items: [] })
  const bucket = map.get(file)
  const existing = bucket.items.find(item => item.heading === entry.heading && item.action === entry.action)
  if (existing) {
    existing.lessons.push(entry.item)
    return
  }
  bucket.items.push({ action: entry.action, heading: entry.heading, score: entry.score, lessons: [entry.item] })
}

const KIND_LABEL = { pitfall: '错误示范', method: '方法论', fact: '事实', decision: '结论' }

function headingFor(lesson) {
  return KIND_LABEL[lesson.kind] || '经验'
}

function buildNewBooks(unassigned) {
  if (!unassigned.length) return []
  const groups = new Map()
  for (const lesson of unassigned) {
    const label = KIND_LABEL[lesson.kind] || '经验'
    if (!groups.has(label)) groups.set(label, [])
    groups.get(label).push(lesson)
  }
  return [...groups.entries()]
    .filter(([, items]) => items.length >= 3)
    .map(([label, items]) => ({ title: label, lessons: items, count: items.length }))
}

/* ---------------------------------------------------------------- writing */

function renderItem(lesson) {
  const label = KIND_LABEL[lesson.kind] || '经验'
  const evidence = lesson.evidence && lesson.evidence.length > 1 ? `（${lesson.evidence.length} 个会话共同提到）` : ''
  return `- **[${label}]** ${lesson.text}${evidence} <!-- dfl:lesson:${lesson.key} -->`
}

/** Rewrite one book: append into an existing `##` section or open a new one. */
export function renderBookEdit(original, items) {
  let text = original
  const tail = []
  for (const item of items) {
    const lines = item.lessons.map(renderItem)
    if (item.action === 'append') {
      const headingLine = `## ${item.heading}`
      const at = text.indexOf(headingLine)
      if (at === -1) {
        tail.push([`## ${item.heading}`, '', ...lines, ''].join('\n'))
        continue
      }
      const next = text.indexOf('\n## ', at + headingLine.length)
      const end = next === -1 ? text.length : next
      const before = text.slice(0, end).replace(/\s+$/, '')
      const after = text.slice(end)
      text = `${before}\n${lines.join('\n')}\n${after}`
    } else {
      tail.push([`## ${item.heading}`, '', ...lines, ''].join('\n'))
    }
  }
  if (tail.length) text = `${text.replace(/\s*$/, '')}\n\n${tail.join('\n')}\n`
  return text
}

/**
 * Apply a plan. Without `confirm` nothing is written and the plan comes back as-is.
 */
export function applyLessons(options) {
  const { deps, plan, confirm } = options
  if (!confirm) return { ok: true, planned: true, ...plan, backups: [] }

  const directory = deps.libraryDirectory()
  const stamp = deps.stampNow()
  const backup = join(directory, '_archive', `lessons-${stamp}`)
  const applied = []
  const skipped = []

  try {
    mkdirSync(backup, { recursive: true })
  } catch (failure) {
    return { ok: false, reason: 'backup-failed', detail: String((failure && failure.message) || failure) }
  }

  const known = deps.readLessonsIndex()
  for (const bucket of plan.books) {
    const target = join(directory, bucket.file)
    if (!existsSync(target)) {
      skipped.push({ file: bucket.file, reason: '册子不存在' })
      continue
    }
    const filtered = bucket.items
      .map(item => ({ ...item, lessons: item.lessons.filter(lesson => !known.has(`${bucket.file}:${lesson.key}`)) }))
      .filter(item => item.lessons.length)
    if (!filtered.length) {
      skipped.push({ file: bucket.file, reason: '全部条目已写入过' })
      continue
    }
    try {
      copyFileSync(target, join(backup, bucket.file))
      const original = readFileSync(target, 'utf8')
      const next = renderBookEdit(original, filtered)
      writeFileSync(target, next, 'utf8')
      for (const item of filtered) for (const lesson of item.lessons) known.add(`${bucket.file}:${lesson.key}`)
      applied.push({ file: bucket.file, added: filtered.reduce((sum, item) => sum + item.lessons.length, 0) })
    } catch (failure) {
      skipped.push({ file: bucket.file, reason: String((failure && failure.message) || failure) })
    }
  }

  deps.writeLessonsIndex(known)
  const index = deps.rebuildIndex(directory)
  const audit = deps.auditKnowledgeBase(directory)
  return {
    ok: true,
    applied,
    skipped,
    backup,
    index: { rows: index.rows, books: index.books },
    audit: {
      warn: (audit.summary && audit.summary.warn) || 0,
      info: (audit.summary && audit.summary.info) || 0,
      issues: (audit.issues || []).length,
    },
  }
}

/* ------------------------------------------------------------ connections */

/** Cross-book health: orphans, topic overlap, section references that miss. */
export function auditConnections(books) {
  const items = []
  const nodes = books.filter(book => !book.index).map(book => ({
    file: book.file,
    number: book.number,
    title: book.title,
    tokens: tokensOf(`${book.title}\n${(book.sections || []).map(section => section.heading).join('\n')}`),
    body: book.body || '',
  }))
  const edges = []

  for (const node of nodes) {
    for (const other of nodes) {
      if (other.file === node.file) continue
      const mentioned = node.body.includes(other.file) || node.body.includes(other.title)
      if (mentioned) edges.push({ from: node.file, to: other.file })
    }
  }

  const inDegree = new Map()
  const outDegree = new Map()
  for (const node of nodes) {
    inDegree.set(node.file, 0)
    outDegree.set(node.file, 0)
  }
  for (const edge of edges) {
    outDegree.set(edge.from, (outDegree.get(edge.from) || 0) + 1)
    inDegree.set(edge.to, (inDegree.get(edge.to) || 0) + 1)
  }

  for (const node of nodes) {
    if ((inDegree.get(node.file) || 0) === 0 && (outDegree.get(node.file) || 0) === 0) {
      items.push({
        level: 'info',
        kind: 'orphan-book',
        file: node.file,
        message: `${node.file} 既没有引用别的册，也没有被别的册引用`,
      })
    }
  }

  for (let i = 0; i < nodes.length; i += 1) {
    for (let j = i + 1; j < nodes.length; j += 1) {
      const score = overlap(nodes[i].tokens, nodes[j].tokens)
      if (score >= 0.6) {
        items.push({
          level: 'info',
          kind: 'topic-overlap',
          file: nodes[i].file,
          target: nodes[j].file,
          message: `${nodes[i].file} 与 ${nodes[j].file} 主题重合度 ${(score * 100).toFixed(0)}%，考虑合并或建立互引`,
        })
      }
    }
  }

  const numberSet = new Set(nodes.map(node => node.number))
  const sectionMap = new Map()
  for (const book of books) {
    if (book.index) continue
    const sections = new Set((book.sections || []).map(section => section.number))
    sectionMap.set(book.number, sections)
  }
  for (const node of nodes) {
    const pattern = /第\s*([0-9一二三四五六七八九十百]+)\s*册\s*§\s*([0-9.]+)/g
    let match = null
    while ((match = pattern.exec(node.body)) !== null) {
      const digits = match[1].replace(/[^\d]/g, '')
      const target = Number(digits)
      if (!target || !numberSet.has(target)) continue
      const sections = sectionMap.get(target)
      if (!sections) continue
      const wanted = match[2].replace(/\.$/, '')
      if (!sections.has(wanted)) {
        items.push({
          level: 'warn',
          kind: 'broken-section-target',
          file: node.file,
          target: `第${target}册 §${wanted}`,
          message: `${node.file} 指向 第${target}册 §${wanted}，但那一册没有这一节`,
        })
      }
    }
  }

  const ranked = nodes
    .map(node => ({ file: node.file, degree: (inDegree.get(node.file) || 0) + (outDegree.get(node.file) || 0) }))
    .sort((left, right) => right.degree - left.degree)

  return {
    nodes: nodes.map(node => ({ file: node.file, title: node.title })),
    edges,
    hub: ranked.length ? ranked[0] : null,
    orphans: items.filter(item => item.kind === 'orphan-book').length,
    overlaps: items.filter(item => item.kind === 'topic-overlap').length,
    items,
  }
}

/* --------------------------------------------------------- housekeeping */

/** Drop activation records whose transcript no longer exists anywhere. */
export function pruneStaleSessions(options) {
  const { state, dataDir, writeState } = options
  const result = readTranscripts({ dataDir })
  const present = new Set(result.conversations.map(entry => entry.id))
  const sessions = (state && state.sessions) || {}
  const removed = Object.keys(sessions).filter(id => !present.has(id))
  if (!removed.length) return { ok: true, removed: [] }
  for (const id of removed) delete sessions[id]
  if (typeof writeState === 'function') writeState({ sessions })
  return { ok: true, removed }
}

/**
 * Move a legacy session-experience book out of the library and re-home its entries.
 * The original file is archived first; nothing is deleted before the copy exists.
 */
export function migrateSessionExperience(options) {
  const { directory, books, lessonsDeps } = options
  const candidate = books.find(book => !book.index && /会话经验|经验汇总|session-experience/i.test(book.file))
  if (!candidate) return { ok: true, moved: null, reason: '库里没有会话经验册' }
  const archive = join(directory, '_archive', 'session-experience')
  try {
    mkdirSync(archive, { recursive: true })
    copyFileSync(candidate.path, join(archive, candidate.file))
  } catch (failure) {
    return { ok: false, reason: 'archive-failed', detail: String((failure && failure.message) || failure) }
  }
  const lines = String(candidate.body || '')
    .split(/\r?\n/)
    .filter(line => /^\s*[-*]\s+/.test(line))
    .map(line => line.replace(/^\s*[-*]\s+/, '').replace(/<!--.*?-->/g, '').trim())
    .filter(text => text.length >= MIN_TEXT)
  const lessons = lines.map(text => ({
    key: lessonKey(text),
    kind: classify(text) || 'fact',
    text,
    role: 'book',
    sessionId: `book:${candidate.file}`,
    evidence: [`book:${candidate.file}`],
    weight: 1,
  }))
  let removed = false
  try {
    rmSync(candidate.path, { force: true })
    removed = true
  } catch (failure) {
    return { ok: false, reason: 'remove-failed', detail: String((failure && failure.message) || failure), archived: join(archive, candidate.file) }
  }
  const rest = books.filter(book => book.file !== candidate.file)
  const plan = lessons.length && lessonsDeps ? planLessons({ books: rest, lessons }) : { books: [], stale: [], conflicts: [], unassigned: lessons, newBooks: [] }
  return {
    ok: true,
    moved: candidate.file,
    archived: join(archive, candidate.file),
    removed,
    harvested: lessons.length,
    plan,
  }
}

export const LESSON_KINDS = KIND_LABEL

export { readCache }
