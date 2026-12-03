const path = require('path');
const { execFileSync } = require('child_process');

function getSafeVersion() {
  return execFileSync('node', ['--version'], { shell: false, encoding: 'utf8' }).trim();
}

async function findTenantRecord(Model, id, tenantId) {
  return Model.findOne({ _id: String(id), tenantId: String(tenantId) });
}

function resolveAssetPath(baseDir, filename) {
  const safeName = path.basename(String(filename));
  const resolved = path.resolve(baseDir, safeName);
  if (!resolved.startsWith(path.resolve(baseDir) + path.sep)) {
    throw new Error('Path escapes base directory');
  }
  return resolved;
}

module.exports = { getSafeVersion, findTenantRecord, resolveAssetPath };
