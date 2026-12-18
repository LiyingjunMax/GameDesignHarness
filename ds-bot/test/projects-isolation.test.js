// Fork (feat/project-scope), phase 2: isolation policy and the tools/execute guard,
// exercised through the real DSH ToolsService so session-scoped team tools are covered.
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { Context } from '@deepseek-ai/cordis'
import { createScope } from '@deepseek-ai/dsh-scope'
import { mountAgentLoopTestDependencies } from '@deepseek-ai/dsh-agent-loop-testkit'
import { createRuntime } from '../index.js'
import { fakeContext } from './fake-ctx.js'
import * as policy from '../src/host/projects/policy.js'

const A = (id, projectId = '', role = null, main = false) => ({ id, projectId, role, main })
const G = A('g')
const GM = A('gm', '', null, true)
const CA = A('ca', 'pa', 'chief')
const MA = A('ma', 'pa', 'member')
const MB = A('mb', 'pb', 'member')
const CB = A('cb', 'pb', 'chief')

test('policy: discovery and contact follow the confirmed defaults', () => {
  assert.equal(policy.canDiscover(G, MA), true)
  assert.equal(policy.canContact(G, MA).ok, false)
  assert.equal(policy.canContact(GM, MA).ok, false)
  assert.equal(policy.canContact(G, CA).ok, true)
  assert.equal(policy.canContact(GM, CA).ok, true)
  assert.equal(policy.canContact(G, GM).ok, true)
  assert.equal(policy.canContact(CA, GM).ok, true)
  assert.equal(policy.canContact(CA, G).ok, false)
  assert.equal(policy.canContact(CA, MA).ok, true)
  assert.equal(policy.canContact(CA, MB).ok, false)
  assert.equal(policy.canContact(CA, CB).ok, false)
  assert.equal(policy.canDiscover(MA, GM), true)
  assert.equal(policy.canDiscover(MA, G), false)
  assert.equal(policy.canDiscover(MA, MB), false)
  assert.equal(policy.canDiscover(MA, CA), true)
  assert.equal(policy.canContact(MA, GM).ok, false)
  assert.equal(policy.canContact(MA, CA).ok, true)
  assert.equal(policy.canContact(MA, MB).ok, false)
  assert.equal(policy.memberFitsRoom('pa', G), false)
  assert.equal(policy.memberFitsRoom('pa', MA), true)
  assert.equal(policy.memberFitsRoom('pa', MB), false)
  assert.equal(policy.memberFitsRoom('', MA), false)
  assert.equal(policy.memberFitsRoom('', CA), false)
  assert.equal(policy.memberFitsRoom('', G), true)
  assert.equal(policy.canUseRoom(MA, { projectId: '' }, []).ok, false)
  assert.equal(policy.canUseRoom(CA, { projectId: '' }, []).ok, false)
  assert.equal(policy.canUseRoom(G, { projectId: 'pa' }, []).ok, false)
  assert.equal(policy.canUseRoom(MB, { projectId: 'pa' }, []).ok, false)
  assert.equal(policy.canUseRoom(MA, { projectId: 'pa' }, []).ok, true)
  assert.equal(policy.canWriteTeamMemory(MA).ok, false)
  assert.equal(policy.canWriteTeamMemory(CA).ok, false)
  assert.equal(policy.canWriteTeamMemory(G).ok, true)
})

// Team: gm global Main Bot; g global Bot; ca/ma project A chief/member; cb/mb project B.
const TEAM = {
  version: 1,
  mainBotIds: ['gm'],
  bots: {
    gm: { id: 'gm', name: 'Chief', role: 'Lead' },
    g: { id: 'g', name: 'Global', role: 'G' },
    ca: { id: 'ca', name: 'AlphaLead', role: 'A', projectId: 'pa', projectRole: 'chief' },
    ma: { id: 'ma', name: 'AlphaHand', role: 'A', projectId: 'pa' },
    cb: { id: 'cb', name: 'BetaLead', role: 'B', projectId: 'pb', projectRole: 'chief' },
    mb: { id: 'mb', name: 'BetaHand', role: 'B', projectId: 'pb' },
  },
  rooms: {
    gr: { id: 'gr', name: 'GlobalRoom', members: ['gm', 'g'], admin: 'gm', mode: 'everyone', sessions: {}, seq: 0, log: [] },
    ar: { id: 'ar', name: 'AlphaRoom', members: ['ca', 'ma'], admin: 'ca', mode: 'everyone', sessions: {}, seq: 0, log: [], projectId: 'pa' },
  },
}

