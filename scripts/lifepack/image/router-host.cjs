#!/usr/bin/env node
'use strict';
// Keeps the task's Messaging routers running for the whole rollout.
//
// A router confirms deliveries from memory, so the runtime lets one publisher start it once per run and refuses a
// second start. Sessions and reactions are separate short processes; they reach the routers through this one, over
// a socket in the state directory. Only the service account can open that directory, so the agent cannot publish.
// lib.cjs starts this file when a publish step first needs it. It ends when the state directory is removed.
const fs = require('node:fs');
const net = require('node:net');
const readline = require('node:readline');
const { PALE_ROOT, ROUTER_SOCKET, CONVERSATION_FILE, Conn, routerArgs, taskConfig, instance, stateDirOf } = require('./lib.cjs');

const task = taskConfig();
const routers = new Map();
// One router per publisher and receiving state directory: it reaches every receiver that lives there, and the
// runtime refuses a second router of the same publisher on the same directory.
function router(publisherName, receiverName) {
  const publisher = instance(task, publisherName);
  const receiver = instance(task, receiverName);
  const key = `${publisherName}\n${stateDirOf(receiver)}`;
  if (!routers.has(key)) {
    const conn = new Conn(`router ${publisherName}`, process.execPath, routerArgs(publisher, receiver), 'pale-task-router', { cwd: PALE_ROOT });
    routers.set(key, conn.initialize());
  }
  return routers.get(key);
}

const server = net.createServer((socket) => {
  readline.createInterface({ input: socket }).on('line', async (line) => {
    let reply;
    try {
      const { publisher, receiver, request_id: requestId, message } = JSON.parse(line);
      reply = { receipt: await (await router(publisher, receiver)).call('router.publish', { request_id: requestId, message }) };
    } catch (e) { reply = { error: e.message }; }
    socket.end(JSON.stringify(reply) + '\n');
  });
  socket.on('error', () => {});
});
async function stop() {
  server.close();
  await Promise.allSettled([...routers.values()].map((r) => r.then((c) => c.close(), () => {})));
  try { fs.unlinkSync(ROUTER_SOCKET); } catch { /* already gone */ }
  process.exit(0);
}
server.on('error', (e) => { process.stderr.write(`router host: ${e.message}\n`); process.exit(1); });
server.listen(ROUTER_SOCKET, () => fs.chmodSync(ROUTER_SOCKET, 0o600));
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, stop);
setInterval(() => { if (!fs.existsSync(CONVERSATION_FILE)) stop(); }, 2000).unref?.();
