// Fork (feat/project-scope), phase 1: projects.json, optional projectId / projectRole,
// channel endpoints, duplicate and delete behaviour.
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { createRuntime } from '../index.js'
import { fakeContext } from './fake-ctx.js'
import { DEFAULT_SETTINGS, readProjects, writeProjects } from '../src/host/projects/store.js'
import { projectIdOf, roleOf, scopeOf } from '../src/host/projects/model.js'
import { manifestEntry } from '../src/host/storage-manifest.js'

// An old state.json: no Bot or group chat has projectId / projectRole.
const TEAM = {
  version: 1,
  mainBotIds: ['chief'],
  revision: 1,
  whaleStored: true,
  bots: {
    chief: { id: 'chief', sessionId: 'chief', name: 'Chief', role: 'Lead', instructions: '', createdAt: 1 },
    writer: { id: 'writer', sessionId: 'writer', name: 'Writer', role: 'Write', instructions: '', createdAt: 2 },
    artist: { id: 'artist', sessionId: 'artist', name: 'Artist', role: 'Draw', instructions: '', createdAt: 3 },
  },
  rooms: { room: { id: 'room', name: 'Desk', members: ['chief', 'writer'], admin: 'chief', mode: 'everyone', sessions: {}, seq: 0, log: [] } },
  exchanges: [],
  exchangeTurns: {},
  questions: {},
}

function start(home = mkdtempSync(join(tmpdir(), 'ds-bot-projects-')), { seed = true } = {}) {
  if (seed && !existsSync(join(home, 'state.json'))) writeFileSync(join(home, 'state.json'), JSON.stringify(TEAM))
  const ctx = fakeContext()
  let sessions = 0
  Object.assign(ctx, {
    llm: { listProviders: () => [], listModels: async () => [], resolveModelInfo: async () => ({}) },
    workspaceRegistry: {
      get: id => (id === 'w1' ? { id } : undefined),
      resolveByPath: async () => undefined,
      create: async path => ({ id: 'w1', path }),
      archiveSession: async () => {},
    },
    sessionController: {
      create: async () => ({ sessionId: `new${++sessions}` }),
      resolveAgent: async id => ({ agent: { id, session: { id }, inbox: { nextStep: [], nextTurn: [] }, followup() {}, steer() {}, inject() {} } }),
    },
    sessionTitle: { rename: async () => {} },
  })
  const rt = createRuntime(ctx, { home, github: false, diagnosticsFile: false })
  const stop = async () => {
    await ctx.dispose()
  }
  return { rt, ctx, home, stop }
}

const call = async (rt, endpoint, body = {}) => {
  const answer = await rt.channelCall(endpoint, body)
  assert.equal(answer.ok, true, `${endpoint}: ${answer.error?.message}`)
  return answer.value
}
const fails = async (rt, endpoint, body, pattern) => {
  const answer = await rt.channelCall(endpoint, body)
  assert.equal(answer.ok, false, `${endpoint} should fail`)
  if (pattern) assert.match(answer.error.message, pattern)
  return answer.error
}
const disk = home => JSON.parse(readFileSync(join(home, 'state.json'), 'utf8'))
const cleanup = home => rmSync(home, { recursive: true, force: true, maxRetries: 5 })

test('projects.json store: missing file means no projects; writes are atomic and round-trip', () => {
  const home = mkdtempSync(join(tmpdir(), 'ds-bot-projects-store-'))
  try {
    const empty = readProjects(home)
    assert.deepEqual(empty.projects, [])
    assert.deepEqual(empty.settings, { ...DEFAULT_SETTINGS })
    assert.equal(existsSync(join(home, 'projects.json')), false, 'reading does not create the file')
    // Confirmed defaults, not the design doc example.
    assert.equal(empty.settings.chiefToGlobal, 'global-chief-only')
    assert.equal(empty.settings.projectChiefInGlobalRooms, false)
    assert.equal(empty.settings.globalContactsProjectMembers, false)

    empty.projects.push({ id: 'prj-1', name: '项目A', order: 0, archived: false, createdAt: 1 })
    writeProjects(home, empty)
    const back = readProjects(home)
    assert.equal(back.projects[0].name, '项目A')
    assert.deepEqual(readdirSync(home), ['projects.json'], 'no temp file is left behind')

    writeFileSync(join(home, 'projects.json'), '{ broken')
    assert.throws(() => readProjects(home), /not valid JSON/)
    assert.equal(readFileSync(join(home, 'projects.json'), 'utf8'), '{ broken', 'a damaged file is not replaced')
  } finally {
    cleanup(home)
  }
})

test('model: records without projectId are global; unknown projects are orphans, not global', () => {
  const doc = { projects: [{ id: 'prj-a' }] }
  assert.equal(projectIdOf({ id: 'x' }), '')
  assert.equal(projectIdOf({ projectId: '' }), '')
  assert.equal(roleOf({ projectId: 'prj-a' }), 'member')
  assert.equal(roleOf({ projectId: 'prj-a', projectRole: 'chief' }), 'chief')
  assert.equal(roleOf({}), undefined)
  assert.deepEqual(scopeOf({}, doc), { level: 'global', projectId: '' })
  assert.deepEqual(scopeOf({ projectId: 'prj-a' }, doc), { level: 'project', projectId: 'prj-a' })
  assert.deepEqual(scopeOf({ projectId: 'prj-gone' }, doc), { level: 'orphan', projectId: 'prj-gone' })
})

