// One-shot trigger probe for the existing encrypted synthetic fixture.
const FC_BACKUP_PROBE_TEST_SCRIPT = '1lTzvWps76sbMFYdkcaDSz7QuRRF4zXzOwQyBzjasC-jrssOaJAKMTZTF';
const FC_BACKUP_PROBE_FOLDER = '1rqNhloUDWyfWKXxO1xq9-TmelrJZZy6X';
const FC_BACKUP_PROBE_SOURCE = '1GEXpNF_0DlbkAbwrEwq4u0E-xlqrFIRD';
const FC_BACKUP_PROBE_SHA256 = 'a0c565d95621f35b5890384346781965a38cde6473f512892586182b89abe63c';
const FC_BACKUP_PROBE_HANDLER = 'runScheduledDriveBackupProbe';
const FC_BACKUP_PROBE_PROPERTY = 'FC_BACKUP_PROBE_STATE';

function requireScheduledDriveBackupProbe_() {
  const properties = PropertiesService.getScriptProperties();
  if (properties.getProperty('FC_BACKUP_PROBE_ENABLED') !== 'SYNTHETIC_TEST_ONLY' ||
      ScriptApp.getScriptId() !== FC_BACKUP_PROBE_TEST_SCRIPT ||
      properties.getProperty('BACKEND_DIAGNOSTICS_ALLOWED_SCRIPT_ID') !== FC_BACKUP_PROBE_TEST_SCRIPT) {
    throw new Error('The scheduled TEST probe is disabled.');
  }
  return properties;
}

function withScheduledDriveBackupProbeLock_(work) {
  const properties = requireScheduledDriveBackupProbe_();
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(1000)) throw new Error('The TEST probe is already running.');
  try {
    return work(properties);
  } finally {
    lock.releaseLock();
  }
}

function scheduleDriveBackupProbe() {
  return withScheduledDriveBackupProbeLock_(function(properties) {
    if (ScriptApp.getProjectTriggers().some(function(trigger) {
      return trigger.getHandlerFunction() === FC_BACKUP_PROBE_HANDLER;
    })) throw new Error('A TEST trigger is already installed.');
    const trigger = ScriptApp.newTrigger(FC_BACKUP_PROBE_HANDLER).timeBased().after(60000).create();
    try {
      properties.setProperty(FC_BACKUP_PROBE_PROPERTY, JSON.stringify({ triggerId: trigger.getUniqueId() }));
    } catch (error) {
      ScriptApp.deleteTrigger(trigger);
      throw error;
    }
    return { status: 'scheduled' };
  });
}

function verifyScheduledDriveBackupProbeBlob_(blob) {
  const sha256 = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, blob.getBytes())
    .map(function(byte) { return ('0' + (byte & 255).toString(16)).slice(-2); })
    .join('');
  if (sha256 !== FC_BACKUP_PROBE_SHA256) throw new Error('Unexpected TEST archive checksum.');
}

function requireScheduledDriveBackupProbePrivate_(item) {
  if (item.getSharingAccess() !== DriveApp.Access.PRIVATE ||
      item.getEditors().length || item.getViewers().length) {
    throw new Error('The TEST folder or file is shared.');
  }
}

function runScheduledDriveBackupProbe(event) {
  return withScheduledDriveBackupProbeLock_(function(properties) {
    const state = JSON.parse(properties.getProperty(FC_BACKUP_PROBE_PROPERTY) || 'null');
    if (!state || !event || !event.triggerUid || String(event.triggerUid) !== state.triggerId) {
      throw new Error('The TEST trigger event does not match the installed job.');
    }
    const folder = DriveApp.getFolderById(FC_BACKUP_PROBE_FOLDER);
    if (!folder.getName().includes('Family Cash TEST')) throw new Error('Unexpected TEST folder name.');
    requireScheduledDriveBackupProbePrivate_(folder);
    const name = 'FamilyCash-TEST-scheduled-' + state.triggerId + '.gpg';
    const files = folder.getFilesByName(name);
    let file;
    let reused = false;
    if (files.hasNext()) {
      file = files.next();
      if (files.hasNext()) throw new Error('Ambiguous TEST archive name.');
      reused = true;
    } else {
      if (state.fileId) throw new Error('The verified TEST archive is missing.');
      const source = DriveApp.getFileById(FC_BACKUP_PROBE_SOURCE);
      requireScheduledDriveBackupProbePrivate_(source);
      const blob = source.getBlob();
      verifyScheduledDriveBackupProbeBlob_(blob);
      file = folder.createFile(blob.setName(name));
    }
    if (state.fileId && file.getId() !== state.fileId) throw new Error('The TEST archive ID changed.');
    requireScheduledDriveBackupProbePrivate_(file);
    verifyScheduledDriveBackupProbeBlob_(file.getBlob());
    properties.setProperty(FC_BACKUP_PROBE_PROPERTY, JSON.stringify({
      triggerId: state.triggerId,
      fileId: file.getId(),
      verifiedAt: new Date().toISOString()
    }));
    const result = { status: 'verified', reused: reused };
    console.log(JSON.stringify(result));
    return result;
  });
}
