// Fork (feat/project-scope): project metadata in <DSH_HOME>/bot/projects.json.
// The projects module is the only reader and writer of this file. A missing file means
// "no projects", and the team then behaves exactly as the upstream version does.
import { randomBytes } from 'node:crypto'
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { replaceFileSync } from '../files.js'

export const PROJECTS_FILE = 'projects.json'
export const PROJECTS_VERSION = 1
export const NAME_MAX = 60

// Boundary decisions confirmed by the user (design doc chapter 7, defaults B1-B8).
// Phase 1 only records them; phase 2 enforcement reads them.
export const DEFAULT_SETTINGS = Object.freeze({
  // B1: a global Bot sees project members in list_bots but reaches a project member only
  // through that project's Chief.
  globalSeesProjectMembers: true,
  globalContactsProjectMembers: false,
  // B2 (c): a project Chief may start contact, but only with the global Chief.
  chiefToGlobal: 'global-chief-only',
  // B2: a project member sees the global Chief's name but cannot contact it.
  memberSeesGlobalChief: true,
  memberContactsGlobal: false,
  // B3: no global Bot in a project room; no project member in a global room. Whether a
  // project Chief may join a global room was left open, so it stays closed.
  globalBotsInProjectRooms: false,
  projectMembersInGlobalRooms: false,
  projectChiefInGlobalRooms: false,
  // B4: a project Chief manages its own project; it cannot be a Main Bot, and a Main Bot
  // cannot be put into a project.
  projectChiefManagesOwnProject: true,
  projectChiefCanBeMainBot: false,
  mainBotInProject: false,
  // B5: the user's own actions in the UI are not restricted by isolation.
  userRestricted: false,
  // B6: project Bots read team memory but do not write it.
  projectBotReadsTeamMemory: true,
  projectBotWritesTeamMemory: false,
  // B7: changing a Bot's project cancels its unfinished cross-scope work (phase 2).
  reassignCancelsCrossScopeWork: true,
})

export const projectsPath = home => join(home, PROJECTS_FILE)

export function emptyDoc() {
  return { version: PROJECTS_VERSION, projects: [], settings: { ...DEFAULT_SETTINGS } }
}

export function newProjectId() {
  return `prj-${randomBytes(4).toString('hex')}`
}

function bad(message) {
  const error = new Error(message)
  error.code = 'bot/projects-invalid'
  return error
}

function cleanProject(raw, index) {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) throw bad(`projects.json: project #${index + 1} is not an object`)
  if (typeof raw.id !== 'string' || raw.id.trim() === '') throw bad(`projects.json: project #${index + 1} has no id`)
  return {
    ...raw,
    id: raw.id,
    name: typeof raw.name === 'string' ? raw.name : raw.id,
    order: Number.isFinite(raw.order) ? raw.order : index,
    archived: raw.archived === true,
    createdAt: Number.isFinite(raw.createdAt) ? raw.createdAt : 0,
  }
}

// Reads projects.json. Missing file: an empty document. A file that exists but cannot be
// parsed is an error, so a damaged file is never silently replaced by an empty one.
export function readProjects(home) {
  let text
  try {
    text = readFileSync(projectsPath(home), 'utf8')
  } catch (error) {
    if (error?.code === 'ENOENT') return emptyDoc()
    throw error
  }
  let raw
  try {
    raw = JSON.parse(text.replace(/^\uFEFF/, ''))
  } catch {
    throw bad('projects.json is not valid JSON')
  }
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) throw bad('projects.json must hold an object')
  const list = raw.projects ?? []
  if (!Array.isArray(list)) throw bad('projects.json: "projects" must be an array')
  const projects = list.map(cleanProject)
  const ids = new Set()
  for (const project of projects) {
    if (ids.has(project.id)) throw bad(`projects.json: duplicate project id ${project.id}`)
    ids.add(project.id)
  }
  const stored = raw.settings !== null && typeof raw.settings === 'object' && !Array.isArray(raw.settings) ? raw.settings : {}
  return { ...raw, version: PROJECTS_VERSION, projects, settings: { ...DEFAULT_SETTINGS, ...stored } }
}

// Atomic write: a temp file beside the target, then replaceFile (rename with the
// Windows busy retry), the same way store.js publishes state.json.
export function writeProjects(home, doc) {
  mkdirSync(home, { recursive: true })
  const target = projectsPath(home)
  const temp = `${target}.${process.pid}.${randomBytes(3).toString('hex')}.tmp`
  try {
    writeFileSync(temp, `${JSON.stringify(doc, null, 2)}\n`, 'utf8')
    replaceFileSync(temp, target)
  } catch (error) {
    rmSync(temp, { force: true })
    throw error
  }
}

export function sortedProjects(doc) {
  return [...doc.projects].sort((a, b) => a.order - b.order || a.createdAt - b.createdAt || a.id.localeCompare(b.id))
}
