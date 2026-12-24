import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { bundleMailParser } from '../scripts/build-mail-parser.mjs'

test('the published mail reader matches the locked build and needs no consumer overrides', async () => {
  const read = file => readFileSync(new URL(`../${file}`, import.meta.url), 'utf8')
  const pkg = JSON.parse(read('package.json'))
  assert.ok(pkg.files.includes('mail-parser.js'))
  const lock = JSON.parse(read('package-lock.json'))
  // An override can make the local version look safe while downstream
  // installers still resolve the original mailparser -> domutils chain.
  const buildOnly = new Set(['mailparser', 'html-to-text', 'htmlparser2', 'domutils'])
  for (const [path, entry] of Object.entries(lock.packages)) {
    const name = entry.name ?? path.split('node_modules/').at(-1)
    if (buildOnly.has(name)) assert.equal(entry.dev, true, path)
  }
  assert.equal(await bundleMailParser(), read('mail-parser.js').replaceAll('\r\n', '\n'), 'run npm run build')
})
