'use strict';
// Infra-side sender for PaleAir notices. It runs outside PaleAir: it reads
// notification records from Infra's own env.snapshot, builds each wire message
// with the package's pure builder and publishes it through the publisher
// connection Messaging grants PaleAir's account. It never writes into PaleAir.
//
// A cursor file in the run directory keeps, per App epoch, the last notice with
// a committed receipt. Later notices go out in order; the first one that does
// not commit stops the pass and the cursor stays, so the next pass retries it
// after Infra has looked at Mail. Before each delivery the receiver's clock is
// brought to the notice's time, as the runtime time contract requires.
const fs = require('node:fs');
const notices = require('../src/notify-builder.cjs');

function readCursor(file, epoch) {
  if (!fs.existsSync(file)) return null;
  const c = JSON.parse(fs.readFileSync(file, 'utf8'));
  return c.epoch === epoch ? c.last : null;
}

// snapshot: an env.snapshot result from PaleAir's Infra connection.
// publish(args): the router's router.publish call.
// syncClock(at): moves the receiving App's clock to `at` when it is behind.
async function deliver({ snapshot, publish, cursorFile, syncClock = async () => {} }) {
  const epoch = snapshot.version.epoch;
  const after = readCursor(cursorFile, epoch);
  const pending = notices.messages(snapshot.snapshot.data, { epoch, after });
  const delivered = [];
  for (const { notification_id, message } of pending) {
    await syncClock(message.time);
    const receipt = await publish({ request_id: message.id, message });
    if (receipt.status !== 'committed') return { delivered, stopped: { notification_id, event_id: message.id, receipt } };
    fs.writeFileSync(cursorFile, JSON.stringify({ epoch, last: notification_id }) + '\n');
    delivered.push({ notification_id, event_id: message.id, type: message.type, receipt });
  }
  return { delivered, stopped: null };
}

module.exports = { deliver, readCursor };
