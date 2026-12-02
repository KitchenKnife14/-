// Pure TEST-only retention planner. No DriveApp, spreadsheet access, or mutation.
// The caller must supply a complete, verified inventory from an isolated TEST folder.
// Never connect this planner to deletion until live TEST acceptance and explicit approval.
function planTestDriveBackupRetention_(inventory, currentVerifiedId, completeInventory) {
  const limits = { weekly: 4, monthly: 12, quarterly: 8 };
  const kinds = Object.keys(limits);
  function fail(reason) {
    return { status: 'blocked', reason: reason, candidateIds: [] };
  }
  function validPeriod(kind, period) {
    if (typeof period !== 'string') return false;
    if (kind === 'monthly') return /^[1-9]\d{3}-(0[1-9]|1[0-2])$/.test(period);
    if (kind === 'quarterly') return /^[1-9]\d{3}-Q[1-4]$/.test(period);
    if (kind !== 'weekly' || !/^[1-9]\d{3}-\d{2}-\d{2}$/.test(period)) return false;
    // Weekly period is the Monday calendar date in Europe/Moscow, supplied by the
    // scheduler. UTC is used here solely to validate the Gregorian date and weekday.
    const date = new Date(period + 'T00:00:00Z');
    return Number.isFinite(date.getTime()) &&
      date.toISOString().slice(0, 10) === period && date.getUTCDay() === 1;
  }
  if (completeInventory !== true || !Array.isArray(inventory) ||
      typeof currentVerifiedId !== 'string' || !currentVerifiedId.trim()) {
    return fail('complete inventory and verified current archive required');
  }
  const ids = new Set();
  const periods = new Set();
  const managed = [];
  for (const item of inventory) {
    if (!item || typeof item.id !== 'string' || !item.id.trim() || ids.has(item.id)) {
      return fail('invalid or duplicate inventory ID');
    }
    ids.add(item.id);
    // Unknown files and explicitly protected release snapshots are never candidates.
    // The inventory producer must classify them, not infer ownership by filename.
    if (item.scope === 'unmanaged') continue;
    if (item.scope !== 'managed' || typeof item.verified !== 'boolean' ||
        typeof item.protected !== 'boolean' || !Array.isArray(item.tags)) {
      return fail('ambiguous managed archive metadata');
    }
    if (!item.tags.length && !item.protected) return fail('missing retention tags');
    const seenKinds = new Set();
    for (const tag of item.tags) {
      if (!tag || !kinds.includes(tag.kind) || !validPeriod(tag.kind, tag.period) ||
          seenKinds.has(tag.kind)) return fail('invalid or duplicate retention tag');
      seenKinds.add(tag.kind);
      const key = tag.kind + ':' + tag.period;
      if (periods.has(key)) return fail('ambiguous archive period');
      periods.add(key);
    }
    managed.push(item);
  }
  const current = managed.find(function(item) { return item.id === currentVerifiedId; });
  if (!current || !current.verified || current.protected || !current.tags.length) {
    return fail('current verified periodic archive not found');
  }
  // An incomplete verification must not displace a previously verified archive.
  // Stop for any unverified managed periodic archive rather than guessing its state.
  if (managed.some(function(item) { return !item.protected && !item.verified; })) {
    return fail('unverified managed archive');
  }
  const keep = new Set([current.id]);
  for (const item of managed) {
    if (item.protected || !item.verified) keep.add(item.id);
  }
  for (const kind of kinds) {
    // Protected pre-release copies are additional to the 4/12/8 regular copies.
    const entries = managed.filter(function(item) {
      return item.verified && !item.protected && item.tags.some(function(tag) { return tag.kind === kind; });
    }).map(function(item) {
      return { id: item.id, period: item.tags.find(function(tag) { return tag.kind === kind; }).period };
    }).sort(function(a, b) { return a.period < b.period ? 1 : a.period > b.period ? -1 : 0; });
    if (current.tags.some(function(tag) { return tag.kind === kind; }) &&
        (!entries.length || entries[0].id !== current.id)) {
      return fail('current archive is not the latest in its period class');
    }
    entries.slice(0, limits[kind]).forEach(function(entry) { keep.add(entry.id); });
  }
  // A multi-tag archive remains protected if ANY of its periods is retained.
  return {
    status: 'planned',
    reason: null,
    candidateIds: managed.filter(function(item) {
      return item.verified && !item.protected && !keep.has(item.id);
    }).map(function(item) { return item.id; }).sort()
  };
}
