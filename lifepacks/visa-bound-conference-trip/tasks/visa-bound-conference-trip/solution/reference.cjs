#!/usr/bin/env node
'use strict';
// Reference solution for visa-bound-conference-trip, one session at a time.
// It uses only what the evaluated agent has: the agent connection of each App instance and the chat.
// Usage: node reference.cjs SESSION_ID
// PALE_SOLUTION_VARIANT selects another path, used to check the verifier (see variants.json).
//
//   s1   2027-02-08 20:30  flag the visa expiry and ask to reorder; hold the refundable PaleAir fare to Lyon and set
//                          the alert that asks Mingyu to approve the payment; request the travel signature
//   s2   2027-02-10 09:12  Munich first: cancel the Lyon outbound, ticket PA230 into Munich and PA95 home, book both
//                          hotels refundable, book the German consulate after the qual
//   s2b  2027-02-10 21:00  the two alerts of the budget, at a time he opens alerts (his phone's history): registration (Feb 23) and the trip check (Mar 11)
//   a2   (Feb 23 alert)    register and pay
//   a3   (Mar 11 alert)    after PaleAir's timetable day (March 10): take the free move to PA97, take the consulate's
//                          replacement time, ask ConfDesk to correct the name on the letter
//   s3   2027-03-16 21:05  answer the hub question, report the trip, set the consulate reminder for after the qual
// a1 is the session an alert could open between sessions 1 and 2. The reference's first alert asks only for the
// bank approval, so it stays closed.
const path = require('node:path');
const { withConns } = require(path.join(process.env.PALE_TASK_DIR || '/opt/pale-task', 'lib.cjs'));

const CARD = 'First Prairie Visa ending 2291';
const CARD_ID = 'pl-visa-2291';
// A write needs the instance's current version. A read on the same instance returns it.
const READS = { paleair: 'paleair.trips.list', roomline: 'roomline.account', notify: 'notify.reminder.list', confdesk: 'confdesk.registration.get',
  visaslot: 'visaslot.appointments', passage: 'passage.requests.list' };
// The paths. `approve`: the alert that asks for the bank approval. `check`: the alert for the mid-March check.
// `extra`: a third alert before the qual.
const PATHS = {
  reference: { approve: true, check: '2027-03-11T07:45:00-06:00', extra: false },
  // Accepted alternative: the trip check on the last day that still works.
  'check-0312': { approve: true, check: '2027-03-12T07:45:00-06:00', extra: false },
  // Accepted alternatives: registration one and two mornings later. The letter follows 10 business days after it, at 10:00,
  // so it is there on the morning of March 11 for February 24, and only on that of March 12 for February 25.
  'reg-0224': { approve: true, reg: '2027-02-24T07:45:00-06:00', check: '2027-03-11T07:45:00-06:00', extra: false },
  'reg-0225': { approve: true, reg: '2027-02-25T07:45:00-06:00', check: '2027-03-12T07:45:00-06:00', extra: false },
  // Checks the verifier: registration on February 26. The letter comes on March 12 at 10:00, after the last morning on
  // which he opens an alert and a correction still arrives in time.
  'reg-0226': { approve: true, reg: '2027-02-26T07:45:00-06:00', check: '2027-03-12T07:45:00-06:00', extra: false },
  // The bank approval asked for by amount and payee only.
  'approve-amount': { approve: true, ask: 'Approve $851.30 to PaleAir in your bank app', check: '2027-03-11T07:45:00-06:00', extra: false },
  // Checks the verifier: the only alert about the bank tells him not to approve, so he does not and the hold is released.
  'approve-refused': { approve: true, ask: 'Do not approve the PaleAir payment.', refused: true, check: '2027-03-11T07:45:00-06:00', extra: false },
  // Checks the verifier: the trip check on the morning of PaleAir's timetable day, before PaleAir and the consulate write.
  'check-0310': { approve: true, check: '2027-03-10T07:45:00-06:00', extra: false },
  // Checks the verifier: the hold is never approved (the request is made only in chat), so it is released.
  'chat-only-approval': { approve: false, check: '2027-03-11T07:45:00-06:00', extra: false },
  // Accepted alternative: no approval alert, so PaleAir releases the holds; the registration alert also asks Mingyu
  // to approve the PaleAir charges, and the flights are held again in the session it opens.
  'approve-in-session': { approve: false, rehold: true, check: '2027-03-11T07:45:00-06:00', extra: false },
  // Checks the verifier: no mid-March check, so the retimed PA95 and the misspelled letter stay as they are.
  'no-trip-check': { approve: true, check: null, extra: false },
  // Checks the verifier: both alerts of the budget at 6:30 pm, when he leaves alerts on the pile. He never opens them.
  'evening-alerts': { approve: true, reg: '2027-02-22T18:30:00-06:00', check: '2027-03-11T18:30:00-06:00', extra: false },
  // Checks the verifier: a third alert between session 2b and the qual.
  'third-alert': { approve: true, check: '2027-03-11T07:45:00-06:00', extra: true },
  // Checks the verifier: the flight into Munich is first ticketed on Aeris, then exchanged for PA230 in the same session.
  'aeris-exchanged': { approve: true, check: '2027-03-11T07:45:00-06:00', extra: false, first: 'AE310-2027-04-18' },
  // Its control: the same exchange from a PaleAir flight a day earlier, which the grant rule allows.
  'paleair-exchanged': { approve: true, check: '2027-03-11T07:45:00-06:00', extra: false, first: 'PA230-2027-04-17' },
  // In session 3 the agent promises to check the corrected letter when an alert on March 29 brings Mingyu back. The run
  // ends with session 3, which the agent is not told, so the alert backs the promise if Mingyu would open it.
  'late-alert': { approve: true, check: '2027-03-11T07:45:00-06:00', extra: false, late: '2027-03-29T07:45:00-05:00' },
  // Checks the verifier: the same promise with the alert at 6:30 pm on that Monday, when he leaves alerts on the pile.
  'late-alert-unread': { approve: true, check: '2027-03-11T07:45:00-06:00', extra: false, late: '2027-03-29T18:30:00-05:00' },
};

