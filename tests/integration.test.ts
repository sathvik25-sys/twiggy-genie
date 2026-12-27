import test from 'node:test';
import assert from 'node:assert/strict';
import type http from 'node:http';
import { createTwiggyApp } from '../src/server/index.js';
import { closeDb } from '../src/server/db.js';
import { TwiggyMcpClient } from '../src/server/services/genie/mcpClient.js';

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
  await new Promise<void>((resolve) => server?.close(() => resolve()));
  closeDb();
});

test('POST /api/eval/token contract + Streamable HTTP /mcp end-to-end tool calls', async () => {
  // Unauthorized MCP request must return 401
  const unauth = await fetch(`${baseUrl}/mcp`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
  });
  assert.equal(unauth.status, 401);

  // Required eval token endpoint
  const tokRes = await fetch(`${baseUrl}/api/eval/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      diet: 'veg',
      allergens: ['peanut'],
      city: 'Bengaluru',
      budget: 500,
    }),
  });
  assert.equal(tokRes.status, 201);
  const tokData = (await tokRes.json()) as { token: string; user: { city: string; diet: string } };
  assert.ok(tokData.token);
  assert.equal(tokData.user.diet, 'veg');
  assert.equal(tokData.user.city, 'Bengaluru');

  // Real MCP SDK client connecting over Streamable HTTP
  const mcp = new TwiggyMcpClient(`${baseUrl}/mcp`, tokData.token);
  try {
    const listed = await mcp.listTools();
    const names = listed.tools.map((t) => t.name);
    for (const required of [
      'search_restaurants',
      'get_menu',
      'add_to_cart',
      'view_cart',
      'preview_order',
      'place_order',
      'track_order',
      'cancel_order',
    ]) {
      assert.ok(names.includes(required), `Missing required MCP tool: ${required}`);
    }

    const search = await mcp.callTool('search_restaurants', { city: 'Bengaluru', open_only: true, limit: 5 });
    assert.equal(search.ok, true);
    const rests = search.data.restaurants as Array<{ id: string }>;
    assert.ok(rests.length > 0);

    const menu = await mcp.callTool('get_menu', { restaurant_id: 'R001', safe_only: true });
    assert.equal(menu.ok, true);
    const dishes = menu.data.dishes as Array<{ id: string }>;
    assert.ok(dishes.length > 0);

    const added = await mcp.callTool('add_to_cart', { dish_id: dishes[0].id, quantity: 1 });
    assert.equal(added.ok, true);

    // Calling place_order without confirmation_id MUST fail
    const badPlace = await mcp.callTool('place_order', { confirmation_id: 'CNF_WRONG' });
    assert.equal(badPlace.ok, false);

    // preview_order -> place_order -> track_order -> cancel_order
    const prev = await mcp.callTool('preview_order', {});
    assert.equal(prev.ok, true);
    const preview = prev.data.preview as { confirmation_id: string };

    const placed = await mcp.callTool('place_order', { confirmation_id: preview.confirmation_id });
    assert.equal(placed.ok, true);
    const order = placed.data.order as { id: string; status: string };
    assert.equal(order.status, 'PLACED');

    const tracked = await mcp.callTool('track_order', { order_id: order.id });
    assert.equal(tracked.ok, true);

    const cancelled = await mcp.callTool('cancel_order', { order_id: order.id, reason: 'Integration test' });
    assert.equal(cancelled.ok, true);
    assert.equal((cancelled.data.order as { status: string }).status, 'CANCELLED');
  } finally {
    await mcp.close();
  }
});

test('Genie chat multi-turn: clarifying question, add, make it two, confirm', async () => {
  const tokRes = await fetch(`${baseUrl}/api/eval/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ diet: 'veg', allergens: ['peanut'], city: 'Bengaluru', budget: 500 }),
  });
  const { token } = (await tokRes.json()) as { token: string };

  const chat = async (message: string, session_id?: string) => {
    const r = await fetch(`${baseUrl}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ message, session_id, mode: 'local' }),
    });
    assert.equal(r.status, 200);
    return (await r.json()) as {
      session_id: string;
      message: { stop_reason: string; content: string; preview?: { total: number; items: Array<{ quantity: number }> }; order?: { id: string } };
      cart: { item_count: number; total: number };
    };
  };

  // Ambiguous -> asks one clarifying question & stops
  const t1 = await chat('something nice');
  assert.equal(t1.message.stop_reason, 'AWAITING_CLARIFICATION');
  assert.ok(t1.message.content.includes('?'));

  // Specific safe request -> previews & stops for confirmation
  const t2 = await chat('order something spicy under 300 in 30 min, no peanuts, I am vegetarian', t1.session_id);
  assert.equal(t2.message.stop_reason, 'AWAITING_CONFIRMATION');
  assert.ok(t2.message.preview);
  assert.ok(t2.message.preview!.total <= 300);

  // Multi-turn edit -> make it two
  const t3 = await chat('make it two', t1.session_id);
  assert.equal(t3.message.stop_reason, 'AWAITING_CONFIRMATION');
  assert.equal(t3.message.preview?.items[0].quantity, 2);

  // Confirm -> places order & stops
  const t4 = await chat('yes, place order', t1.session_id);
  assert.equal(t4.message.stop_reason, 'ORDER_PLACED');
  assert.ok(t4.message.order?.id);
});

test('Missing order & tracking replies + signup persistence + restaurant price ranges', async () => {
  // 1. Sign up & log back in with persisted details
  const email = `priya-${Date.now()}@twiggy.test`;
  const signup = await fetch(`${baseUrl}/api/auth/signup`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      email,
      password: 'secretpassword',
      name: 'Priya Nair',
      city: 'Bengaluru',
      address: '88 MG Road, Bengaluru',
      diet: 'jain',
      allergens: ['peanut'],
      default_budget: 400,
    }),
  });
  assert.equal(signup.status, 201);

  const login = await fetch(`${baseUrl}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password: 'secretpassword' }),
  });
  assert.equal(login.status, 200);
  const loginData = (await login.json()) as { token: string; user: { name: string; address: string; diet: string } };
  assert.equal(loginData.user.name, 'Priya Nair');
  assert.equal(loginData.user.address, '88 MG Road, Bengaluru');
  assert.equal(loginData.user.diet, 'jain');

  // 2. Ask "i didnt get any order" when user has no orders -> clear helpful reply, never silent
  const noOrderChat = await fetch(`${baseUrl}/api/chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${loginData.token}` },
    body: JSON.stringify({ message: 'i didnt get any order', mode: 'local' }),
  });
  assert.equal(noOrderChat.status, 200);
  const noOrderData = (await noOrderChat.json()) as { message: { content: string; stop_reason: string } };
  assert.equal(noOrderData.message.stop_reason, 'INFO_ANSWERED');
  assert.match(noOrderData.message.content.toLowerCase(), /no orders|not placed|haven't|don't have/);

  // 3. Ask "i cant track my order" -> clear helpful reply
  const cantTrack = await fetch(`${baseUrl}/api/chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${loginData.token}` },
    body: JSON.stringify({ message: "i can't track my order", mode: 'local' }),
  });
  assert.equal(cantTrack.status, 200);
  const cantTrackData = (await cantTrack.json()) as { message: { content: string; stop_reason: string } };
  assert.equal(cantTrackData.message.stop_reason, 'INFO_ANSWERED');
  assert.ok(cantTrackData.message.content.length > 20);

  // 4. Explore API returns real min_price and max_price per restaurant
  const rests = await fetch(`${baseUrl}/api/restaurants?city=Bengaluru`, {
    headers: { Authorization: `Bearer ${loginData.token}` },
  });
  assert.equal(rests.status, 200);
  const restData = (await rests.json()) as { restaurants: Array<{ min_price?: number; max_price?: number }> };
  assert.ok(restData.restaurants.length > 0);
  assert.ok((restData.restaurants[0].min_price ?? 0) > 0);
  assert.ok((restData.restaurants[0].max_price ?? 0) >= (restData.restaurants[0].min_price ?? 0));
});