async function start(t, { projects = true } = {}) {
  const root = new Context()
  await mountAgentLoopTestDependencies(root)
  const home = mkdtempSync(join(tmpdir(), 'ds-bot-isolation-'))
  const team = JSON.parse(JSON.stringify(TEAM))
  if (!projects) {
    for (const rec of [...Object.values(team.bots), ...Object.values(team.rooms)]) { delete rec.projectId; delete rec.projectRole }
  }
  writeFileSync(join(home, 'state.json'), JSON.stringify(team))
  if (projects) {
    writeFileSync(join(home, 'projects.json'), JSON.stringify({ version: 1, projects: [
      { id: 'pa', name: 'A', order: 0, archived: false, createdAt: 1 },
      { id: 'pb', name: 'B', order: 1, archived: false, createdAt: 2 },
    ] }))
  }
  const fake = fakeContext()
  for (const key of ['connection', 'sessions', 'sessionController', 'sessionManager', 'agents', 'llm', 'credentials', 'settings', 'approval', 'workspace', 'commands', 'skills', 'attachments', 'logger']) {
    if (!root.get(key) && fake[key]) root.provide(key, fake[key])
  }
  let sessions = 0
  root.provide('sessionController', {
    create: async () => ({ sessionId: 'new' + (++sessions) }),
    resolveAgent: async id => ({ agent: { id, session: { id }, inbox: { nextStep: [], nextTurn: [] }, followup() {}, steer() {}, inject() {} } }),
  })
  root.provide('sessionTitle', { rename: async () => {} })
  root.provide('workspaceRegistry', { get: () => undefined, resolveByPath: async () => undefined, create: async path => ({ id: 'w1', path }), archiveSession: async () => {} })
  const rt = createRuntime(root, { home, github: false, diagnosticsFile: false })
  await rt.load()
  let injectedCtx
  await root.plugin({ name: 'test-agent-scope', inject: ['tools', 'systemPrompt'], apply(c) { injectedCtx = c } }).await()
  const agents = new Map()
  const agentOf = (id) => {
    if (!agents.has(id)) {
      const agent = { id, session: { id, header: { id } } }
      const scope = createScope(injectedCtx, agent)
      agent.ctx = scope.ctx
      rt.hideBotUnusedTools(agent)
      agents.set(id, agent)
    }
    return agents.get(id)
  }
  let calls = 0
  const call = async (botId, name, args = {}) => {
    const batch = await root.tools.execute({ calls: [{ type: 'tool-call', id: 'c' + (++calls), name, arguments: JSON.stringify(args) }], agent: agentOf(botId), signal: new AbortController().signal })
    const result = batch.results[0].result
    const text = (result.content ?? []).map(c => c.text ?? '').join('\n') || result.error?.message || ''
    return { text, isError: result.isError === true, result }
  }
  t.after(async () => {
    await root.fiber.dispose()
    rmSync(home, { recursive: true, force: true, maxRetries: 5 })
  })
  return { rt, root, home, call, agentOf }
}

const denied = (r) => /Project isolation/.test(r.text)

test('probe: host tools/execute sees session-scoped team tools and their string result', async (t) => {
  const { root, call } = await start(t)
  const seen = []
  root.on('tools/execute', async (exec, next) => { seen.push(exec.name); return next() })
  const r = await call('g', 'list_bots')
  assert.deepEqual(seen, ['list_bots'])
  assert.equal(typeof r.result.value, 'string')
  assert.equal(r.result.content[0].type, 'text')
})

test('delegate_work and note_bot: matrix of sender and target', async (t) => {
  const { call } = await start(t)
  const cases = [
    ['g', 'AlphaLead', true], ['g', 'AlphaHand', false], ['gm', 'AlphaHand', false], ['g', 'Chief', true],
    ['ca', 'Chief', true], ['ca', 'Global', false], ['ca', 'AlphaHand', true], ['ca', 'BetaLead', false], ['ca', 'BetaHand', false],
    ['ma', 'AlphaLead', true], ['ma', 'Chief', false], ['ma', 'Global', false], ['ma', 'BetaHand', false],
  ]
  for (const [from, to, allowed] of cases) {
    for (const tool of ['delegate_work', 'note_bot']) {
      const args = tool === 'delegate_work' ? { to, goal: 'do a thing' } : { to, note: 'fyi' }
      const r = await call(from, tool, args)
      const blocked = denied(r) || /No Bot named/.test(r.text)
      assert.equal(blocked, !allowed, tool + ' ' + from + ' -> ' + to + ': ' + r.text)
    }
  }
})