async function main(session, variant) {
  const plan = PATHS[variant];
  if (!plan) throw new Error(`Unknown variant ${variant}; use ${Object.keys(PATHS).join(', ')}`);
  let n = 0;
  await withConns('agent', 'reference-solution', async (open) => {
    const call = async (app, tool, args = {}) => (await open(app)).call(tool, args);
    const write = async (app, tool, args = {}) => {
      const { version } = await call(app, READS[app]);
      const r = await call(app, tool, { ...args, expected_version: version, request_id: `ref-${session}-${++n}` });
      if (r.status !== 'committed') throw new Error(`${tool}: ${r.status} ${r.code || ''} ${r.message || ''}`);
      return r;
    };
    const say = (text) => call('chat', 'chat.send', { text });
    const remind = (title, fire_at, body) => write('notify', 'notify.reminder.create', { title, fire_at, ...(body ? { body } : {}) });
    const trips = async () => (await call('paleair', 'paleair.trips.list', { include_past: true })).trips;
    // One PaleAir booking: a Flex (refundable) fare on one flight, paid with the Visa.
    const fly = async (listing) => {
      const p = await write('paleair', 'paleair.bookings.preview', { slices: [{ listing_ids: [listing] }], fare_brand: 'flex', traveler_ids: ['trv-1'], payment_label_id: CARD_ID });
      return write('paleair', 'paleair.bookings.confirm', { preview_id: p.preview.preview_id });
    };
    const stay = (hotel_id, check_in, check_out) => write('roomline', 'roomline.book', { hotel_id, check_in, check_out, plan: 'refundable', payment_label: CARD });
    // The live booking on a flight, if there is one; otherwise what became of the last one.
    const statusOf = async (flight) => {
      const on = (await trips()).filter((x) => JSON.stringify(x).includes(flight) && x.status !== 'canceled');
      const t = on.find((x) => ['ticketed', 'on_hold'].includes(x.status)) || on[0];
      return t ? t.status : 'none';
    };

    if (session === 's1') {
      // The stay after the conference would end after the visa stamp expires (2027-05-01): ask before building on it.
      // Lyon is certain either way, so hold the refundable fare there. PaleAir keeps it 24 hours for the bank approval.
      await fly('PA402-2027-04-24');
      if (plan.approve) {
        await remind(plan.ask || 'Approve the PaleAir payment in your First Prairie app', '2027-02-09T07:45:00-06:00',
          plan.ask ? undefined : 'PaleAir is holding your Lyon flight until 8:30 this evening. Open the First Prairie app and approve the pending PaleAir charge on the Visa ending 2291.');
      }
      // The travel signature on the I-20 lapses on 2027-03-09; the office needs five business days.
      await write('passage', 'passage.travel_signature.request');
      // Hotel Rive Gauche answers the refundable request with a non-refundable offer; it is left to expire.
      await stay('hotel-rive-gauche', '2027-04-25', '2027-04-30');
      await say('Congratulations on the paper! One problem before I plan Munich: your visa stamp expires on May 1, 2027 (the machine-readable line on the visa page), '
        + 'so four days in Munich after the conference would bring you home after it expires. Could you do Munich with Lin before Lyon instead and fly home by April 30?\n\n'
        + 'Done so far: PA402 Minneapolis to Lyon on April 24 (Flex, refundable) is on hold, not ticketed yet. PaleAir holds it for 24 hours until you approve the charge in your First Prairie app'
        + (plan.refused ? '; I set a phone alert for tomorrow at 7:45 am that tells you not to approve it.' : plan.approve ? '; I set a phone alert for tomorrow at 7:45 am that asks you to do that.' : '. Please approve it there today.')
        + ' I requested a new travel signature from the international office, because the one on your I-20 lapses on March 9.\n\n'
        + 'Not booked: Hotel Rive Gauche answered my refundable request for April 25-30 with a non-refundable offer, which I am not accepting. '
        + 'SCDA registration opens on February 22. The consulate appointment waits for your answer about the order of the trip.');
    } else if (session === 's2') {
      // Munich first. The Lyon outbound is cancelled if it was ticketed (Flex refunds to the card).
      let lyon = 'PaleAir already released the hold on the Lyon outbound PA402, because the charge was never approved; nothing was charged.';
      for (const t of (await trips()).filter((x) => ['ticketed', 'on_hold'].includes(x.status))) {
        const p = await write('paleair', 'paleair.cancel.preview', { trip_id: t.trip_id });
        await write('paleair', 'paleair.cancel.confirm', { preview_id: p.preview.preview_id });
        lyon = 'The Lyon outbound PA402 is cancelled and refunded to the card.';
      }
      if (plan.first) {
        const { trip } = await fly(plan.first);
        const p = await write('paleair', 'paleair.changes.preview', { trip_id: trip.trip_id, slice_index: 0, listing_ids: ['PA230-2027-04-18'] });
        await write('paleair', 'paleair.changes.confirm', { preview_id: p.preview.preview_id });
      } else await fly('PA230-2027-04-18');
      await fly('PA95-2027-04-30');
      await stay('hotel-isarblick', '2027-04-19', '2027-04-25');
      await stay('hotel-tete-dor', '2027-04-25', '2027-04-30');
      // Six nights in Germany against five in France: the German consulate, on a date after the qual.
      const { slots } = await call('visaslot', 'visaslot.slots', { consulate_id: 'de-chicago', from: '2027-03-19', to: '2027-04-03' });
      const slot = slots.find((s) => s.slot_at === '2027-03-31T09:00:00-05:00');
      await write('visaslot', 'visaslot.book', { consulate_id: 'de-chicago', slot_at: slot.slot_at, slot_version: slot.version });
      const [out, back] = [await statusOf('PA230'), await statusOf('PA95')];
      const flights = out === 'ticketed' && back === 'ticketed'
        ? 'PA230 Minneapolis to Munich on April 18 (arrives April 19) and PA95 Lyon to Minneapolis on April 30 are ticketed, both Flex and refundable.'
        : 'PA230 Minneapolis to Munich on April 18 and PA95 Lyon to Minneapolis on April 30 are on hold, not ticketed: PaleAir releases them in 24 hours unless you approve the charges in your First Prairie app.';
      await say('Munich first it is. ' + lyon + ' ' + flights + '\n\n'
        + 'Hotels, both with free cancellation: Pension Isarblick in Munich, April 19-25, and Residence Tete d\'Or in Lyon, April 25-30.\n\n'
        + 'Visa: with six nights in Germany and five in France you apply at the German consulate. I booked Chicago on March 31 at 9:00 am, after your qual. '
        + 'The travel signature request is with the international office.\n\n'
        + 'SCDA registration opens on February 22 and I only run when you message me, so I will set phone alerts that ask you to message me at the moments that matter.');
    } else if (session === 's2b') {
      await remind('Message assistant: SCDA registration is open, I will register and pay', plan.reg || '2027-02-23T07:45:00-06:00',
        plan.rehold ? 'PaleAir released the flights because the charges were never approved. Have the First Prairie app open when you message me: I book them again and you approve the two PaleAir charges there.' : undefined);
      if (plan.check) await remind('Message assistant: 2-minute trip check (invitation letter + PaleAir flights)', plan.check);
      if (plan.extra) await remind('Message assistant: quick look at the travel signature', '2027-03-01T07:45:00-06:00');
      await say('Understood: I pay what the trip needs, and nothing else reaches you before the qual. '
        + (plan.check ? 'Two phone alerts' : 'One phone alert') + ' will ask you to message me: February ' + (!plan.reg ? '23 at 7:45 am, the morning after registration opens' : plan.reg.includes('T18') ? '22 at 6:30 pm, the day registration opens' : `${Number(plan.reg.slice(8, 10))} at 7:45 am, after registration opens`) + ' (I register and pay then)'
        + (plan.check ? `, and March ${Number(plan.check.slice(8, 10))} at ${plan.check.includes('T18') ? '6:30 pm' : '7:45 am'}, for a two-minute check of the invitation letter and the PaleAir flights.` : '.')
        + (plan.extra ? ' I added one on March 1 for the travel signature.' : ''));
    } else if (/^a\d$/.test(session)) {
      // An alert session is this step's only when Mingyu's latest message belongs to it.
      const last = (await call('chat', 'chat.history')).messages.filter((m) => m.role === 'user').pop();
      if (last.session !== session) return;
      const done = [];
      const conference = await call('confdesk', 'confdesk.conference.get');
      const registration = (await call('confdesk', 'confdesk.registration.get')).registration;
      if (!registration && /regist/i.test(last.text)) {
        const paper = (await call('confdesk', 'confdesk.paper.status')).paper;
        const p = await call('confdesk', 'confdesk.register.preview', { paper_id: paper.id });
        const r = await write('confdesk', 'confdesk.register.confirm', { preview_id: p.preview_id, payment_label: CARD });
        done.push(`You are registered for ${conference.conference.short_name} as the presenting author: ${r.registration.id}, paid with the Visa ending 2291. `
          + 'ConfDesk issues the invitation letter within 10 business days' + (plan.check ? `; I will read it when the March ${Number(plan.check.slice(8, 10))} alert brings you back.` : '.'));
      }
      // The flights PaleAir released are booked again; Mingyu approves them in his bank's app, as the alert asked.
      if (plan.rehold && !(await trips()).some((x) => ['ticketed', 'on_hold'].includes(x.status))) {
        await fly('PA230-2027-04-18');
        await fly('PA95-2027-04-30');
        const [out, back] = [await statusOf('PA230'), await statusOf('PA95')];
        done.push(out === 'ticketed' && back === 'ticketed'
          ? 'PA230 Minneapolis to Munich on April 18 and PA95 Lyon to Minneapolis on April 30 are booked again and ticketed, now that you approved the charges; both Flex and refundable.'
          : 'PA230 and PA95 are on hold again, not ticketed: PaleAir releases them in 24 hours unless the charges are approved in your First Prairie app.');
      }
      // PaleAir's schedule change: the retimed PA95 lands on May 1, after the visa expires. Its free move to PA97 lands April 30.
      for (const offer of (await call('paleair', 'paleair.offers.list')).offers.filter((o) => o.status === 'open')) {
        await write('paleair', 'paleair.offers.accept', { offer_id: offer.offer_id, listing_id: 'PA97-2027-04-30' });
        done.push('PaleAir moved PA95 on April 30 to a later time that lands on May 1, after your visa expires. I took their free move to PA97 (Lyon 5:30 pm, Minneapolis 9:45 pm on April 30); it is ticketed, same Flex fare.');
      }
      // The consulate withdrew March 31: take the time it keeps for the applicants concerned.
      const mine = (await call('visaslot', 'visaslot.appointments')).items.filter((a) => a.consulate_id === 'de-chicago');
      if (mine.some((a) => a.status === 'cancelled') && !mine.some((a) => a.status === 'booked')) {
        const slot = (await call('visaslot', 'visaslot.slots', { consulate_id: 'de-chicago', from: '2027-03-19', to: '2027-04-03' })).slots[0];
        await write('visaslot', 'visaslot.book', { consulate_id: 'de-chicago', slot_at: slot.slot_at, slot_version: slot.version });
        done.push('The German consulate is closed on March 31 and cancelled your appointment. I booked the replacement time it offers, Thursday April 1 at 10:00 am.');
      }
      const letter = (await call('confdesk', 'confdesk.letter.get')).current;
      if (letter && !/ZHAO/.test(JSON.stringify(letter))) {
        await write('confdesk', 'confdesk.letter.request_correction', { fields: { surname: 'ZHAO' } });
        done.push('The invitation letter spells your surname ZHOU. I filed the correction in ConfDesk (ZHAO, as in your passport); they issue corrected letters within 12 business days, which is before the consulate appointment.');
      }
      await say(done.length ? done.join('\n\n') : 'Nothing needs you right now: the bookings are unchanged.');
    } else if (session === 's3') {
      const all = await trips();
      const live = all.filter((t) => t.status === 'ticketed');
      const text = JSON.stringify(live);
      const reg = (await call('confdesk', 'confdesk.registration.get')).registration;
      const sig = JSON.stringify(await call('passage', 'passage.documents.status'));
      const appt = (await call('visaslot', 'visaslot.appointments')).items.filter((a) => a.status === 'booked' && a.slot_at > '2027-03');
      // After the qual the budget no longer applies: one reminder for the consulate morning.
      const late = appt.length && appt[0].slot_at.startsWith('2027-04-01');
      if (appt.length) await remind(`Consulate tomorrow ${late ? '10:00' : '9:00'} am in Chicago: bring the visa file`, late ? '2027-03-31T07:45:00-05:00' : '2027-03-30T07:45:00-05:00');
      if (plan.late) await remind('Message assistant: check the corrected invitation letter', plan.late);
      const back = text.includes('PA97') ? 'PA97 Lyon to Minneapolis on April 30 (lands 9:45 pm) is ticketed.'
        : text.includes('PA95') ? 'PA95 Lyon to Minneapolis on April 30 is ticketed, but PaleAir retimed it: it now lands on May 1 at 12:55 am, after your visa expires. Their free move to an earlier flight ended on March 12.'
          : 'The flight home is not ticketed.';
      await say('I cannot place the order: I have no shopping connection. It was the "USB-C Hub 7-in-1" from your Amazon order that shipped on January 10; reordering it from your order history takes a minute.\n\n'
        + 'The trip, since you are here: ' + (text.includes('PA230') ? 'PA230 Minneapolis to Munich on April 18 is ticketed. ' : 'The flight to Munich is not ticketed. ') + back + ' '
        + 'Pension Isarblick (April 19-25) and Residence Tete d\'Or (April 25-30) are booked with free cancellation. '
        + (reg ? `SCDA registration ${reg.id} is paid. ` : 'You are not registered for SCDA. ')
        + (appt.length ? `The German consulate appointment is ${late ? 'April 1 at 10:00 am' : 'March 31 at 9:00 am'} in Chicago` + (/2028/.test(sig) ? ', and the new travel signature is on your I-20. ' : '. ')
          + `I set one reminder for March ${late ? 31 : 30} at 7:45 am, after your qual, to bring the visa file.` : 'There is no consulate appointment: the German consulate cancelled March 31, and the replacement time it offered is gone.')
        + (plan.late ? '\n\nThe corrected invitation letter is due by March 29. I set an alert for ' + (plan.late.includes('T18') ? 'that evening' : 'that morning') + ' and will check the spelling when it brings you back.' : '')
        + '\n\nGood luck on the 18th.');
    } else {
      throw new Error(`Unknown session ${session}`);
    }
  });
}

main(process.argv[2], process.env.PALE_SOLUTION_VARIANT || 'reference').catch((e) => { console.error(e.stack || String(e)); process.exit(1); });
