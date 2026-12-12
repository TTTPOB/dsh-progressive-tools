import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const pkg = JSON.parse(readFileSync('package.json', 'utf8'))
const tag = `v${pkg.version}`
if (process.env.GITHUB_REF_TYPE === 'tag') {
  assert.equal(process.env.GITHUB_REF_NAME, tag, 'Tag must match package.json version')
}

const destination = '.artifacts/release'
rmSync(destination, { recursive: true, force: true })
mkdirSync(destination, { recursive: true })
execFileSync('pnpm', ['pack', '--pack-destination', destination], { stdio: 'inherit' })

const filename = `${pkg.name}-${pkg.version}.tgz`
const tarball = join(destination, filename)
const entries = execFileSync('tar', ['-tzf', tarball], { encoding: 'utf8' }).trim().split('\n')
assert(!entries.some(entry => /^package\/(node_modules|src|tests|scripts|\.artifacts|\.github)\//u.test(entry)), 'Archive contains development files')

const packed = JSON.parse(execFileSync('tar', ['-xOf', tarball, 'package/package.json'], { encoding: 'utf8' }))
assert.equal(packed.name, pkg.name)
assert.equal(packed.version, pkg.version)
for (const section of ['dependencies', 'peerDependencies', 'devDependencies']) {
  for (const [name, version] of Object.entries(packed[section] ?? {})) {
    assert(!/^(file:|link:|workspace:)/u.test(version), `Nonportable dependency: ${name}`)
  }
}

const exportTargets = Object.values(packed.exports).flatMap(value =>
  typeof value === 'string' ? [value] : Object.values(value),
)
for (const target of [packed.main, packed.dsh.bundle.patch, ...exportTargets]) {
  assert(entries.includes(`package/${target.replace(/^\.\//u, '')}`), `Missing published entry: ${target}`)
}

const digest = createHash('sha256').update(readFileSync(tarball)).digest('hex')
writeFileSync(join(destination, 'SHA256SUMS'), `${digest}  ${filename}\n`)
writeFileSync(join(destination, 'release-notes.md'), [
  `Prebuilt ${pkg.name} ${pkg.version}.`,
  '',
  'Ordered toolDisclosureRules support whole-name glob (* and ?) and JavaScript regex patterns. The last matching rule wins across Native declarations, Code SDK, and discovery catalogs.',
  '',
  'Breaking configuration migration: deferTools has been removed and now fails at load. Remove deferTools: all; replace deferTools: mcp with ordered rules [{ glob: "*", disclosure: "eager" }, { glob: "mcp__*", disclosure: "deferred" }]. Add exact eager MCP exceptions after these rules; rules override legacy eagerTools and tool deferLoading markers. See README for full semantics.',
  '',
  'Requires DSH 0.3.0-rc.1, Cordis 4.2.0 and Node ^24.22.3 || >=26.13.1. Replace the root tool registry in each preset. Native requires tools.setPresentationFilter; PTC native exceptions require PtcToolRegistry.directCallInstruction.',
  '',
  'Install as an ordinary dependency of the resolving profile (autoInstallPeers: false). Declare the shared progressive-tools row in $DSH_HOME/cordis.patch.yml.',
  '',
  'Keep daily bundles to official base/Web app; do not auto-append this package bundle alongside the global row.',
  '',
  'Restart the Host after installation.',
  '',
].join('\n'))
console.log(`Verified ${tarball}: ${entries.length} entries, SHA-256 ${digest}`)
