// Fork (feat/project-scope): optional projectId / projectRole on new Bots and group chats,
// the duplicateBot wrapper, and the delete callbacks.
import { ROLES, projectIdOf, GLOBAL } from './model.js'

export function installRosterHooks(rt, api) {
  const fail = (message) => Object.assign(new Error(message), { code: 'bot/invalid' })

  function checkRole(role) {
    if (role === undefined || role === null || role === '') return undefined
    if (!ROLES.includes(role)) throw fail('projectRole must be "chief" or "member"')
    return role
  }

  function checkProject(projectId) {
    const doc = api.doc()
    if (!doc.projects.some(project => project.id === projectId)) throw fail(`Unknown project ${projectId}`)
  }

  // H3: called from buildBot while the new Bot record is written.
  function botFieldsOnCreate({ projectId, projectRole, copyOf, main } = {}) {
    if (main) return {}
    let pid = typeof projectId === 'string' && projectId.trim() !== '' ? projectId : undefined
    let role = checkRole(projectRole)
    if (pid === undefined && typeof copyOf === 'string') {
      const source = rt.botOf(copyOf)
      const inherited = projectIdOf(source)
      if (inherited !== GLOBAL) {
        pid = inherited
        role ??= source.projectRole === 'chief' ? 'chief' : undefined
      }
    }
    if (pid === undefined) return {}
    checkProject(pid)
    return { projectId: pid, ...(role === 'chief' ? { projectRole: 'chief' } : {}) }
  }

  // H4: called from buildRoom while the new group chat record is written. An explicit
  // projectId wins; otherwise a group whose members all belong to one project joins it.
  function roomFieldsOnCreate({ projectId, members } = {}) {
    if (typeof projectId === 'string' && projectId.trim() !== '') {
      checkProject(projectId)
      return { projectId }
    }
    if (projectId === null || !Array.isArray(members) || members.length === 0) return {}
    const scopes = new Set(members.map(id => projectIdOf(rt.botOf(id))))
    if (scopes.size !== 1) return {}
    const [only] = scopes
    if (only === GLOBAL || !api.doc().projects.some(project => project.id === only)) return {}
    return { projectId: only }
  }

  // Mutate the object projects/index.js owns, so rt.projects keeps a single provider.
  Object.assign(rt.projects, { botFieldsOnCreate, roomFieldsOnCreate })

  // duplicateBot passes copyOf, so H3 already copies the project. This wrapper repeats the
  // copy afterwards, so the copy keeps its project even if that hook is lost in a merge.
  const duplicateBot = rt.duplicateBot
  rt.duplicateBot = async (id) => {
    const source = rt.botOf(id)
    const pid = projectIdOf(source)
    const role = source?.projectRole
    const copy = await duplicateBot.call(rt, id)
    const target = copy?.id !== undefined ? rt.botOf(copy.id) : undefined
    if (target !== undefined && pid !== GLOBAL && projectIdOf(target) === GLOBAL && !rt.isMain(target.id)) {
      target.projectId = pid
      if (role === 'chief') target.projectRole = 'chief'
      await rt.save()
      return target
    }
    return copy
  }

  // The fields live on the Bot and room records, so deleting a record removes them with it.
  // The callbacks are registered for later phases (for example cancelling work in flight).
  rt.onBotDelete(() => {})
  rt.onRoomDelete(() => {})
}
