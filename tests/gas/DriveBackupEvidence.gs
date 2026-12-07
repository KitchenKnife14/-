// TEST-only verifier for dry-run retention. All inputs are synthetic or obtained
// by an independently trusted reader; this module does not read Drive or delete.
// Registry must come from verified job state, not filenames or file metadata.
// Evidence must be measured from downloaded bytes, verified decryption/manifest
// and actual permissions; these booleans alone are not cloud acceptance.
function createTestDriveBackupVerifier_(registry, readEvidence) {
  function validId(id) { return typeof id === 'string' && id.trim() === id && !!id; }
  function validDigest(value) { return typeof value === 'string' && /^[a-f0-9]{64}$/.test(value); }
  if (!Array.isArray(registry) || typeof readEvidence !== 'function') {
    throw new Error('Invalid TEST verification configuration');
  }
  const byId = new Map();
  for (const row of registry) {
    if (!row || !validId(row.id) || byId.has(row.id)) throw new Error('Ambiguous TEST registry');
    if (row.scope === 'unmanaged') {
      byId.set(row.id, {id: row.id, scope: row.scope});
      continue;
    }
    if (row.scope !== 'managed' || typeof row.protected !== 'boolean' ||
        !validDigest(row.sha256) || !Array.isArray(row.tags) ||
        (!row.protected && !row.tags.length) ||
        row.tags.some(function(tag) {
          return !tag || typeof tag.kind !== 'string' || typeof tag.period !== 'string';
        })) throw new Error('Invalid TEST archive registry entry');
    byId.set(row.id, {
      id: row.id, scope: row.scope, protected: row.protected, sha256: row.sha256,
      tags: row.tags.map(function(tag) { return {kind: tag.kind, period: tag.period}; })
    });
  }
  return function verifyTestDriveBackupFile_(file) {
    if (!file || !validId(file.id) || !byId.has(file.id)) {
      throw new Error('Unclassified TEST inventory file');
    }
    const row = byId.get(file.id);
    // Explicit, trusted classification only. No fallback on verification error.
    if (row.scope === 'unmanaged') return {id: row.id, scope: 'unmanaged'};
    const evidence = readEvidence(file);
    if (!evidence || evidence.id !== row.id ||
        !validDigest(evidence.sha256) || evidence.sha256 !== row.sha256 ||
        evidence.privateAccess !== true || evidence.decryptionVerified !== true ||
        evidence.manifestVerified !== true || evidence.snapshotConsistent !== true) {
      throw new Error('TEST archive evidence not verified');
    }
    return {
      id: row.id, scope: 'managed', verified: true, protected: row.protected,
      tags: row.tags.map(function(tag) { return {kind: tag.kind, period: tag.period}; })
    };
  };
}
