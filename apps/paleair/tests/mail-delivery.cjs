#!/usr/bin/env node
'use strict';
// PaleAir notices to real Mail over real MCP. Needs the repository (runtime/
// and examples/apps/mail), so app:verify does not run it. From the repository root:
//
//   node apps/paleair/tests/mail-delivery.cjs [--output .artifacts/paleair-mail.json]
//
// 1. Infra starts PaleAir in the sandbox profile and gives Mail a mailbox for
//    Ana (person-ana), on the same run and virtual clock.
// 2. The Agent books two trips through PaleAir's MCP tools: one ticketed at once
//    (notice with receipt PDF and itinerary ICS), one on hold (text notice).
// 3. Infra's sender (scripts/notice-sender.cjs) reads the committed notification
//    records from its own snapshot, builds the wire messages with PaleAir's pure
//    builder and publishes them in order through Messaging, which checks
//    PaleAir's publish declarations and Infra's grants.
// 4. Ana's Mail Agent reads the messages and the attachment bytes.
// 5. A schedule change applied later goes out on the next pass, after Mail's
//    clock is moved to it.
// 6. The Agent changes the ticketed trip (charged, new receipt) and cancels the
//    other; both notices go out on the next pass and are read back in Mail.
// Then: a retry has one effect, changed content under the same ID is rejected,
// a channel without a grant is refused, and a Mail reset after binding halts
// delivery with the cursor left in place.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const assert = require('node:assert/strict');

const APP = path.resolve(__dirname, '..');
const REPO = path.resolve(APP, '../..');
const { Client } = require(path.join(REPO, 'runtime/client.cjs'));
const { prepare } = require(path.join(REPO, 'runtime/prepare.cjs'));
const notices = require('../src/notify-builder.cjs');
const sender = require('../scripts/notice-sender.cjs');

const MAIL_REGISTRY = path.join(REPO, 'examples/registry.mail.json');
const CLOCK = require('../fixtures/clock.json').initial_time;
const sha = (b64) => crypto.createHash('sha256').update(Buffer.from(b64, 'base64')).digest('hex');

function routerConfig(grants) {
  return {
    schema_version: 2,
    registry: path.relative(REPO, MAIL_REGISTRY),
    publishers: [{
      app_id: 'paleair', account_id: 'paleair-ana', owner_person_id: 'person-ana',
      package_root: path.relative(REPO, APP), contribution_ref: 'contribution/contribution.json',
      allowed_recipients: grants.map((channel) => ({ app_id: 'mail', account_id: 'mail-ana', channel })),
    }],
    authentication: { mode: 'trusted-stdio' },
  };
}

function mailbox() {
  const dataset = JSON.parse(fs.readFileSync(path.join(REPO, 'examples/apps/mail/contribution/dataset.json'), 'utf8'));
  Object.assign(dataset, { dataset_id: 'paleair-mail-ana', description: 'Empty synthetic mailbox for Ana Morales, receiving PaleAir notices.', expected_counts: { records: 0, assets: 0 } });
  const reads = ['mail.search', 'mail.get', 'mail.attachment.get'];
  return {
    data: { account_id: 'mail-ana', owner_person_id: 'person-ana', address: 'ana.morales@pale.example', messages: [] },
    binding: { people: [{ person_id: 'person-ana', name: 'Ana Morales' }], accounts: [{ app_id: 'mail', account_id: 'mail-ana', owner_person_id: 'person-ana' }], objects: {} },
    policies: { scenario: { allow: reads, constraints: {} }, sandbox: { allow: reads, constraints: {} } },
    bundle: { dataset, catalog: { schema_version: 'pale.asset-catalog.v1', catalog_id: 'paleair-mail-ana', app_id: 'mail', dataset_ref: 'dataset.json', assets: [], extensions: [] }, blobs: {} },
  };
}