test('without projects.json the team behaves as upstream: old state, no new fields, no file written', async (t) => {
  const { rt, home, stop } = start()
  t.after(async () => { await stop(); cleanup(home) })
  const state = await call(rt, 'state')
  assert.equal(state.bots.length, 3)
  for (const bot of state.bots) assert.equal('projectId' in bot, false)
  const list = await call(rt, 'projects-list')
  assert.deepEqual(list.projects, [])
  assert.deepEqual(list.assignments, { bots: {}, rooms: {} })
  const bot = await call(rt, 'create-bot', { name: 'Helper', instructions: '' })
  assert.equal('projectId' in bot, false)
  const room = await call(rt, 'create-room', { members: ['writer', 'artist'], name: 'Pair' })
  assert.equal('projectId' in room, false)
  await call(rt, 'update-bot', { id: 'writer', role: 'Writer 2' })
  assert.equal(existsSync(join(home, 'projects.json')), false)
  const saved = disk(home)
  for (const record of [...Object.values(saved.bots), ...Object.values(saved.rooms)]) {
    assert.equal('projectId' in record, false)
    assert.equal('projectRole' in record, false)
  }
  assert.equal(saved.bots.writer.role, 'Writer 2')
})

test('endpoints create, rename, reorder projects; assignment survives a restart', async (t) => {
  const { rt, home, stop } = start()
  let a, b
  {
    await call(rt, 'state')
    a = (await call(rt, 'project-save', { name: '项目A' })).project
    b = (await call(rt, 'project-save', { name: '项目B', color: 'blue' })).project
    assert.match(a.id, /^prj-[0-9a-f]{8}$/)
    await fails(rt, 'project-save', { name: '项目A' }, /already exists/)
    await fails(rt, 'project-save', { name: '  ' }, /needs a name/)
    const renamed = await call(rt, 'project-save', { id: b.id, name: '项目B2', collapsed: true })
    assert.equal(renamed.project.name, '项目B2')
    assert.equal(renamed.project.collapsed, true)

    await call(rt, 'project-assign', { kind: 'bot', id: 'writer', projectId: a.id, projectRole: 'chief' })
    await call(rt, 'project-assign', { kind: 'bot', id: 'artist', projectId: a.id })
    await call(rt, 'project-assign', { kind: 'room', id: 'room', projectId: b.id })
    await fails(rt, 'project-assign', { kind: 'bot', id: 'chief', projectId: a.id }, /Main Bot/)
    await fails(rt, 'project-assign', { kind: 'bot', id: 'writer', projectId: 'prj-none' }, /Unknown project/)
    await fails(rt, 'project-assign', { kind: 'bot', id: 'nobody', projectId: a.id }, /Unknown bot/)
    await fails(rt, 'project-assign', { kind: 'bot', id: 'writer', projectId: a.id, projectRole: 'boss' }, /projectRole/)

    const order = await call(rt, 'project-reorder', { ids: [b.id, a.id] })
    assert.deepEqual(order.projects.map(p => p.id), [b.id, a.id])
    await fails(rt, 'project-reorder', { ids: ['prj-none'] }, /existing project ids/)

    // Only the user endpoints change projectId: update_bot ignores these fields.
    await call(rt, 'update-bot', { id: 'artist', projectId: b.id, projectRole: 'chief', role: 'Draw' })
    await call(rt, 'update-bot', { id: 'writer', projectId: null })
    const list = await call(rt, 'projects-list')
    assert.deepEqual(list.assignments.bots, {
      writer: { projectId: a.id, projectRole: 'chief' },
      artist: { projectId: a.id, projectRole: 'member' },
    })
    assert.deepEqual(list.assignments.rooms, { room: { projectId: b.id } })
    const file = JSON.parse(readFileSync(join(home, 'projects.json'), 'utf8'))
    assert.equal(file.settings.chiefToGlobal, 'global-chief-only')
    await stop()
  }
  // Restart on the same home.
  const again = start(home)
  t.after(async () => { await again.stop(); cleanup(home) })
  const state = await call(again.rt, 'state')
  const writer = state.bots.find(bot => bot.id === 'writer')
  assert.equal(writer.projectId, a.id, 'view() passes the new field through')
  assert.equal(writer.projectRole, 'chief')
  assert.equal(state.bots.find(bot => bot.id === 'chief').projectId, undefined)
  const list = await call(again.rt, 'projects-list')
  assert.deepEqual(list.projects.map(p => p.name), ['项目B2', '项目A'])
  assert.equal(list.assignments.rooms.room.projectId, b.id)
  const saved = disk(home)
  assert.equal(saved.bots.artist.projectId, a.id)
  assert.equal('projectRole' in saved.bots.artist, false, 'member is the default and is not stored')

  // Moving back to global clears both fields.
  await call(again.rt, 'project-assign', { id: 'writer', projectId: null })
  const after = disk(home)
  assert.equal('projectId' in after.bots.writer, false)
  assert.equal('projectRole' in after.bots.writer, false)
})

