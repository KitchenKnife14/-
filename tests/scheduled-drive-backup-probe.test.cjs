const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, 'gas/ScheduledDriveBackupProbe.gs'), 'utf8');
const testScriptId = '1lTzvWps76sbMFYdkcaDSz7QuRRF4zXzOwQyBzjasC-jrssOaJAKMTZTF';
const stateKey = 'FC_BACKUP_PROBE_STATE';
const event = { triggerUid: 'test-trigger' };

function harness() {
  const properties = new Map([
    ['FC_BACKUP_PROBE_ENABLED', 'SYNTHETIC_TEST_ONLY'],
    ['BACKEND_DIAGNOSTICS_ALLOWED_SCRIPT_ID', testScriptId]
  ]);
  const triggers = [];
  const archives = [];
  const mode = { scriptId: testScriptId, busy: false, shared: false, failInstall: false, failReceipt: false, badChecksum: false };
  let locked = false;
  const fixture = {
    getBytes: () => [],
    setName(name) { return { name, getBytes: this.getBytes }; }
  };
  function file(blob, id) {
    return {
      getId: () => id,
      getBlob: () => blob,
      getSharingAccess: () => 'private',
      getEditors: () => [],
      getViewers: () => []
    };
  }
  const folder = {
    getName: () => 'Family Cash TEST',
    getSharingAccess: () => mode.shared ? 'shared' : 'private',
    getEditors: () => [],
    getViewers: () => [],
    getFilesByName(name) {
      assert.equal(locked, true);
      const matches = archives.filter(a => a.name === name);
      return { hasNext: () => matches.length > 0, next: () => matches.shift().file };
    },
    createFile(blob) {
      assert.equal(locked, true);
      const created = file(blob, 'archive-' + archives.length);
      archives.push({ name: blob.name, file: created });
      return created;
    }
  };
  const context = vm.createContext({
    console: { log() {} },
    PropertiesService: { getScriptProperties: () => ({
      getProperty: key => properties.get(key),
      setProperty(key, value) {
        const saved = JSON.parse(value);
        if (mode.failInstall && !saved.fileId) throw new Error('trigger state write failed');
        if (mode.failReceipt && saved.fileId) throw new Error('receipt write failed');
        properties.set(key, value);
      }
    }) },
    LockService: { getScriptLock: () => ({
      tryLock() {
        if (mode.busy || locked) return false;
        locked = true;
        return true;
      },
      releaseLock() { assert.equal(locked, true); locked = false; }
    }) },
    ScriptApp: {
      getScriptId: () => mode.scriptId,
      getProjectTriggers: () => triggers,
      deleteTrigger: trigger => triggers.splice(triggers.indexOf(trigger), 1),
      newTrigger: name => ({ timeBased: () => ({ after: delay => ({ create() {
        assert.equal(delay, 60000);
        assert.equal(locked, true);
        const trigger = { getUniqueId: () => event.triggerUid, getHandlerFunction: () => name };
        triggers.push(trigger);
        return trigger;
      } }) }) })
    },
    DriveApp: {
      Access: { PRIVATE: 'private' },
      getFolderById: () => folder,
      getFileById: () => file(fixture, 'source')
    },
    Utilities: {
      DigestAlgorithm: { SHA_256: 'SHA-256' },
      computeDigest: () => Array.from(Buffer.from(
        mode.badChecksum ? '00'.repeat(32) : 'a0c565d95621f35b5890384346781965a38cde6473f512892586182b89abe63c', 'hex'))
    }
  });
  vm.runInContext(source, context);
  return { context, properties, triggers, archives, mode };
}

test('requires the explicitly enabled exact TEST script and matching allowlist', () => {
  const h = harness();
  h.mode.scriptId = 'different-script';
  h.properties.set('BACKEND_DIAGNOSTICS_ALLOWED_SCRIPT_ID', h.mode.scriptId);
  assert.throws(h.context.scheduleDriveBackupProbe, /disabled/);
  h.mode.scriptId = testScriptId;
  assert.throws(h.context.scheduleDriveBackupProbe, /disabled/);
  h.properties.set('BACKEND_DIAGNOSTICS_ALLOWED_SCRIPT_ID', testScriptId);
  h.properties.delete('FC_BACKUP_PROBE_ENABLED');
  assert.throws(h.context.scheduleDriveBackupProbe, /disabled/);
  assert.equal(h.triggers.length, 0);
});

test('creates one trigger and rejects another installation or a mismatched event', () => {
  const h = harness();
  assert.equal(h.context.scheduleDriveBackupProbe().status, 'scheduled');
  assert.throws(h.context.scheduleDriveBackupProbe, /already installed/);
  assert.throws(() => h.context.runScheduledDriveBackupProbe({ triggerUid: 'unrelated' }), /does not match/);
  assert.equal(h.archives.length, 0);
});

test('removes only the trigger it created when saving initial state fails', () => {
  const h = harness();
  const other = { getHandlerFunction: () => 'unrelated' };
  h.triggers.push(other);
  h.mode.failInstall = true;
  assert.throws(h.context.scheduleDriveBackupProbe, /trigger state write failed/);
  assert.deepEqual(h.triggers, [other]);
  assert.equal(h.properties.has(stateKey), false);
});

test('a busy execution changes no files and a retry reuses the verified archive', () => {
  const h = harness();
  h.context.scheduleDriveBackupProbe();
  h.mode.busy = true;
  assert.throws(() => h.context.runScheduledDriveBackupProbe(event), /already running/);
  assert.equal(h.archives.length, 0);
  h.mode.busy = false;
  assert.equal(h.context.runScheduledDriveBackupProbe(event).reused, false);
  assert.equal(h.context.runScheduledDriveBackupProbe(event).reused, true);
  assert.equal(h.archives.length, 1);
});

test('a failed receipt write adopts the existing private verified copy', () => {
  const h = harness();
  h.context.scheduleDriveBackupProbe();
  h.mode.failReceipt = true;
  assert.throws(() => h.context.runScheduledDriveBackupProbe(event), /receipt write failed/);
  assert.equal(JSON.parse(h.properties.get(stateKey)).fileId, undefined);
  h.mode.failReceipt = false;
  assert.equal(h.context.runScheduledDriveBackupProbe(event).reused, true);
  assert.equal(h.archives.length, 1);
  assert.equal(JSON.parse(h.properties.get(stateKey)).fileId, 'archive-0');
});

test('rejects a shared destination and a modified fixture before creating files', () => {
  const h = harness();
  h.context.scheduleDriveBackupProbe();
  h.mode.shared = true;
  assert.throws(() => h.context.runScheduledDriveBackupProbe(event), /shared/);
  h.mode.shared = false;
  h.mode.badChecksum = true;
  assert.throws(() => h.context.runScheduledDriveBackupProbe(event), /checksum/);
  assert.equal(h.archives.length, 0);
});
