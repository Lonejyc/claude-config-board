import { realpathSync } from 'node:fs'
import { basename, dirname, join, relative, resolve, sep } from 'node:path'

// Jamais lus, écrits ni exportés (données de session, mémoire, caches, sauvegardes).
const NEVER_TOP = new Set([
  'history.jsonl',
  'projects',
  'sessions',
  'session-env',
  'telemetry',
  'file-history',
  'backups',
  'paste-cache',
  'shell-snapshots',
  'cache',
  'state',
  'rm-guard',
  'chrome',
  'ide',
  'dev-mods',
  'spares',
  'plans',
])

const inside = (root, p) => p === root || p.startsWith(root + sep)

function isBlocked(root, real) {
  if (!inside(root, real)) return false
  const rel = relative(root, real)
  if (!rel) return false
  const [top] = rel.split(sep)
  if (NEVER_TOP.has(top) || top.startsWith('policy-limits')) return true
  // plugins/ : seul installed_plugins.json est exposé (le reste est du cache de marketplaces).
  return top === 'plugins' && rel !== join('plugins', 'installed_plugins.json')
}

/**
 * Résout `p` et vérifie qu'il reste sous l'une des `roots` (après suivi des symlinks).
 * follow=false : ne suit pas le dernier maillon (pour supprimer un lien, pas sa cible).
 * `claudeDir` sert à appliquer la liste « jamais ».
 */
export function safePath(p, { roots, claudeDir, follow = true }) {
  const abs = resolve(p)
  const real = follow ? realOrParent(abs) : join(realOrParent(dirname(abs)), basename(abs))
  const realRoots = roots.map(r => realpathSync(r))
  if (!realRoots.some(r => inside(r, real))) throw new Error(`Chemin hors périmètre : ${p}`)
  if (isBlocked(realpathSync(claudeDir), real)) throw new Error(`Chemin protégé : ${p}`)
  return abs
}

// Pour un fichier à créer : on résout le dossier parent existant le plus proche.
function realOrParent(abs) {
  try {
    return realpathSync(abs)
  } catch {
    const parent = dirname(abs)
    if (parent === abs) throw new Error(`Chemin introuvable : ${abs}`)
    return join(realOrParent(parent), basename(abs))
  }
}

const SECRET_RULES = [
  // Un séparateur (: ou =) est exigé après le nom, sinon « tokens/design-tokens » dans une URL serait signalé.
  [
    'clé nommée (token, secret, key, password, bearer)',
    /(?:token|secret|api[_-]?key|passw(?:or)?d)["']?\s*[:=]\s*["']?[A-Za-z0-9_\-.+/=]{12,}|\bbearer\s+[A-Za-z0-9_\-.+/=]{12,}/i,
  ],
  ['chaîne hexadécimale longue', /\b[0-9a-f]{32,}\b/i],
  ['chaîne base64 longue', /(?<![A-Za-z0-9+/=])[A-Za-z0-9+]{40,}={0,2}(?![A-Za-z0-9+/=])/],
  ['clé privée', /-----BEGIN [A-Z ]*PRIVATE KEY-----/],
]

/** Retourne [{ rule, line }] pour chaque ligne qui ressemble à un secret. */
export function scanSecrets(text) {
  const out = []
  text.split('\n').forEach((line, i) => {
    for (const [rule, re] of SECRET_RULES) {
      if (re.test(line)) {
        out.push({ rule, line: i + 1 })
        break
      }
    }
  })
  return out
}

/** Chemins absolus cités dans une commande de hook (~/…, $HOME/…, /…). Ignore ce qui contient une autre variable ($CLAUDE_PROJECT_DIR…). */
// ponytail: découpage sur les espaces, pas un vrai parseur shell (un chemin avec espaces ou un /regex/ donnent des faux positifs) ; parseur si ça gêne
export function hookPaths(cmd, home) {
  return cmd
    .split(/\s+/)
    .map(t => t.replace(/^["']+|["';&|)]+$/g, '').replace(/^(~|\$HOME|\$\{HOME\})(?=\/)/, home))
    .filter(t => t.startsWith('/') && !t.includes('$'))
}

export const HOME_TOKEN = '{{HOME}}'
export const toPortable = (text, home) => text.split(home).join(HOME_TOKEN)
export const fromPortable = (text, home) => text.split(HOME_TOKEN).join(home)