test('creating a Bot or group in a project, and duplicate keeps the project', async (t) => {
  const { rt, home, stop } = start()
  t.after(async () => { await stop(); cleanup(home) })
  await call(rt, 'state')
  const a = (await call(rt, 'project-save', { name: 'A' })).project
  const b = (await call(rt, 'project-save', { name: 'B' })).project

  const lead = await call(rt, 'create-bot', { name: 'Lead', projectId: a.id, projectRole: 'chief' })
  assert.equal(lead.projectId, a.id)
  assert.equal(lead.projectRole, 'chief')
  await fails(rt, 'create-bot', { name: 'Lost', projectId: 'prj-none' }, /Unknown project/)

  const copy = await call(rt, 'duplicate-bot', { id: lead.id })
  assert.equal(copy.projectId, a.id)
  assert.equal(copy.projectRole, 'chief')
  const plain = await call(rt, 'duplicate-bot', { id: 'writer' })
  assert.equal('projectId' in plain, false)

  await call(rt, 'project-assign', { id: 'writer', projectId: a.id })
  await call(rt, 'project-assign', { id: 'artist', projectId: a.id })
  const same = await call(rt, 'create-room', { members: ['writer', 'artist'], name: 'Same' })
  assert.equal(same.projectId, a.id, 'a group of one project joins that project')
  const mixed = await call(rt, 'create-room', { members: ['chief', 'artist'], name: 'Mixed' })
  assert.equal('projectId' in mixed, false, 'a mixed group stays global unless told otherwise')
  const forced = await call(rt, 'create-room', { members: ['writer', 'artist'], name: 'Forced', projectId: b.id })
  assert.equal(forced.projectId, b.id)
  const globalCopy = await call(rt, 'create-room', { members: ['writer', 'artist'], name: 'Explicit global', projectId: null })
  assert.equal('projectId' in globalCopy, false)

  const saved = disk(home)
  assert.equal(saved.bots[copy.id].projectId, a.id)
  assert.equal(saved.rooms[same.id].projectId, a.id)
})

test('deleting a project: members go back to global by default, or move to another project', async (t) => {
  const { rt, home, stop } = start()
  t.after(async () => { await stop(); cleanup(home) })
  await call(rt, 'state')
  const a = (await call(rt, 'project-save', { name: 'A' })).project
  const b = (await call(rt, 'project-save', { name: 'B' })).project
  const c = (await call(rt, 'project-save', { name: 'C' })).project
  await call(rt, 'project-assign', { id: 'writer', projectId: a.id, projectRole: 'chief' })
  await call(rt, 'project-assign', { kind: 'room', id: 'room', projectId: a.id })
  await call(rt, 'project-assign', { id: 'artist', projectId: b.id, projectRole: 'chief' })

  const gone = await call(rt, 'project-delete', { id: a.id })
  assert.deepEqual(gone.moved, { bots: ['writer'], rooms: ['room'] })
  let saved = disk(home)
  assert.equal(saved.bots.writer.id, 'writer', 'deleting a project does not delete its Bots')
  assert.equal('projectId' in saved.bots.writer, false)
  assert.equal('projectRole' in saved.bots.writer, false)
  assert.equal('projectId' in saved.rooms.room, false)

  await fails(rt, 'project-delete', { id: b.id, members: 'move', moveTo: b.id }, /another project/)
  const moved = await call(rt, 'project-delete', { id: b.id, members: 'move', moveTo: c.id })
  assert.equal(moved.moveTo, c.id)
  saved = disk(home)
  assert.equal(saved.bots.artist.projectId, c.id)
  assert.equal(saved.bots.artist.projectRole, 'chief')
  const list = await call(rt, 'projects-list')
  assert.deepEqual(list.projects.map(p => p.id), [c.id])
  assert.equal(list.projects[0].order, 0)
  await fails(rt, 'project-delete', { id: b.id }, /Unknown project/)
})

test('deleting a Bot or group chat leaves projects.json untouched', async (t) => {
  const { rt, home, stop } = start()
  t.after(async () => { await stop(); cleanup(home) })
  await call(rt, 'state')
  const a = (await call(rt, 'project-save', { name: 'A' })).project
  await call(rt, 'project-assign', { id: 'writer', projectId: a.id })
  const before = readFileSync(join(home, 'projects.json'), 'utf8')
  await call(rt, 'delete-bot', { id: 'writer' })
  assert.equal(readFileSync(join(home, 'projects.json'), 'utf8'), before)
  const list = await call(rt, 'projects-list')
  assert.deepEqual(list.assignments.bots, {})
  assert.equal(list.projects.length, 1)
})

test('projects.json is registered in the storage manifest as a host file hidden from Bots', () => {
  const entry = manifestEntry('projects.json')
  assert.equal(entry?.owner, 'src/host/projects/store.js')
  assert.equal(entry?.hideFromBots, true)
})