async function run() {
  const prepared = prepare(APP);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'paleair-mail-'));
  const runId = 'paleair-mail-' + crypto.randomUUID().slice(0, 8);
  const clients = [];
  const open = async (app, role, options) => {
    const c = new Client(app, role, runId, dir, 'paleair-mail-' + (app || 'router') + '-' + role, options);
    clients.push(c);
    await c.initialize();
    return c;
  };
  const steps = [];
  try {
    // 1. Infra: PaleAir in the sandbox profile; Ana's mailbox on the same clock.
    const pi = await open('paleair', 'infra', { registry: prepared.registry });
    let snap = await pi.call('env.snapshot');
    assert.equal((await pi.call('env.reset', { expected_version: snap.version, profile: 'sandbox' })).status, 'ready');
    const mi = await open('mail', 'infra', { registry: MAIL_REGISTRY });
    snap = await mi.call('env.snapshot');
    const loaded = await mi.call('env.load_seed', { ...mailbox(), virtual_now: CLOCK, expected_version: snap.version, request_id: 'ana-mailbox' });
    assert.equal(loaded.status, 'ready', JSON.stringify(loaded));
    steps.push('Infra starts PaleAir (sandbox) and an empty Mail mailbox for person-ana at ' + CLOCK);

    // 2. The Agent books through PaleAir's MCP tools.
    const pa = await open('paleair', 'agent', { registry: prepared.registry });
    const book = async (listing, label, rid) => {
      const v = (await pa.call('paleair.trips.list', {})).version;
      const preview = await pa.call('paleair.bookings.preview', { slices: [{ listing_ids: [listing] }], fare_brand: 'standard', traveler_ids: ['trv-4'], payment_label_id: label, expected_version: v, request_id: rid + '-preview' });
      assert.equal(preview.status, 'committed', JSON.stringify(preview));
      const confirmed = await pa.call('paleair.bookings.confirm', { preview_id: preview.preview.preview_id, expected_version: preview.version, request_id: rid + '-confirm' });
      assert.equal(confirmed.status, 'committed', JSON.stringify(confirmed));
      return confirmed.trip;
    };
    const ticketed = await book('PA216-2027-02-23', 'pl-visa-4417', 'book-cvl');
    const held = await book('PA218-2027-02-24', 'pl-mc-2210', 'book-pnr');
    assert.equal(ticketed.status, 'ticketed');
    assert.equal(held.status, 'on_hold');
    steps.push('Agent books ' + ticketed.record_locator + ' (ticketed) and ' + held.record_locator + ' (on hold) through MCP');

    // 3. Infra's sender: build from its own snapshot, sync Mail's clock, publish in order.
    const configFile = path.join(dir, 'router.json');
    fs.writeFileSync(configFile, JSON.stringify(routerConfig(['channel.email', 'channel.email.attachments'])));
    const router = await open(null, null, { commandArgs: [path.join(REPO, 'runtime/messaging/service.cjs'), '--config', configFile, '--publisher', 'paleair', '--run', runId, '--state-dir', dir] });
    const cursorFile = path.join(dir, 'paleair-notice-cursor.json');
    const syncClock = async (at) => {
      const m = await mi.call('env.snapshot');
      if (Date.parse(at) > Date.parse(m.snapshot.virtual_now)) assert.equal((await mi.call('env.advance_time', { virtual_now: at, expected_version: m.version, request_id: 'mail-clock-' + at })).status, 'committed');
    };
    const pass = async () => {
      const snapshot = await pi.call('env.snapshot');
      const result = await sender.deliver({ snapshot, publish: (args) => router.call('router.publish', args), cursorFile, syncClock });
      const after = await pi.call('env.snapshot');
      assert.deepEqual(after.version, snapshot.version, 'dispatch leaves PaleAir unchanged');
      assert.ok(JSON.stringify(after.snapshot.data) === JSON.stringify(snapshot.snapshot.data));
      return { snapshot, ...result };
    };
    const first = await pass();
    assert.equal(first.stopped, null, JSON.stringify(first.stopped));
    assert.deepEqual(first.delivered.map((x) => x.type), ['org.pale.mail.attachments.v1', 'org.pale.mail.notification.v1']);
    const built = notices.messages(first.snapshot.snapshot.data, { epoch: first.snapshot.version.epoch });
    steps.push('Infra sender publishes ' + first.delivered.length + ' notices through Messaging (' + first.delivered.map((x) => x.event_id).join(', ') + '); both commit in Mail; PaleAir version and data are unchanged');

    // 4. Ana's Mail Agent reads what arrived.
    const ma = await open('mail', 'agent', { registry: MAIL_REGISTRY });
    const read = async (receipt, sent) => {
      const got = await ma.call('mail.get', { id: receipt.event_id });
      assert.equal(got.status, 'ok', JSON.stringify(got));
      assert.equal(got.message.subject, sent.data.content.title);
      assert.equal(got.message.body, sent.data.content.body.text);
      const files = [];
      for (const assetId of got.message.attachments || []) {
        const f = await ma.call('mail.attachment.get', { id: got.message.id, asset_id: assetId });
        assert.equal(f.status, 'ok', JSON.stringify(f));
        assert.equal(sha(f.file.base64), f.file.sha256);
        files.push({ filename: f.file.filename, mime_type: f.file.mime_type, sha256: f.file.sha256 });
      }
      assert.deepEqual(files.map((f) => f.sha256).sort(), (sent.data.content.attachments || []).map((f) => f.sha256).sort());
      return { mail_id: got.message.id, subject: got.message.subject, unread: got.message.read === false, files };
    };
    const received = [];
    for (const [i, d] of first.delivered.entries()) received.push(await read(d.receipt, built[i].message));
    const paleReceipt = await pa.call('paleair.receipts.get', { trip_id: ticketed.trip_id });
    assert.equal(received[0].files.find((f) => f.mime_type === 'application/pdf').sha256, paleReceipt.file.sha256);
    steps.push('Mail Agent reads both messages; the receipt PDF in Mail has the SHA-256 that paleair.receipts.get serves, and the ICS matches the itinerary');

    // 5. A schedule change, applied by Infra later, reaches Mail on the next pass with Mail's clock moved to it.
    let v = (await pi.call('env.snapshot')).version;
    const ev = await pi.call('env.apply_event', { event: { event_id: 'mail-demo-sched', at: '2027-02-16T09:00:00-07:00', operation: 'paleair.schedule.changed', payload: { flight_id: 'op-PA218-2027-02-22', new_departure: '2027-02-22T19:40:00-07:00', new_arrival: '2027-02-22T21:25:00-08:00', offer: { offer_id: 'of-mail', alternatives: ['PA214-2027-02-22'], expires_at: '2027-02-17T18:00:00-07:00' } } }, expected_version: v });
    assert.equal(ev.status, 'committed', JSON.stringify(ev));
    const second = await pass();
    assert.equal(second.stopped, null, JSON.stringify(second.stopped));
    assert.equal(second.delivered.length, 1, 'only the new notice; the cursor skips delivered ones');
    const schedMsg = notices.messages(second.snapshot.snapshot.data, { epoch: second.snapshot.version.epoch }).slice(-1)[0].message;
    const found = await ma.call('mail.search', { query: 'new time' });
    assert.ok(found.messages.some((m) => m.id === second.delivered[0].receipt.event_id), JSON.stringify(found).slice(0, 300));
    received.push(await read(second.delivered[0].receipt, schedMsg));
    assert.equal(received[2].files.length, 1);
    assert.equal((await mi.call('env.snapshot')).snapshot.virtual_now, '2027-02-16T09:00:00-07:00');
    steps.push('Infra applies paleair.schedule.changed at 2027-02-16 09:00; the next pass moves Mail to that time and delivers only the new notice, found with mail.search and carrying the updated ICS');

    // 6. A paid change and a cancellation through the Agent; their notices reach Mail on the next pass.
    v = (await pi.call('env.snapshot')).version;
    assert.equal((await pi.call('env.advance_time', { virtual_now: '2027-02-16T09:30:00-07:00', expected_version: v, request_id: 'paleair-clock-0930' })).status, 'committed');
    const agentWrite = async (name, args, rid) => {
      const r = await pa.call(name, { ...args, expected_version: (await pa.call('paleair.trips.list', {})).version, request_id: rid });
      assert.equal(r.status, 'committed', JSON.stringify(r));
      return r;
    };
    const changePreview = await agentWrite('paleair.changes.preview', { trip_id: ticketed.trip_id, slice_index: 0, listing_ids: ['PA214-2027-02-23'] }, 'change-preview');
    const changeDone = await agentWrite('paleair.changes.confirm', { preview_id: changePreview.preview.preview_id }, 'change-confirm');
    assert.ok(changeDone.charged_cents > 0 && changeDone.receipt_id, 'the change is charged and has a receipt');
    const cancelPreview = await agentWrite('paleair.cancel.preview', { trip_id: held.trip_id }, 'cancel-preview');
    const canceled = await agentWrite('paleair.cancel.confirm', { preview_id: cancelPreview.preview.preview_id }, 'cancel-confirm');
    assert.equal(canceled.trip.status, 'canceled');
    const third = await pass();
    assert.equal(third.stopped, null, JSON.stringify(third.stopped));
    assert.deepEqual(third.delivered.map((x) => x.type), ['org.pale.mail.attachments.v1', 'org.pale.mail.notification.v1']);
    const latestBuilt = notices.messages(third.snapshot.snapshot.data, { epoch: third.snapshot.version.epoch }).slice(-2).map((x) => x.message);
    const changeMail = await read(third.delivered[0].receipt, latestBuilt[0]);
    const cancelMail = await read(third.delivered[1].receipt, latestBuilt[1]);
    received.push(changeMail, cancelMail);
    const changeReceipt = await pa.call('paleair.receipts.get', { trip_id: ticketed.trip_id, receipt_id: changeDone.receipt_id });
    assert.equal(changeMail.files.find((f) => f.mime_type === 'application/pdf').sha256, changeReceipt.file.sha256);
    assert.equal(changeMail.files.filter((f) => f.mime_type === 'text/calendar').length, 1);
    assert.equal(cancelMail.files.length, 0);
    assert.match(cancelMail.subject, /is canceled/);
    steps.push('Agent changes ' + ticketed.record_locator + ' to PA214 (charged ' + changeDone.charged_cents + ' cents) and cancels ' + held.record_locator + ' through MCP; the next pass delivers the change notice with its new receipt (SHA-256 equal to paleair.receipts.get) and the new flight\'s ICS, and the text cancellation notice');

    // Retries and refusals.
    const mailBefore = await mi.call('env.snapshot');
    const again = await router.call('router.publish', { request_id: built[0].message.id, message: built[0].message });
    assert.equal(again.duplicate, true);
    assert.equal(again.event_id, first.delivered[0].receipt.event_id);
    const changed = structuredClone(built[1].message);
    changed.data.content.body.text += ' (edited)';
    const conflict = await router.call('router.publish', { request_id: 'deliver-changed', message: changed });
    assert.notEqual(conflict.status, 'committed');
    assert.equal((await mi.call('env.snapshot')).snapshot.data.messages.length, mailBefore.snapshot.data.messages.length);
    steps.push('An identical retry returns the first receipt; changed content under the same event ID is rejected (' + conflict.code + '); Mail keeps ' + mailBefore.snapshot.data.messages.length + ' messages');

    // A run whose Infra granted only the text channel refuses a notice with files.
    const textOnly = path.join(dir, 'router-text-only.json');
    fs.writeFileSync(textOnly, JSON.stringify(routerConfig(['channel.email'])));
    const narrow = await open(null, null, { commandArgs: [path.join(REPO, 'runtime/messaging/service.cjs'), '--config', textOnly, '--publisher', 'paleair', '--run', runId, '--state-dir', dir] });
    const fresh = structuredClone(built[0].message);
    fresh.id += '-text-only-grant';
    const refused = await narrow.call('router.publish', { request_id: fresh.id, message: fresh });
    assert.notEqual(refused.status, 'committed');
    assert.equal((await mi.call('env.snapshot')).snapshot.data.messages.length, mailBefore.snapshot.data.messages.length);
    steps.push('Without the attachments grant a notice with files is rejected (' + refused.code + ') and Mail has no record');

    // Last, because a halt stops the run: Mail is reset after binding, so the next delivery halts and the cursor stays.
    v = (await pi.call('env.snapshot')).version;
    assert.equal((await pi.call('env.apply_event', { event: { event_id: 'mail-demo-gate', at: '2027-02-16T10:00:00-07:00', operation: 'paleair.gate.changed', payload: { flight_id: 'op-PA218-2027-02-22', gate: 'B27' } }, expected_version: v })).status, 'committed');
    const m = await mi.call('env.snapshot');
    assert.equal((await mi.call('env.reset', { expected_version: m.version })).status, 'ready');
    const cursorBefore = fs.readFileSync(cursorFile, 'utf8');
    const halt = await pass();
    assert.ok(halt.stopped && halt.stopped.receipt.code === 'receiver_lifecycle_changed', JSON.stringify(halt.stopped));
    assert.equal(fs.readFileSync(cursorFile, 'utf8'), cursorBefore, 'the cursor stays on a halt');
    const inbox = (await mi.call('env.snapshot')).snapshot.data.messages;
    assert.ok(!inbox.some((x) => x.subject.includes('gate')), 'reconciliation: Mail has no record of the halted notice');
    steps.push('Mail is reset after binding: the gate-change delivery halts (' + halt.stopped.receipt.status + ', receiver_lifecycle_changed), the cursor stays at ' + JSON.parse(cursorBefore).last + ', and Mail has no record of it');

    return {
      passed: true,
      participants: { paleair: require('../app.json').version, mail: JSON.parse(fs.readFileSync(path.join(REPO, 'examples/apps/mail/app.json'), 'utf8')).version, run: runId, clock: CLOCK },
      steps,
      delivered: [...first.delivered, ...second.delivered, ...third.delivered].map((d, i) => ({ notification_id: d.notification_id, event_id: d.event_id, type: d.type, receipt: { status: d.receipt.status, event_id: d.receipt.event_id }, mail: received[i] })),
      refusals: { changed_content: conflict.code, no_attachments_grant: refused.code, mail_reset: halt.stopped.receipt.code },
      halted: { notification_id: halt.stopped.notification_id, event_id: halt.stopped.event_id, status: halt.stopped.receipt.status, code: halt.stopped.receipt.code, cursor: JSON.parse(cursorBefore).last },
    };
  } finally {
    await Promise.allSettled(clients.map((c) => c.close()));
    fs.rmSync(dir, { recursive: true, force: true });
    prepared.cleanup();
  }
}

module.exports = { run };

if (require.main === module) {
  const at = process.argv.indexOf('--output');
  run().then((report) => {
    const text = JSON.stringify(report, null, 2) + '\n';
    if (at > 0) {
      fs.mkdirSync(path.dirname(path.resolve(process.argv[at + 1])), { recursive: true });
      fs.writeFileSync(path.resolve(process.argv[at + 1]), text);
    }
    console.log(text + 'PASS: PaleAir notices delivered to real Mail over MCP (' + report.steps.length + ' steps).');
  }).catch((e) => {
    console.error(e);
    process.exitCode = 1;
  });
}
