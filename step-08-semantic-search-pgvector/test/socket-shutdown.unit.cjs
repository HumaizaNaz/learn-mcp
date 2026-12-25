const { test } = require('node:test');
const assert = require('node:assert/strict');
const { CloudflareSocket } = require('../node_modules/pg-cloudflare/dist/index.js');

test('pending read cancellation during shutdown is handled', async () => {
  const socket = new CloudflareSocket(false);
  let rejectRead;
  socket._cfReader = { read: () => new Promise((_, reject) => { rejectRead = reject; }) };
  socket._cfSocket = { close: () => Promise.resolve() };
  const reading = socket._listen();
  socket.end();
  rejectRead(new Error('socket closed during shutdown'));
  await assert.doesNotReject(reading);
});

test('read failure before shutdown remains observable', async () => {
  const socket = new CloudflareSocket(false);
  socket._cfReader = { read: () => Promise.reject(new Error('network failure')) };
  await assert.rejects(socket._listen(), /network failure/);
});
