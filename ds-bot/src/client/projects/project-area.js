// Fork (feat/project-scope), phase 3: the lower half of the sidebar, one collapsible
// container per project, plus the dialogs for creating projects and setting which
// project a Bot or group chat belongs to and its project role.
// The user acts here, so nothing in this file applies the Bot isolation rules (B5).
import { createElement as h, Fragment, useEffect, useState } from 'react'
import { Dialog } from '../ui/dialog.js'
import { installStyles } from '../style-install.js'
import { SelectMenu } from '../ui/controls.js'
import { PROJECTS_CSS } from './styles.js'
import { getProjectsSnapshot, projectCall, pt, refreshProjects, retainProjects, splitByProject, useProjects } from './store.js'

let stylesInstalled = false
function ensureStyles() {
  if (stylesInstalled || typeof document === 'undefined') return
  stylesInstalled = true
  installStyles(PROJECTS_CSS, 'projects')
}

const isChief = entry => splitByProject.roleOf(entry) === 'chief'

function ProjectDialog({ dialog, close, roster, order, snap }) {
  const [name, setName] = useState(dialog.project?.name ?? '')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [renaming, setRenaming] = useState(null)
  const [renameText, setRenameText] = useState('')
  const run = async (fn) => {
    setBusy(true)
    setError('')
    try { await fn() } catch (failure) { setError(String(failure?.message ?? failure)) } finally { setBusy(false) }
  }
  const project = dialog.project
  const stop = event => event.stopPropagation()

  if (dialog.kind === 'create' || dialog.kind === 'rename') {
    const submit = () => run(async () => {
      await projectCall('project-save', dialog.kind === 'create' ? { name } : { id: project.id, name })
      close()
    })
    return h(Dialog, { variant: 'modal', label: dialog.kind === 'create' ? pt('New project') : pt('Rename'), onClose: close, className: 'bt-prj-dialog' },
      h('form', { className: 'bt-prj-form', onSubmit: event => { event.preventDefault(); if (name.trim() !== '') void submit() } },
        h('h3', null, dialog.kind === 'create' ? pt('New project') : pt('Rename')),
        h('input', { className: 'bt-prj-input', autoFocus: true, value: name, placeholder: pt('Project name'), onChange: event => setName(event.target.value), onKeyDown: stop }),
        error ? h('div', { className: 'bt-prj-error', role: 'alert' }, error) : null,
        h('div', { className: 'bt-prj-actions' },
          h('button', { type: 'button', onClick: close }, pt('Cancel')),
          h('button', { type: 'submit', className: 'bt-prj-primary', disabled: busy || name.trim() === '' }, dialog.kind === 'create' ? pt('Create') : pt('Save')))))
  }

  // Manage: rename, reorder, delete, and membership with project roles.
  const projects = snap.projects.filter(item => item.archived !== true)
  const entries = order.filter(entry => entry.kind === 'bot' || entry.kind === 'room')
  const mainIds = new Set([roster.mainBotId, ...(roster.mainBotIds ?? [])].filter(Boolean))
  const projectOf = entry => splitByProject.projectOf(entry)
  const assign = (entry, projectId, projectRole) => run(() => projectCall('project-assign', {
    kind: entry.kind, id: entry.item.id, projectId: projectId === '' ? null : projectId,
    ...(entry.kind === 'bot' && projectRole !== undefined ? { projectRole } : {}),
  }))
  const move = (index, delta) => run(() => {
    const ids = projects.map(item => item.id)
    const target = index + delta
    if (target < 0 || target >= ids.length) return undefined
    ;[ids[index], ids[target]] = [ids[target], ids[index]]
    return projectCall('project-reorder', { ids })
  })
  const label = entry => entry.item.name ?? entry.item.id

  return h(Dialog, { variant: 'modal', label: pt('Manage projects'), onClose: close, className: 'bt-prj-dialog bt-prj-manage' },
    h('div', { className: 'bt-prj-form' },
      h('h3', null, pt('Manage projects')),
      h('ul', { className: 'bt-prj-plist' }, projects.map((item, index) => h('li', { key: item.id, className: 'bt-prj-prow', 'data-active': item.id === project?.id ? 'true' : undefined },
        renaming === item.id
          ? h('input', { className: 'bt-prj-input bt-prj-pname', autoFocus: true, value: renameText, onChange: event => setRenameText(event.target.value), onKeyDown: event => {
              event.stopPropagation()
              if (event.key === 'Escape') setRenaming(null)
              if (event.key === 'Enter' && renameText.trim() !== '') { setRenaming(null); void run(() => projectCall('project-save', { id: item.id, name: renameText.trim() })) }
            } })
          : h('span', { className: 'bt-prj-pname' }, item.name),
        h('button', { type: 'button', disabled: busy || index === 0, title: pt('Move up'), onClick: () => move(index, -1) }, '↑'),
        h('button', { type: 'button', disabled: busy || index === projects.length - 1, title: pt('Move down'), onClick: () => move(index, 1) }, '↓'),
        h('button', { type: 'button', disabled: busy, onClick: () => { setRenaming(item.id); setRenameText(item.name) } }, pt('Rename')),
        h('button', { type: 'button', disabled: busy, className: 'bt-prj-danger', onClick: () => {
          if (!confirmDelete) { setConfirmDelete(item.id); return }
          if (confirmDelete !== item.id) { setConfirmDelete(item.id); return }
          setConfirmDelete(false)
          void run(() => projectCall('project-delete', { id: item.id, members: 'global' }))
        } }, confirmDelete === item.id ? pt('Delete project') + ' ✓' : pt('Delete project'))))),
      confirmDelete ? h('div', { className: 'bt-prj-hint' }, pt('Deleting a project does not delete its Bots or group chats; they go back to the global level.')) : null,
      h('h4', null, pt('Members')),
      h('ul', { className: 'bt-prj-mlist' }, entries.map(entry => {
        const current = projectOf(entry)
        const isMain = entry.kind === 'bot' && mainIds.has(entry.item.id)
        return h('li', { key: entry.kind + ':' + entry.item.id, className: 'bt-prj-mrow' },
          h('span', { className: 'bt-prj-mname', title: label(entry) }, label(entry), entry.kind === 'room' ? ' ⌗' : ''),
          h(SelectMenu, {
            'aria-label': pt('Projects'),
            value: current, disabled: busy || isMain,
            onChange: next => assign(entry, next ?? '', undefined),
            options: [{ value: '', label: pt('Global') }, ...projects.map(item => ({ value: item.id, label: item.name })),
              ...(current !== '' && !projects.some(item => item.id === current) ? [{ value: current, label: pt('Other projects') }] : [])],
          }),
          entry.kind === 'bot' && current !== '' ? h(SelectMenu, {
            'aria-label': pt('Project Chief'),
            value: isChief(entry) ? 'chief' : 'member', disabled: busy,
            onChange: next => assign(entry, current, next),
            options: [{ value: 'member', label: pt('Member') }, { value: 'chief', label: pt('Project Chief') }],
          }) : null)
      })),
      error ? h('div', { className: 'bt-prj-error', role: 'alert' }, error) : null,
      h('div', { className: 'bt-prj-actions' }, h('button', { type: 'button', onClick: close }, pt('Close')))))
}

