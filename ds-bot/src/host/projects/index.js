// Fork (feat/project-scope): backend module for the two-level Bot / project structure.
// Installed last (after channel), so rt.registerChannelRoutes already exists.
// Phase 1: projects.json, optional projectId / projectRole fields, channel endpoints.
// Phase 2: isolation guard (tools/pre-execute + tools/post-execute) and the helpers used by the thin native hooks.
import { readProjects, writeProjects } from './store.js'
import { installRosterHooks } from './roster-hooks.js'
import { projectRoutes } from './routes.js'
import { installGuard } from './guard.js'
import { installScope } from './scope.js'

export function install(rt) {
  let cache
  const doc = () => (cache ??= readProjects(rt.home))
  const write = (next) => {
    writeProjects(rt.home, next)
    cache = next
  }
  const api = { doc, write }

  rt.projects = {}
  installRosterHooks(rt, api)
  installGuard(rt, api)
  installScope(rt, api)
  rt.projects = {
    ...rt.projects,
    file: () => readProjects(rt.home),
    reload: () => (cache = readProjects(rt.home)),
  }
  rt.registerChannelRoutes('projects', projectRoutes(rt, api))
}
