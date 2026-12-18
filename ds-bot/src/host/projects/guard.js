// Fork (feat/project-scope), phase 2: isolation guard on tools/pre-execute and tools/post-execute.
// The probe (test/projects-isolation.test.js) shows host-level tools/execute sees the
// team tools registered in each Bot Session, can refuse by throwing, and can rewrite
// the string result ({ value, content }). A later check showed that some upstream tests
// (secret redaction) call the LAST tools/execute listener directly, and a listener added
// there breaks them. So the guard uses tools/pre-execute (deny) and tools/post-execute
// (result rewrite, accept with a replaced value) instead, and leaves tools/execute alone.
import * as policy from './policy.js'
import { projectIdOf, roleOf, GLOBAL } from './model.js'

const SEND_TOOLS = new Set(['delegate_work', 'note_bot'])
const TARGET_ARG = { delegate_work: 'to', note_bot: 'to', stop_bot: 'bot', update_bot: 'bot' }
const ROOM_TOOLS = new Set(['post_to_group', 'read_group_chat', 'update_group', 'delete_group', 'group_todo', 'group_task', 'group_goal', 'group_schedule_create'])
const MEMORY_TOOLS = new Set(['bot_recall', 'bot_remember', 'bot_forget'])
const MAIN_TOOLS = new Set(['stop_bot', 'create_bot', 'create_group', 'delete_group', 'update_bot', 'update_group'])

