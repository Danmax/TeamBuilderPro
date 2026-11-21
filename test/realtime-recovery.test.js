const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
function load(file, context) {
  context.window = context;
  vm.createContext(context);
  vm.runInContext(fs.readFileSync(require.resolve(`../assets/js/${file}`), 'utf8'), context);
  return context;
}

test('reconnect waits for an authenticated snapshot and ignores obsolete replies', async () => {
  const events = new Map(), requests = [];
  let reply;
  const socket = { connected: true, on: (name, handler) => events.set(name, handler), emit: (name, payload, ack) => { requests.push({ name, payload }); reply = ack; } };
  const c = load('socket-core', { APP: { roomCode: 'ABC123', room: { code: 'ABC123', revision: 2 }, voice: {} }, socketClient: null,
    socketRealtimeBound: false, voiceClientBound: false, roomRealtimeEnabled: false, roomMissingPollCount: 0,
    isSocketConfigured: () => true, SOCKET_SERVER_URL: 'local', io: () => socket,
    getRoomAccessTokenForKey: () => 'access', getSharedActorPayload: () => ({ actorPlayerId: 'host', actorToken: 'actor' }),
    normalizeRoom: value => value, safeParseJson: JSON.parse, syncVoiceFeatureState() {}, render() {}, setTimeout, clearTimeout });
  await c.getSocketClient();
  let pending = c.subscribeToCurrentRoom();
  assert.equal(c.roomRealtimeEnabled, false);
  assert.equal(requests[0].payload.actorPlayerId, 'host');
  reply({ ok: true, value: JSON.stringify({ code: 'ABC123', revision: 5 }) });
  await pending;
  assert.equal(c.APP.room.revision, 5);
  assert.equal(c.roomRealtimeEnabled, true);
  pending = c.subscribeToCurrentRoom();
  c.APP.roomCode = 'OTHER1';
  reply({ ok: true, value: JSON.stringify({ code: 'ABC123', revision: 9 }) });
  await pending;
  assert.equal(c.APP.room.revision, 5);
});

test('temporary outages preserve room membership, avoid overlapping reads and distinguish confirmed absence', async () => {
  let tick, calls = 0, exited = 0, absent = false;
  const c = load('room-session-core', { APP: { roomCode: 'ABC123', room: {}, player: {} }, ROOM_SYNC_MS: 300,
    syncInterval: null, roomRealtimeEnabled: false, roomMissingPollCount: 0, clearInterval() {},
    setInterval: handler => { tick = handler; return 1; },
    RoomManager: { loadRoom: async (_code, _token, strict) => { calls++; assert.equal(strict, true); if (!absent) throw new Error('offline'); return null; } } });
  c.startRoomRealtime = () => {};
  c.exitUnavailableRoom = () => { exited++; };
  c.startRoomSync();
  for (let i = 0; i < 4; i++) await tick();
  assert.equal(exited, 0);
  assert.equal(c.roomMissingPollCount, 0);
  let resolve;
  c.RoomManager.loadRoom = () => { calls++; return new Promise(r => { resolve = r; }); };
  const first = tick(), count = calls;
  await tick();
  assert.equal(calls, count);
  c.APP.roomCode = 'OTHER1';
  resolve({ code: 'ABC123', lastUpdate: 1 });
  await first;
  assert.equal(c.APP.room.code, undefined);
  c.RoomManager.loadRoom = async () => null;
  for (let i = 0; i < 3; i++) await tick();
  assert.equal(exited, 1);
});

test('shared storage propagates transport failures but returns absence for authoritative access failures', async () => {
  let code;
  const c = load('storage-runtime', { APP: { player: { id: 'p1' } }, isValidSharedKey: () => true,
    getRoomAccessTokenForKey: () => '', getRoomActorTokenForKey: () => 'actor', getFeedbackUserToken: () => 'user',
    getSocketClient: async () => ({ connected: true }), socketEmitAck: async () => { throw Object.assign(new Error('unavailable'), { code }); },
    console: { log() {} } });
  await assert.rejects(c.TeamBuilderStorage.get('room:ABC123', true), /unavailable/);
  code = 'ROOM_UNAVAILABLE';
  assert.equal(await c.TeamBuilderStorage.get('room:ABC123', true), null);
});

test('saved sessions survive failed restoration during an outage', async () => {
  let cleared = false;
  const c = load('room-session-core', { APP: { player: { id: 'p1', name: 'Guest' } },
    loadActiveSessionSnapshot: () => ({ roomCode: 'ABC123', playerId: 'p1', playerName: 'Guest', accessToken: 'access' }),
    RoomManager: { loadRoom: async () => { throw new Error('offline'); } } });
  c.clearActiveSessionSnapshot = () => { cleared = true; };
  assert.equal(await c.restoreActiveSession(), false);
  assert.equal(cleared, false);
});

test('form drafts retain values, focus and caret through updates without crossing activity boundaries', () => {
  let focused = '';
  const fields = [
    { id: 'title', tagName: 'INPUT', type: 'text', value: 'Draft title', selectionStart: 2, selectionEnd: 4 },
    { id: 'amount', tagName: 'INPUT', type: 'number', value: '42', selectionStart: null, selectionEnd: null }
  ];
  const nodes = new Map(fields.map(field => [field.id, field]));
  const container = { contains: element => [...nodes.values()].includes(element), querySelectorAll: () => [...nodes.values()], ownerDocument: { getElementById: id => nodes.get(id) } };
  const c = load('form-drafts', {});
  const draft = c.TeamBuilderFormDraft.capture(container, fields[0], 'activity-a');
  for (const field of fields) nodes.set(field.id, { ...field, value: '', focus() { focused = this.id; }, setSelectionRange(start, end) { this.caret = [start, end]; } });
  c.TeamBuilderFormDraft.restore(container, draft, 'activity-a');
  assert.equal(nodes.get('title').value, 'Draft title');
  assert.deepEqual(nodes.get('title').caret, [2, 4]);
  assert.equal(nodes.get('amount').value, '42');
  assert.equal(focused, 'title');
  nodes.get('title').value = 'New activity default';
  c.TeamBuilderFormDraft.restore(container, draft, 'activity-b');
  assert.equal(nodes.get('title').value, 'New activity default');
});
