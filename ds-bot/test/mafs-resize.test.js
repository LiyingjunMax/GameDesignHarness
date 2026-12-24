import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { test } from 'node:test'
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { Mafs } from 'mafs'
import resize from 'use-resize-observer'

test('Mafs uses the React 19 hook, follows its container and stops observing on unmount', async t => {
  const fromAdapter = createRequire(import.meta.resolve('use-resize-observer'))
  assert.equal(resize, fromAdapter('resize-observer-v10').useResizeObserver)
  const harness = process.env.DSH_HARNESS ?? join(import.meta.dirname, '../dev/harness')
  const { JSDOM } = createRequire(join(harness, 'package.json'))('jsdom')
  const { window } = new JSDOM('<main></main>')
  const observed = new Map()
  window.ResizeObserver = class {
    constructor(callback) { this.callback = callback }
    observe(target) { observed.set(target, this.callback) }
    unobserve(target) { observed.delete(target) }
  }
  const globals = { window, document: window.document, IS_REACT_ACT_ENVIRONMENT: true }
  for (const [key, value] of Object.entries(globals)) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, key)
    Object.defineProperty(globalThis, key, { configurable: true, value })
    t.after(() => {
      if (previous) Object.defineProperty(globalThis, key, previous)
      else delete globalThis[key]
    })
  }
  t.after(() => window.close())
  const main = window.document.querySelector('main')
  const root = createRoot(main)
  try {
    await act(async () => root.render(createElement(Mafs, { height: 200, pan: false })))
    const target = main.querySelector('.MafsView')
    assert.equal(typeof observed.get(target), 'function')
    for (const width of [480, 720]) {
      await act(async () => observed.get(target)([{ target, contentRect: { width, height: 200 } }]))
      assert.equal(Number(main.querySelector('svg').getAttribute('viewBox').split(' ')[2]), width)
    }
  } finally {
    await act(async () => root.unmount())
  }
  assert.equal(observed.size, 0)
})
