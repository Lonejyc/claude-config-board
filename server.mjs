import http from 'node:http'
import { createHash } from 'node:crypto'
import {
  accessSync,
  chmodSync,
  constants,
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  readlinkSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { fromPortable, hookPaths, safePath, scanSecrets, toPortable } from './lib.mjs'

const HOME = homedir()
const CLAUDE = process.env.CLAUDE_DIR ?? join(HOME, '.claude')
const AGENTS = join(HOME, '.agents', 'skills') // cible des symlinks de skills
const HERE = dirname(fileURLToPath(import.meta.url))
const CONFIG = process.env.CONFIG_DIR ?? join(HERE, 'config') // l'app Mac le sort de son bundle signé
const PORT = Number(process.env.PORT ?? 4747)
const SETTINGS = join(CLAUDE, 'settings.json')
const SAFE = {
  roots: [CLAUDE, ...(!process.env.CLAUDE_DIR && existsSync(AGENTS) ? [AGENTS] : [])],
  claudeDir: CLAUDE,
}
const MAX_FILES = 500
const MAX_BYTES = 5 * 1024 * 1024
const DEFAULT_SETTINGS_KEYS = ['language', 'model', 'theme']
const PLUGIN_KEYS = ['enabledPlugins', 'extraKnownMarketplaces']
// Réglages dont la valeur est une commande exécutée sur la machine : même alerte que les hooks à l'application.
const COMMAND_KEYS = ['statusLine', 'apiKeyHelper', 'awsAuthRefresh', 'awsCredentialExport', 'otelHeadersHelper']
const SETTINGS_FILES = /^settings(\.local)?\.json$/

class HttpError extends Error {
  constructor(code, message) {
    super(message)
    this.code = code
  }
}
const fail = (code, message) => {
  throw new HttpError(code, message)
}

// ---------- utilitaires fichiers ----------

const readJson = (p, fallback) => {
  try {
    return JSON.parse(readFileSync(p, 'utf8'))
  } catch {
    return fallback
  }
}
const entries = dir => {
  try {
    return readdirSync(dir, { withFileTypes: true })
  } catch {
    return []
  }
}
const isText = buf => !buf.subarray(0, 8000).includes(0)
const stamp = () => new Date().toISOString().replace(/[:.]/g, '-')
const tilde = abs => '~/' + relative(HOME, abs)
const hash = s => createHash('sha1').update(s).digest('hex').slice(0, 8)

// links : liste aussi les symlinks ({ rel, abs, link }) au lieu de les ignorer (sans deref).
function walk(dir, opts, base = '', depth = 0, acc = []) {
  const { deref, links } = opts
  if (depth > 8) return acc
  for (const e of entries(dir)) {
    if (['.git', 'node_modules', '.DS_Store'].includes(e.name)) continue
    const abs = join(dir, e.name)
    let st
    try {
      st = deref ? statSync(abs) : lstatSync(abs)
    } catch {
      continue
    }
    if (st.isDirectory()) walk(abs, opts, join(base, e.name), depth + 1, acc)
    else if (links && st.isSymbolicLink()) acc.push({ rel: join(base, e.name), abs, link: readlinkSync(abs) })
    else if (st.isFile()) acc.push({ rel: join(base, e.name), abs, size: st.size, mode: st.mode & 0o777 })
  }
  return acc
}

function frontmatter(text) {
  const m = text.match(/^---\r?\n([\s\S]*?)\r?\n---/)
  const out = {}
  if (!m) return out
  let key = null
  for (const line of m[1].split(/\r?\n/)) {
    const kv = line.match(/^([\w-]+):\s*(.*)$/)
    if (kv) {
      key = kv[1]
      out[key] = kv[2].replace(/^[>|][+-]?$/, '').replace(/^["']|["']$/g, '')
    } else if (key && /^\s+\S/.test(line)) out[key] = `${out[key]} ${line.trim()}`.trim()
  }
  return out
}

// Sauvegarde dans backups/board-<date>/ avant toute modification ou suppression.
// Un dossier par requête (remis à null dans le handler HTTP) : deux actions ne s'écrasent jamais.
let backupDir = null
const backupRoot = () => (backupDir ??= join(CLAUDE, 'backups', `board-${stamp()}-${Math.random().toString(36).slice(2, 6)}`))
function backupCopy(abs) {
  const dest = join(backupRoot(), relative(CLAUDE, abs))
  mkdirSync(dirname(dest), { recursive: true })
  copyFileSync(abs, dest)
}

// ---------- inventaire ----------

const inScope = abs => {
  try {
    safePath(abs, SAFE)
    return true
  } catch {
    return false
  }
}

function exportFiles(item) {
  if (item.category === 'skills') {
    // un lien symbolique qui pointe hors du périmètre (ex. ~/.ssh) n'est jamais exporté
    return walk(item.path, { deref: true })
      .filter(f => inScope(f.abs))
      .map(f => ({ ...f, rel: join(item.rel, f.rel) }))
  }
  if (item.exportable && item.path && !item.virtual) {
    const st = statSync(item.path)
    return [{ rel: item.rel, abs: item.path, size: st.size, mode: st.mode & 0o777 }]
  }
  return []
}

function scanFiles(files) {
  const secrets = []
  let blocked = null
  if (files.length > MAX_FILES || files.reduce((n, f) => n + f.size, 0) > MAX_BYTES) {
    blocked = 'trop volumineux pour un export (plus de 500 fichiers ou 5 Mo)'
  } else {
    for (const f of files) {
      const buf = readFileSync(f.abs)
      if (!isText(buf)) continue
      if (f.size > 1024 * 1024) {
        blocked = `${f.rel} : fichier texte trop gros pour être vérifié (plus de 1 Mo)`
        break
      }
      for (const s of scanSecrets(buf.toString('utf8'))) secrets.push({ ...s, file: f.rel })
    }
  }
  return { secrets, blocked }
}

function fileItem(category, abs, { name, readonly = false, exportable = true, deletable = true } = {}) {
  let st
  try {
    st = statSync(abs)
  } catch {
    return null
  }
  const link = lstatSync(abs)
  const isDir = st.isDirectory()
  const main = isDir ? join(abs, 'SKILL.md') : abs
  const text = existsSync(main) && statSync(main).isFile() && statSync(main).size < 1024 * 1024 ? readFileSync(main, 'utf8') : null
  const fm = text ? frontmatter(text) : {}
  const rel = relative(CLAUDE, abs)
  const item = {
    id: `${category}:${rel}`,
    category,
    name: name ?? basename(abs).replace(/\.md$/, ''),
    desc: fm.description ?? (text ? (text.split('\n').find(l => l.trim() && !l.startsWith('---')) ?? '').replace(/^#+\s*/, '') : ''),
    display: tilde(abs),
    rel,
    path: abs,
    file: text !== null ? main : null,
    isLink: link.isSymbolicLink(),
    linkTarget: link.isSymbolicLink() ? tilde(realpathSync(abs)) : null,
    size: st.size,
    mtime: st.mtimeMs,
    readonly,
    exportable,
    deletable,
    secrets: [],
    blocked: null,
    problems: [],
  }
  if (category === 'skills' && isDir && text === null) item.problems.push({ level: 'bad', text: 'SKILL.md absent' })
  else if ((category === 'skills' || category === 'agents') && !fm.description)
    item.problems.push({ level: 'warn', text: 'Pas de description dans le frontmatter' })
  if (exportable) Object.assign(item, scanFiles(exportFiles(item)))
  return item
}

// Chemins cités par une commande de hook : absent → erreur ; présent en 1er token mais non exécutable → alerte.
function hookProblems(cmd) {
  const show = p => (p.startsWith(HOME) ? tilde(p) : p)
  const out = hookPaths(cmd, HOME)
    .filter(p => !existsSync(p))
    .map(p => ({ level: 'bad', text: `Fichier introuvable : ${show(p)}` }))
  const first = hookPaths(cmd.trim().split(/\s+/)[0], HOME)[0]
  if (first && existsSync(first)) {
    try {
      accessSync(first, constants.X_OK)
    } catch {
      out.push({ level: 'warn', text: `Non exécutable : ${show(first)}` })
    }
  }
  return out
}

// Ce qui n'a pas de carte : settings.json illisible, liens symboliques cassés.
function globalIssues() {
  const issues = []
  if (existsSync(SETTINGS)) {
    try {
      JSON.parse(readFileSync(SETTINGS, 'utf8'))
    } catch (e) {
      issues.push({ level: 'bad', where: 'settings.json', text: `Illisible : ${e.message}` })
    }
  }
  const dirs = [
    [CLAUDE, /\.md$/],
    [join(CLAUDE, 'agents'), /\.md$/],
    [join(CLAUDE, 'commands'), /\.md$/],
    [join(CLAUDE, 'skills'), /^[^.]/],
    [join(CLAUDE, 'hooks'), /./],
  ]
  for (const [dir, re] of dirs) {
    for (const e of entries(dir)) {
      const abs = join(dir, e.name)
      if (re.test(e.name) && e.isSymbolicLink() && !existsSync(abs))
        issues.push({ level: 'bad', where: tilde(abs), text: `Lien symbolique cassé → ${readlinkSync(abs)}` })
    }
  }
  return issues
}

function inventory() {
  const items = []
  const add = it => it && items.push(it)
  const mdFiles = dir =>
    entries(dir)
      .filter(e => e.name.endsWith('.md'))
      .map(e => join(dir, e.name))

  mdFiles(CLAUDE).forEach(p => add(fileItem('instructions', p, { name: basename(p) })))
  mdFiles(join(CLAUDE, 'agents')).forEach(p => add(fileItem('agents', p)))
  mdFiles(join(CLAUDE, 'commands')).forEach(p => add(fileItem('commands', p)))

  for (const e of entries(join(CLAUDE, 'skills'))) {
    if (e.name.startsWith('.')) continue // .trash, .bucket-* : internes à Claude
    const abs = join(CLAUDE, 'skills', e.name)
    let st
    try {
      st = statSync(abs)
    } catch {
      continue
    }
    if (!st.isDirectory()) continue
    if (e.name === 'synced') {
      for (const s of entries(abs)) {
        if (s.name.startsWith('.')) continue
        add(fileItem('synced', join(abs, s.name), { readonly: true, exportable: false, deletable: false }))
      }
    } else add(fileItem('skills', abs))
  }

  for (const e of entries(join(CLAUDE, 'hooks'))) {
    const abs = join(CLAUDE, 'hooks', e.name)
    if (statSync(abs, { throwIfNoEntry: false })?.isFile()) add(fileItem('hooks', abs, { name: e.name }))
  }

  const settings = readJson(SETTINGS, {})

  // Entrées de hooks déclarées dans settings.json
  const seen = new Map()
  for (const [event, groups] of Object.entries(settings.hooks ?? {})) {
    for (const g of groups) {
      for (const h of g.hooks ?? []) {
        const cmd = h.command ?? JSON.stringify(h)
        const n = (seen.get(event + cmd) ?? 0) + 1
        seen.set(event + cmd, n)
        add({
          id: `hook:${event}:${hash(cmd)}:${n}`,
          category: 'hooks',
          virtual: true,
          name: event,
          desc: cmd,
          display: 'settings.json › hooks',
          preview: JSON.stringify({ event, matcher: g.matcher, ...h }, null, 2),
          event,
          command: cmd,
          matcher: g.matcher,
          hook: h,
          readonly: true,
          exportable: true,
          deletable: false,
          secrets: scanSecrets(cmd).map(s => ({ ...s, file: 'settings.json' })),
          blocked: null,
          problems: h.command ? hookProblems(h.command) : [],
        })
      }
    }
  }

  // Plugins : installed_plugins.json + enabledPlugins
  const installed = readJson(join(CLAUDE, 'plugins', 'installed_plugins.json'), {}).plugins ?? {}
  const enabled = settings.enabledPlugins ?? {}
  for (const name of new Set([...Object.keys(installed), ...Object.keys(enabled)])) {
    const inst = installed[name]?.[0]
    add({
      id: `plugin:${name}`,
      category: 'plugins',
      virtual: true,
      name,
      desc: `marketplace ${name.split('@')[1] ?? '?'}${inst?.version ? ` · v${inst.version}` : ''}`,
      display: 'settings.json › enabledPlugins',
      preview: JSON.stringify({ enabled: enabled[name] === true, installed: inst ?? null }, null, 2),
      enabled: enabled[name] === true,
      marketplace: name.split('@')[1],
      readonly: true,
      exportable: enabled[name] === true,
      deletable: true,
      secrets: [],
      blocked: null,
      problems:
        enabled[name] === true && !inst
          ? [{ level: 'warn', text: "Activé mais non installé : il s'installera au prochain lancement de Claude Code" }]
          : [],
    })
  }

  const settingsKeys = Object.keys(settings)
    .filter(k => k !== 'hooks' && !PLUGIN_KEYS.includes(k))
    .map(key => ({
      key,
      preview: JSON.stringify(settings[key]).slice(0, 140),
      secrets: scanSecrets(JSON.stringify(settings[key], null, 2)),
      default: DEFAULT_SETTINGS_KEYS.includes(key),
    }))

  return { items, settingsKeys, issues: globalIssues(), claudeDir: tilde(CLAUDE) }
}

const toPublic = ({ path, file, hook, ...rest }) => ({ ...rest, hasFile: !!file, editable: !rest.readonly && !!file })

function findItem(id) {
  const it = inventory().items.find(i => i.id === id)
  return it ?? fail(404, `Élément introuvable : ${id}`)
}

// ---------- settings.json ----------

function writeSettings(obj) {
  const raw = existsSync(SETTINGS) ? readFileSync(SETTINGS, 'utf8') : ''
  const indent = raw.match(/^\{\r?\n([ \t]+)"/)?.[1] ?? '  '
  if (existsSync(SETTINGS)) backupCopy(SETTINGS)
  writeFileSync(SETTINGS, JSON.stringify(obj, null, indent) + '\n')
}

// ---------- actions ----------

function readItemFile(id) {
  const it = findItem(id)
  if (!it.file) fail(400, "Cet élément n'a pas de fichier à afficher")
  safePath(it.file, SAFE)
  return { content: readFileSync(it.file, 'utf8'), readonly: it.readonly, display: tilde(it.file) }
}

function saveItemFile(id, content) {
  const it = findItem(id)
  if (it.readonly || !it.file) fail(403, 'Cet élément est en lecture seule')
  if (typeof content !== 'string') fail(400, 'Contenu invalide')
  safePath(it.file, SAFE)
  backupCopy(it.file)
  writeFileSync(it.file, content)
  return { saved: true, backup: tilde(backupRoot()) }
}

function deleteItem(id) {
  const it = findItem(id)
  if (!it.deletable) fail(403, 'Cet élément ne peut pas être supprimé')
  if (it.category === 'plugins') return removePlugin(it.name)
  const abs = safePath(it.path, { ...SAFE, follow: false }) // un symlink : seul le lien est déplacé
  const dest = join(backupRoot(), it.rel)
  mkdirSync(dirname(dest), { recursive: true })
  renameSync(abs, dest)
  return { deleted: true, backup: tilde(dest) }
}

function togglePlugin(name) {
  const settings = readJson(SETTINGS, {})
  const known = new Set([
    ...Object.keys(settings.enabledPlugins ?? {}),
    ...Object.keys(readJson(join(CLAUDE, 'plugins', 'installed_plugins.json'), {}).plugins ?? {}),
  ])
  if (!known.has(name)) fail(404, `Plugin inconnu : ${name}`)
  settings.enabledPlugins = { ...settings.enabledPlugins, [name]: settings.enabledPlugins?.[name] !== true }
  writeSettings(settings)
  return { name, enabled: settings.enabledPlugins[name] }
}

// Retire la déclaration (settings.json) et l'installation (installed_plugins.json) ; le cache reste en place.
function removePlugin(name) {
  const path = join(CLAUDE, 'plugins', 'installed_plugins.json')
  const installed = readJson(path, {})
  if (installed.plugins?.[name]) {
    safePath(path, SAFE)
    backupCopy(path)
    delete installed.plugins[name]
    writeFileSync(path, JSON.stringify(installed, null, 2) + '\n')
  }
  const settings = readJson(SETTINGS, {})
  if (settings.enabledPlugins?.[name] !== undefined) {
    delete settings.enabledPlugins[name]
    writeSettings(settings)
  }
  return { deleted: true, backup: tilde(backupRoot()) }
}

// ---------- sauvegardes ----------

const BACKUP_NAME = /^board-[\w-]+$/

// Fichiers d'un dossier de sauvegarde, avec leur état face à la config actuelle :
// absent (à recréer), modified (sera écrasé), same (rien à faire). Un lien n'est jamais écrasé.
function backupFiles(name) {
  if (!BACKUP_NAME.test(name ?? '')) fail(400, 'Nom de sauvegarde invalide')
  const root = join(CLAUDE, 'backups', name)
  if (!statSync(root, { throwIfNoEntry: false })?.isDirectory()) fail(404, `Sauvegarde introuvable : ${name}`)
  return walk(root, { links: true }).map(f => {
    const dest = join(CLAUDE, f.rel)
    const status =
      f.link !== undefined
        ? lstatSync(dest, { throwIfNoEntry: false })
          ? 'same'
          : 'absent'
        : !existsSync(dest)
          ? 'absent'
          : readFileSync(dest).equals(readFileSync(f.abs))
            ? 'same'
            : 'modified'
    return { ...f, dest, status }
  })
}

function listBackups() {
  return entries(join(CLAUDE, 'backups'))
    .filter(e => e.isDirectory() && BACKUP_NAME.test(e.name))
    .map(e => e.name)
    .sort()
    .reverse()
    .slice(0, 50)
    .map(name => {
      const files = backupFiles(name)
      const m = name.match(/^board-(\d{4}-\d\d-\d\d)T(\d\d)-(\d\d)-(\d\d)-(\d{3})Z/)
      return {
        name,
        date: m ? `${m[1]}T${m[2]}:${m[3]}:${m[4]}.${m[5]}Z` : null,
        files: files.map(({ rel, status }) => ({ rel, status })),
        pending: files.filter(f => f.status !== 'same').length,
      }
    })
}

function restoreBackup(name) {
  const todo = backupFiles(name).filter(f => f.status !== 'same')
  // tout est validé avant d'écrire : un chemin refusé n'abandonne pas une restauration à moitié faite
  const dests = todo.map(f => safePath(f.dest, f.link === undefined ? SAFE : { ...SAFE, follow: false }))
  todo.forEach((f, i) => {
    if (f.status === 'modified') backupCopy(dests[i]) // la version actuelle part à son tour en sauvegarde
    mkdirSync(dirname(dests[i]), { recursive: true })
    if (f.link === undefined) copyFileSync(f.abs, dests[i])
    else symlinkSync(f.link, dests[i])
  })
  return { restored: todo.length, backup: backupDir ? tilde(backupDir) : null }
}

// ---------- export ----------

function doExport({ ids = [], settingsKeys = [] }) {
  if (!Array.isArray(ids) || !Array.isArray(settingsKeys)) fail(400, 'Sélection invalide')
  const inv = inventory()
  const byId = new Map(inv.items.map(i => [i.id, i]))
  const picked = ids.map(id => byId.get(id) ?? fail(400, `Élément inconnu : ${id}`))
  for (const it of picked) {
    if (!it.exportable) fail(400, `${it.name} n'est pas exportable`)
    if (it.blocked) fail(400, `${it.name} : ${it.blocked}`)
    if (it.secrets.length) fail(400, `${it.name} : secret détecté (${it.secrets[0].rule}, ${it.secrets[0].file}:${it.secrets[0].line})`)
  }
  const settings = readJson(SETTINGS, {})
  const out = {}
  for (const key of settingsKeys) {
    const meta = inv.settingsKeys.find(k => k.key === key) ?? fail(400, `Clé inconnue : ${key}`)
    if (meta.secrets.length) fail(400, `settings.json › ${key} : secret détecté (${meta.secrets[0].rule})`)
    out[key] = settings[key]
  }
  const hooks = picked.filter(i => i.category === 'hooks' && i.virtual)
  if (hooks.length) {
    out.hooks = {}
    for (const h of hooks) {
      const groups = (out.hooks[h.event] ??= [])
      let g = groups.find(x => x.matcher === h.matcher)
      if (!g) groups.push((g = { ...(h.matcher !== undefined && { matcher: h.matcher }), hooks: [] }))
      g.hooks.push(h.hook)
    }
  }
  const plugins = picked.filter(i => i.category === 'plugins')
  if (plugins.length) {
    const known = readJson(join(CLAUDE, 'plugins', 'known_marketplaces.json'), {})
    out.enabledPlugins = {}
    out.extraKnownMarketplaces = {}
    for (const p of plugins) {
      out.enabledPlugins[p.name] = p.enabled
      const mkt = settings.extraKnownMarketplaces?.[p.marketplace] ?? (known[p.marketplace] && { source: known[p.marketplace].source })
      if (mkt) out.extraKnownMarketplaces[p.marketplace] = mkt
    }
  }

  // out comprend aussi les marketplaces (URL git avec token) : rien n'est écrit sans scan complet
  const leak = scanSecrets(JSON.stringify(out, null, 2))[0]
  if (leak) fail(400, `settings.json exporté : secret détecté (${leak.rule})`)

  if (basename(CONFIG) !== 'config') fail(500, 'Dossier config invalide')
  rmSync(CONFIG, { recursive: true, force: true })
  let written = 0
  for (const it of picked) {
    for (const f of exportFiles(it)) {
      const dest = join(CONFIG, 'files', f.rel)
      mkdirSync(dirname(dest), { recursive: true })
      const buf = readFileSync(f.abs)
      writeFileSync(dest, isText(buf) ? toPortable(buf.toString('utf8'), HOME) : buf, { mode: f.mode })
      chmodSync(dest, f.mode)
      written++
    }
  }
  mkdirSync(CONFIG, { recursive: true })
  if (Object.keys(out).length) writeFileSync(join(CONFIG, 'settings.json'), toPortable(JSON.stringify(out, null, 2), HOME) + '\n')
  writeFileSync(
    join(CONFIG, 'manifest.json'),
    JSON.stringify(
      {
        exportedAt: new Date().toISOString(),
        items: picked.map(i => ({ id: i.id, category: i.category, name: i.name })),
        settingsKeys,
      },
      null,
      2,
    ) + '\n',
  )
  return { dir: CONFIG, files: written, items: picked.length, settingsKeys: Object.keys(out) }
}

// ---------- application ----------

function planApply() {
  const root = join(CONFIG, 'files')
  const files = (existsSync(root) ? walk(root, { deref: false }) : []).map(f => {
    const buf = readFileSync(f.abs)
    const content = isText(buf) ? Buffer.from(fromPortable(buf.toString('utf8'), HOME)) : buf
    const dest = join(CLAUDE, f.rel)
    const status = !existsSync(dest) ? 'new' : readFileSync(dest).equals(content) ? 'same' : 'modified'
    return { rel: f.rel, dest, content, mode: f.mode, status }
  })
  // settings.json passe par la fusion (config/settings.json) et son alerte hooks : jamais en copie directe
  if (files.some(f => SETTINGS_FILES.test(f.rel)))
    fail(400, 'config/files/ ne doit pas contenir settings.json : utilise config/settings.json')

  const cfgPath = join(CONFIG, 'settings.json')
  const cur = readJson(SETTINGS, {})
  const merged = structuredClone(cur)
  const changes = []
  const kept = []
  if (existsSync(cfgPath)) {
    const cfg = JSON.parse(fromPortable(readFileSync(cfgPath, 'utf8'), HOME))
    for (const [key, val] of Object.entries(cfg)) {
      if (key === 'hooks') {
        for (const [event, groups] of Object.entries(val)) {
          const have = new Set((merged.hooks?.[event] ?? []).flatMap(g => (g.hooks ?? []).map(h => h.command)))
          for (const g of groups) {
            const fresh = (g.hooks ?? []).filter(h => !have.has(h.command))
            if (!fresh.length) continue
            ;((merged.hooks ??= {})[event] ??= []).push({ ...g, hooks: fresh })
            fresh.forEach(h => changes.push({ kind: 'hook', label: `hook ${event}`, detail: h.command }))
          }
        }
      } else if (PLUGIN_KEYS.includes(key)) {
        for (const [name, v] of Object.entries(val)) {
          const have = merged[key]?.[name]
          if (have === undefined) {
            ;(merged[key] ??= {})[name] = v
            changes.push({ kind: 'setting', label: `${key}.${name}`, detail: JSON.stringify(v) })
          } else if (JSON.stringify(have) !== JSON.stringify(v)) kept.push(`${key}.${name} (valeur locale conservée)`)
        }
      } else if (JSON.stringify(merged[key]) !== JSON.stringify(val)) {
        changes.push({
          kind: COMMAND_KEYS.includes(key) ? 'hook' : 'setting',
          label: key,
          detail: `${JSON.stringify(merged[key]) ?? '∅'} → ${JSON.stringify(val)}`,
        })
        merged[key] = val
      }
    }
  }
  return {
    files,
    merged,
    changes,
    kept,
    exported: existsSync(join(CONFIG, 'manifest.json')) ? readJson(join(CONFIG, 'manifest.json'), {}).exportedAt : null,
  }
}

const previewApply = () => {
  const { files, changes, kept, exported } = planApply()
  return {
    exported,
    files: files.map(({ rel, status }) => ({ rel, status })),
    changes,
    kept,
    pending: files.filter(f => f.status !== 'same').length + changes.length,
  }
}

function applyConfig() {
  const { files, merged, changes } = planApply()
  let written = 0
  for (const f of files) {
    if (f.status === 'same') continue
    const dest = safePath(f.dest, SAFE)
    if (f.status === 'modified') backupCopy(dest)
    mkdirSync(dirname(dest), { recursive: true })
    writeFileSync(dest, f.content)
    chmodSync(dest, f.mode)
    written++
  }
  if (changes.length) writeSettings(merged)
  return { written, settingsChanges: changes.length, backup: backupDir ? tilde(backupDir) : null }
}

// ---------- HTTP ----------

const ROUTES = {
  'GET /api/inventory': () => {
    const inv = inventory()
    return { ...inv, items: inv.items.map(toPublic) }
  },
  'GET /api/file': q => readItemFile(q.get('id')),
  'PUT /api/file': (_, b) => saveItemFile(b.id, b.content),
  'DELETE /api/item': q => deleteItem(q.get('id')),
  'POST /api/plugins/toggle': (_, b) => togglePlugin(b.name),
  'GET /api/backups': () => listBackups(),
  'POST /api/backups/restore': (_, b) => restoreBackup(b.name),
  'POST /api/export': (_, b) => doExport(b),
  'GET /api/apply/preview': () => previewApply(),
  'POST /api/apply': () => applyConfig(),
}

// Anti-clickjacking : la page ne doit jamais pouvoir être encadrée par un autre site.
const send = (res, code, body, type = 'application/json; charset=utf-8') => {
  res.writeHead(code, {
    'content-type': type,
    'cache-control': 'no-store',
    'x-frame-options': 'DENY',
    'content-security-policy': "frame-ancestors 'none'",
    'x-content-type-options': 'nosniff',
  })
  res.end(typeof body === 'string' ? body : JSON.stringify(body))
}

const readBody = req =>
  new Promise((resolve, reject) => {
    let data = ''
    req.on('data', c => {
      data += c
      if (data.length > 2e6) {
        reject(new HttpError(413, 'Corps trop gros'))
        req.destroy()
      }
    })
    req.on('end', () => {
      try {
        resolve(data ? JSON.parse(data) : {})
      } catch {
        reject(new HttpError(400, 'JSON invalide'))
      }
    })
  })

const server = http.createServer(async (req, res) => {
  try {
    // Anti DNS-rebinding : seul localhost:<port> est accepté. Les écritures exigent en plus une Origin identique.
    const hosts = [`127.0.0.1:${PORT}`, `localhost:${PORT}`]
    if (!hosts.includes(req.headers.host)) fail(403, 'Hôte refusé')
    if (req.method !== 'GET' && !hosts.map(h => `http://${h}`).includes(req.headers.origin)) fail(403, 'Origine refusée')

    const url = new URL(req.url, `http://${req.headers.host}`)
    if (req.method === 'GET' && url.pathname === '/') {
      const page = join(HERE, 'index.html')
      return existsSync(page)
        ? send(res, 200, readFileSync(page, 'utf8'), 'text/html; charset=utf-8')
        : send(res, 404, { error: 'index.html absent' })
    }
    const route = ROUTES[`${req.method} ${url.pathname}`] ?? fail(404, 'Route inconnue')
    const body = req.method === 'GET' || req.method === 'DELETE' ? {} : await readBody(req)
    backupDir = null
    send(res, 200, route(url.searchParams, body))
  } catch (e) {
    send(res, e.code ?? 500, { error: e.message })
  }
})

server.listen(PORT, '127.0.0.1', () => console.log(`Board : http://localhost:${PORT}  (config : ${tilde(CLAUDE)})`))

// App Mac : stdin se ferme quand la fenêtre disparaît (même tuée), le serveur ne doit pas lui survivre.
if (process.env.BOARD_APP) process.stdin.on('end', () => process.exit()).resume()
