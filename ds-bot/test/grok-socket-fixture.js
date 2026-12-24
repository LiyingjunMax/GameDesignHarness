import assert from 'node:assert/strict'
import { basename, join } from 'node:path'
import { ensureSecureSocketDir } from '../src/host/local-agents/engines.js'

// Real Grok needs a short socket path (on POSIX, directly under /tmp).
// The fake CLIs never bind a socket. Keep the per-profile name but create
// and harden directories only inside this test's private tree.
export function socketDirIn(root, dir) {
  const name = basename(dir)
  assert.match(name, /^dsbg-[a-f0-9]{10}$/)
  return join(root, name)
}

export function connectorSocketCheck(home, socket) {
  return dir => {
    assert.equal(dir, socket.dir)
    return ensureSecureSocketDir(socketDirIn(home, dir))
  }
}

export function localizeGrokSocket(spec, root) {
  if (spec.id !== 'grok-cli' || !spec.profile) return
  assert.ok(spec.socketDir)
  const at = spec.args.indexOf('--leader-socket')
  assert.ok(at >= 0)
  assert.equal(spec.args[at + 1], join(spec.socketDir, 'leader.sock'))
  spec.socketDir = socketDirIn(root, spec.socketDir)
  spec.args = [...spec.args]
  spec.args[at + 1] = join(spec.socketDir, 'leader.sock')
}
