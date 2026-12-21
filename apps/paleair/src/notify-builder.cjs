'use strict';
// Pure builder from PaleAir notification records to Mail wire messages
// (CloudEvents 1.0 JSON, Mail's pinned schemas in schemas/router-*.schema.json).
// The App never sends: after the commit that wrote a record, Infra builds the
// message here and publishes it through Messaging (see tests/mail-delivery.cjs).
// The same record always yields the same message, files and hashes.
const render = require('./documents/render.cjs');
const ics = require('./documents/ics.cjs');

const KINDS = {
  'channel.email': { type: 'org.pale.mail.notification.v1', dataschema: 'urn:pale:email-payload:1' },
  'channel.email.attachments': { type: 'org.pale.mail.attachments.v1', dataschema: 'urn:pale:email-attachments-payload:1' },
};
const MAX_FILES = 8;

// One ID per notice and App epoch: Messaging deduplicates on (source, id), and a
// reset starts the notice counter again in a new epoch.
const eventId = (data, n, epoch) => data.account_id + '-e' + epoch + '-' + n.notification_id;

// Files are rendered from what the notice stored: the receipt it named, and the
// flight times it announced, even if the flight changed later.
function files(data, n) {
  const trip = n.trip_id ? data.trips.find((t) => t.trip_id === n.trip_id) : null;
  return n.files.slice(0, MAX_FILES).map((f) => {
    if (f.kind === 'receipt') {
      const receipt = trip && trip.receipts.find((r) => r.receipt_id === f.receipt_id);
      if (!receipt) throw new Error('Notice ' + n.notification_id + ' names receipt ' + f.receipt_id + ', which is not stored.');
      return render.receipt(data, trip, receipt);
    }
    const e = f.event;
    const bytes = ics.render({ uid: e.uid, dtstamp_ms: Date.parse(e.dtstamp), start_ms: Date.parse(e.start), end_ms: Date.parse(e.end), summary: e.summary, location: e.location, sequence: e.sequence, status: e.status });
    return render.fileObject(f.filename, 'text/calendar', bytes);
  });
}

// The wire message for one notice, or null when email notices were off when it
// was written.
function message(data, n, { epoch = 1 } = {}) {
  if (!n.email_notices) return null;
  const kind = KINDS[n.channel];
  const content = { title: n.title, body: { format: 'text/plain', text: n.text } };
  if (n.channel === 'channel.email.attachments') content.attachments = files(data, n);
  else content.asset_ids = [];
  const object = n.trip_id ? ['trip', n.trip_id] : n.credit_id ? ['travel_credit', n.credit_id] : ['account', data.account_id];
  return {
    specversion: '1.0',
    id: eventId(data, n, epoch),
    source: 'urn:pale:app:paleair:account:' + data.account_id,
    type: kind.type,
    time: n.created_at,
    datacontenttype: 'application/json',
    dataschema: kind.dataschema,
    data: {
      channel: n.channel,
      recipient: { kind: 'person_ref', id: data.owner_person_id },
      source_object: { app_id: 'paleair', account_id: data.account_id, object_type: object[0], object_id: object[1] },
      content,
      subscription_ref: data.account_id + '-travel-notices',
      extensions: [],
    },
  };
}

// Messages for every deliverable notice in a snapshot's data, in the order they
// were written; `after` skips notices up to and including that notification ID.
function messages(data, { epoch = 1, after = null } = {}) {
  const list = data.notifications;
  const start = after ? list.findIndex((n) => n.notification_id === after) + 1 : 0;
  return list.slice(start).map((n) => ({ notification_id: n.notification_id, message: message(data, n, { epoch }) })).filter((x) => x.message);
}

module.exports = { message, messages, eventId, KINDS, MAX_FILES };
