const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, 'gas', 'DriveBackupRetentionPlan.gs'), 'utf8');
const plan = vm.runInNewContext(source + '\nplanTestDriveBackupRetention_;', {});
const item = (id, kind, period, options = {}) => ({
  id, scope: 'managed', verified: true, protected: false,
  tags: [{kind, period}], ...options,
});
const weekly = Array.from({length: 5}, (_, i) =>
  item('w' + i, 'weekly', new Date(Date.UTC(2025, 11, 22 + 7 * i)).toISOString().slice(0, 10)));
const monthly = Array.from({length: 13}, (_, i) =>
  item('m' + i, 'monthly', new Date(Date.UTC(2025, i, 1)).toISOString().slice(0, 7)));
const quarterly = Array.from({length: 9}, (_, i) =>
  item('q' + i, 'quarterly', (2024 + Math.floor(i / 4)) + '-Q' + (i % 4 + 1)));
const planned = (rows, current, expected) => {
  const snapshot = JSON.stringify(rows);
  const result = plan(rows, current, true);
  assert.equal(result.status, 'planned');
  assert.equal(result.reason, null);
  assert.deepEqual(Array.from(result.candidateIds), expected);
  assert.equal(JSON.stringify(rows), snapshot);
};
const blocked = (rows, current, complete = true) => {
  const result = plan(rows, current, complete);
  assert.equal(result.status, 'blocked');
  assert.ok(result.reason);
  assert.deepEqual(Array.from(result.candidateIds), []);
};

test('weekly quota 4 across year boundary', () => planned(weekly, 'w4', ['w0']));
test('monthly quota 12 across year boundary', () => planned(monthly, 'm12', ['m0']));
test('quarterly quota 8 across year boundary', () => planned(quarterly, 'q8', ['q0']));
test('exact quotas do not nominate candidates', () => planned([...weekly.slice(1), ...monthly.slice(1), ...quarterly.slice(1)], 'w4', []));
test('multi-tag archive survives if retained in any class', () => {
  const shared = {...weekly[0], tags: [...weekly[0].tags, {kind: 'monthly', period: '2026-02'}]};
  planned([shared, ...weekly.slice(1), ...monthly], 'w4', ['m0', 'm1']);
});
test('protected and unmanaged archives are never candidates', () => {
  planned([...weekly, item('release', 'weekly', '2025-01-06', {protected: true}), {id: 'foreign', scope: 'unmanaged'}], 'w4', ['w0']);
});
test('input order does not affect output', () => planned([...weekly, ...monthly, ...quarterly].reverse(), 'w4', ['m0', 'q0', 'w0']));
test('incomplete inventory blocks all candidates', () => blocked(weekly, 'w4', false));
test('empty inventory and missing current archive block', () => {
  blocked([], 'w4'); blocked(weekly, 'absent'); blocked(weekly, '');
});
test('duplicate IDs block even when one entry is unmanaged', () => blocked([...weekly, {id: 'w0', scope: 'unmanaged'}], 'w4'));
test('duplicate periods and duplicate tag kinds block', () => {
  blocked([...weekly, {...weekly[0], id: 'other'}], 'w4');
  blocked([{...weekly[4], tags: [...weekly[4].tags, {kind: 'weekly', period: '2026-02-02'}]}], 'w4');
});
test('invalid period dates, weekdays, months and quarters block', () => {
  for (const [kind, period] of [['weekly','2026-02-30'], ['weekly','2026-01-06'], ['monthly','2026-13'], ['quarterly','2026-Q5']]) {
    blocked([...weekly, item('invalid', kind, period)], 'w4');
  }
});
test('unverified periodic archive blocks all candidates', () => {
  blocked(weekly.map(x => x.id === 'w0' ? {...x, verified: false} : x), 'w4');
  blocked(weekly.map(x => x.id === 'w4' ? {...x, verified: false} : x), 'w4');
});
test('older or protected current archive cannot authorize rotation', () => {
  blocked(weekly, 'w3');
  blocked(weekly.map(x => x.id === 'w4' ? {...x, protected: true} : x), 'w4');
});
test('unknown scope or missing metadata fails closed', () => {
  blocked([...weekly, {id: 'unknown', scope: 'unknown'}], 'w4');
  blocked([...weekly, {id: 'unknown', scope: 'managed', verified: true, protected: false}], 'w4');
  blocked([...weekly, {id: 'unknown', scope: 'managed', verified: true, protected: false, tags: []}], 'w4');
});