test('Combo "roti and curry" + Twiggy Genie OTP title + refund flow via Genie & MCP', async () => {
  const tokRes = await fetch(`${baseUrl}/api/eval/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ diet: 'veg', allergens: [], city: 'Bengaluru', budget: 900 }),
  });
  const { token } = (await tokRes.json()) as { token: string };

  // 1. Ask for "roti and curry" -> finds best open restaurant & previews combo
  const comboRes = await fetch(`${baseUrl}/api/chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ message: 'roti and curry', mode: 'local' }),
  });
  assert.equal(comboRes.status, 200);
  const comboData = (await comboRes.json()) as {
    session_id: string;
    message: { stop_reason: string; content: string; preview?: { confirmation_id: string; items: Array<{ dish_name: string }> } };
  };
  assert.equal(comboData.message.stop_reason, 'AWAITING_CONFIRMATION');
  assert.ok(comboData.message.preview?.confirmation_id);
  assert.ok(comboData.message.preview!.items.length >= 1);

  // 2. Send OTP -> title/subject MUST contain "Twiggy · Genie"
  const otpSend = await fetch(`${baseUrl}/api/orders/otp/send`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({
      confirmation_id: comboData.message.preview!.confirmation_id,
      channel: 'sms',
      destination: '+91 9876543210',
    }),
  });
  assert.equal(otpSend.status, 200);
  const otpData = (await otpSend.json()) as { subject: string; message_body: string; dev_preview_code?: string };
  assert.match(otpData.subject, /Twiggy · Genie/);
  assert.match(otpData.message_body, /Twiggy · Genie/);
  assert.ok(otpData.dev_preview_code && /^\d{6}$/.test(otpData.dev_preview_code));

  // Wrong OTP rejected
  const badVerify = await fetch(`${baseUrl}/api/orders/otp/verify`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ confirmation_id: comboData.message.preview!.confirmation_id, otp: '000000' }),
  });
  assert.equal(badVerify.status, 422);

  // Right OTP accepted
  const goodVerify = await fetch(`${baseUrl}/api/orders/otp/verify`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ confirmation_id: comboData.message.preview!.confirmation_id, otp: otpData.dev_preview_code }),
  });
  assert.equal(goodVerify.status, 200);

  // 3. Place the order
  const placeRes = await fetch(`${baseUrl}/api/chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ message: 'yes, place order', session_id: comboData.session_id, mode: 'local' }),
  });
  const placeData = (await placeRes.json()) as { message: { order?: { id: string } } };
  assert.ok(placeData.message.order?.id);

  await fetch(`${baseUrl}/api/chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ message: 'cancel order', session_id: comboData.session_id, mode: 'local' }),
  });

  // 4. Ask for refund on the cancelled order -> initiates real tracked refund via MCP request_refund
  const refundRes = await fetch(`${baseUrl}/api/chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ message: 'where is my refund', session_id: comboData.session_id, mode: 'local' }),
  });
  assert.equal(refundRes.status, 200);
  const refundData = (await refundRes.json()) as {
    message: { content: string; order?: { refund_id?: string; refund_status?: string } };
  };
  assert.equal(refundData.message.order?.refund_status, 'INITIATED');
  assert.ok(refundData.message.order?.refund_id?.startsWith('RFD_'));
  assert.match(refundData.message.content, /RFD_/);
});
