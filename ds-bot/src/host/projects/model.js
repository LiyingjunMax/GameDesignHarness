// Fork (feat/project-scope): how a Bot or group chat belongs to a project.
// projectId / projectRole are optional fields on state.bots[id] and state.rooms[id].
// A record without projectId is level 1 (global), so old state.json files and data
// written by upstream DS-Bot keep their original meaning.

export const GLOBAL = ''
export const ROLES = Object.freeze(['chief', 'member'])

export function projectIdOf(record) {
  const id = record?.projectId
  return typeof id === 'string' && id.trim() !== '' ? id : GLOBAL
}

export const isGlobal = record => projectIdOf(record) === GLOBAL

// 'chief' | 'member' for a project Bot, undefined for a global Bot.
// A project Bot without projectRole is a member.
export function roleOf(bot) {
  if (isGlobal(bot)) return undefined
  return bot?.projectRole === 'chief' ? 'chief' : 'member'
}

// Level and project of a record. A projectId that names no existing project is an
// orphan: it is NOT treated as global (the strictest reading), it stays its own scope.
export function scopeOf(record, doc) {
  const projectId = projectIdOf(record)
  if (projectId === GLOBAL) return { level: 'global', projectId: GLOBAL }
  const known = doc?.projects?.some(project => project.id === projectId) === true
  return { level: known ? 'project' : 'orphan', projectId }
}
