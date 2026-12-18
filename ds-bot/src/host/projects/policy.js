// Fork (feat/project-scope), phase 2: pure isolation policy.
// Inputs are "actors": { id, projectId, role, main } where projectId '' is level 1 (global),
// role is 'chief' | 'member' for a project Bot, and main marks a global Main Bot (global Chief).
// Settings come from projects.json and default to the confirmed boundaries B1-B7.

export const GLOBAL = ''

const allow = () => ({ ok: true })
const deny = (reason) => ({ ok: false, reason })

export const isGlobal = (a) => !a || a.projectId === GLOBAL || a.projectId === undefined
export const isGlobalChief = (a) => isGlobal(a) && a?.main === true
export const isProjectChief = (a) => !isGlobal(a) && a.role === 'chief'
export const sameProject = (a, b) => !isGlobal(a) && !isGlobal(b) && a.projectId === b.projectId

// Discovery (list_bots). B1: global Bots see every project member.
// B2: project Bots see their own project and the global Chief's name, nothing else.
export function canDiscover(actor, target, settings = {}) {
  if (!actor || !target || actor.id === target.id) return true
  if (isGlobal(actor)) return settings.globalSeesProjectMembers === false ? isGlobal(target) || isProjectChief(target) : true
  if (sameProject(actor, target)) return true
  if (isGlobalChief(target)) return settings.memberSeesGlobalChief !== false
  return false
}

// Direct contact: delegate_work, note_bot, ask_back, and reading or writing another Bot's memory.
export function canContact(actor, target, settings = {}) {
  if (!actor || !target) return allow()
  if (actor.id === target.id) return allow()
  if (isGlobal(actor)) {
    if (isGlobal(target) || isProjectChief(target)) return allow()
    if (settings.globalContactsProjectMembers === true) return allow()
    return deny('Project isolation: a global Bot cannot reach a project member directly. Send it through that project\'s Chief.')
  }
  if (sameProject(actor, target)) return allow()
  if (isProjectChief(actor) && isGlobalChief(target)) {
    if (settings.chiefToGlobal === 'none') return deny('Project isolation: a project Chief cannot contact the global Chief.')
    return allow()
  }
  if (!isProjectChief(actor) && isGlobal(target) && settings.memberContactsGlobal === true) return allow()
  if (!isProjectChief(actor) && isGlobalChief(target)) {
    return deny('Project isolation: a project member cannot contact the global Chief directly. Ask your project Chief.')
  }
  return deny('Project isolation: that Bot is outside your project.')
}

// Room access for post_to_group / read_group_chat / group tools.
// room: { projectId }, members: actor[] of current members.
export function canUseRoom(actor, room, members, settings = {}) {
  if (!actor || !room) return allow()
  const roomProject = room.projectId ?? GLOBAL
  if (isGlobal(actor)) {
    if (roomProject === GLOBAL) return allow()
    // A global Bot in a project room would carry project content out. Only allowed when
    // the room is that Bot's project room and the setting opens it (default closed).
    return settings.globalBotsInProjectRooms === true ? allow() : deny('Project isolation: a global Bot cannot use a project group chat.')
  }
  if (roomProject === actor.projectId) return allow()
  if (roomProject === GLOBAL) {
    if (isProjectChief(actor) && settings.projectChiefInGlobalRooms === true) return allow()
    if (!isProjectChief(actor) && settings.projectMembersInGlobalRooms === true) return allow()
    return deny('Project isolation: a project Bot cannot use a global group chat.')
  }
  return deny('Project isolation: that group chat belongs to another project.')
}

// Membership consistency (B3), checked for Bot-initiated create_group / update_group.
export function memberFitsRoom(roomProject, member, settings = {}) {
  const rp = roomProject ?? GLOBAL
  if (rp === GLOBAL) {
    if (isGlobal(member)) return true
    if (isProjectChief(member)) return settings.projectChiefInGlobalRooms === true
    return settings.projectMembersInGlobalRooms === true
  }
  if (isGlobal(member)) return settings.globalBotsInProjectRooms === true
  return member.projectId === rp
}

// Management by a project Chief inside its own project (B4).
export function canManageBot(actor, target) {
  if (!isProjectChief(actor)) return deny('Project isolation: only a project Chief manages Bots of its project.')
  if (!target || !sameProject(actor, target)) return deny('Project isolation: that Bot is outside your project.')
  return allow()
}

export function canManageRoom(actor, room) {
  if (!isProjectChief(actor)) return deny('Project isolation: only a project Chief manages group chats of its project.')
  if (!room || (room.projectId ?? GLOBAL) !== actor.projectId) return deny('Project isolation: that group chat is outside your project.')
  return allow()
}

// B6: project Bots read team memory but never write it.
export function canWriteTeamMemory(actor, settings = {}) {
  if (isGlobal(actor)) return allow()
  return settings.projectBotWritesTeamMemory === true ? allow() : deny('Project isolation: project Bots can read the team memory but cannot write it.')
}
