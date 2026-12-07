// TEST-only dry-run adapter. No DriveApp, external calls, writes or deletion.
// The injected reader must list only the requested folder and request explicit
// id, parents, trashed, nextPageToken and incompleteSearch fields. The injected
// verifier must independently establish archive identity, integrity and tags,
// never classify a managed archive as unmanaged just because a check failed.
// Pagination is not an atomic Drive snapshot; a live caller must hold its
// project lock and recheck inventory before any future destructive operation.
function planTestDriveBackupFromPages_(folderId, currentVerifiedId, readPage, verifyFile, maxPages) {
  function fail(reason) {
    return { status: 'blocked', reason: reason, candidateIds: [] };
  }
  if (typeof folderId !== 'string' || !folderId.trim() ||
      typeof currentVerifiedId !== 'string' || !currentVerifiedId.trim() ||
      typeof readPage !== 'function' || typeof verifyFile !== 'function' ||
      !Number.isInteger(maxPages) || maxPages < 1 || maxPages > 1000) {
    return fail('invalid TEST inventory configuration');
  }
  const ids = new Set();
  const tokens = new Set();
  const raw = [];
  let token = null;
  let complete = false;
  try {
    for (let n = 0; n < maxPages; n++) {
      const page = readPage({ folderId: folderId, pageToken: token });
      if (!page || page.incompleteSearch !== false || !Array.isArray(page.files)) {
        return fail('incomplete or invalid inventory page');
      }
      for (const file of page.files) {
        if (!file || typeof file.id !== 'string' || !file.id.trim() ||
            ids.has(file.id) || file.trashed !== false ||
            !Array.isArray(file.parents) || file.parents.length !== 1 ||
            file.parents[0] !== folderId) {
          return fail('invalid, duplicate or out-of-scope inventory file');
        }
        ids.add(file.id);
        raw.push({ id: file.id, metadata: file });
      }
      const next = page.nextPageToken;
      if (next === undefined || next === null) {
        complete = true;
        break;
      }
      if (typeof next !== 'string' || !next.trim() || tokens.has(next)) {
        return fail('invalid or repeated page token');
      }
      tokens.add(next);
      token = next;
    }
    if (!complete) return fail('inventory page limit reached');
    const inventory = [];
    for (const entry of raw) {
      const verified = verifyFile(entry.metadata);
      if (!verified || verified.id !== entry.id ||
          (verified.scope !== 'managed' && verified.scope !== 'unmanaged')) {
        return fail('file classification or verification failed');
      }
      inventory.push(verified);
    }
    return planTestDriveBackupRetention_(inventory, currentVerifiedId, true);
  } catch (_) {
    return fail('inventory read or verification failed');
  }
}
