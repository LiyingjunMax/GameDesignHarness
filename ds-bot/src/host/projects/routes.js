// Fork (feat/project-scope): channel endpoints the user's UI calls (phase 3).
// Only these endpoints change projectId / projectRole. update_bot never writes them,
// so a Bot cannot move itself or another Bot between projects.
import { newProjectId, sortedProjects, NAME_MAX } from './store.js'
import { ROLES, projectIdOf, GLOBAL } from './model.js'

export function projectRoutes(rt, api) {
  const fail = (message, code = 'bot/invalid') => Object.assign(new Error(message), { code })

  const listView = () => {
    const doc = api.doc()
    const state = rt.state
    const bots = {}
    for (const bot of Object.values(state.bots ?? {})) {
      if (projectIdOf(bot) !== GLOBAL) bots[bot.id] = { projectId: bot.projectId, projectRole: bot.projectRole === 'chief' ? 'chief' : 'member' }
    }
    const rooms = {}
    for (const room of Object.values(state.rooms ?? {})) {
      if (projectIdOf(room) !== GLOBAL) rooms[room.id] = { projectId: room.projectId }
    }
    return { version: doc.version, projects: sortedProjects(doc), settings: doc.settings, assignments: { bots, rooms } }
  }

  function cleanName(name) {
    const clean = typeof name === 'string' ? name.trim() : ''
    if (clean === '') throw fail('A project needs a name')
    return clean.slice(0, NAME_MAX)
  }

  function findProject(doc, id) {
    const project = doc.projects.find(item => item.id === id)
    if (project === undefined) throw fail(`Unknown project ${String(id)}`, 'bot/not-found')
    return project
  }

  async function save(body) {
    const doc = api.doc()
    if (body.id === undefined || body.id === null || body.id === '') {
      const name = cleanName(body.name)
      if (doc.projects.some(project => project.name === name)) throw fail(`A project named ${name} already exists`)
      let id = newProjectId()
      while (doc.projects.some(project => project.id === id)) id = newProjectId()
      const order = doc.projects.reduce((max, project) => Math.max(max, project.order), -1) + 1
      const project = { id, name, order, archived: false, createdAt: Date.now() }
      if (typeof body.color === 'string' && body.color !== '') project.color = body.color
      doc.projects.push(project)
      api.write(doc)
      return { project, ...listView() }
    }
    const project = findProject(doc, body.id)
    if (body.name !== undefined) {
      const name = cleanName(body.name)
      if (doc.projects.some(other => other.id !== project.id && other.name === name)) throw fail(`A project named ${name} already exists`)
      project.name = name
    }
    if (body.color !== undefined) {
      if (body.color === null || body.color === '') delete project.color
      else if (typeof body.color === 'string') project.color = body.color
      else throw fail('color must be a string')
    }
    if (body.archived !== undefined) project.archived = body.archived === true
    if (body.collapsed !== undefined) project.collapsed = body.collapsed === true
    api.write(doc)
    return { project, ...listView() }
  }

  // Deleting a project never deletes Bots or group chats. members: 'global' (default)
  // clears their projectId / projectRole, so they become level 1 again; members: 'move'
  // with moveTo puts them into another existing project and keeps each Bot's role.
  async function remove(body) {
    const doc = api.doc()
    const project = findProject(doc, body.id)
    const mode = body.members ?? 'global'
    if (mode !== 'global' && mode !== 'move') throw fail('members must be "global" or "move"')
    let target
    if (mode === 'move') {
      target = findProject(doc, body.moveTo)
      if (target.id === project.id) throw fail('moveTo must be another project')
    }
    const state = rt.state
    const moved = { bots: [], rooms: [] }
    for (const bot of Object.values(state.bots ?? {})) {
      if (projectIdOf(bot) !== project.id) continue
      moved.bots.push(bot.id)
      if (mode === 'move') bot.projectId = target.id
      else { delete bot.projectId; delete bot.projectRole }
    }
    for (const room of Object.values(state.rooms ?? {})) {
      if (projectIdOf(room) !== project.id) continue
      moved.rooms.push(room.id)
      if (mode === 'move') room.projectId = target.id
      else delete room.projectId
    }
    doc.projects = doc.projects.filter(item => item.id !== project.id)
    sortedProjects(doc).forEach((item, index) => { item.order = index })
    api.write(doc)
    if (moved.bots.length + moved.rooms.length > 0) await rt.save()
    for (const id of moved.bots) rt.projects?.cancelCrossScopeWork?.(id)
    return { deleted: project.id, members: mode, ...(target ? { moveTo: target.id } : {}), moved, ...listView() }
  }

  // body: { kind?: 'bot' | 'room', id, projectId: string | null, projectRole?: 'chief' | 'member' }
  // projectId null or '' moves the record back to level 1.
  async function assign(body) {
    await rt.load()
    const doc = api.doc()
    const state = rt.state
    const kind = body.kind ?? (state.rooms?.[body.id] !== undefined && state.bots?.[body.id] === undefined ? 'room' : 'bot')
    if (kind !== 'bot' && kind !== 'room') throw fail('kind must be "bot" or "room"')
    const record = kind === 'bot' ? state.bots?.[body.id] : state.rooms?.[body.id]
    if (record === undefined) throw fail(`Unknown ${kind} ${String(body.id)}`, 'bot/not-found')
    const pid = body.projectId === null || body.projectId === undefined || body.projectId === '' ? GLOBAL : body.projectId
    if (typeof pid !== 'string') throw fail('projectId must be a string or null')
    if (pid !== GLOBAL) findProject(doc, pid)
    if (kind === 'bot' && pid !== GLOBAL && rt.isMain(record.id)) throw fail('A Main Bot stays global and cannot be put into a project')
    let role
    if (kind === 'bot' && body.projectRole !== undefined && body.projectRole !== null) {
      if (!ROLES.includes(body.projectRole)) throw fail('projectRole must be "chief" or "member"')
      role = body.projectRole
    }
    if (kind === 'room' && body.projectRole !== undefined) throw fail('A group chat has no projectRole')
    const before = { projectId: projectIdOf(record), projectRole: kind === 'bot' ? record.projectRole : undefined }
    if (pid === GLOBAL) {
      delete record.projectId
      if (kind === 'bot') delete record.projectRole
    } else {
      record.projectId = pid
      if (kind === 'bot') {
        if (role === 'chief') record.projectRole = 'chief'
        else if (role === 'member' || before.projectId !== pid) delete record.projectRole
      }
    }
    await rt.save()
    if (kind === 'bot' && before.projectId !== projectIdOf(record)) rt.projects?.cancelCrossScopeWork?.(record.id)
    // B7 (phase 2): when the project changed, unfinished cross-scope work of this Bot
    // is cancelled by cancelCrossScopeWork above.
    return { kind, id: record.id, before, ...listView() }
  }

  async function reorder(body) {
    const doc = api.doc()
    const ids = Array.isArray(body.ids) ? body.ids : undefined
    if (ids === undefined) throw fail('ids must be an array of project ids')
    const known = new Set(doc.projects.map(project => project.id))
    if (new Set(ids).size !== ids.length || ids.some(id => !known.has(id))) throw fail('ids must list existing project ids without repeats')
    const rest = sortedProjects(doc).map(project => project.id).filter(id => !ids.includes(id))
    ;[...ids, ...rest].forEach((id, index) => { doc.projects.find(project => project.id === id).order = index })
    api.write(doc)
    return listView()
  }

  return {
    'projects-list': {
      readOnly: true,
      handler: async () => { await rt.load(); return listView() },
    },
    'project-save': { handler: async ({ body }) => { await rt.load(); return save(body) } },
    'project-delete': { handler: async ({ body }) => { await rt.load(); return remove(body) } },
    'project-assign': { handler: async ({ body }) => assign(body) },
    'project-reorder': { handler: async ({ body }) => { await rt.load(); return reorder(body) } },
  }
}