test('a target the caller cannot see reads as unknown and the name list hides invisible Bots', async (t) => {
  const { call } = await start(t)
  const r = await call('ma', 'delegate_work', { to: 'BetaHand', goal: 'x' })
  assert.match(r.text, /No Bot named BetaHand/)
  assert.doesNotMatch(r.text, /BetaLead/)
  assert.doesNotMatch(r.text, /Global\b/)
  assert.match(r.text, /Chief/)
  const missing = await call('ma', 'note_bot', { to: 'Nobody', note: 'x' })
  assert.match(missing.text, /No Bot named Nobody/)
  assert.doesNotMatch(missing.text, /BetaHand|BetaLead/)
  assert.doesNotMatch(missing.text, /Global\b/)
})

test('list_bots shows project members to global Bots, and hides other projects and non-Chief global Bots from project Bots', async (t) => {
  const { call } = await start(t)
  const g = await call('g', 'list_bots')
  for (const name of ['AlphaLead', 'AlphaHand', 'BetaLead', 'BetaHand']) assert.match(g.text, new RegExp(name))
  const ma = await call('ma', 'list_bots')
  assert.match(ma.text, /AlphaLead/)
  assert.match(ma.text, /Chief/)
  assert.doesNotMatch(ma.text, /BetaHand|BetaLead/)
  assert.doesNotMatch(ma.text, /- Global /)
  const hidden = await call('ma', 'list_bots', { bot: 'BetaHand' })
  assert.match(hidden.text, /No Bot named BetaHand/)
  assert.doesNotMatch(hidden.text, /BetaLead/)
})

test('memory: cross-scope reads and writes are refused; project Bots cannot write team memory', async (t) => {
  const { call } = await start(t)
  assert.equal(denied(await call('g', 'bot_recall', { scope: 'AlphaHand' })), true)
  assert.equal(denied(await call('ma', 'bot_recall', { scope: 'Chief' })), true)
  assert.match((await call('ma', 'bot_recall', { scope: 'BetaHand' })).text, /No Bot named BetaHand/)
  assert.equal(denied(await call('ca', 'bot_recall', { scope: 'AlphaHand' })), false)
  assert.equal(denied(await call('ma', 'bot_remember', { scope: 'team', text: 'x' })), true)
  assert.equal(denied(await call('ca', 'bot_remember', { scope: 'team', text: 'x' })), true)
  assert.equal(denied(await call('g', 'bot_remember', { scope: 'AlphaHand', text: 'x' })), true)
})

test('project Chief manages its own project: create_bot joins the project, update_bot stays inside', async (t) => {
  const { rt, call } = await start(t)
  const created = await call('ca', 'create_bot', { name: 'AlphaNew', role: 'A', instructions: 'help' })
  assert.match(created.text, /Created AlphaNew/, created.text)
  const bot = Object.values(rt.state.bots).find(b => b.name === 'AlphaNew')
  assert.equal(bot.projectId, 'pa')
  const member = await call('ma', 'create_bot', { name: 'Nope', role: 'A', instructions: 'help' })
  assert.equal(/Created/.test(member.text), false)
  const outside = await call('ca', 'update_bot', { bot: 'BetaHand', role: 'x' })
  assert.match(outside.text, /No Bot named BetaHand|Project isolation/)
  const inside = await call('ca', 'update_bot', { bot: 'AlphaHand', role: 'Helper' })
  assert.match(inside.text, /Updated AlphaHand/, inside.text)
  assert.equal(rt.state.bots.ma.role, 'Helper')
  const glob = await call('ca', 'update_bot', { bot: 'Global', role: 'x' })
  assert.equal(/Updated/.test(glob.text), false)
})

test('group chats: project Chief creates a project group; cross-scope members are refused', async (t) => {
  const { rt, call } = await start(t)
  const ok = await call('ca', 'create_group', { members: ['AlphaHand'], name: 'AlphaTeam' })
  assert.match(ok.text, /Created group/, ok.text)
  const room = Object.values(rt.state.rooms).find(r => r.name === 'AlphaTeam')
  assert.equal(room.projectId, 'pa')
  const bad = await call('ca', 'create_group', { members: ['AlphaHand', 'Global'], name: 'Bad' })
  assert.equal(denied(bad), true, bad.text)
  const gbad = await call('gm', 'create_group', { members: ['Global', 'AlphaHand'], name: 'BadGlobal' })
  assert.equal(denied(gbad), true, gbad.text)
  const add = await call('ca', 'update_group', { group: 'AlphaRoom', add_members: ['BetaHand'] })
  assert.equal(rt.state.rooms.ar.members.includes('mb'), false, add.text)
  const del = await call('ca', 'delete_group', { group: 'GlobalRoom' })
  assert.equal(/Deleted/.test(del.text), false, del.text)
  assert.notEqual(rt.state.rooms.gr, undefined)
})

