import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

test('required host peers are available for development and stay out of the production lock graph', () => {
  const read = file => JSON.parse(readFileSync(new URL(file, import.meta.url), 'utf8'))
  const pkg = read('../package.json')
  const { packages } = read('../package-lock.json')
  for (const name of Object.keys(pkg.peerDependencies)) {
    if (pkg.peerDependenciesMeta?.[name]?.optional) continue
    assert.ok(pkg.devDependencies[name], name)
    assert.equal(packages['node_modules/' + name]?.version, pkg.devDependencies[name], name)
  }
  for (const [path, entry] of Object.entries(packages)) {
    if (path.includes('node_modules/@deepseek-ai/')) assert.equal(entry.dev, true, path)
  }
})
