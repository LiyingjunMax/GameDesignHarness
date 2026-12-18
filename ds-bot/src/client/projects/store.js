// Fork (feat/project-scope), phase 3: client store for projects.
// Reads projects.json through the phase 1 channel endpoints and keeps the answer,
// including which Bot / group chat belongs to which project.
import { useEffect, useState } from 'react'
import { call } from '../api.js'
import { language } from '../i18n.js'

const EMPTY = Object.freeze({ loaded: false, projects: [], assignments: { bots: {}, rooms: {} }, error: null })
let snapshot = EMPTY
const listeners = new Set()
let inflight = null
let timer = 0
let users = 0

const emit = () => { for (const listener of listeners) listener() }

function adopt(answer) {
  if (answer === null || typeof answer !== 'object') return
  snapshot = {
    loaded: true,
    projects: Array.isArray(answer.projects) ? answer.projects : [],
    assignments: { bots: answer.assignments?.bots ?? {}, rooms: answer.assignments?.rooms ?? {} },
    error: null,
  }
  emit()
}

export function refreshProjects() {
  if (inflight !== null) return inflight
  inflight = call('projects-list', {})
    .then(adopt)
    .catch(error => { snapshot = { ...snapshot, error: String(error?.message ?? error) }; emit() })
    .finally(() => { inflight = null })
  return inflight
}

// Runs an endpoint that answers with the list view, then adopts it.
export async function projectCall(endpoint, payload) {
  const answer = await call(endpoint, payload)
  adopt(answer)
  return answer
}

export function subscribeProjects(listener) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}
export const getProjectsSnapshot = () => snapshot

// Polls while the sidebar is mounted, so changes made elsewhere show up.
export function retainProjects() {
  users += 1
  if (users === 1) {
    void refreshProjects()
    timer = setInterval(() => { if (document.visibilityState !== 'hidden') void refreshProjects() }, 5000)
  }
  return () => {
    users -= 1
    if (users === 0) { clearInterval(timer); timer = 0 }
  }
}

// Not useSyncExternalStore: some upstream tests render the sidebar with a minimal React stand-in that lacks it.
export function useProjects() {
  const [, rerender] = useState(0)
  useEffect(() => subscribeProjects(() => rerender(n => n + 1)), [])
  return snapshot
}

const projectIdOfEntry = (entry, snap) => {
  if (entry?.kind !== 'bot' && entry?.kind !== 'room') return ''
  const map = entry.kind === 'bot' ? snap.assignments.bots : snap.assignments.rooms
  if (snap.loaded) return map[entry.item.id]?.projectId ?? ''
  return typeof entry.item.projectId === 'string' ? entry.item.projectId : ''
}

export const splitByProject = {
  // H14: a sidebar entry that belongs to a project is not shown in the global area.
  isProjectEntry(entry) {
    return projectIdOfEntry(entry, snapshot) !== ''
  },
  projectOf(entry) {
    return projectIdOfEntry(entry, snapshot)
  },
  roleOf(entry) {
    if (entry?.kind !== 'bot') return null
    const assigned = snapshot.assignments.bots[entry.item.id]
    const role = assigned !== undefined ? assigned.projectRole : entry.item.projectRole
    return role === 'chief' ? 'chief' : 'member'
  },
}

const ZH = {
  'Projects': '项目',
  'New project': '新建项目',
  'Project name': '项目名称',
  'Create': '创建',
  'Cancel': '取消',
  'Save': '保存',
  'Rename': '重命名',
  'Delete project': '删除项目',
  'Deleting a project does not delete its Bots or group chats; they go back to the global level.': '删除项目不会删除其中的 Bot 和群聊，它们会回到全局。',
  'Project settings': '项目设置',
  'Manage projects': '管理项目',
  'Members': '成员',
  'Add Bot or group chat': '添加 Bot 或群聊',
  'Global': '全局',
  'Project Chief': '项目负责人',
  'Member': '成员',
  'Move to global': '移回全局',
  'No Bots or group chats in this project yet.': '这个项目里还没有 Bot 或群聊。',
  'Move up': '上移',
  'Move down': '下移',
  'Collapse': '折叠',
  'Expand': '展开',
  'Close': '关闭',
  'Other projects': '已不存在的项目',
}

export function pt(key) {
  return String(language() ?? '').startsWith('zh') ? (ZH[key] ?? key) : key
}
