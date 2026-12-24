import assert from 'node:assert/strict'
import { lstatSync, realpathSync } from 'node:fs'
import { createRequire } from 'node:module'
import { test } from 'node:test'

test('desktop links its editable engine and resolves the plugin from its own install', () => {
  assert.equal(realpathSync(new URL('../node_modules/dsbot-engine', import.meta.url)), realpathSync(new URL('../engine', import.meta.url)))
  assert.equal(lstatSync(new URL('../node_modules/ds-bot', import.meta.url)).isSymbolicLink(), false)
  const app = createRequire(import.meta.url)
  const plugin = createRequire(app.resolve('ds-bot'))
  for (const name of ['@deepseek-ai/cordis', '@deepseek-ai/dsh-scope']) {
    assert.equal(plugin.resolve(name), app.resolve(name))
  }
})
