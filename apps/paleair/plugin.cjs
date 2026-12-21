'use strict';
// Stable App entrypoint. Business behavior lives under src/.
module.exports = {
  ...require('./src/model.cjs'),
  ...require('./src/operations.cjs'),
  ...require('./src/events.cjs'),
  // Pure functions for evaluators and Infra: derive a trip's status from a
  // snapshot and a time, and build Mail wire messages from notification records.
  derive: require('./src/derive.cjs'),
  views: require('./src/views.cjs'),
  notices: require('./src/notify-builder.cjs'),
};