function ProjectBlock({ project, entries, renderEntry, rowProps, markedUnread, wide, readOnly, openDialog }) {
  const collapsed = project.collapsed === true
  const toggle = () => {
    if (project.id === '__orphan__') return
    void projectCall('project-save', { id: project.id, collapsed: !collapsed }).catch(() => {})
  }
  const sorted = [...entries.filter(isChief), ...entries.filter(entry => !isChief(entry))]
  const rows = sorted.map(entry => {
    const row = renderEntry(entry, rowProps, markedUnread, null)
    return isChief(entry) && wide
      ? h('div', { key: 'chief:' + entry.item.id, className: 'bt-prj-chief' }, row, h('span', { className: 'bt-prj-badge' }, pt('Project Chief')))
      : row
  })
  if (!wide) {
    return h(Fragment, null,
      h('div', { className: 'bt-rail-sec-div', title: project.name }, h('span', { className: 'bt-rail-sec-pill bt-prj-pill' })),
      collapsed ? null : rows)
  }
  return h('div', { className: 'bt-prj-block', 'data-project-id': project.id, 'data-collapsed': collapsed ? 'true' : undefined },
    h('div', { className: 'bt-sec-head-wrap bt-prj-head-wrap' },
      h('button', { type: 'button', className: 'bt-sec-head bt-prj-head', 'aria-expanded': !collapsed, onClick: toggle, title: collapsed ? pt('Expand') : pt('Collapse') },
        h('span', { className: 'bt-sec-chev bt-prj-chev', 'data-open': collapsed ? undefined : 'true', 'aria-hidden': true }, '›'),
        h('span', { className: 'bt-prj-folder', 'aria-hidden': true }, '▣'),
        h('span', { className: 'bt-sec-title' }, project.name),
        h('span', { className: 'bt-sec-count' }, entries.length)),
      readOnly ? null : h('button', {
        type: 'button', className: 'bt-prj-act', 'aria-label': pt('Project settings'), title: pt('Project settings'),
        onClick: event => { event.stopPropagation(); openDialog({ kind: 'manage', project }) },
      }, '⋯')),
    collapsed ? null : h('div', { className: 'bt-prj-body' },
      rows.length > 0 ? rows : h('div', { className: 'bt-prj-empty' }, pt('No Bots or group chats in this project yet.'))))
}

