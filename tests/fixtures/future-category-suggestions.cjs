'use strict';

// FUTURE-01 research fixture only. Not imported by the app or Telegram handler.
// No parsing of money/dates, no API, persistence, I/O, AI or financial writes.
// The caller must establish the authenticated family and transaction kind first.
const normalize = value => value.normalize('NFC').toLocaleLowerCase('ru-RU')
  .replace(/ё/g, 'е').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const isId = value => typeof value === 'string' && value.length > 0 &&
  value.length <= 128 && value.trim() === value;
const containsPhrase = (text, phrase) => (' ' + text + ' ').includes(' ' + phrase + ' ');
const result = (status, reason, candidates = []) => ({ status, reason, candidates });

function suggestFutureCategory(input) {
  if (!input || !isId(input.familyId) ||
      !['expense', 'income', 'transfer'].includes(input.kind) ||
      typeof input.description !== 'string' || input.description.length > 500 ||
      ![input.categories, input.rules, input.history].every(x => Array.isArray(x) && x.length <= 2000)) {
    return result('blocked', 'invalid_input');
  }
  const { familyId, kind } = input;
  if (kind === 'transfer') return result('not_supported', 'use_existing_transfer_flow');
  const description = normalize(input.description);
  if (!description) return result('needs_selection', 'empty_description');

  // Do not infer access from category names, message text, or client supplied IDs.
  // This fixture only enforces scope within already authorized synthetic input.
  const scoped = new Map();
  for (const row of input.categories) {
    if (!row || row.family_id !== familyId) continue;
    if (!isId(row.id) || scoped.has(row.id) || typeof row.name !== 'string' ||
        !normalize(row.name) || typeof row.archived !== 'boolean' ||
        !['expense', 'income', 'transfer'].includes(row.kind) ||
        !(row.parent_id === null || isId(row.parent_id))) {
      return result('blocked', 'invalid_category_inventory');
    }
    scoped.set(row.id, row);
  }
  function available(id) {
    const seen = new Set();
    let row = scoped.get(id);
    while (row) {
      if (seen.has(row.id) || row.archived || row.kind !== kind ||
          normalize(row.name) === 'неопределенная категория') return false;
      seen.add(row.id);
      if (row.parent_id === null) return true;
      row = scoped.get(row.parent_id);
    }
    return false;
  }

  // Explicit family rules refer to existing category IDs, not generated names.
  // Confirmed history is exact-description only. No statistical confidence.
  const matched = new Map();
  function nominate(id, origin) {
    if (!available(id)) return false;
    if (!matched.has(id)) matched.set(id, new Set());
    matched.get(id).add(origin);
    return true;
  }
  for (const rule of input.rules) {
    if (!rule || rule.family_id !== familyId || rule.kind !== kind) continue;
    if (!isId(rule.category_id) || !Array.isArray(rule.phrases) ||
        !rule.phrases.length || rule.phrases.length > 50 ||
        rule.phrases.some(x => typeof x !== 'string' || x.length > 100 || !normalize(x))) {
      return result('blocked', 'invalid_family_rule');
    }
    if (rule.phrases.some(x => containsPhrase(description, normalize(x))) &&
        !nominate(rule.category_id, 'family_rule')) {
      return result('needs_selection', 'matched_category_unavailable');
    }
  }
  for (const row of input.history) {
    if (!row || row.family_id !== familyId || row.kind !== kind || row.confirmed !== true) continue;
    if (!isId(row.category_id) || typeof row.description !== 'string' ||
        row.description.length > 500 || !normalize(row.description)) {
      return result('blocked', 'invalid_confirmed_history');
    }
    if (normalize(row.description) === description && !nominate(row.category_id, 'confirmed_history')) {
      return result('needs_selection', 'matched_category_unavailable');
    }
  }
  // Conservative abstention for simple negative/contrastive descriptions.
  // This is not a full Russian-language parser.
  if (['не', 'без', 'кроме', 'вместо', 'отмена', 'отменил', 'отменила'].some(x => containsPhrase(description, x))) {
    return result('needs_selection', 'ambiguous_description');
  }
  const candidates = Array.from(matched, ([categoryId, origins]) => ({
    categoryId, origins: Array.from(origins).sort()
  })).sort((a, b) => a.categoryId < b.categoryId ? -1 : a.categoryId > b.categoryId ? 1 : 0);
  if (!candidates.length) return result('needs_selection', 'no_match');
  if (candidates.length > 1) return result('needs_selection', 'conflicting_matches', candidates);
  // A suggestion is never authorization to insert a transaction.
  return result('suggested', 'confirmation_required', candidates);
}
module.exports = { suggestFutureCategory };
