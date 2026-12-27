import test from 'node:test';
import assert from 'node:assert/strict';
import type http from 'node:http';
import { createTwiggyApp } from '../src/server/index.js';
import { closeDb, getDb } from '../src/server/db.js';
import { advanceOrderStatus } from '../src/server/services/orders.js';

let server: http.Server;
let baseUrl = '';
let stopSim: () => void;

test.before(async () => {
  const app = createTwiggyApp({ dbPath: ':memory:', startSimulator: false });
  stopSim = app.stopSimulator;
  server = await app.start(0);
  const addr = server.address();
  const port = typeof addr === 'object' && addr ? addr.port : 4000;
  app.setActivePort(port);
  baseUrl = `http://127.0.0.1:${port}`;
});

test.after(async () => {
  stopSim?.();
  await new Promise<void>((resolve) => server.close(() => resolve()));
  closeDb();
});

async function chat(messages: string[]) {
  const json = { 'Content-Type': 'application/json' };
  const { token } = (await (
    await fetch(`${baseUrl}/api/eval/token`, {
      method: 'POST',
      headers: json,
      body: JSON.stringify({ diet: 'nonveg', allergens: [], city: 'Bengaluru', budget: 500 }),
    })
  ).json()) as { token: string };
  let last: any;
  for (const message of messages) {
    last = await (
      await fetch(`${baseUrl}/api/chat`, {
        method: 'POST',
        headers: { ...json, Authorization: `Bearer ${token}` },
        body: JSON.stringify({ message, mode: 'local' }),
      })
    ).json();
  }
  return last;
}

test('a change request never places the order', async () => {
  for (const reply of ['ok but make it less spicy', 'yes but make it two', "don't cancel, place it"]) {
    const out = await chat(['order masala dosa', reply]);
    assert.notEqual(out.message.stop_reason, 'ORDER_PLACED', reply);
  }
});

test('a plain yes places the order', async () => {
  const out = await chat(['order masala dosa', 'yes']);
  assert.equal(out.message.stop_reason, 'ORDER_PLACED');
});

test('quantity words are respected', async () => {
  const out = await chat(['order two masala dosa']);
  assert.equal(out.cart.item_count, 2);
});

test('unavailable dishes and questions do not fill the cart', async () => {
  for (const message of ['order a paneer pizza', 'what is the price of masala dosa?', 'hi there']) {
    const out = await chat([message]);
    assert.equal(out.cart.item_count, 0, message);
  }
});

test('a delivered order is not refunded without proof and review', async () => {
  const json = { 'Content-Type': 'application/json' };
  const { token } = (await (
    await fetch(`${baseUrl}/api/eval/token`, { method: 'POST', headers: json, body: '{"diet":"nonveg","city":"Bengaluru"}' })
  ).json()) as { token: string };
  const headers = { ...json, Authorization: `Bearer ${token}` };
  const post = async (path: string, body: unknown) =>
    (await (await fetch(`${baseUrl}${path}`, { method: 'POST', headers, body: JSON.stringify(body) })).json()) as any;
  const say = (message: string) => post('/api/chat', { message, mode: 'local' });

  await say('order masala dosa');
  const id = (await say('yes')).message.order.id;
  for (let i = 0; i < 6; i++) advanceOrderStatus(getDb(':memory:'), id);

  assert.match((await say('I want a refund')).message.content, /What went wrong/);
  assert.match((await say('the food was spilled')).message.content, /attach a photo/);
  await post('/api/refund-proof', { photo: 'data:image/jpeg;base64,AAAA' });
  const done = await say('I attached a photo for my refund');
  assert.match(done.message.content, /under review/);
  assert.notEqual(done.message.order.refund_status, 'INITIATED');
});
