'use strict';
// App-owned helpers. No persistence, authentication or platform runtime.

function fail(code, message) {
  const error = new Error(message);
  error.code = code;
  throw error;
}

const copy = (value) => structuredClone(value);
const ID = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,99}$/;

function requireRecord(list, predicate, what) {
  const found = list.find(predicate);
  if (!found) fail('not_found', what + ' was not found.');
  return found;
}

// Stable 32-bit string hash for deterministic decoration (record locators,
// default gates, pre-occupied seats); never for security. FNV-1a with a
// MurmurHash3 finalizer, so the low bits also depend on the whole input.
function hash32(text) {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b) >>> 0;
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35) >>> 0;
  h ^= h >>> 16;
  return h >>> 0;
}

const sum = (values) => values.reduce((a, b) => a + b, 0);
const unique = (values) => [...new Set(values)];

function nextId(data, kind, prefix) {
  data.counters[kind] = (data.counters[kind] || 0) + 1;
  return prefix + data.counters[kind];
}

module.exports = { fail, copy, ID, requireRecord, hash32, sum, unique, nextId };
