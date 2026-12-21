import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, symlinkSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { hookPaths, safePath, scanSecrets, toPortable, fromPortable } from './lib.mjs'

const base = realpathSync(mkdtempSync(join(tmpdir(), 'board-')))
const claudeDir = join(base, '.claude')
const agentsDir = join(base, '.agents', 'skills')
const outside = join(base, 'outside')
for (const d of [
  claudeDir,
  join(claudeDir, 'agents'),
  join(claudeDir, 'skills'),
  join(claudeDir, 'projects'),
  join(claudeDir, 'plugins'),
  agentsDir,
  outside,
]) {
  mkdirSync(d, { recursive: true })
}
writeFileSync(join(claudeDir, 'agents', 'a.md'), 'x')
writeFileSync(join(claudeDir, 'history.jsonl'), 'x')
writeFileSync(join(claudeDir, 'plugins', 'installed_plugins.json'), '{}')
writeFileSync(join(claudeDir, 'plugins', 'known_marketplaces.json'), '{}')
writeFileSync(join(outside, 'secret.txt'), 'x')
mkdirSync(join(agentsDir, 'brandkit'))
symlinkSync(join(agentsDir, 'brandkit'), join(claudeDir, 'skills', 'brandkit'))
symlinkSync(join(outside, 'secret.txt'), join(claudeDir, 'skills', 'evil'))
const opts = { roots: [claudeDir, agentsDir], claudeDir }

test('safePath accepte un fichier de la config', () => {
  assert.equal(safePath(join(claudeDir, 'agents', 'a.md'), opts), join(claudeDir, 'agents', 'a.md'))
})

test('safePath accepte un fichier à créer dans un dossier existant', () => {
  assert.doesNotThrow(() => safePath(join(claudeDir, 'agents', 'nouveau.md'), opts))
})

test('safePath refuse la traversée ../', () => {
  assert.throws(() => safePath(join(claudeDir, '..', 'outside', 'secret.txt'), opts), /hors périmètre/)
  assert.throws(() => safePath(join(claudeDir, 'agents', '..', '..', 'outside'), opts), /hors périmètre/)
})

test('safePath refuse un symlink qui sort de la racine', () => {
  assert.throws(() => safePath(join(claudeDir, 'skills', 'evil'), opts), /hors périmètre/)
})

test('safePath suit un symlink de skill vers ~/.agents/skills', () => {
  assert.doesNotThrow(() => safePath(join(claudeDir, 'skills', 'brandkit'), opts))
})

test('safePath follow=false vise le lien lui-même, même hors périmètre', () => {
  assert.doesNotThrow(() => safePath(join(claudeDir, 'skills', 'evil'), { ...opts, follow: false }))
})

test('safePath protège les données de session, la mémoire et le cache de plugins', () => {
  assert.throws(() => safePath(join(claudeDir, 'history.jsonl'), opts), /protégé/)
  assert.throws(() => safePath(join(claudeDir, 'projects'), opts), /protégé/)
  assert.throws(() => safePath(join(claudeDir, 'plugins', 'known_marketplaces.json'), opts), /protégé/)
  assert.doesNotThrow(() => safePath(join(claudeDir, 'plugins', 'installed_plugins.json'), opts))
})

test('scanSecrets repère un token de header, une clé hex et du base64', () => {
  const hook = `curl -s -H "X-Pet-Token: 395fd94f3542a10045d7981398811027" localhost:4242`
  assert.equal(scanSecrets(hook).length, 1)
  assert.equal(scanSecrets('KEY=' + 'a1b2c3d4'.repeat(5)).length, 1)
  assert.equal(scanSecrets('x: ' + 'Zm9vYmFy'.repeat(6)).length, 1)
  assert.equal(scanSecrets('-----BEGIN RSA PRIVATE KEY-----').length, 1)
})

test('scanSecrets ne signale pas du texte ni des chemins ordinaires', () => {
  const ok = [
    '/Users/jocelyn/.config/iterm2/cc-status',
    'Garde les tokens du design system tels quels',
    '"theme": "dark-ansi"',
    '- https://atlassian.design/tokens/design-tokens',
  ].join('\n')
  assert.deepEqual(scanSecrets(ok), [])
})

test('scanSecrets donne le numéro de ligne', () => {
  assert.deepEqual(
    scanSecrets('ok\nPASSWORD=supersecret123456').map(f => f.line),
    [2],
  )
})

test('toPortable / fromPortable : aller-retour avec un autre home', () => {
  const src = '/Users/jocelyn/.config/iterm2/cc-status'
  const portable = toPortable(src, '/Users/jocelyn')
  assert.equal(portable, '{{HOME}}/.config/iterm2/cc-status')
  assert.equal(fromPortable(portable, '/home/dev'), '/home/dev/.config/iterm2/cc-status')
  assert.equal(fromPortable(portable, '/Users/jocelyn'), src)
})

test('hookPaths développe ~ et $HOME, retire guillemets et ponctuation', () => {
  assert.deepEqual(hookPaths('~/.claude/hooks/a.sh', '/h'), ['/h/.claude/hooks/a.sh'])
  assert.deepEqual(hookPaths('node "$HOME/x/b.js"; echo ok', '/h'), ['/h/x/b.js'])
  assert.deepEqual(hookPaths("sh '${HOME}/c.sh' /usr/bin/env", '/h'), ['/h/c.sh', '/usr/bin/env'])
})

test('hookPaths ignore les variables de projet et les commandes sans chemin', () => {
  assert.deepEqual(hookPaths('"$CLAUDE_PROJECT_DIR"/.claude/hooks/p.sh', '/h'), [])
  assert.deepEqual(hookPaths('echo done 2>/dev/null', '/h'), [])
})