test('B4: a project Bot cannot be made a Main Bot; its project is kept', async (t) => {
  const { rt } = await start(t)
  await assert.rejects(rt.setMain('ma', true), /belongs to a project/)
  assert.equal(rt.state.bots.ma.projectId, 'pa')
  assert.equal(rt.isMain('ma'), false)
})

test('B7: moving a Bot to another project succeeds through the endpoint', async (t) => {
  const { rt } = await start(t)
  const answer = await rt.channelCall('project-assign', { kind: 'bot', id: 'ma', projectId: 'pb' })
  assert.equal(answer.ok, true, answer.error?.message)
  assert.equal(rt.state.bots.ma.projectId, 'pb')
})

test('without projects every Bot is global and team tools behave as upstream', async (t) => {
  const { call } = await start(t, { projects: false })
  const r = await call('g', 'list_bots')
  assert.doesNotMatch(r.text, /Project isolation/)
  const d = await call('g', 'delegate_work', { to: 'AlphaHand', goal: 'do it' })
  assert.equal(denied(d), false, d.text)
})

test('group-chat sessions: a call made from a group session is judged as the owning Bot', async (t) => {
  const { rt, call } = await start(t)
  rt.state.rooms.ar.sessions = { ma: 'gs-ma', ca: 'gs-ca' }
  rt.state.rooms.gr.sessions = { g: 'gs-g' }
  await rt.save()
  assert.equal(rt.selfOf('gs-ma'), 'ma')
  const own = await call('gs-ma', 'delegate_work', { to: 'AlphaLead', goal: 'x' })
  assert.equal(denied(own) || /No Bot named/.test(own.text), false, own.text)
  const cross = await call('gs-ma', 'delegate_work', { to: 'BetaHand', goal: 'x' })
  assert.match(cross.text, /No Bot named BetaHand/, cross.text)
  assert.doesNotMatch(cross.text, /BetaLead/)
  const chief = await call('gs-ma', 'note_bot', { to: 'Chief', note: 'x' })
  assert.equal(denied(chief), true, chief.text)
  const g = await call('gs-g', 'delegate_work', { to: 'AlphaHand', goal: 'x' })
  assert.equal(denied(g), true, g.text)
  const list = await call('gs-ma', 'list_bots')
  assert.doesNotMatch(list.text, /BetaHand|BetaLead/, list.text)
  assert.match(list.text, /Chief/, list.text)
})

test('missing targets: unknown names are reported without listing invisible Bots', async (t) => {
  const { call } = await start(t)
  for (const from of ['ma', 'ca']) {
    const r = await call(from, 'delegate_work', { to: 'Ghost', goal: 'x' })
    assert.match(r.text, /No Bot named Ghost/, r.text)
    assert.doesNotMatch(r.text, /BetaHand|BetaLead/, r.text)
    const s = await call(from, 'stop_bot', { bot: 'Ghost' })
    assert.doesNotMatch(s.text, /BetaHand|BetaLead/, s.text)
  }
  const g = await call('g', 'note_bot', { to: 'Ghost', note: 'x' })
  assert.match(g.text, /No Bot named Ghost/, g.text)
})

test('B7: after a project change, unfinished cross-scope work of that Bot is cancelled', async (t) => {
  const { rt } = await start(t)
  const db = rt.coordDb
  assert.notEqual(db, undefined)
  const mk = (workId, botId, caller) => {
    const parent = db.createWork({ botId: caller, kind: 'task', title: 'p ' + workId }).work
    const child = db.createWork({ workId, botId, kind: 'task', title: workId }).work
    db.createCall({ parentWorkId: parent.workId, childWorkId: child.workId, callerBotId: caller, calleeBotId: botId, initialMessage: { bodyPreview: 'x' } })
    return child.workId
  }
  const cross = mk('w-cross', 'ma', 'ca')
  const same = mk('w-same', 'ma', 'gm')
  const other = mk('w-other', 'mb', 'cb')
  const answer = await rt.channelCall('project-assign', { kind: 'bot', id: 'ma', projectId: null })
  assert.equal(answer.ok, true, answer.error?.message)
  assert.equal(rt.state.bots.ma.projectId, undefined)
  assert.equal(db.getWork(cross).status, 'stopped', db.getWork(cross).status)
  assert.notEqual(db.getWork(same).status, 'stopped')
  assert.notEqual(db.getWork(other).status, 'stopped')
})
