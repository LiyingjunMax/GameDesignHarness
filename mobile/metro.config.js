const { getDefaultConfig } = require('expo/metro-config')
const path = require('node:path')

const config = getDefaultConfig(__dirname)
// link/: the shared link layer; ds-bot/: the team's themes and characters are
// imported straight from src/client so the app keeps the desktop look, and the
// IM platform names from src/shared.
config.watchFolders = [path.resolve(__dirname, '../link'), path.resolve(__dirname, '../ds-bot/src/client'), path.resolve(__dirname, '../ds-bot/src/shared'), path.resolve(__dirname, '../ds-bot/src/deep-view')]
// @noble/hashes 1.x exports ./crypto, but its legacy browser map rewrites
// that public subpath to the unexported ./crypto.js before Metro reads exports.
const resolveRequest = config.resolver.resolveRequest
config.resolver.resolveRequest = (context, name, platform) => {
  const resolve = resolveRequest ?? context.resolveRequest
  if (name === '@noble/hashes/crypto') {
    return resolve({ ...context, mainFields: context.mainFields.filter(field => field !== 'browser') }, name, platform)
  }
  return resolve(context, name, platform)
}
module.exports = config
