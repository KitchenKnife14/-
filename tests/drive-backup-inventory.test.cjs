const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const source = ['DriveBackupRetentionPlan.gs', 'DriveBackupInventory.gs']
  .map(name => fs.readFileSync(path.join(__dirname, 'gas', name), 'utf8')).join('\n');
const plan = vm.runInNewContext(source + '\nplanTestDriveBackupFromPages_;', {});
const folder = 'synthetic-folder';
const files = Array.from({length: 5}, (_, i) => ({
  id: 'w' + i, parents: [folder], trashed: false,
  metadata: {kind: 'weekly', period: new Date(Date.UTC(2026, 0, 5 + i * 7)).toISOString().slice(0, 10)},
}));
const verify = f => ({id: f.id, scope: 'managed', verified: true, protected: false, tags: [f.metadata]});
const page = (rows, token) => ({files: rows, incompleteSearch: false, nextPageToken: token});
const blocked = r => {
  assert.equal(r.status, 'blocked');
  assert.ok(r.reason);
  assert.deepEqual(Array.from(r.candidateIds), []);
};
test('all pages are read before verifying files and computing a plan', () => {
  const calls = [];
  const result = plan(folder, 'w4', request => {
    assert.equal(request.folderId, folder);
    calls.push(request.pageToken);
    return request.pageToken === null ? page(files.slice(0, 2), 'p2') : page(files.slice(2));
  }, f => { assert.deepEqual(calls, [null, 'p2']); return verify(f); }, 3);
  assert.equal(result.status, 'planned');
  assert.deepEqual(Array.from(result.candidateIds), ['w0']);
});
test('empty intermediate page with continuation is not the end', () => {
  const result = plan(folder, 'w4', r => r.pageToken === null ? page([], 'next') : page(files), verify, 2);
  assert.equal(result.status, 'planned');
  assert.deepEqual(Array.from(result.candidateIds), ['w0']);
});
test('incomplete or missing search flag prevents any verification', () => {
  for (const response of [{files, incompleteSearch:true}, {files}, null]) {
    let calls = 0;
    blocked(plan(folder, 'w4', () => response, f => { calls++; return verify(f); }, 2));
    assert.equal(calls, 0);
  }
});
test('later page error does not return a partial rotation plan', () => {
  blocked(plan(folder, 'w4', r => { if (r.pageToken) throw Error('provider failure'); return page(files, 'next'); }, verify, 2));
});
test('duplicate file ID across pages blocks', () => {
  blocked(plan(folder, 'w4', r => r.pageToken === null ? page(files, 'next') : page([files[0]]), verify, 2));
});
test('unexpected parent, missing parent or trashed file blocks', () => {
  for (const change of [{parents:['other']}, {parents:[folder,'other']}, {parents:undefined}, {trashed:true}, {trashed:undefined}]) {
    blocked(plan(folder, 'w4', () => page([...files, {...files[0], id:'bad', ...change}]), verify, 2));
  }
});
test('repeated, malformed and empty continuation token blocks', () => {
  for (const token of ['cycle', 4, '']) {
    blocked(plan(folder, 'w4', () => page([], token), verify, 3));
  }
});
test('page budget exhaustion blocks without verification', () => {
  let calls = 0;
  blocked(plan(folder, 'w4', () => page(files, 'next'), f => {calls++;return verify(f);}, 1));
  assert.equal(calls, 0);
});
test('verification error, mismatch and unknown scope block', () => {
  for (const checker of [() => {throw Error('checksum failure');}, () => null, f => ({...verify(f), id:'other'}), f => ({...verify(f), scope:'unknown'})]) {
    blocked(plan(folder, 'w4', () => page(files), checker, 2));
  }
});
test('unverified archive and missing current archive are blocked by planner', () => {
  blocked(plan(folder, 'w4', () => page(files), f => ({...verify(f), verified:f.id!=='w0'}), 2));
  blocked(plan(folder, 'missing', () => page(files), verify, 2));
});
test('explicit unmanaged file never becomes a candidate', () => {
  const foreign = {id:'foreign', parents:[folder], trashed:false};
  const result = plan(folder, 'w4', () => page([...files, foreign]), f => f.id==='foreign' ? {id:f.id, scope:'unmanaged'} : verify(f), 2);
  assert.equal(result.status, 'planned');
  assert.deepEqual(Array.from(result.candidateIds), ['w0']);
});
test('invalid configuration never calls reader', () => {
  let calls=0;
  for (const limit of [0, -1, 1001, 1.5, undefined]) blocked(plan(folder, 'w4', () => {calls++;return page(files);}, verify, limit));
  blocked(plan('', 'w4', () => {calls++;return page(files);}, verify, 2));
  assert.equal(calls,0);
});
