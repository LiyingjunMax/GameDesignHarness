const assert = require('node:assert/strict')
const fs = require('node:fs')
const Module = require('node:module')
const os = require('node:os')
const path = require('node:path')
const { test } = require('node:test')

// Exercise the actual XML parser and CSS middleware without loading native views or networking.
// Restore every cache entry before returning, including the two modules that capture the stubs.
function svgParser() {
  const base = path.dirname(require.resolve('react-native-svg'))
  const xml = require.resolve(path.join(base, 'xml'))
  const css = require.resolve(path.join(base, 'css/css'))
  const saved = new Map([[xml, require.cache[xml]], [css, require.cache[css]]])
  function stub(id, exports) {
    const key = require.resolve(id)
    saved.set(key, require.cache[key])
    require.cache[key] = Object.assign(new Module(key), { loaded: true, exports })
  }
  try {
    delete require.cache[xml]
    delete require.cache[css]
    stub(path.join(base, 'xmlTags'), { tags: { svg: 'svg', style: 'style', g: 'g', rect: 'rect', circle: 'circle' } })
    stub(path.join(base, 'utils/fetchData'), {})
    const parser = require(xml)
    stub('react-native-svg', parser)
    return { parse: parser.parse, inlineStyles: require(css).inlineStyles }
  } finally {
    for (const [key, value] of saved) {
      if (value) require.cache[key] = value
      else delete require.cache[key]
    }
  }
}

test('SVG CSS matches XML attributes, combinators and cascade through the native SVG adapter', () => {
  const { parse, inlineStyles } = svgParser()
  function render(styles) {
    const result = {}
    const source = '<svg><style>' + styles + '</style><g id="parent"><rect id="one" class="a b" fill="red"/>' +
      '<circle id="two" class="b" style="fill:gray"/><rect id="three"/><g><rect id="four" class="a"/></g></g><rect id="five"/></svg>'
    parse(source, root => {
      function walk(node) {
        if (typeof node === 'string') return
        if (node.props.id) result[node.props.id] = node.props.style
        node.children.forEach(walk)
      }
      walk(inlineStyles(root))
      return root
    })
    return result
  }
  for (const [selector, expected] of [
    ['rect', 'one three four five'], ['.a', 'one four'], ['.b', 'one two'], ['#two', 'two'],
    ['g > rect', 'one three four'], ['#parent rect', 'one three four'], ['circle + rect', 'three'],
    ['circle ~ rect', 'three'], ['[fill]', 'one'], ['[fill="red"]', 'one'], ['[class~="a"]', 'one four'],
    ['[id^="t"]', 'two three'], ['[id$="e"]', 'one three five'], ['[id*="ou"]', 'four'],
    ['rect, circle', 'one two three four five'], ['RECT', ''], ['[absent]', ''], ['g > .b + rect', 'three'],
  ]) {
    const result = render(selector + '{stroke:green}')
    assert.equal(Object.keys(result).filter(k => result[k]?.stroke === 'green').join(' '), expected, selector)
  }
  const result = render('rect{fill:blue}.a{fill:yellow}#one{fill:pink}circle{fill:black!important}')
  assert.deepEqual(['one', 'two', 'three', 'four', 'five'].map(id => result[id].fill), ['pink', 'black', 'blue', 'yellow', 'blue'])
  assert.equal(render('circle{fill:red}').two.fill, 'gray')
})

test('Expo fingerprint filters native outputs, honors exceptions and hashes only retained files', async t => {
  const { normalizeOptionsAsync } = require('@expo/fingerprint/build/Options')
  const { createFingerprintFromSourcesAsync } = require('@expo/fingerprint/build/hash/Hash')
  const { isIgnoredPathWithMatchObjects: matches } = require('@expo/fingerprint/build/utils/Path')
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mobile-fingerprint-'))
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  function put(name, content) {
    const file = path.join(root, name)
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(file, content)
  }
  const keep = ['src/.hidden/data', 'src/android/app/src/App.kt', 'src/assets/keep.txt', 'src/files/L.kt', 'src/ios/Core.m']
  const skip = [
    'src/android/build/out.o', 'src/ios/Pods/lib.m', 'src/.DS_Store', 'src/files/A.tmp', 'src/files/B.map',
    'src/assets/drop.txt', 'src/cache/nested/b', 'src/node_modules/a/index.js', 'src/ios/.xcode.env.local',
    'src/android/.gradle/tmp/a', 'src/ios/abc.xcworkspace/xcuserdata/x', 'src/files/K.java',
  ]
  put('package.json', '{"name":"sample","version":"1.0.0"}')
  for (const file of [...keep, ...skip]) put(file, file)
  const options = await normalizeOptionsAsync(root, {
    debug: true,
    ignorePaths: ['src/files/*.{tmp,map}', 'src/assets/**', '!src/assets/keep.txt', 'src/cache/', 'src/files/@(K|M).java'],
  })
  for (const file of ['../android/build/z', '../../ios/Pods/x']) assert.ok(matches(file, options.ignorePathMatchObjects))
  assert.ok(matches('src/cache', options.ignoreDirMatchObjects))
  assert.ok(!matches('src/assets', options.ignoreDirMatchObjects))
  const create = () => createFingerprintFromSourcesAsync([{ type: 'dir', filePath: 'src', reasons: ['test'] }], root, options)
  const before = await create()
  function leaves(node) {
    return node.children ? node.children.flatMap(leaves) : [node.path]
  }
  assert.deepEqual(leaves(before.sources[0].debugInfo).sort(), keep)
  for (const file of skip) put(file, 'ignored')
  assert.equal((await create()).hash, before.hash)
  put('src/assets/keep.txt', 'retained')
  assert.notEqual((await create()).hash, before.hash)
})