export function installGuard(rt, api) {
  const settings = () => api.doc().settings ?? {}

  const actorOfBot = (bot) => bot === undefined ? undefined : {
    id: bot.id,
    name: bot.name,
    projectId: projectIdOf(bot),
    role: roleOf(bot) ?? null,
    main: rt.isMain(bot.id) === true,
  }
  const actorOfId = (id) => actorOfBot(rt.botOf(id))
  const callerOf = (exec) => actorOfId(rt.selfOf(exec.agent?.id))
  const findBot = (ref) => (typeof ref === 'string' && ref.trim() !== '' ? rt.findBot(ref) : undefined)
  const roomProject = (room) => (typeof room?.projectId === 'string' ? room.projectId : GLOBAL)

  const visible = (caller, bot) => policy.canDiscover(caller, actorOfBot(bot), settings())

  // Names the caller may see, for "No Bot named X. Team: ..." messages.
  const visibleNames = (caller) => Object.values(rt.state.bots).filter(bot => visible(caller, bot)).map(bot => bot.name)

  const unknownText = (ref, caller) => 'No Bot named ' + ref + '. Team: ' + visibleNames(caller).join(', ')

  function findRoom(ref, caller) {
    if (typeof ref !== 'string' || ref.trim() === '') return undefined
    const matches = rt.findRooms?.(ref) ?? []
    return matches.length === 1 ? matches[0] : matches.find(room => room.members?.includes(caller?.id))
  }

  function checkRoom(caller, room) {
    if (room === undefined) return undefined
    const members = (room.members ?? []).map(actorOfId).filter(Boolean)
    const verdict = policy.canUseRoom(caller, { projectId: roomProject(room) }, members, settings())
    return verdict.ok ? undefined : verdict.reason
  }

  function checkMembers(roomProjectId, names) {
    for (const name of names) {
      const bot = findBot(name)
      if (bot === undefined) continue
      if (!policy.memberFitsRoom(roomProjectId, actorOfBot(bot), settings())) {
        return `Project isolation: ${bot.name} cannot be a member of this group chat (project group chats hold only Bots of that project; global group chats hold only global Bots).`
      }
    }
    return undefined
  }

  const listOf = (value) => Array.isArray(value) ? value : typeof value === 'string' && value.trim() !== '' ? value.split(/[,，]/).map(s => s.trim()).filter(Boolean) : []

  // Returns { deny } to refuse, { elevate } to let a project Chief use a Main-only tool.
  function check(exec, caller) {
    const name = exec.name
    const args = exec.arguments ?? {}
    const s = settings()

    if (SEND_TOOLS.has(name)) {
      const target = findBot(args[TARGET_ARG[name]])
      if (target === undefined) return {}
      // An invisible target reads as unknown, and the list names only visible Bots.
      if (!visible(caller, target)) return { deny: unknownText(args[TARGET_ARG[name]], caller) }
      const verdict = policy.canContact(caller, actorOfBot(target), s)
      return verdict.ok ? {} : { deny: verdict.reason }
    }

    if (name === 'ask_back' || name === 'answer_work') return {} // existing work; B7 cancels it on reassignment

    if (name === 'stop_bot') {
      const target = findBot(args.bot)
      if (caller.main) {
        if (target && !visible(caller, target)) return {}
        return {}
      }
      if (!policy.isProjectChief(caller)) return {}
      if (target === undefined) return { elevate: true }
      if (!visible(caller, target)) return { deny: unknownText(args.bot, caller) }
      const verdict = policy.canManageBot(caller, actorOfBot(target))
      return verdict.ok ? { elevate: true } : { deny: verdict.reason }
    }

    if (name === 'create_bot') {
      if (caller.main || !policy.isProjectChief(caller)) return {}
      return { elevate: true, adoptCreated: true }
    }

    if (name === 'create_group') {
      const names = [...listOf(args.members), ...(typeof args.admin === 'string' ? [args.admin] : [])]
      if (policy.isGlobal(caller)) {
        // A global Bot creating a global group cannot pull in project Bots (B3).
        const problem = checkMembers(GLOBAL, names)
        return problem ? { deny: problem } : {}
      }
      if (!policy.isProjectChief(caller)) return { deny: 'Project isolation: only a project Chief can create group chats in its project.' }
      const problem = checkMembers(caller.projectId, names)
      return problem ? { deny: problem } : { elevate: true }
    }

    if (name === 'delete_group') {
      const room = findRoom(args.group, caller)
      if (policy.isGlobal(caller)) return {}
      if (!policy.isProjectChief(caller)) return { deny: 'Project isolation: only a project Chief can delete group chats of its project.' }
      if (room === undefined) return { elevate: true }
      const verdict = policy.canManageRoom(caller, { projectId: roomProject(room) })
      return verdict.ok ? { elevate: true } : { deny: verdict.reason }
    }

    if (name === 'update_bot') {
      if (args.projectId !== undefined || args.projectRole !== undefined) return { deny: 'Only the user can change which project a Bot belongs to.' }
      const target = args.bot ? findBot(args.bot) : rt.botOf(caller.id)
      if (target === undefined || target.id === caller.id) return {}
      if (!visible(caller, target)) return { deny: unknownText(args.bot, caller) }
      if (caller.main) return {}
      if (!policy.isProjectChief(caller)) return {}
      if (!visible(caller, target)) return {}
      const verdict = policy.canManageBot(caller, actorOfBot(target))
      return verdict.ok ? { elevate: true } : { deny: verdict.reason }
    }

    if (name === 'update_group') {
      const room = findRoom(args.group, caller)
      if (room !== undefined) {
        if (!caller.main || !policy.isGlobal(caller)) {
          const problem = checkRoom(caller, room)
          if (problem && !room.members?.includes(caller.id)) return { deny: problem }
        }
        const added = listOf(args.add_members)
        const problem = checkMembers(roomProject(room), added)
        if (problem) return { deny: problem }
      }
      if (!caller.main && policy.isProjectChief(caller) && room !== undefined && roomProject(room) === caller.projectId) return { elevate: true }
      return {}
    }

    if (ROOM_TOOLS.has(name)) {
      const room = findRoom(args.group, caller)
      if (room === undefined) return {}
      if (caller.main && policy.isGlobal(caller)) {
        // A global Main Bot reads and posts across projects (it sees cross-project state).
        return {}
      }
      const problem = checkRoom(caller, room)
      return problem ? { deny: problem } : {}
    }

    if (MEMORY_TOOLS.has(name)) {
      const scope = typeof args.scope === 'string' ? args.scope.trim() : ''
      if (name !== 'bot_recall' && /^(team|团队|共享)$/i.test(scope)) {
        const verdict = policy.canWriteTeamMemory(caller, s)
        return verdict.ok ? {} : { deny: verdict.reason }
      }
      if (scope === '') return {}
      const target = findBot(scope)
      if (target === undefined || target.id === caller.id) return {}
      if (!visible(caller, target)) return { deny: `No Bot named ${scope}.` }
      const verdict = policy.canContact(caller, actorOfBot(target), s)
      return verdict.ok ? {} : { deny: verdict.reason }
    }
    return {}
  }

  // Result rewriting: list_bots filtering (H7) and name-list scrubbing (H8, H9).
  function rewrite(exec, caller, result) {
    if (result === undefined || result === null) return result
    const text = typeof result.value === 'string' ? result.value : undefined
    if (text === undefined) return result
    let next = text
    if (exec.name === 'list_bots') next = filterList(caller, text, exec.arguments ?? {})
    next = scrubNames(caller, next)
    if (next === text) return result
    return { ...result, value: next, content: [{ type: 'text', text: next }] }
  }

  function scrubNames(caller, text) {
    if (policy.isGlobal(caller)) return text
    const all = Object.values(rt.state.bots).map(bot => bot.name)
    const shown = visibleNames(caller)
    if (shown.length === all.length) return text
    return text.replace(/(Team: )([^\n]*)/g, (m, label) => label + shown.join(', '))
  }

  function filterList(caller, text, args) {
    if (policy.isGlobal(caller) && settings().globalSeesProjectMembers !== false) return text
    const bots = Object.values(rt.state.bots)
    const rooms = Object.values(rt.state.rooms)
    const lines = text.split('\n')
    const out = []
    let section = ''
    for (const line of lines) {
      if (line === 'Bots:' || line === 'Group chats:') { section = line; out.push(line); continue }
      if (line.startsWith('- ') && section === 'Bots:') {
        const bot = bots.find(b => line.startsWith(`- ${b.name} (`) || line.startsWith(`- ${b.name} —`) || line === `- ${b.name}` || line.startsWith(`- ${b.name} `))
        if (bot !== undefined && !visible(caller, bot)) continue
      }
      if (line.startsWith('- "') && section === 'Group chats:') {
        const room = rooms.find(r => line.startsWith(`- "${r.name}"`))
        if (room !== undefined && !room.members?.includes(caller.id)) {
          const problem = checkRoom(caller, room)
          if (problem) continue
        }
      }
      out.push(line)
    }
    let joined = out.join('\n')
    if (typeof args.bot === 'string' && args.bot.trim() !== '') {
      const bot = findBot(args.bot)
      if (bot !== undefined && !visible(caller, bot)) joined = `No Bot named ${args.bot}. Team: ${visibleNames(caller).join(', ')}`
    }
    return scrubNames(caller, joined)
  }

  const pending = new WeakMap()

  // Deny before the tool runs. A project Chief is let through to the Main-only tools only
  // for calls the policy allows; tools.js treats a project Chief as a Main Bot for those.
  rt.ctx.on('tools/pre-execute', async (exec, next) => {
    const caller = callerOf(exec)
    if (caller === undefined) return next()
    await rt.load()
    const decision = check(exec, caller)
    if (decision.deny) return { kind: 'deny', reason: decision.deny }
    pending.set(exec, { caller, before: decision.adoptCreated ? new Set(Object.keys(rt.state.bots)) : undefined })
    return next()
  }, { prepend: true })

  // Rewrite list_bots and name lists after the tool ran, and adopt Bots a project Chief created.
  rt.ctx.on('tools/post-execute', async (exec, result, next) => {
    const decision = await next()
    const entry = pending.get(exec)
    if (entry === undefined || decision?.kind === 'block') return decision
    const { caller, before } = entry
    if (before !== undefined) {
      const created = Object.values(rt.state.bots).filter(bot => !before.has(bot.id) && projectIdOf(bot) === GLOBAL)
      for (const bot of created) bot.projectId = caller.projectId
      if (created.length > 0) await rt.save()
    }
    if (result === undefined || result === null || typeof result.value !== 'string') return decision
    const current = typeof decision?.value === 'string' ? decision.value : result.value
    const holder = { value: current, content: decision?.content ?? result.content, isError: result.isError }
    const out = rewrite(exec, caller, holder)
    if (out === holder) return decision
    if (result.isError) return { ...decision, kind: 'accept', content: out.content }
    return { ...decision, kind: 'accept', value: out.value }
  })

  return { callerOf, actorOfBot, visible, visibleNames, MAIN_TOOLS }
}
