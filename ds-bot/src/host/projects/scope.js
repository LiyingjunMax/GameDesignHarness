// Fork (feat/project-scope), phase 2: helpers the thin native hooks call through rt.projects.
import * as policy from './policy.js'
import { projectIdOf, roleOf, GLOBAL } from './model.js'

export function installScope(rt, api) {
  const settings = () => api.doc().settings ?? {}
  const actorOfBot = (bot) => bot === undefined ? undefined : {
    id: bot.id, projectId: projectIdOf(bot), role: roleOf(bot) ?? null, main: rt.isMain(bot.id) === true,
  }

  // H8/H9: name lists in tool errors and list_bots, as seen by the calling Bot.
  function listedForCaller(bot, self) {
    const c = actorOfBot(rt.botOf(self))
    if (c === undefined) return true
    return policy.canDiscover(c, actorOfBot(bot), settings())
  }

  // B4: a project Chief manages its own project with the Main-only team tools. The
  // pre-execute guard has already refused calls outside its project, so the tools'
  // own Main-only checks may treat it as a Main Bot. It is still not a Main Bot.
  function actsAsMain(id) {
    return isProjectChiefId(id)
  }

  function roomListed(c, room) {
    if (room.members?.includes(c.id)) return true
    const members = (room.members ?? []).map(id => actorOfBot(rt.botOf(id))).filter(Boolean)
    return policy.canUseRoom(c, { projectId: projectIdOf(room) }, members, settings()).ok
  }

  // H7: list_bots filtering.
  function filterList({ bot, self, bots, rooms, none, team }) {
    const c = actorOfBot(rt.botOf(self))
    if (c === undefined) return { bots, rooms, none }
    if (bot && !policy.canDiscover(c, actorOfBot(rt.findBot(bot)), settings())) {
      return { error: `No Bot named ${bot}. Team: ${team}` }
    }
    return { bots: bots.filter(b => policy.canDiscover(c, actorOfBot(b), settings())), rooms: rooms.filter(room => roomListed(c, room)), none }
  }

  const isProjectChiefId = (botId) => {
    const bot = rt.botOf(botId)
    return bot !== undefined && projectIdOf(bot) !== GLOBAL && bot.projectRole === 'chief' && rt.isMain(botId) !== true
  }
  const isProjectChiefSession = (sessionId) => isProjectChiefId(rt.selfOf(sessionId))

  // B4: a Bot that belongs to a project cannot become a Main Bot. Refuse; do not clear its project.
  function checkSetMain(id, main) {
    if (main !== true) return
    const bot = rt.botOf(id)
    if (bot !== undefined && projectIdOf(bot) !== GLOBAL) {
      throw new Error(`${bot.name} belongs to a project, so it cannot be a Main Bot. Move it back to the global level first.`)
    }
  }

  // B7: after a Bot changes project, cancel its unfinished work that crosses scopes.
  function cancelCrossScopeWork(botId) {
    if (settings().reassignCancelsCrossScopeWork === false) return []
    const db = rt.coordDb
    if (db == null || db.isClosed?.() || typeof rt.cancelWork !== 'function') return []
    const scopeOfId = (id) => {
      const bot = rt.botOf(id)
      return bot === undefined ? undefined : projectIdOf(bot)
    }
    const cancelled = []
    const active = db.listWorks({ activeOnly: true, limit: null })
    for (const work of active) {
      if (work.kind === 'foreground' || work.originKind === 'request_dedup') continue
      const call = db.listCalls({ childWorkId: work.workId, limit: 5 }).find(c => c.callerBotId)
      const from = call?.callerBotId
      const to = work.botId
      if (from === undefined || to === undefined) continue
      if (from !== botId && to !== botId) continue
      const a = actorOfBot(rt.botOf(from))
      const b = actorOfBot(rt.botOf(to))
      if (a === undefined || b === undefined) continue
      if (policy.canContact(a, b, settings()).ok && policy.canContact(b, a, settings()).ok) continue
      const snapshot = rt.cancelWork(work.workId, { by: 'system', reason: 'Cancelled because a Bot changed project and this work now crosses project boundaries.', cascadeChildren: true })
      if (snapshot !== undefined) cancelled.push(work.workId)
    }
    void scopeOfId
    return cancelled
  }

  Object.assign(rt.projects, { listedForCaller, actsAsMain, filterList, isProjectChiefSession, checkSetMain, cancelCrossScopeWork })
}
