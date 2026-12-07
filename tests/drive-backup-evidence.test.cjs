const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const source = ['DriveBackupRetentionPlan.gs', 'DriveBackupInventory.gs', 'DriveBackupEvidence.gs']
  .map(name => fs.readFileSync(path.join(__dirname, 'gas', name), 'utf8')).join('\n');
const { createVerifier, plan } = vm.runInNewContext(source + '\n({createVerifier:createTestDriveBackupVerifier_,plan:planTestDriveBackupFromPages_});', {});
const digest = 'a'.repeat(64);
const reg = (id, period, options = {}) => ({id, scope:'managed', protected:false, sha256:digest,
  tags:[{kind:'weekly',period}], ...options});
const evidence = f => ({id:f.id,sha256:digest,privateAccess:true,decryptionVerified:true,manifestVerified:true,snapshotConsistent:true});
const rows = Array.from({length:5}, (_,i) => reg('w'+i, new Date(Date.UTC(2026,0,5+i*7)).toISOString().slice(0,10)));
const files = rows.map(x => ({id:x.id,parents:['test'],trashed:false,name:'untrusted'}));
const dry = (registry, checker, listing=files) => plan('test','w4',()=>({files:listing,incompleteSearch:false}),createVerifier(registry,checker),1);
const blocked = r => { assert.equal(r.status,'blocked'); assert.deepEqual(Array.from(r.candidateIds),[]); };
test('trusted registry and independent evidence compose with dry-run planner', () => {
  const r=dry(rows,evidence);
  assert.equal(r.status,'planned'); assert.deepEqual(Array.from(r.candidateIds),['w0']);
});
test('filename and file-supplied classification do not authorize unknown file', () => {
  blocked(dry(rows,evidence,[...files,{id:'unknown',parents:['test'],trashed:false,name:'weekly-2026-01-05',scope:'unmanaged'}]));
});
test('explicit unmanaged registry file is excluded without reading evidence', () => {
  const r=dry([...rows,{id:'foreign',scope:'unmanaged'}],f=>{assert.ok(f.id!=='foreign');return evidence(f);},[...files,{id:'foreign',parents:['test'],trashed:false}]);
  assert.equal(r.status,'planned'); assert.deepEqual(Array.from(r.candidateIds),['w0']);
});
test('checksum mismatch or absent digest blocks all candidates', () => {
  for (const sha256 of ['b'.repeat(64),undefined,'invalid']) blocked(dry(rows,f=>({...evidence(f),sha256})));
});
test('wrong evidence identity blocks all candidates', () => blocked(dry(rows,f=>({...evidence(f),id:'another'}))));
test('all positive verification signals are mandatory', () => {
  for (const field of ['privateAccess','decryptionVerified','manifestVerified','snapshotConsistent']) {
    for (const value of [false,undefined,'true']) blocked(dry(rows,f=>({...evidence(f),[field]:value})));
  }
});
test('evidence failure is never treated as unmanaged', () => {
  blocked(dry(rows,()=>{throw Error('read error');})); blocked(dry(rows,()=>null));
});
test('duplicate registry identities and malformed records are rejected', () => {
  for(const registry of [[...rows,rows[0]],[{id:' ',scope:'unmanaged'}],[reg('x','2026-01-05',{sha256:'bad'})],[{id:'x',scope:'unknown'}],[reg('x','2026-01-05',{tags:[]})]]) {
    assert.throws(()=>createVerifier(registry,evidence));
  }
});
test('registry and returned tags cannot be mutated to change classification', () => {
  const input=reg('w','2026-01-05'); const verifier=createVerifier([input],evidence);
  input.tags[0].period='2099-01-01'; input.sha256='b'.repeat(64);
  const a=verifier({id:'w'}); a.tags[0].period='2099-01-01';
  assert.equal(verifier({id:'w'}).tags[0].period,'2026-01-05');
});
test('protected archive remains outside rotation even with evidence', () => {
  const r=dry([...rows,reg('release','2025-01-06',{protected:true})],evidence,[...files,{id:'release',parents:['test'],trashed:false}]);
  assert.equal(r.status,'planned'); assert.deepEqual(Array.from(r.candidateIds),['w0']);
});
test('file supplied tags cannot override trusted registry tags', () => {
  const r=dry(rows,evidence,files.map(f=>({...f,tags:[{kind:'weekly',period:'2099-01-05'}]})));
  assert.equal(r.status,'planned'); assert.deepEqual(Array.from(r.candidateIds),['w0']);
});
