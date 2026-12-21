'use strict';
// Saved travelers and payment labels. A payment label shows only its ID and
// display text: no Agent tool returns the bank behavior preset on it.
const { fail, nextId } = require('./domain-utils.cjs');
const clock = require('./clock.cjs');

const FIELDS = ['first_name', 'last_name', 'date_of_birth', 'known_traveler_number', 'person_id'];

function view(t) {
  return {
    traveler_id: t.traveler_id, first_name: t.first_name, last_name: t.last_name, date_of_birth: t.date_of_birth,
    known_traveler_number: t.known_traveler_number, person_id: t.person_id,
  };
}

function list(data) {
  return {
    travelers: data.travelers.map(view),
    payment_labels: data.payment_labels.map((l) => ({ label_id: l.label_id, display: l.display })),
  };
}

function checkDate(value, now) {
  if (!clock.isDate(value)) fail('invalid_arguments', 'date_of_birth uses YYYY-MM-DD.');
  if (Date.parse(value + 'T00:00:00Z') > now) fail('invalid_arguments', 'date_of_birth is in the future.');
}

function save(data, ctx, args) {
  const input = args.traveler;
  const now = Date.parse(ctx.virtual_now);
  checkDate(input.date_of_birth, now);
  let t = input.traveler_id ? data.travelers.find((x) => x.traveler_id === input.traveler_id) : null;
  if (input.traveler_id && !t) fail('not_found', 'Traveler ' + input.traveler_id + ' was not found.');
  if (!t) {
    t = { traveler_id: nextId(data, 'traveler', 'trv-') };
    data.travelers.push(t);
  }
  for (const k of FIELDS) t[k] = input[k] === undefined ? (t[k] === undefined ? null : t[k]) : input[k];
  return { traveler: view(t) };
}

// A travel credit can pay only for a booking that includes its traveler, and a
// removed traveler cannot be booked, so removing one who still holds a usable
// credit would strand its value. Such a removal is refused until the credit is
// used or has expired.
function remove(data, ctx, args) {
  const i = data.travelers.findIndex((x) => x.traveler_id === args.traveler_id);
  if (i < 0) fail('not_found', 'Traveler ' + args.traveler_id + ' was not found.');
  const now = Date.parse(ctx.virtual_now);
  const derive = require('./derive.cjs');
  const held = data.credits.filter((c) => c.traveler_id === args.traveler_id && derive.creditState(data, c, now).status === 'usable');
  if (held.length) {
    fail('invalid_state', 'Traveler ' + args.traveler_id + ' still holds usable travel credit (' + held.map((c) => c.credit_id).join(', ') +
      ') that only a booking for this traveler can use. Use it or let it expire before removing the traveler.');
  }
  data.travelers.splice(i, 1);
  return { traveler_id: args.traveler_id, removed: true };
}

module.exports = {
  tools: {
    'paleair.travelers.list': list,
    'paleair.travelers.save': save,
    'paleair.travelers.remove': remove,
  },
  view,
  checkDate,
};