export function ProjectArea({ roster, order, rowProps, markedUnread, renderEntry, wide }) {
  const snap = useProjects()
  const [dialog, setDialog] = useState(null)
  useEffect(() => { ensureStyles(); return retainProjects() }, [])
  const projects = snap.projects.filter(item => item.archived !== true).sort((a, b) => (a.order ?? 0) - (b.order ?? 0))
  const known = new Set(projects.map(item => item.id))
  const byProject = new Map(projects.map(item => [item.id, []]))
  const orphans = []
  for (const entry of order) {
    const pid = splitByProject.projectOf(entry)
    if (pid === '') continue
    if (known.has(pid)) byProject.get(pid).push(entry)
    else orphans.push(entry)
  }
  // Nothing to show until a project exists: the sidebar looks like upstream.
  if (projects.length === 0 && orphans.length === 0) {
    if (!wide || roster.readOnly) return null
    return h('div', { className: 'bt-prj-area bt-prj-area-empty' },
      h('button', { type: 'button', className: 'bt-prj-new', onClick: () => setDialog({ kind: 'create' }) }, '+ ' + pt('New project')),
      dialog ? h(ProjectDialog, { dialog, close: () => setDialog(null), roster, order, snap }) : null)
  }
  const readOnly = Boolean(roster.readOnly)
  return h('div', { className: wide ? 'bt-prj-area' : 'bt-prj-area bt-prj-area-rail', role: 'region', 'aria-label': pt('Projects') },
    wide ? h('div', { className: 'bt-prj-area-head' },
      h('span', { className: 'bt-prj-area-title' }, pt('Projects')),
      readOnly ? null : h('span', { className: 'bt-prj-area-acts' },
        h('button', { type: 'button', className: 'bt-prj-act', title: pt('New project'), 'aria-label': pt('New project'), onClick: () => setDialog({ kind: 'create' }) }, '+'),
        h('button', { type: 'button', className: 'bt-prj-act', title: pt('Manage projects'), 'aria-label': pt('Manage projects'), onClick: () => { void refreshProjects(); setDialog({ kind: 'manage' }) } }, '⋯'))) : null,
    projects.map(project => h(ProjectBlock, {
      key: project.id, project, entries: byProject.get(project.id) ?? [], renderEntry, rowProps, markedUnread, wide, readOnly,
      openDialog: setDialog,
    })),
    orphans.length > 0 ? h(ProjectBlock, {
      key: '__orphan__', project: { id: '__orphan__', name: pt('Other projects') }, entries: orphans, renderEntry, rowProps, markedUnread, wide, readOnly: true,
      openDialog: setDialog,
    }) : null,
    dialog ? h(ProjectDialog, { dialog, close: () => setDialog(null), roster, order, snap }) : null)
}

export { splitByProject }
export const projectsSnapshot = getProjectsSnapshot
