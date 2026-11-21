const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { io } = require('socket.io-client');

function emitAck(socket, eventName, payload) {
  return new Promise((resolve, reject) => {
    socket.timeout(3000).emit(eventName, payload, (error, response) => {
      if (error) reject(error);
      else resolve(response);
    });
  });
}

function startTestServer(t, options = {}) {
  const dataDir = options.dataDir || fs.mkdtempSync(path.join(os.tmpdir(), 'team-builder-test-'));
  const child = spawn(process.execPath, [...(options.preload ? ['--require', options.preload] : []), 'server.js'], {
    cwd: path.resolve(__dirname, '..'),
    env: {
      ...process.env,
      PORT: '0',
      NODE_ENV: 'production',
      DATA_DIR: dataDir,
      ADMIN_TOKEN: 'integration-admin-token',
      ...options.env
    },
    stdio: ['ignore', 'pipe', 'pipe']
  });

  t.after(async () => {
    const exited = child.exitCode !== null
      ? Promise.resolve()
      : new Promise(resolve => child.once('exit', resolve));
    if (child.exitCode === null) child.kill('SIGTERM');
    await exited;
    fs.rmSync(dataDir, { recursive: true, force: true });
  });

  return new Promise((resolve, reject) => {
    let output = '';
    const timer = setTimeout(() => reject(new Error(`Server startup timed out: ${output}`)), 5000);
    const onData = chunk => {
      output += chunk.toString();
      const match = /listening on http:\/\/localhost:(\d+)/.exec(output);
      if (!match) return;
      clearTimeout(timer);
      resolve({ child, port: Number(match[1]), dataDir });
    };
    child.stdout.on('data', onData);
    child.stderr.on('data', onData);
    child.once('exit', code => {
      clearTimeout(timer);
      if (code !== null && code !== 0) reject(new Error(`Server exited with ${code}: ${output}`));
    });
  });
}

test('room mutations require participant identity and host controls require the host', async t => {
  const { port } = await startTestServer(t);
  const baseUrl = `http://127.0.0.1:${port}`;
  const socket = io(baseUrl, { transports: ['websocket'], forceNew: true });
  t.after(() => socket.close());
  await new Promise((resolve, reject) => {
    socket.once('connect', resolve);
    socket.once('connect_error', reject);
  });

  const key = 'room:ABC123';
  const roomToken = 'room_access_token_1234567890';
  const hostToken = 'host_actor_token_1234567890_abcdef';
  const guestToken = 'guest_actor_token_1234567890_abcdef';
  const room = {
    code: 'ABC123',
    roomType: 'private',
    host: 'Host',
    participants: [{ id: 'host-1', name: 'Host', avatar: '🎯', isHost: true }],
    currentActivity: null,
    activityState: {},
    activityQueue: [],
    queueSchedule: [],
    queueIndex: 0,
    queueActive: false,
    queueTiming: {},
    access: { privateSession: false },
    hostSettings: { privateSession: false },
    created: Date.now(),
    lastUpdate: Date.now()
  };

  const created = await emitAck(socket, 'shared:set', {
    key,
    value: JSON.stringify(room),
    authToken: roomToken,
    actorToken: hostToken,
    actorPlayerId: 'host-1',
    actorPlayerName: 'Host',
    userToken: 'u_integrationhost123'
  });
  assert.equal(created.ok, true);

  const anonymousWrite = await emitAck(socket, 'shared:set', {
    key,
    value: JSON.stringify({ ...room, currentActivity: 'bingo' })
  });
  assert.equal(anonymousWrite.ok, false);

  const joined = await emitAck(socket, 'room:join', {
    key,
    actorToken: guestToken,
    playerId: 'guest-1',
    playerName: 'Guest',
    playerAvatar: '🙂'
  });
  assert.equal(joined.ok, true);
  const joinedRoom = JSON.parse(joined.value);

  const guestHostChange = await emitAck(socket, 'shared:set', {
    key,
    actorToken: guestToken,
    actorPlayerId: 'guest-1',
    value: JSON.stringify({ ...joinedRoom, currentActivity: 'bingo' })
  });
  assert.equal(guestHostChange.ok, false);

  for (const patch of [
    { communityTheme: { scene: 'space', name: 'Guest override', accent: '#123456' } },
    { communityActivities: ['bingo'] },
    { contentBrief: { customTopic: 'Guest override', audience: 'Everyone' } }
  ]) {
    const changed = await emitAck(socket, 'shared:set', { key, actorToken: guestToken, actorPlayerId: 'guest-1', value: JSON.stringify({ ...joinedRoom, ...patch }) });
    assert.equal(changed.ok, false, 'guests cannot change lobby options');
  }

  const guestActivityUpdate = await emitAck(socket, 'shared:set', {
    key,
    actorToken: guestToken,
    actorPlayerId: 'guest-1',
    value: JSON.stringify({ ...joinedRoom, activityState: { answers: { Guest: 'A' } } })
  });
  assert.equal(guestActivityUpdate.ok, true);

  // The host starts a survey with session-scoped questions. Guests see the same
  // board but cannot reveal answers, change scores, or replace its content.
  const surveyState = {
    questions: [{ prompt: 'Name a planet.', answers: [{ text: 'Earth', points: 60 }, { text: 'Mars', points: 40 }] }],
    questionOrder: [0], roundIndex: 0, scores: [0, 0], revealed: [false, false]
  };
  const hostSurvey = await emitAck(socket, 'shared:set', {
    key, authToken: roomToken, actorToken: hostToken, actorPlayerId: 'host-1',
    value: JSON.stringify({ ...JSON.parse(guestActivityUpdate.value), currentActivity: 'survey-clash', activityState: surveyState })
  });
  assert.equal(hostSurvey.ok, true);
  const surveyRoom = JSON.parse(hostSurvey.value);
  const guestReveal = await emitAck(socket, 'shared:set', {
    key, actorToken: guestToken, actorPlayerId: 'guest-1',
    value: JSON.stringify({ ...surveyRoom, activityState: { ...surveyState, revealed: [true, true] } })
  });
  assert.equal(guestReveal.ok, false);
  const guestContentChange = await emitAck(socket, 'shared:set', {
    key, actorToken: guestToken, actorPlayerId: 'guest-1',
    value: JSON.stringify({ ...surveyRoom, contentCollections: [{ name: 'Replacement', activities: {} }] })
  });
  assert.equal(guestContentChange.ok, false);
  const hostReveal = await emitAck(socket, 'shared:set', {
    key, authToken: roomToken, actorToken: hostToken, actorPlayerId: 'host-1',
    value: JSON.stringify({ ...surveyRoom, activityState: { ...surveyState, revealed: [true, false] } })
  });
  assert.equal(hostReveal.ok, false, 'host uses validated game actions too');
  const hostControls = await emitAck(socket, 'family-face-off:action', {
    key, authToken: roomToken, actorToken: hostToken, actorPlayerId: 'host-1', action: 'names',
    gameId: surveyRoom.activityState.id, roundIndex: 0, version: surveyRoom.activityState.version, names: ['Earthlings', 'Martians']
  });
  assert.equal(hostControls.ok, true, hostControls.error);
  const guestView = await emitAck(socket, 'shared:get', { key });
  assert.deepEqual(JSON.parse(guestView.value).activityState.teamNames, ['Earthlings', 'Martians']);
  assert.deepEqual(JSON.parse(guestView.value).activityState.revealed, [false, false]);
  const returnToSession = await emitAck(socket, 'shared:set', {
    key, authToken: roomToken, actorToken: hostToken, actorPlayerId: 'host-1',
    value: JSON.stringify({ ...JSON.parse(hostControls.value), currentActivity: null, activityState: {} })
  });
  assert.equal(returnToSession.ok, true);
  assert.equal(JSON.parse(returnToSession.value).participants.length, 2);

  const guestDelete = await emitAck(socket, 'shared:delete', {
    key,
    actorToken: guestToken,
    actorPlayerId: 'guest-1'
  });
  assert.equal(guestDelete.ok, false);

  const hostDelete = await emitAck(socket, 'shared:delete', {
    key,
    authToken: roomToken,
    actorToken: hostToken,
    actorPlayerId: 'host-1'
  });
  assert.equal(hostDelete.ok, true);

  const configResponse = await fetch(`${baseUrl}/api/config`, {
    headers: { 'x-user-token': 'u_integrationuser123' }
  });
  assert.equal(configResponse.status, 200);
  assert.equal(configResponse.headers.get('content-security-policy')?.includes("object-src 'none'"), true);
  const config = await configResponse.json();
  assert.equal('communityHostAllowlist' in config.config.preferences, false);
});


test('admin Message Board preference persists and is returned to clients', async t => {
  const { port } = await startTestServer(t);
  const baseUrl = `http://127.0.0.1:${port}`;
  const response = await fetch(`${baseUrl}/api/admin/config`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', 'x-admin-token': 'integration-admin-token' },
    body: JSON.stringify({ preferences: { enableMessageBoard: false } })
  });
  assert.equal(response.status, 200);
  assert.equal((await response.json()).config.preferences.enableMessageBoard, false);
  const publicResponse = await fetch(`${baseUrl}/api/config`);
  assert.equal((await publicResponse.json()).config.preferences.enableMessageBoard, false);
});

test('Checkers supports late seating and validates turns, moves, stale requests, and host controls', async t => {
  const Checkers = require('../assets/js/games/checkers-core');
  const { port } = await startTestServer(t);
  const socket = io(`http://127.0.0.1:${port}`, { transports: ['websocket'], forceNew: true });
  t.after(() => socket.close());
  await new Promise((resolve, reject) => { socket.once('connect', resolve); socket.once('connect_error', reject); });
  const key = 'room:CHECK1';
  const host = { actorToken: 'checkers_host_token_1234567890_abcdef', actorPlayerId: 'host-check', actorPlayerName: 'Host' };
  const guest = { actorToken: 'checkers_guest_token_1234567890_abcdef', actorPlayerId: 'guest-check', actorPlayerName: 'Guest' };
  const spectator = { actorToken: 'checkers_spectator_token_1234567890', actorPlayerId: 'watch-check', actorPlayerName: 'Watcher' };
  let room = { code: 'CHECK1', host: 'Host', roomType: 'private', participants: [{ id: 'host-check', name: 'Host', isHost: true }], currentActivity: null, activityState: {}, activityQueue: [], queueSchedule: [], queueIndex: 0, queueActive: false, queueTiming: {}, hostSettings: {}, access: {}, created: Date.now() };
  const created = await emitAck(socket, 'shared:set', { key, ...host, value: JSON.stringify(room) });
  assert.equal(created.ok, true, created.error);
  room = JSON.parse(created.value);
  const started = await emitAck(socket, 'shared:set', { key, ...host, value: JSON.stringify({ ...room, currentActivity: 'checkers', activityState: {} }) });
  assert.equal(started.ok, true);
  assert.equal(JSON.parse(started.value).activityState.phase, 'waiting');
  const join = await emitAck(socket, 'room:join', { key, actorToken: guest.actorToken, playerId: guest.actorPlayerId, playerName: 'Guest' });
  assert.equal(join.ok, true);
  room = JSON.parse(join.value);
  const action = (actor, name, extra = {}) => emitAck(socket, 'checkers:action', { key, ...actor, action: name, gameId: room.activityState.startedAt, moveNumber: room.activityState.moveNumber, ...extra });
  const seated = await action(guest, 'join');
  assert.equal(seated.ok, true, seated.error);
  room = JSON.parse(seated.value);
  assert.equal(room.activityState.players.r.playerId, guest.actorPlayerId);
  assert.equal(room.activityState.phase, 'playing');
  const watched = await emitAck(socket, 'room:join', { key, actorToken: spectator.actorToken, playerId: spectator.actorPlayerId, playerName: 'Watcher' });
  room = JSON.parse(watched.value);
  assert.equal((await action(guest, 'move', { from: 17, to: 24 })).ok, false);
  assert.equal((await action(spectator, 'move', { from: 40, to: 33 })).ok, false);
  assert.equal((await action(host, 'move', { from: 40, to: 39 })).ok, false);
  const move = Checkers.legalMoves(room.activityState)[0];
  const before = room.activityState.moveNumber;
  socket.emit('room:subscribe', { key });
  const update = new Promise(resolve => socket.once('shared:update', resolve));
  const moved = await action(host, 'move', move);
  assert.equal(moved.ok, true, moved.error);
  assert.equal(JSON.parse((await update).value).activityState.board[move.to], 'b');
  room = JSON.parse(moved.value);
  assert.equal(room.activityState.turn, 'r');
  const stale = await action(host, 'move', { ...move, moveNumber: before });
  assert.equal(stale.ok, false);
  assert.match(stale.error, /board changed/);
  assert.equal((await action(guest, 'restart')).ok, false);
  const tamper = await emitAck(socket, 'shared:set', { key, ...host, value: JSON.stringify({ ...room, activityState: { ...room.activityState, winner: 'b' } }) });
  assert.equal(tamper.ok, false);
  const redMove = Checkers.legalMoves(room.activityState)[0];
  const replied = await action(guest, 'move', redMove);
  assert.equal(replied.ok, true, replied.error);
  room = JSON.parse(replied.value);
  const restarted = await action(host, 'restart', { rules: { flyingKings: true, mandatoryCaptures: false } });
  assert.equal(restarted.ok, true);
  room = JSON.parse(restarted.value);
  assert.equal(room.activityState.moveNumber, 0);
  assert.equal(room.activityState.board.filter(Boolean).length, 24);
  assert.deepEqual(room.activityState.rules, { flyingKings: true, mandatoryCaptures: false });
  const preserved = await action(host, 'restart');
  assert.equal(preserved.ok, true);
  room = JSON.parse(preserved.value);
  assert.deepEqual(room.activityState.rules, { flyingKings: true, mandatoryCaptures: false });

  const queuedRestart = await emitAck(socket, 'shared:set', {
    key, ...host, value: JSON.stringify({ ...room, queueActive: true, queueIndex: 1, activityQueue: ['checkers'], activityState: {} })
  });
  assert.equal(queuedRestart.ok, true, queuedRestart.error);
  room = JSON.parse(queuedRestart.value);
  assert.equal(room.activityState.board.filter(Boolean).length, 24);

  const ended = await emitAck(socket, 'shared:set', { key, ...host, value: JSON.stringify({ ...room, currentActivity: null, activityState: {} }) });
  assert.equal(ended.ok, true);
  assert.equal(JSON.parse(ended.value).participants.length, 3);
});

test('Memory keeps answers private, validates turns, hides mismatches, and recovers a pending reveal after server restart', async t => {
  const running = await startTestServer(t);
  const key = 'room:MEMORY';
  const host = { actorToken: 'memory_host_token_1234567890_abcdef', actorPlayerId: 'memory-host', actorPlayerName: 'Host' };
  const guest = { actorToken: 'memory_guest_token_1234567890_abcdef', actorPlayerId: 'memory-guest', actorPlayerName: 'Guest' };
  const connect = async port => {
    const client = io(`http://127.0.0.1:${port}`, { transports: ['websocket'], forceNew: true });
    t.after(() => client.close());
    await new Promise((resolve, reject) => { client.once('connect', resolve); client.once('connect_error', reject); });
    return client;
  };
  let socket = await connect(running.port);
  let room = { code: 'MEMORY', host: 'Host', roomType: 'private', participants: [{ id: 'memory-host', name: 'Host', isHost: true }], currentActivity: null, activityState: {}, activityQueue: [], queueIndex: 0, queueActive: false, hostSettings: {}, access: {}, created: Date.now() };
  const created = await emitAck(socket, 'shared:set', { key, ...host, value: JSON.stringify(room) });
  assert.equal(created.ok, true, created.error);
  room = JSON.parse(created.value);
  const started = await emitAck(socket, 'shared:set', { key, ...host, value: JSON.stringify({ ...room, currentActivity: 'memory', activityState: {} }) });
  assert.equal(started.ok, true, started.error);
  room = JSON.parse(started.value);
  assert.equal(room.activityState.cards.length, 16);
  assert.ok(room.activityState.cards.every(card => card.value === null));
  assert.equal('deck' in room.activityState, false);
  await new Promise(resolve => setTimeout(resolve, 350));
  const readSecret = () => JSON.parse(fs.readFileSync(path.join(running.dataDir, 'room-meta.json'), 'utf8'))[key].memory;
  const firstSecret = readSecret();
  assert.equal(firstSecret.gameId, room.activityState.id);
  const action = async (actor, name, extra = {}) => emitAck(socket, 'memory:action', { key, ...actor, action: name, gameId: room.activityState.id, version: room.activityState.version, ...extra });
  const pair = firstSecret.deck.flatMap((value, index) => value === firstSecret.deck[0] ? [index] : []);
  const flip = await action(host, 'flip', { index: pair[0] });
  assert.equal(flip.ok, true, flip.error);
  room = JSON.parse(flip.value);
  assert.equal(room.activityState.cards.filter(card => card.value !== null).length, 1);
  assert.equal((await action(host, 'flip', { index: pair[0] })).ok, false);
  assert.equal((await action(host, 'flip', { index: pair[1], version: 0 })).ok, false);
  const tamper = await emitAck(socket, 'shared:set', { key, ...host, value: JSON.stringify({ ...room, activityState: { ...room.activityState, pairsMatched: 8 } }) });
  assert.equal(tamper.ok, false);
  const joinedRoom = await emitAck(socket, 'room:join', { key, actorToken: guest.actorToken, playerId: guest.actorPlayerId, playerName: 'Guest' });
  room = JSON.parse(joinedRoom.value);
  const joinedRound = await action(guest, 'join');
  assert.equal(joinedRound.ok, true);
  room = JSON.parse(joinedRound.value);
  assert.equal(room.activityState.players[1].score, 0);
  assert.equal((await action(guest, 'flip', { index: pair[1] })).ok, false);
  assert.equal((await action(guest, 'restart')).ok, false);
  const matched = await action(host, 'flip', { index: pair[1] });
  assert.equal(matched.ok, true);
  room = JSON.parse(matched.value);
  assert.equal(room.activityState.players[0].score, 1);
  assert.equal(room.activityState.turnId, host.actorPlayerId);
  const remaining = firstSecret.deck.map((_, index) => index).filter(index => !pair.includes(index));
  const one = remaining[0], two = remaining.find(index => firstSecret.deck[index] !== firstSecret.deck[one]);
  room = JSON.parse((await action(host, 'flip', { index: one })).value);
  room = JSON.parse((await action(host, 'flip', { index: two })).value);
  assert.equal(room.activityState.flipped.length, 2);
  const waitForHidden = client => new Promise((resolve, reject) => {
    const timer = setTimeout(() => { client.off('shared:update', listener); reject(new Error('Memory mismatch did not resolve')); }, 4000);
    const listener = payload => {
      const snapshot = JSON.parse(payload.value);
      if (payload.key !== key || snapshot.activityState?.flipped?.length !== 0) return;
      clearTimeout(timer); client.off('shared:update', listener); resolve(snapshot);
    };
    client.on('shared:update', listener);
  });
  socket.emit('room:subscribe', { key });
  room = await waitForHidden(socket);
  assert.equal(room.activityState.turnId, guest.actorPlayerId);
  assert.equal(room.activityState.cards[one].value, null);
  assert.equal(room.activityState.cards[pair[0]].matchedBy, host.actorPlayerId);
  room = JSON.parse((await action(guest, 'flip', { index: one })).value);
  const left = await emitAck(socket, 'room:leave', { key, ...guest });
  assert.equal(left.ok, true);
  room = JSON.parse((await emitAck(socket, 'shared:get', { key })).value);
  assert.equal(room.activityState.turnId, host.actorPlayerId);
  assert.equal(room.activityState.flipped.length, 0);
  const restarted = await action(host, 'restart', { theme: 'space', pairCount: 12 });
  assert.equal(restarted.ok, true);
  room = JSON.parse(restarted.value);
  assert.equal(room.activityState.cards.length, 24);
  assert.equal(room.activityState.theme, 'space');
  await new Promise(resolve => setTimeout(resolve, 350));
  const savedSecret = readSecret();
  const different = savedSecret.deck.findIndex(value => value !== savedSecret.deck[0]);
  room = JSON.parse((await action(host, 'flip', { index: 0 })).value);
  room = JSON.parse((await action(host, 'flip', { index: different })).value);
  const gameId = room.activityState.id;
  socket.close();
  const exited = new Promise(resolve => running.child.once('exit', resolve));
  running.child.kill('SIGTERM'); await exited;
  const resumed = await startTestServer(t, { dataDir: running.dataDir });
  socket = await connect(resumed.port);
  room = JSON.parse((await emitAck(socket, 'shared:get', { key })).value);
  assert.equal(room.activityState.id, gameId);
  socket.emit('room:subscribe', { key });
  if (room.activityState.flipped.length === 2) room = await waitForHidden(socket);
  assert.equal(room.activityState.flipped.length, 0);
  const resumedFlip = await action(host, 'flip', { index: 0 });
  assert.equal(resumedFlip.ok, true, resumedFlip.error);
  room = JSON.parse(resumedFlip.value);
  const queued = await emitAck(socket, 'shared:set', { key, ...host, value: JSON.stringify({ ...room, queueActive: true, activityQueue: ['memory'], queueIndex: 1, activityState: { theme: 'food', pairCount: 6 } }) });
  assert.equal(queued.ok, true, queued.error);
  room = JSON.parse(queued.value);
  assert.equal(room.activityState.cards.length, 12);
  assert.equal(room.activityState.theme, 'food');
  const ended = await emitAck(socket, 'shared:set', { key, ...host, value: JSON.stringify({ ...room, currentActivity: null, activityState: {} }) });
  assert.equal(ended.ok, true);
});

test('Chinese Checkers validates six-player setup and turns and restores a paused hop chain after restart', async t => {
  const C = require('../assets/js/games/chinese-checkers-core');
  const running = await startTestServer(t);
  const key = 'room:STAR66';
  const actors = Array.from({ length: 7 }, (_, index) => ({ actorToken: `chinese_actor_token_${index}_1234567890_abcdef`, actorPlayerId: `star-${index}`, actorPlayerName: index ? `Guest ${index}` : 'Host' }));
  const connect = async port => {
    const client = io(`http://127.0.0.1:${port}`, { transports: ['websocket'], forceNew: true });
    t.after(() => client.close());
    await new Promise((resolve, reject) => { client.once('connect', resolve); client.once('connect_error', reject); });
    return client;
  };
  let socket = await connect(running.port);
  let room = { code: 'STAR66', host: 'Host', roomType: 'private', participants: [{ id: 'star-0', name: 'Host', isHost: true }], currentActivity: null, activityState: {}, activityQueue: [], queueIndex: 0, queueActive: false, hostSettings: {}, access: {}, created: Date.now() };
  const created = await emitAck(socket, 'shared:set', { key, ...actors[0], value: JSON.stringify(room) });
  assert.equal(created.ok, true, created.error); room = JSON.parse(created.value);
  const launched = await emitAck(socket, 'shared:set', { key, ...actors[0], value: JSON.stringify({ ...room, currentActivity: 'chinese-checkers', activityState: {} }) });
  assert.equal(launched.ok, true, launched.error); room = JSON.parse(launched.value);
  assert.equal(room.activityState.phase, 'setup');
  assert.equal(Object.keys(room.activityState.board).length, 121);
  const action = async (actor, name, extra = {}) => {
    const result = await emitAck(socket, 'chinese-checkers:action', { key, ...actor, action: name, gameId: room.activityState.id, version: room.activityState.version, ...extra });
    if (result.ok) room = JSON.parse(result.value);
    return result;
  };
  assert.equal((await action(actors[0], 'start')).ok, false);
  assert.equal((await action(actors[0], 'configure', { playerCount: 6 })).ok, true);
  for (let index = 1; index < actors.length; index++) {
    const actor = actors[index];
    const joined = await emitAck(socket, 'room:join', { key, actorToken: actor.actorToken, playerId: actor.actorPlayerId, playerName: actor.actorPlayerName });
    assert.equal(joined.ok, true); room = JSON.parse(joined.value);
    if (index < 6) assert.equal((await action(actor, 'join', { seatIndex: index })).ok, true);
  }
  assert.equal((await action(actors[6], 'join', { seatIndex: 0 })).ok, false);
  assert.equal((await action(actors[1], 'start')).ok, false);
  assert.equal((await action(actors[0], 'start')).ok, true);
  assert.equal((await action(actors[6], 'join')).ok, false);
  assert.equal((await action(actors[0], 'configure', { playerCount: 2 })).ok, false);
  assert.equal((await action(actors[0], 'pass')).ok, false);
  const first = C.allLegalMoves(room.activityState).find(move => move.kind === 'step');
  assert.equal((await action(actors[1], 'move', first)).ok, false);
  assert.equal((await action(actors[6], 'move', first)).ok, false);
  const tampered = await emitAck(socket, 'shared:set', { key, ...actors[0], value: JSON.stringify({ ...room, activityState: { ...room.activityState, winner: actors[0].actorPlayerId } }) });
  assert.equal(tampered.ok, false);
  const oldVersion = room.activityState.version;
  for (let index = 0; index < 6; index++) {
    assert.equal(room.activityState.turnIndex, index);
    const choice = C.allLegalMoves(room.activityState).find(move => move.kind === 'step');
    assert.equal((await action(actors[index], 'move', choice)).ok, true);
  }
  assert.equal(room.activityState.turnIndex, 0);
  assert.equal((await action(actors[0], 'move', { ...first, version: oldVersion })).ok, false);
  let chain = null;
  const last = {};
  for (let attempt = 0; attempt < 80 && !chain; attempt++) {
    const game = room.activityState, index = game.turnIndex;
    const choices = C.allLegalMoves(game);
    chain = choices.find(move => C.move(game, actors[index].actorPlayerId, move.from, move.to).jumpPath.length);
    if (chain) break;
    const camp = C.CAMP_HOLES[game.seats[index].goal].map(id => C.BY_ID[id]);
    const q = camp.reduce((sum, hole) => sum + hole.q, 0) / 10, r = camp.reduce((sum, hole) => sum + hole.r, 0) / 10;
    const distance = id => { const hole = C.BY_ID[id], dq = hole.q - q, dr = hole.r - r; return (Math.abs(dq) + Math.abs(dr) + Math.abs(dq + dr)) / 2; };
    const score = move => distance(move.from) - distance(move.to) - (last[index] === move.to ? 3 : 0);
    choices.sort((a, b) => score(b) - score(a)); last[index] = choices[0].from;
    assert.equal((await action(actors[index], 'move', choices[0])).ok, true);
  }
  assert.ok(chain, 'a reachable multi-hop position must be exercised');
  const activeIndex = room.activityState.turnIndex;
  assert.equal((await action(actors[activeIndex], 'move', chain)).ok, true);
  const path = room.activityState.jumpPath;
  assert.ok(path.length >= 2);
  assert.equal((await action(actors[(activeIndex + 1) % 6], 'end-turn')).ok, false);
  assert.equal((await action(actors[1], 'pause', { paused: true })).ok, false);
  assert.equal((await action(actors[0], 'pause', { paused: true })).ok, true);
  assert.equal((await action(actors[activeIndex], 'end-turn')).ok, false);
  socket.close();
  const exited = new Promise(resolve => running.child.once('exit', resolve)); running.child.kill('SIGTERM'); await exited;
  const resumed = await startTestServer(t, { dataDir: running.dataDir });
  socket = await connect(resumed.port);
  room = JSON.parse((await emitAck(socket, 'shared:get', { key })).value);
  assert.deepEqual(room.activityState.jumpPath, path);
  assert.equal(room.activityState.paused, true);
  assert.equal((await action(actors[0], 'pause', { paused: false })).ok, true);
  assert.equal((await action(actors[activeIndex], 'end-turn')).ok, true);
  assert.equal(room.activityState.turnIndex, (activeIndex + 1) % 6);
  assert.deepEqual(room.activityState.jumpPath, []);
  const previousId = room.activityState.id;
  assert.equal((await action(actors[1], 'restart')).ok, false);
  assert.equal((await action(actors[0], 'restart')).ok, true);
  assert.notEqual(room.activityState.id, previousId);
  assert.equal(room.activityState.phase, 'setup');
  assert.equal(room.activityState.seats.filter(Boolean).length, 6);
  const queued = await emitAck(socket, 'shared:set', { key, ...actors[0], value: JSON.stringify({ ...room, queueActive: true, queueIndex: 1, activityQueue: ['chinese-checkers'], activityState: { playerCount: 3 } }) });
  assert.equal(queued.ok, true, queued.error); room = JSON.parse(queued.value);
  assert.equal(room.activityState.playerCount, 3);
  assert.equal(room.activityState.seats.filter(Boolean).length, 1);
  const ended = await emitAck(socket, 'shared:set', { key, ...actors[0], value: JSON.stringify({ ...room, currentActivity: null, activityState: {} }) });
  assert.equal(ended.ok, true);
});

test('Chinese Checkers computers are host managed and take server turns across pause, restart and rematch', async t => {
  const C = require('../assets/js/games/chinese-checkers-core');
  const running = await startTestServer(t);
  const connect = async port => {
    const client = io(`http://127.0.0.1:${port}`, { transports: ['websocket'], forceNew: true });
    t.after(() => client.close());
    await new Promise((resolve, reject) => { client.once('connect', resolve); client.once('connect_error', reject); });
    return client;
  };
  let socket = await connect(running.port);
  const key = 'room:BOT123';
  const host = { actorToken: 'computer_host_token_1234567890_abcdef', actorPlayerId: 'bot-host', actorPlayerName: 'Host' };
  const guest = { actorToken: 'computer_guest_token_1234567890_abcdef', actorPlayerId: 'bot-guest', actorPlayerName: 'Guest' };
  let room = { code: 'BOT123', host: 'Host', roomType: 'private', participants: [{ id: host.actorPlayerId, name: 'Host', isHost: true, isComputer: true }], currentActivity: 'chinese-checkers', activityState: {}, activityQueue: [], queueIndex: 0, queueActive: false, hostSettings: {}, access: {}, created: Date.now() };
  const created = await emitAck(socket, 'shared:set', { key, ...host, value: JSON.stringify(room) });
  assert.equal(created.ok, true, created.error); room = JSON.parse(created.value);
  assert.equal(room.activityState.seats[0].isComputer, false, 'clients cannot mark real participants as computers');
  const action = async (actor, name, extra = {}) => {
    const response = await emitAck(socket, 'chinese-checkers:action', { key, ...actor, action: name, gameId: room.activityState.id, version: room.activityState.version, ...extra });
    if (response.ok) room = JSON.parse(response.value);
    return response;
  };
  const joined = await emitAck(socket, 'room:join', { key, actorToken: guest.actorToken, playerId: guest.actorPlayerId, playerName: guest.actorPlayerName });
  room = JSON.parse(joined.value);
  assert.equal((await action(guest, 'fill-computers')).ok, false);
  assert.equal((await action(host, 'remove-computer', { seatIndex: 0 })).ok, false);
  assert.equal((await action(host, 'fill-computers')).ok, true);
  const botId = room.activityState.seats[1].playerId;
  assert.equal((await emitAck(socket, 'room:join', { key, actorToken: guest.actorToken, playerId: botId, playerName: 'Imposter' })).ok, false);
  assert.equal((await action(guest, 'remove-computer', { seatIndex: 1 })).ok, false);
  assert.equal((await action(host, 'remove-computer', { seatIndex: 1 })).ok, true);
  assert.equal(room.activityState.seats[1], null);
  assert.equal((await action(host, 'play-computer')).ok, true);
  assert.equal(room.activityState.phase, 'playing');
  assert.equal((await action(host, 'remove-computer', { seatIndex: 1 })).ok, false);
  const humanMove = C.allLegalMoves(room.activityState).find(move => move.kind === 'step');
  assert.equal((await action(host, 'move', humanMove)).ok, true);
  assert.equal(room.activityState.turnIndex, 1);
  assert.equal((await action(guest, 'move', C.allLegalMoves(room.activityState)[0])).ok, false);
  assert.equal((await action(host, 'pause', { paused: true })).ok, true);
  const pausedVersion = room.activityState.version;
  await new Promise(resolve => setTimeout(resolve, 900));
  const snapshot = await emitAck(socket, 'shared:get', { key });
  assert.equal(JSON.parse(snapshot.value).activityState.version, pausedVersion);
  // Persist while a computer owns the next turn, then resume on a new server.
  await new Promise(resolve => { running.child.once('exit', resolve); running.child.kill('SIGTERM'); });
  socket.close();
  const restarted = await startTestServer(t, { dataDir: running.dataDir });
  socket = await connect(restarted.port);
  const rejoined = await emitAck(socket, 'room:join', { key, actorToken: host.actorToken, playerId: host.actorPlayerId, playerName: host.actorPlayerName });
  assert.equal(rejoined.ok, true); room = JSON.parse(rejoined.value);
  const finishedTurn = new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Computer did not complete its turn')), 5000);
    const listener = update => {
      if (update.key !== key) return;
      const nextRoom = JSON.parse(update.value);
      if (nextRoom.activityState.moves !== 2) return;
      clearTimeout(timer); socket.off('shared:update', listener); resolve(nextRoom);
    };
    socket.on('shared:update', listener);
  });
  assert.equal((await action(host, 'pause', { paused: false })).ok, true);
  room = await finishedTurn;
  assert.equal(room.activityState.turnIndex, 0);
  assert.deepEqual(room.activityState.jumpPath, []);
  assert.equal(room.activityState.lastMove.playerId, room.activityState.seats[1].playerId);
  const oldId = room.activityState.id;
  assert.equal((await action(host, 'restart')).ok, true);
  assert.notEqual(room.activityState.id, oldId);
  assert.equal(room.activityState.seats[1].isComputer, true);
  assert.equal(room.activityState.moves, 0);
});

test('wheel locks predictions and permissions and settles after the spinner disconnects and server restarts', async t => {
  const running = await startTestServer(t);
  const connect = async port => {
    const client = io(`http://127.0.0.1:${port}`, { transports: ['websocket'], forceNew: true });
    t.after(() => client.close());
    await new Promise((resolve, reject) => { client.once('connect', resolve); client.once('connect_error', reject); });
    return client;
  };
  let socket = await connect(running.port);
  const key = 'room:WHEEL9';
  const host = { actorToken: 'wheel_host_token_1234567890_abcdef', actorPlayerId: 'wheel-host', actorPlayerName: 'Host' };
  const guest = { actorToken: 'wheel_guest_token_1234567890_abcdef', actorPlayerId: 'wheel-guest', actorPlayerName: 'Guest' };
  let room = { code: 'WHEEL9', host: 'Host', participants: [{ id: host.actorPlayerId, name: 'Host' }], currentActivity: 'spin-wheel', activityState: { startedAt: 123, spinToken: 0, optionEntries: [{ label: 'Bonus', action: { type: 'points', points: 100 } }, { label: 'Cheers' }], wheelRotation: 0 }, activityQueue: [], queueIndex: 0, hostSettings: {}, access: {}, created: Date.now() };
  const created = await emitAck(socket, 'shared:set', { key, ...host, value: JSON.stringify(room) });
  assert.equal(created.ok, true, created.error); room = JSON.parse(created.value);
  const joined = await emitAck(socket, 'room:join', { key, actorToken: guest.actorToken, playerId: guest.actorPlayerId, playerName: guest.actorPlayerName });
  room = JSON.parse(joined.value);
  const action = async (actor, action, extra = {}) => {
    const result = await emitAck(socket, 'spin-wheel:action', { key, ...actor, action, startedAt: room.activityState.startedAt, spinToken: Number(room.activityState.spinToken) || 0, ...extra });
    if (result.ok) room = JSON.parse(result.value);
    return result;
  };
  assert.equal((await action(guest, 'spin')).ok, false);
  assert.equal((await action(guest, 'assign', { player: 'Guest' })).ok, false);
  assert.equal((await action(host, 'picks-enabled', { enabled: false })).ok, true);
  assert.equal((await action(guest, 'pick', { index: 0 })).ok, false);
  assert.equal((await action(host, 'picks-enabled', { enabled: true })).ok, true);
  assert.equal((await action(guest, 'pick', { index: 50 })).ok, false);
  assert.equal((await action(guest, 'pick', { index: 2 })).ok, true);
  assert.equal((await action(host, 'assign', { player: 'Guest' })).ok, true);
  assert.equal((await action(host, 'spin')).ok, false);
  assert.equal((await action(guest, 'spin')).ok, true);
  const spinToken = room.activityState.spinToken;
  assert.equal((await action(guest, 'pick', { index: 1 })).ok, false);
  assert.equal((await action(host, 'assign', { player: '' })).ok, false);
  assert.equal((await action(host, 'spin')).ok, false);
  const forged = await emitAck(socket, 'shared:set', { key, ...guest, value: JSON.stringify({ ...room, activityState: { ...room.activityState, currentResult: 'Forged' } }) });
  assert.equal(forged.ok, false);
  const edited = await emitAck(socket, 'shared:set', { key, ...host, value: JSON.stringify({ ...room, activityState: { ...room.activityState, title: 'Changed mid-spin' } }) });
  assert.equal(edited.ok, false);
  socket.close();
  await new Promise(resolve => { running.child.once('exit', resolve); running.child.kill('SIGTERM'); });
  const restarted = await startTestServer(t, { dataDir: running.dataDir });
  socket = await connect(restarted.port);
  for (let attempt = 0; attempt < 60; attempt++) {
    const read = await emitAck(socket, 'shared:get', { key }); room = JSON.parse(read.value);
    if (!room.activityState.isSpinning) break;
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  assert.equal(room.activityState.isSpinning, false);
  assert.equal(room.activityState.spinToken, spinToken);
  assert.equal(room.activityState.history.length, 1);
  assert.equal(room.activityState.lastSpinner, 'Guest');
  assert.ok(['Bonus', 'Cheers'].includes(room.activityState.currentResult));
  assert.equal((await action(host, 'spin', { spinToken: spinToken - 1 })).ok, false);
  const firstClaim = await action(guest, 'claim-winner');
  assert.equal(firstClaim.claimed, room.activityState.currentResult === 'Bonus');
  assert.equal((await action(guest, 'claim-winner')).claimed, false);
});

test('Family Face-Off arbitrates simultaneous buzzes, protects answers and restores a timed face-off', async t => {
  const running = await startTestServer(t);
  const connect = async port => { const socket = io(`http://127.0.0.1:${port}`, { transports: ['websocket'], forceNew: true }); t.after(() => socket.close()); await new Promise((resolve, reject) => { socket.once('connect', resolve); socket.once('connect_error', reject); }); return socket; };
  let socket = await connect(running.port);
  const key = 'room:FACE09';
  const actors = ['Host', 'Alice', 'Bob', 'Charlie'].map((name, index) => ({ actorToken: `faceoff_actor_${index}_1234567890_abcdef`, actorPlayerId: `faceoff-${index}`, actorPlayerName: name }));
  const q = { prompt: 'Name a pet.', answers: [{ text: 'Cat', points: 30, aliases: ['kitten'] }, { text: 'Dog', points: 50 }, { text: 'Fish', points: 20 }] };
  let room = { code: 'FACE09', host: 'Host', participants: [{ id: actors[0].actorPlayerId, name: 'Host' }], currentActivity: 'survey-clash', activityState: { questions: [q, q], questionOrder: [0, 1], roundCount: 2 }, activityQueue: [], queueIndex: 0, hostSettings: {}, access: {}, created: Date.now() };
  const created = await emitAck(socket, 'shared:set', { key, ...actors[0], value: JSON.stringify(room) });
  assert.equal(created.ok, true, created.error); room = JSON.parse(created.value);
  for (const actor of actors.slice(1)) { const joined = await emitAck(socket, 'room:join', { key, actorToken: actor.actorToken, playerId: actor.actorPlayerId, playerName: actor.actorPlayerName }); assert.equal(joined.ok, true); room = JSON.parse(joined.value); }
  const action = async (actor, action, extra = {}) => { const response = await emitAck(socket, 'family-face-off:action', { key, ...actor, action, gameId: room.activityState.id, roundIndex: room.activityState.roundIndex, version: room.activityState.version, ...extra }); if (response.ok) room = JSON.parse(response.value); return response; };
  for (let index = 1; index < 4; index++) assert.equal((await action(actors[index], 'team', { team: index === 2 ? 1 : 0 })).ok, true);
  assert.equal((await action(actors[1], 'start-faceoff', { reps: ['faceoff-1', 'faceoff-2'] })).ok, false);
  assert.equal((await action(actors[0], 'start-faceoff', { reps: ['faceoff-1', 'faceoff-2'], seconds: 5 })).ok, true);
  assert.equal((await action(actors[3], 'buzz')).ok, false);
  const payload = { key, action: 'buzz', gameId: room.activityState.id, roundIndex: 0, version: room.activityState.version };
  const buzzes = await Promise.all(actors.slice(1, 3).map(actor => emitAck(socket, 'family-face-off:action', { ...payload, ...actor })));
  assert.equal(buzzes.filter(result => result.ok).length, 1);
  room = JSON.parse(buzzes.find(result => result.ok).value);
  const firstTeam = room.activityState.faceoff.answeringTeam;
  const firstActor = actors[firstTeam === 0 ? 1 : 2], secondActor = actors[firstTeam === 0 ? 2 : 1];
  assert.equal((await action(secondActor, 'answer', { text: 'Dog' })).ok, false);
  assert.equal((await action(firstActor, 'answer', { text: 'kitten' })).ok, true);
  assert.equal(room.activityState.faceoff.answeringTeam, 1 - firstTeam);
  const forged = await emitAck(socket, 'shared:set', { key, ...firstActor, value: JSON.stringify({ ...room, activityState: { ...room.activityState, scores: [999, 0] } }) }); assert.equal(forged.ok, false);
  const hostForged = await emitAck(socket, 'shared:set', { key, ...actors[0], value: JSON.stringify({ ...room, activityState: { ...room.activityState, scores: [999, 0] } }) }); assert.equal(hostForged.ok, false);
  socket.close();
  await new Promise(resolve => { running.child.once('exit', resolve); running.child.kill('SIGTERM'); });
  const restarted = await startTestServer(t, { dataDir: running.dataDir }); socket = await connect(restarted.port);
  for (let attempt = 0; attempt < 60; attempt++) { const result = await emitAck(socket, 'shared:get', { key }); room = JSON.parse(result.value); if (room.activityState.phase === 'choice') break; await new Promise(resolve => setTimeout(resolve, 100)); }
  assert.equal(room.activityState.phase, 'choice'); assert.equal(room.activityState.faceoff.winnerTeam, firstTeam);
  assert.equal((await action(firstActor, 'choose', { choice: 'pass' })).ok, true);
  assert.equal(room.activityState.activeTeam, 1 - firstTeam);
  assert.equal((await action(firstActor, 'answer', { text: 'Dog' })).ok, false);
  assert.equal((await action(secondActor, 'answer', { text: 'a puppy' })).ok, true);
  assert.equal(room.activityState.pendingAnswer.text, 'a puppy');
  assert.equal((await action(secondActor, 'judge', { index: 1 })).ok, false);
  assert.equal((await action(actors[0], 'judge', { index: 1 })).ok, true);
  assert.equal(room.activityState.revealed[1], true);
  assert.equal((await action(secondActor, 'answer', { text: 'Fish' })).ok, true);
  assert.equal(room.activityState.phase, 'round-over');
  assert.equal(room.activityState.scores[1 - firstTeam], 100);
  const oldVersion = room.activityState.version;
  assert.equal((await action(actors[0], 'next-round')).ok, true);
  assert.equal((await action(actors[0], 'start-faceoff', { reps: ['faceoff-1', 'faceoff-2'], version: oldVersion })).ok, false);
});

test('community discovery returns bounded avatar previews and excludes private and closed rooms', async t => {
  const { port } = await startTestServer(t);
  const socket = io(`http://127.0.0.1:${port}`, { transports: ['websocket'], forceNew: true }); t.after(() => socket.close());
  await new Promise((resolve, reject) => { socket.once('connect', resolve); socket.once('connect_error', reject); });
  const actor = { actorToken: 'plaza_host_actor_1234567890_abcdef', actorPlayerId: 'plaza-host', actorPlayerName: 'Host' };
  const participants = [{ id: 'plaza-host', name: 'Host', avatar: '🦊' }, ...Array.from({ length: 7 }, (_, index) => ({ id: `secret-player-id-${index}`, name: `Guest ${index}`, avatar: '🐨' }))];
  const base = { host: 'Host', participants, roomType: 'community', communityTitle: 'Open plaza', communityDescription: 'A place to play', communityTheme: { scene: 'space', name: 'Space club', accent: '#7654ab' }, maxParticipants: 12, currentActivity: null, activityState: {}, activityQueue: [], queueIndex: 0, hostSettings: { voice: { enabled: true } }, access: {}, created: Date.now() };
  let publicRoom;
  for (const [code, extra] of [ ['PLAZA1', {}], ['PLAZA2', { hostSettings: { privateSession: true }, access: { privateSession: true } }], ['PLAZA3', { host: '', participants: [] }]]) {
    const source = { ...base, ...extra, code };
    // Create normally; closed and expired state are then seeded through the authorized admin path.
    const created = await emitAck(socket, 'shared:set', { key: `room:${code}`, ...actor, adminToken: 'integration-admin-token', authToken: 'plaza_room_token_1234567890_abcdef', value: JSON.stringify({ ...source, host: 'Host', participants }) });
    assert.equal(created.ok, true, created.error);
    const stored = JSON.parse(created.value);
    if (code === 'PLAZA1') publicRoom = stored;
    if (code === 'PLAZA3') {
      const closed = await emitAck(socket, 'shared:set', { key: `room:${code}`, adminToken: 'integration-admin-token', value: JSON.stringify({ ...stored, host: '', participants: [], currentActivity: null }) }); assert.equal(closed.ok, true, closed.error);
    }
  }
  const response = await fetch(`http://127.0.0.1:${port}/api/community/rooms`); const directory = await response.json();
  assert.equal(directory.ok, true);
  assert.equal(directory.rooms.some(room => room.code === 'PLAZA2'), false);
  assert.equal(directory.rooms.some(room => room.code === 'PLAZA3'), false);
  const room = directory.rooms.find(room => room.code === 'PLAZA1');
  assert.deepEqual(room.communityTheme, { scene: 'space', name: 'Space club', accent: '#7654ab' });
  assert.equal(room.participantCount, 8); assert.equal(room.avatarPreview.length, 6);
  assert.deepEqual(room.avatarPreview.map(item => Object.keys(item).sort()), Array(6).fill(['avatar', 'character', 'isHost', 'seed']));
  assert.equal(room.avatarPreview[0].isHost, true); assert.equal(room.avatarPreview[0].avatar, '🦊');
  assert.equal(JSON.stringify(directory).includes('secret-player-id'), false);
  const again = await (await fetch(`http://127.0.0.1:${port}/api/community/rooms`)).json();
  assert.deepEqual(again.rooms.find(item => item.code === 'PLAZA1').avatarPreview, room.avatarPreview);
  const madeFull = await emitAck(socket, 'shared:set', { key: 'room:PLAZA1', ...actor, value: JSON.stringify({ ...publicRoom, maxParticipants: 8 }) }); assert.equal(madeFull.ok, true);
  const fullDirectory = await (await fetch(`http://127.0.0.1:${port}/api/community/rooms`)).json();
  assert.equal(fullDirectory.rooms.find(item => item.code === 'PLAZA1').presenceStatus, 'full');
});

test('saved characters join rooms, update only their owner and appear in public previews', async t => {
  const C = require('../assets/js/character-core');
  const { port } = await startTestServer(t); const socket = io(`http://127.0.0.1:${port}`, { transports: ['websocket'], forceNew: true }); t.after(() => socket.close());
  await new Promise((resolve, reject) => { socket.once('connect', resolve); socket.once('connect_error', reject); });
  const host = { actorToken: 'character_host_actor_1234567890_abcdef', actorPlayerId: 'character-host', actorPlayerName: 'Host' };
  const guest = { actorToken: 'character_guest_actor_1234567890_abcdef', actorPlayerId: 'character-guest', actorPlayerName: 'Guest' };
  const character = C.normalize({ type: 'robot', hands: 'wave', hat: 'cap', hairColor: '#123456', head: 'diamond', eyes: 'almond', eyebrows: 'arched', features: 'freckles', facialHair: 'goatee', hair: 'locs', accessories: 'hearingAid', style: 'pastel' });
  const key = 'room:CHAR01';
  const created = await emitAck(socket, 'shared:set', { key, ...host, adminToken: 'integration-admin-token', value: JSON.stringify({ code: 'CHAR01', host: 'Host', participants: [{ id: host.actorPlayerId, name: 'Host', avatar: '🦊', character: { ...character, unsafe: '<script>' } }], roomType: 'community', currentActivity: null, activityState: {}, activityQueue: [], queueIndex: 0, access: {}, hostSettings: {}, created: Date.now() }) });
  // Unsafe markup is rejected on generic writes; the dedicated character endpoint sanitizes unknown fields.
  assert.equal(created.ok, false);
  const valid = await emitAck(socket, 'shared:set', { key, ...host, adminToken: 'integration-admin-token', value: JSON.stringify({ code: 'CHAR01', host: 'Host', participants: [{ id: host.actorPlayerId, name: 'Host', avatar: '🦊', character }], roomType: 'community', currentActivity: null, activityState: {}, activityQueue: [], queueIndex: 0, access: {}, hostSettings: {}, created: Date.now() }) });
  assert.equal(valid.ok, true, valid.error);
  const joined = await emitAck(socket, 'room:join', { key, actorToken: guest.actorToken, playerId: guest.actorPlayerId, playerName: guest.actorPlayerName, playerAvatar: '🐨', playerCharacter: { ...character, type: 'cat', svg: '<script>' } });
  assert.equal(joined.ok, true, joined.error);
  assert.equal(JSON.parse(joined.value).participants[1].character.type, 'cat');
  assert.equal('svg' in JSON.parse(joined.value).participants[1].character, false);
  const denied = await emitAck(socket, 'room:character', { key, ...guest, actorPlayerId: host.actorPlayerId, character: { type: 'cat' } }); assert.equal(denied.ok, false);
  const updated = await emitAck(socket, 'room:character', { key, ...guest, playerId: host.actorPlayerId, character: { ...character, type: 'cat', hands: 'peace', shirtColor: 'javascript:bad', name: 'Hacked', svg: '<img>' } });
  assert.equal(updated.ok, true, updated.error);
  const room = JSON.parse(updated.value);
  assert.deepEqual(room.participants[0].character, character); assert.equal(room.participants[1].name, 'Guest');
  assert.equal(room.participants[1].character.hands, 'peace'); assert.equal(room.participants[1].character.shirtColor, C.DEFAULT.shirtColor);
  for (const field of ['head', 'eyes', 'eyebrows', 'features', 'facialHair', 'hair', 'accessories', 'style']) assert.equal(room.participants[1].character[field], character[field]);
  assert.deepEqual(room.activityState, {});
  const directory = await (await fetch(`http://127.0.0.1:${port}/api/community/rooms`)).json();
  assert.deepEqual(directory.rooms[0].avatarPreview[1].character, room.participants[1].character);
  assert.equal(JSON.stringify(directory).includes('character-guest'), false);
  const legacyRejoin = await emitAck(socket, 'room:join', { key, actorToken: guest.actorToken, playerId: guest.actorPlayerId, playerName: guest.actorPlayerName, playerAvatar: '🐨' });
  assert.equal(legacyRejoin.ok, true); assert.deepEqual(JSON.parse(legacyRejoin.value).participants[1].character, room.participants[1].character);
});

test('permanent preferences and approved community hosts survive restart and stay private to their owner', async t => {
  const running = await startTestServer(t);
  let base = `http://127.0.0.1:${running.port}`;
  const owner = 'u_settings_owner_123456789', other = 'u_settings_other_123456789';
  const call = async (route, method = 'GET', body, token = owner, admin = false) => {
    const response = await fetch(`${base}${route}`, { method, headers: { 'Content-Type': 'application/json', 'x-user-token': token, ...(admin ? { 'x-admin-token': 'integration-admin-token' } : {}) }, body: body ? JSON.stringify(body) : undefined });
    return { status: response.status, data: await response.json() };
  };
  assert.equal((await call('/api/user/settings', 'GET', null, '')).status, 401);
  assert.equal((await call('/api/user/settings', 'PATCH', { settings: { 'admin-token': 'secret' } })).status, 400);
  const config = JSON.stringify({ aiApiKey: 'must-stay-local', aiModel: 'test-model', aiDefaultCount: 12 });
  const saved = await call('/api/user/settings', 'PATCH', { settings: { 'host-local-config': config, 'host-room-defaults': JSON.stringify({ privateSession: true, voice: { enabled: true, focusParticipantId: 'old-player' } }), 'player-profile': JSON.stringify({ id: 'owner', name: 'Owner', character: { hair: 'short' } }) } });
  assert.equal(saved.status, 200);
  assert.equal(JSON.parse(saved.data.settings['host-local-config']).aiApiKey, undefined);
  assert.equal(JSON.parse(saved.data.settings['host-room-defaults']).voice.focusParticipantId, undefined);
  const request = await call('/api/community/host-access-request', 'POST', { userName: 'Owner', reason: 'Host team events' });
  assert.equal(request.status, 200);
  const approved = await call(`/api/admin/community-host-requests/${request.data.request.id}`, 'PATCH', { status: 'approved' }, owner, true);
  assert.equal(approved.status, 200);
  assert.equal((await call('/api/admin/config', 'PUT', { preferences: { enableMessageBoard: false } }, owner, true)).status, 200);
  const exited = new Promise(resolve => running.child.once('exit', resolve));
  running.child.kill('SIGTERM'); await exited;
  const resumed = await startTestServer(t, { dataDir: running.dataDir });
  base = `http://127.0.0.1:${resumed.port}`;
  const restored = await call('/api/user/settings');
  assert.deepEqual(restored.data.settings, saved.data.settings);
  assert.deepEqual((await call('/api/user/settings', 'GET', null, other)).data.settings, {});
  const publicConfig = (await call('/api/config')).data;
  assert.equal(publicConfig.config.preferences.communityHostApproved, true);
  assert.equal(publicConfig.config.preferences.enableMessageBoard, false);
  assert.equal((await call('/api/config', 'GET', null, other)).data.config.preferences.communityHostApproved, false);
  assert.equal(JSON.stringify(publicConfig).includes('test-model'), false);
});


test('database records restore settings without runtime files and failed writes never grant host access', async t => {
  const databaseDir = fs.mkdtempSync(path.join(os.tmpdir(), 'team-builder-settings-db-'));
  t.after(() => fs.rmSync(databaseDir, { recursive: true, force: true }));
  const options = { preload: path.join(__dirname, 'fixtures/settings-database.fixture'), env: { TEST_SETTINGS_DB_DIR: databaseDir, DB_HOST: 'test-database.invalid' } };
  const running = await startTestServer(t, options);
  let base = `http://127.0.0.1:${running.port}`;
  const userToken = 'u_database_settings_owner_12345';
  const request = async (route, method = 'GET', body) => {
    const response = await fetch(`${base}${route}`, { method, headers: { 'Content-Type': 'application/json', 'x-user-token': userToken, 'x-admin-token': 'integration-admin-token' }, body: body ? JSON.stringify(body) : undefined });
    return { status: response.status, data: await response.json() };
  };
  const hostRequest = await request('/api/community/host-access-request', 'POST', { userName: 'Database Host', reason: 'Team events' });
  assert.equal(hostRequest.status, 200);
  const id = hostRequest.data.request.id;
  fs.writeFileSync(path.join(databaseDir, 'fail-writes'), '1');
  assert.equal((await request(`/api/admin/community-host-requests/${id}`, 'PATCH', { status: 'approved' })).status, 503);
  assert.equal((await request('/api/config')).data.config.preferences.communityHostApproved, false);
  assert.equal((await request('/api/user/settings', 'PATCH', { settings: { spinWheelMuted: 'false' } })).status, 503);
  fs.unlinkSync(path.join(databaseDir, 'fail-writes'));
  assert.equal((await request(`/api/admin/community-host-requests/${id}`, 'PATCH', { status: 'approved' })).status, 200);
  assert.equal((await request('/api/admin/config', 'PUT', { branding: { appName: 'Database Restored' } })).status, 200);
  assert.equal((await request('/api/user/settings', 'PATCH', { settings: { spinWheelMuted: 'false' } })).status, 200);
  const exited = new Promise(resolve => running.child.once('exit', resolve));
  running.child.kill('SIGTERM'); await exited;
  fs.rmSync(running.dataDir, { recursive: true, force: true });
  const resumed = await startTestServer(t, { ...options, dataDir: running.dataDir });
  base = `http://127.0.0.1:${resumed.port}`;
  const restored = (await request('/api/config')).data;
  assert.equal(restored.storage.configDatabaseConnected, true);
  assert.equal(restored.config.branding.appName, 'Database Restored');
  assert.equal(restored.config.preferences.communityHostApproved, true);
  assert.equal((await request('/api/user/settings')).data.settings.spinWheelMuted, 'false');
});

async function securityRoom(socket, code = 'SEC123', hostId = 'security-host') {
  const identity = { actorToken: `${hostId}_actor_token_12345678901234567890`, actorPlayerId: hostId, actorPlayerName: hostId, authToken: `${code}_room_token_12345678901234567890` };
  const room = { code, host: hostId, roomType: 'private', participants: [{ id: hostId, name: hostId }], access: { privateSession: false }, hostSettings: { privateSession: false }, activityState: {}, currentActivity: null, created: Date.now(), lastUpdate: Date.now() };
  const result = await emitAck(socket, 'shared:set', { key: `room:${code}`, ...identity, value: JSON.stringify(room) });
  assert.equal(result.ok, true, result.error);
  return { key: `room:${code}`, identity, room: JSON.parse(result.value) };
}

async function securitySocket(t, port) {
  const socket = io(`http://127.0.0.1:${port}`, { transports: ['websocket'], forceNew: true, reconnection: false });
  t.after(() => socket.close());
  await new Promise((resolve, reject) => { socket.once('connect', resolve); socket.once('connect_error', reject); });
  return socket;
}

test('security: reconnecting guests cannot take the host name or host privileges', async t => {
  const running = await startTestServer(t), socket = await securitySocket(t, running.port);
  const { key, room } = await securityRoom(socket);
  const guest = { key, actorToken: 'security_guest_actor_12345678901234567890', playerId: 'security-guest', playerName: 'Guest' };
  assert.equal((await emitAck(socket, 'room:join', guest)).ok, true);
  const impersonation = await emitAck(socket, 'room:join', { ...guest, playerName: room.host });
  assert.equal(impersonation.ok, false);
  const current = JSON.parse((await emitAck(socket, 'shared:get', { key })).value);
  const deleted = await emitAck(socket, 'shared:delete', { key, actorToken: guest.actorToken, actorPlayerId: guest.playerId });
  assert.equal(deleted.ok, false);
  assert.equal(current.participants.find(player => player.id === guest.playerId).name, 'Guest');
});

test('security: private-room conversion cannot bypass community host approval', async t => {
  const running = await startTestServer(t), socket = await securitySocket(t, running.port);
  const { key, identity, room } = await securityRoom(socket);
  const converted = await emitAck(socket, 'shared:set', { key, ...identity, value: JSON.stringify({ ...room, roomType: 'community', communityTitle: 'Unapproved room' }) });
  assert.equal(converted.ok, false);
  const adminConversion = await emitAck(socket, 'shared:set', { key, ...identity, adminToken: 'integration-admin-token', value: JSON.stringify({ ...room, roomType: 'community', communityTitle: 'Approved room' }) });
  assert.equal(adminConversion.ok, true, adminConversion.error);
});

test('security: another room cannot delete a DJ file through its library or room cleanup', async t => {
  const running = await startTestServer(t), socket = await securitySocket(t, running.port);
  await securityRoom(socket, 'VICT12', 'victim-host');
  const attacker = await securityRoom(socket, 'ATCK12', 'attacker-host');
  const dir = path.join(running.dataDir, 'dj-library'); fs.mkdirSync(dir, { recursive: true });
  const storageKey = 'VICT12_dj_1700000000000_1234abcd.mp3', file = path.join(dir, storageKey);
  fs.writeFileSync(file, Buffer.from('ID3 victim audio'));
  const forged = { id: 'forged', name: 'Forged', url: `/media/dj/${storageKey}`, storageKey };
  const updated = await emitAck(socket, 'shared:set', { key: attacker.key, ...attacker.identity, value: JSON.stringify({ ...attacker.room, activityState: { trackLibrary: [forged] } }) });
  assert.equal(updated.ok, true);
  const deleted = await fetch(`http://127.0.0.1:${running.port}/api/dj/library/forged?roomCode=ATCK12`, { method: 'DELETE', headers: { 'x-player-name': attacker.identity.actorPlayerName, 'x-player-id': attacker.identity.actorPlayerId, 'x-actor-token': attacker.identity.actorToken } });
  assert.equal(deleted.status, 403);
  assert.equal(fs.existsSync(file), true);
  assert.equal((await emitAck(socket, 'shared:delete', { key: attacker.key, ...attacker.identity })).ok, true);
  assert.equal(fs.existsSync(file), true);
});

test('security: malformed realtime arguments and coercion objects do not crash the server', async t => {
  const running = await startTestServer(t), socket = await securitySocket(t, running.port);
  socket.emit('shared:get', {}, { fake: 'acknowledgement' });
  await new Promise(resolve => setTimeout(resolve, 100));
  assert.equal(running.child.exitCode, null, 'fake acknowledgements must not terminate the process');
  const malformed = await emitAck(socket, 'shared:get', { key: { toString: null } });
  assert.equal(malformed.ok, false);
  const badIdentity = await emitAck(socket, 'room:join', { key: 'room:SEC123', actorToken: { toString: null } });
  assert.equal(badIdentity.ok, false);
  assert.equal((await fetch(`http://127.0.0.1:${running.port}/healthz`)).status, 200);
});

test('security: private DJ media requires room access, keeps Range support, and is never public-cacheable', async t => {
  const running = await startTestServer(t), socket = await securitySocket(t, running.port);
  const { key, identity, room } = await securityRoom(socket, 'PRIV12');
  const privateRoom = await emitAck(socket, 'shared:set', { key, ...identity, value: JSON.stringify({ ...room, access: { privateSession: true }, hostSettings: { privateSession: true } }) });
  assert.equal(privateRoom.ok, true);
  const dir = path.join(running.dataDir, 'dj-library'); fs.mkdirSync(dir, { recursive: true });
  const fileName = 'PRIV12_dj_1700000000000_1234abcd.mp3';
  fs.writeFileSync(path.join(dir, fileName), Buffer.from('ID3 private test audio'));
  const url = `http://127.0.0.1:${running.port}/media/dj/${fileName}`;
  assert.equal((await fetch(url)).status, 403);
  assert.equal((await fetch(`${url}?roomToken=incorrect`)).status, 403);
  const authorized = await fetch(`${url}?roomToken=${identity.authToken}`, { headers: { Range: 'bytes=0-2' } });
  assert.equal(authorized.status, 206);
  assert.equal(await authorized.text(), 'ID3');
  assert.match(authorized.headers.get('cache-control'), /private.*no-store/);
  assert.equal(authorized.headers.get('x-content-type-options'), 'nosniff');
});

test('security: hostile browser origins cannot open WebSocket connections', async t => {
  const running = await startTestServer(t);
  const socket = io(`http://127.0.0.1:${running.port}`, { transports: ['websocket'], extraHeaders: { Origin: 'https://untrusted.invalid' }, reconnection: false });
  t.after(() => socket.close());
  await new Promise((resolve, reject) => { socket.once('connect_error', resolve); socket.once('connect', () => reject(new Error('Untrusted origin was accepted'))); });
  const sameOrigin = io(`http://127.0.0.1:${running.port}`, { transports: ['websocket'], extraHeaders: { Origin: `http://127.0.0.1:${running.port}` }, reconnection: false });
  t.after(() => sameOrigin.close());
  await new Promise((resolve, reject) => { sameOrigin.once('connect', resolve); sameOrigin.once('connect_error', reject); });
});

test('card tables deal all three games privately, authenticate moves, reject shared-state edits and deduplicate actions', async t => {
  const running = await startTestServer(t);
  const hostSocket = await securitySocket(t, running.port), guestSocket = await securitySocket(t, running.port), spectatorSocket = await securitySocket(t, running.port);
  for (const [index, type] of ['blackjack', 'five-card-draw', 'texas-holdem'].entries()) {
    const { key, identity, room } = await securityRoom(hostSocket, `CARD0${index}`);
    const guest = { actorToken: 'private_card_guest_actor_1234567890123456789', actorPlayerId: 'card-guest' };
    const spectator = { actorToken: 'private_card_watcher_actor_1234567890123456789', actorPlayerId: 'card-watcher' };
    for (const [socket, who, name] of [[guestSocket, guest, 'Card Guest'], [spectatorSocket, spectator, 'Watcher']]) assert.equal((await emitAck(socket,'room:join',{ key, actorToken: who.actorToken, playerId: who.actorPlayerId, playerName: name })).ok,true);
    let current = JSON.parse((await emitAck(hostSocket,'shared:get',{key})).value);
    const opened = await emitAck(hostSocket,'shared:set',{key,...identity,value:JSON.stringify({...current,currentActivity:type,activityState:{deck:['forged'],hands:{}}})});
    assert.equal(opened.ok,true,opened.error); current=JSON.parse(opened.value);
    const act = async(socket, actor, action, extra={}) => {
      const latest=JSON.parse((await emitAck(socket,'shared:get',{key})).value).activityState;
      return emitAck(socket,'cards:action',{key,...actor,tableId:latest.id,handId:latest.handId,version:latest.version,actionId:require('node:crypto').randomUUID(),action,...extra});
    };
    assert.equal((await act(hostSocket,identity,'join')).ok,true);
    assert.equal((await act(guestSocket,guest,'join')).ok,true);
    let view=await emitAck(hostSocket,'cards:view',{key,...identity});assert.equal(view.ok,true);
    const start=await act(hostSocket,identity,'deal');assert.equal(start.ok,true,start.error);
    view=await emitAck(hostSocket,'cards:view',{key,...identity});
    const guestView=await emitAck(guestSocket,'cards:view',{key,...guest});
    assert.equal(view.private.cards.length,type==='five-card-draw'?5:2);
    assert.equal(guestView.private.cards.length,type==='five-card-draw'?5:2);
    const watcher=await emitAck(spectatorSocket,'cards:view',{key,...spectator});assert.deepEqual(watcher.private.cards,[]);
    const theft=await emitAck(spectatorSocket,'cards:view',{key,actorPlayerId:identity.actorPlayerId,actorToken:spectator.actorToken});assert.equal(theft.ok,false);
    const publicText=(await emitAck(hostSocket,'shared:get',{key})).value;
    const publicRoom=JSON.parse(publicText);assert.equal(Object.hasOwn(publicRoom.activityState,'deck'),false);assert.equal(Object.hasOwn(publicRoom.activityState,'hands'),false);
    if(publicRoom.activityState.phase==='playing') for(const card of [...view.private.cards,...guestView.private.cards]) assert.equal(publicText.includes(JSON.stringify(card)),false);
    const forged=await emitAck(hostSocket,'shared:set',{key,...identity,value:JSON.stringify({...publicRoom,activityState:{...publicRoom.activityState,pot:99999}})});assert.equal(forged.ok,false);
    const hostPrivate=await emitAck(hostSocket,'cards:view',{key,...identity,playerId:guest.actorPlayerId});assert.equal(hostPrivate.private.playerId,identity.actorPlayerId);
    let snapshot=JSON.parse((await emitAck(hostSocket,'shared:get',{key})).value).activityState;
    if(snapshot.phase==='playing') {
      const wrongActor=snapshot.turnId===identity.actorPlayerId?guest:identity;
      const wrongSocket=snapshot.turnId===identity.actorPlayerId?guestSocket:hostSocket;
      assert.equal((await act(wrongSocket,wrongActor,type==='blackjack'?'stand':'fold')).ok,false);
      const duplicateId=require('node:crypto').randomUUID();
      const actor=snapshot.turnId===identity.actorPlayerId?identity:guest, socket=snapshot.turnId===identity.actorPlayerId?hostSocket:guestSocket;
      const payload={key,...actor,tableId:snapshot.id,handId:snapshot.handId,version:snapshot.version,actionId:duplicateId,action:type==='blackjack'?'stand':'fold'};
      const first=await emitAck(socket,'cards:action',payload);assert.equal(first.ok,true,first.error);
      const second=await emitAck(socket,'cards:action',payload);assert.equal(second.ok,true,second.error);
      assert.equal(JSON.parse(first.value).activityState.version,JSON.parse(second.value).activityState.version);
      const stale=await emitAck(socket,'cards:action',{...payload,actionId:require('node:crypto').randomUUID()});assert.equal(stale.ok,false);
    }
    // The undealt deck remains private; Hold’em reveals all dealt hands only after completion.
    for(let step=0;step<40;step++) {
      snapshot=JSON.parse((await emitAck(hostSocket,'shared:get',{key})).value).activityState;
      if(snapshot.phase!=='playing')break;
      const actor=snapshot.turnId===identity.actorPlayerId?identity:guest, socket=snapshot.turnId===identity.actorPlayerId?hostSocket:guestSocket;
      const own=await emitAck(socket,'cards:view',{key,...actor});const legal=own.private.legal;
      const action=type==='blackjack'?'stand':legal.draw?'draw':legal.check?'check':'call';
      const result=await act(socket,actor,action,{indices:[]});assert.equal(result.ok,true,result.error);
    }
    snapshot=JSON.parse((await emitAck(hostSocket,'shared:get',{key})).value).activityState;
    assert.equal(snapshot.phase,'settled');
    if(type!=='blackjack')assert.equal(snapshot.players.reduce((sum,p)=>sum+p.stack,0),2000);
    assert.equal(snapshot.deck,undefined);
    const privateFile=path.join(running.dataDir,'private-card-tables',`${key.slice(5)}.json`);assert.equal(fs.statSync(privateFile).mode&0o777,0o600);
    const closing=JSON.parse((await emitAck(hostSocket,'shared:get',{key})).value);
    assert.equal((await emitAck(hostSocket,'shared:set',{key,...identity,value:JSON.stringify({...closing,currentActivity:null,activityState:{}})})).ok,true);
    const bank=JSON.parse(fs.readFileSync(privateFile,'utf8'));assert.equal(bank.type,'bankroll');assert.deepEqual(bank.players,[]);assert.equal(bank.deck,undefined);assert.equal((await emitAck(hostSocket,'cards:view',{key,...identity})).ok,false);
  }
});

test('private card tables recover hands, chip totals, pauses and action IDs after a server restart', async t => {
  const running=await startTestServer(t);let socket=await securitySocket(t,running.port);const guestSocket=await securitySocket(t,running.port);
  const {key,identity}=await securityRoom(socket,'RECA12');
  const guest={actorPlayerId:'recover-guest',actorToken:'recover_card_guest_actor_12345678901234567890'};
  assert.equal((await emitAck(socket,'room:join',{key,actorToken:guest.actorToken,playerId:guest.actorPlayerId,playerName:'Recover Guest'})).ok,true);
  let room=JSON.parse((await emitAck(socket,'shared:get',{key})).value);
  assert.equal((await emitAck(socket,'shared:set',{key,...identity,value:JSON.stringify({...room,currentActivity:'texas-holdem',activityState:{}})})).ok,true);
  const action=async(actor,name,extra={})=>{const g=JSON.parse((await emitAck(socket,'shared:get',{key})).value).activityState;return emitAck(actor.actorPlayerId===guest.actorPlayerId?guestSocket:socket,'cards:action',{key,...actor,tableId:g.id,handId:g.handId,version:g.version,actionId:require('node:crypto').randomUUID(),action:name,...extra});};
  await action(identity,'join');await action(guest,'join');await action(identity,'deal');
  const pauseId=require('node:crypto').randomUUID();const g=JSON.parse((await emitAck(socket,'shared:get',{key})).value).activityState;
  const pausePayload={key,...identity,tableId:g.id,handId:g.handId,version:g.version,actionId:pauseId,action:'pause'};
  assert.equal((await emitAck(socket,'cards:action',pausePayload)).ok,true);
  const privateBefore=(await emitAck(socket,'cards:view',{key,...identity})).private;
  const exited=new Promise(resolve=>running.child.once('exit',resolve));socket.close();guestSocket.close();running.child.kill('SIGTERM');await exited;
  const resumed=await startTestServer(t,{dataDir:running.dataDir});socket=await securitySocket(t,resumed.port);
  const restored=await emitAck(socket,'cards:view',{key,...identity});assert.equal(restored.ok,true,restored.error);
  assert.deepEqual(restored.private.cards,privateBefore.cards);const publicRestored=JSON.parse(restored.value).activityState;
  assert.equal(publicRestored.paused,true);assert.equal(publicRestored.pot,30);assert.equal(publicRestored.handId,privateBefore.handId);
  const duplicate=await emitAck(socket,'cards:action',pausePayload);assert.equal(duplicate.ok,true,duplicate.error);
  assert.equal(JSON.parse(duplicate.value).activityState.paused,true);
  assert.equal((await action(identity,'resume')).ok,true);
});

test('card actions do not spend chips when database persistence fails, and a retried action commits once', async t => {
  const databaseDir=fs.mkdtempSync(path.join(os.tmpdir(),'team-builder-private-card-db-'));t.after(()=>fs.rmSync(databaseDir,{recursive:true,force:true}));
  const options={preload:path.join(__dirname,'fixtures/settings-database.fixture'),env:{TEST_SETTINGS_DB_DIR:databaseDir,DB_HOST:'test-private-database.invalid'}};
  const running=await startTestServer(t,options),socket=await securitySocket(t,running.port),guestSocket=await securitySocket(t,running.port);
  const {key,identity}=await securityRoom(socket,'DBCA12');
  const guest={actorPlayerId:'database-guest',actorToken:'database_card_guest_actor_12345678901234567890'};
  await emitAck(guestSocket,'room:join',{key,playerId:guest.actorPlayerId,playerName:'Database Guest',actorToken:guest.actorToken});
  const initial=JSON.parse((await emitAck(socket,'shared:get',{key})).value);
  assert.equal((await emitAck(socket,'shared:set',{key,...identity,value:JSON.stringify({...initial,currentActivity:'texas-holdem',activityState:{}})})).ok,true);
  const act=async(client,actor,action)=>{const game=JSON.parse((await emitAck(client,'shared:get',{key})).value).activityState;return emitAck(client,'cards:action',{key,...actor,tableId:game.id,handId:game.handId,version:game.version,actionId:require('node:crypto').randomUUID(),action});};
  await act(socket,identity,'join');await act(guestSocket,guest,'join');await act(socket,identity,'deal');
  const before=JSON.parse((await emitAck(socket,'shared:get',{key})).value).activityState;
  const payload={key,...identity,tableId:before.id,handId:before.handId,version:before.version,actionId:require('node:crypto').randomUUID(),action:'call'};
  const privateFile=path.join(databaseDir,`private_cards:${key.slice(5)}.json`),secretBefore=fs.readFileSync(privateFile,'utf8');
  fs.writeFileSync(path.join(databaseDir,'fail-writes'),'1');
  const failed=await emitAck(socket,'cards:action',payload);assert.equal(failed.ok,false);
  const after=JSON.parse((await emitAck(socket,'shared:get',{key})).value).activityState;
  assert.deepEqual(after,before);assert.equal(fs.readFileSync(privateFile,'utf8'),secretBefore);
  fs.unlinkSync(path.join(databaseDir,'fail-writes'));
  const retry=await emitAck(socket,'cards:action',payload);assert.equal(retry.ok,true,retry.error);
  const committed=JSON.parse(retry.value).activityState;assert.equal(committed.players.find(p=>p.id===identity.actorPlayerId).stack,980);
  const duplicate=await emitAck(socket,'cards:action',payload);assert.equal(duplicate.ok,true);assert.equal(JSON.parse(duplicate.value).activityState.version,committed.version);
});

test('an overdue private card turn settles once after restart without exposing the deck', async t => {
  const running=await startTestServer(t),socket=await securitySocket(t,running.port),guestSocket=await securitySocket(t,running.port);
  const {key,identity}=await securityRoom(socket,'TIME12');const guest={actorPlayerId:'timeout-guest',actorToken:'timeout_card_guest_actor_12345678901234567890'};
  await emitAck(guestSocket,'room:join',{key,playerId:guest.actorPlayerId,playerName:'Timeout Guest',actorToken:guest.actorToken});
  const room=JSON.parse((await emitAck(socket,'shared:get',{key})).value);
  await emitAck(socket,'shared:set',{key,...identity,value:JSON.stringify({...room,currentActivity:'texas-holdem',activityState:{}})});
  for(const [client,actor,action] of [[socket,identity,'join'],[guestSocket,guest,'join'],[socket,identity,'deal']]){
    const g=JSON.parse((await emitAck(client,'shared:get',{key})).value).activityState;
    assert.equal((await emitAck(client,'cards:action',{key,...actor,tableId:g.id,handId:g.handId,version:g.version,actionId:require('node:crypto').randomUUID(),action})).ok,true);
  }
  const exited=new Promise(resolve=>running.child.once('exit',resolve));socket.close();guestSocket.close();running.child.kill('SIGTERM');await exited;
  const file=path.join(running.dataDir,'private-card-tables',`${key.slice(5)}.json`),game=JSON.parse(fs.readFileSync(file,'utf8'));game.deadline=Date.now()-5000;fs.writeFileSync(file,JSON.stringify(game),{mode:0o600});
  const resumed=await startTestServer(t,{dataDir:running.dataDir}),reconnected=await securitySocket(t,resumed.port);
  const view=await emitAck(reconnected,'cards:view',{key,...identity});assert.equal(view.ok,true,view.error);
  const settled=JSON.parse(view.value).activityState;assert.equal(settled.phase,'settled');assert.equal(settled.pot,0);assert.equal(settled.players.reduce((sum,p)=>sum+p.stack,0),2000);assert.equal(settled.deck,undefined);
  const again=await emitAck(reconnected,'cards:view',{key,...identity});assert.deepEqual(JSON.parse(again.value).activityState.results,settled.results);
});

test('reserved card seats cannot be hijacked after leaving, being removed, or losing roster metadata on restart', async t => {
  const running=await startTestServer(t);let hostSocket=await securitySocket(t,running.port),guestSocket=await securitySocket(t,running.port);
  const {key,identity}=await securityRoom(hostSocket,'SECR12');
  const guest={actorPlayerId:'protected-card-guest',actorToken:'protected_card_guest_actor_12345678901234567890'};
  const join=async(client,token)=>emitAck(client,'room:join',{key,playerId:guest.actorPlayerId,playerName:'Protected Guest',actorToken:token});
  assert.equal((await join(guestSocket,guest.actorToken)).ok,true);
  let room=JSON.parse((await emitAck(hostSocket,'shared:get',{key})).value);
  assert.equal((await emitAck(hostSocket,'shared:set',{key,...identity,value:JSON.stringify({...room,currentActivity:'texas-holdem',activityState:{}})})).ok,true);
  for(const [client,actor,action] of [[hostSocket,identity,'join'],[guestSocket,guest,'join'],[hostSocket,identity,'deal']]){
    const g=JSON.parse((await emitAck(client,'shared:get',{key})).value).activityState;
    const result=await emitAck(client,'cards:action',{key,...actor,tableId:g.id,handId:g.handId,version:g.version,actionId:require('node:crypto').randomUUID(),action});assert.equal(result.ok,true,result.error);
  }
  const before=(await emitAck(guestSocket,'cards:view',{key,...guest})).private.cards;
  assert.equal((await emitAck(guestSocket,'room:leave',{key,...guest})).ok,true);
  assert.equal((await join(hostSocket,'attacker_card_token_1234567890123456789012345')).ok,false);
  assert.equal((await join(guestSocket,guest.actorToken)).ok,true);
  assert.deepEqual((await emitAck(guestSocket,'cards:view',{key,...guest})).private.cards,before);
  room=JSON.parse((await emitAck(hostSocket,'shared:get',{key})).value);
  assert.equal((await emitAck(hostSocket,'shared:set',{key,...identity,value:JSON.stringify({...room,participants:room.participants.filter(p=>p.id!==guest.actorPlayerId)})})).ok,true);
  const exited=new Promise(resolve=>running.child.once('exit',resolve));hostSocket.close();guestSocket.close();running.child.kill('SIGTERM');await exited;
  const metaFile=path.join(running.dataDir,'room-meta.json'),meta=JSON.parse(fs.readFileSync(metaFile,'utf8'));delete meta[key].actorTokens[guest.actorPlayerId];fs.writeFileSync(metaFile,JSON.stringify(meta));
  const resumed=await startTestServer(t,{dataDir:running.dataDir});hostSocket=await securitySocket(t,resumed.port);guestSocket=await securitySocket(t,resumed.port);
  assert.equal((await join(hostSocket,'attacker_card_token_1234567890123456789012345')).ok,false);
  assert.equal((await join(guestSocket,guest.actorToken)).ok,true);
  const restored=await emitAck(guestSocket,'cards:view',{key,...guest});assert.equal(restored.ok,true,restored.error);assert.deepEqual(restored.private.cards,before);
});

test('house poker plays server turns, pauses safely and reveals the winning house hand without exposing the deck', async t => {
  const running=await startTestServer(t),socket=await securitySocket(t,running.port);
  const waitFor=async(key,predicate)=>{for(let i=0;i<80;i++){const room=JSON.parse((await emitAck(socket,'shared:get',{key})).value);if(predicate(room.activityState))return room.activityState;await new Promise(resolve=>setTimeout(resolve,100));}throw new Error('House turn did not advance');};
  for(const [index,type] of ['five-card-draw','texas-holdem'].entries()){
    const {key,identity,room}=await securityRoom(socket,`HOU0${index}1`);
    assert.equal((await emitAck(socket,'shared:set',{key,...identity,value:JSON.stringify({...room,currentActivity:type,activityState:{}})})).ok,true);
    const action=async(name,extra={})=>{const g=JSON.parse((await emitAck(socket,'shared:get',{key})).value).activityState;return emitAck(socket,'cards:action',{key,...identity,tableId:g.id,handId:g.handId,version:g.version,actionId:require('node:crypto').randomUUID(),action:name,...extra});};
    const started=await action('house');assert.equal(started.ok,true,started.error);
    let g=JSON.parse(started.value).activityState,house=g.players.find(p=>p.isHouse);
    assert.equal(g.players.length,2);assert.ok(g.deadline-Date.now()>58000);
    assert.equal((await emitAck(socket,'cards:view',{key,actorPlayerId:house.id,actorToken:identity.actorToken})).ok,false);
    assert.equal((await action('call')).ok,true);
    assert.equal((await action('pause')).ok,true);
    const paused=JSON.parse((await emitAck(socket,'shared:get',{key})).value).activityState;
    await new Promise(resolve=>setTimeout(resolve,1400));
    const stillPaused=JSON.parse((await emitAck(socket,'shared:get',{key})).value).activityState;
    assert.equal(stillPaused.version,paused.version);assert.equal(stillPaused.turnId,house.id);
    assert.equal((await action('resume')).ok,true);
    for(let step=0;step<10;step++){
      g=await waitFor(key,game=>game.phase==='settled'||game.turnId===identity.actorPlayerId);
      if(g.phase==='settled')break;
      const view=await emitAck(socket,'cards:view',{key,...identity});
      const response=await action(view.private.legal.draw?'draw':'fold',{indices:[]});assert.equal(response.ok,true,response.error);
    }
    g=JSON.parse((await emitAck(socket,'shared:get',{key})).value).activityState;
    assert.equal(g.phase,'settled');assert.equal(g.results[0].playerId,house.id);
    assert.equal(g.players.find(p=>p.isHouse).shownCards.length,type==='five-card-draw'?5:2);
    assert.equal(g.players.find(p=>p.id===identity.actorPlayerId).shownCards.length,type==='texas-holdem'?2:0);assert.equal(g.deck,undefined);
    assert.equal(g.players.reduce((sum,p)=>sum+p.stack,0),2000);
  }
});

test('house seats and paused computer turns survive restart without requiring human room credentials', async t => {
  const running=await startTestServer(t);let socket=await securitySocket(t,running.port);
  const {key,identity,room}=await securityRoom(socket,'HREC12');
  await emitAck(socket,'shared:set',{key,...identity,value:JSON.stringify({...room,currentActivity:'texas-holdem',activityState:{}})});
  const action=async(name)=>{const g=JSON.parse((await emitAck(socket,'shared:get',{key})).value).activityState;return emitAck(socket,'cards:action',{key,...identity,tableId:g.id,handId:g.handId,version:g.version,actionId:require('node:crypto').randomUUID(),action:name});};
  assert.equal((await action('house')).ok,true);assert.equal((await action('call')).ok,true);assert.equal((await action('pause')).ok,true);
  const before=JSON.parse((await emitAck(socket,'shared:get',{key})).value).activityState;
  const exited=new Promise(resolve=>running.child.once('exit',resolve));socket.close();running.child.kill('SIGTERM');await exited;
  const resumed=await startTestServer(t,{dataDir:running.dataDir});socket=await securitySocket(t,resumed.port);
  const view=await emitAck(socket,'cards:view',{key,...identity});assert.equal(view.ok,true,view.error);
  const restored=JSON.parse(view.value).activityState;assert.equal(restored.paused,true);assert.equal(restored.handId,before.handId);assert.equal(restored.players.find(p=>p.isHouse).away,false);
  assert.equal((await action('resume')).ok,true);
  for(let i=0;i<50;i++){const g=JSON.parse((await emitAck(socket,'shared:get',{key})).value).activityState;if(g.phase==='settled'||g.turnId===identity.actorPlayerId){assert.ok(g.version>restored.version);return;}await new Promise(resolve=>setTimeout(resolve,100));}
  assert.fail('Computer turn did not resume');
});

test('shared card bankrolls carry winnings and top-ups across games, lobby visits and server restarts', async t => {
  const running=await startTestServer(t); let socket=await securitySocket(t,running.port), guestSocket=await securitySocket(t,running.port);
  const {key,identity}=await securityRoom(socket,'CHIPS1');
  const guest={actorPlayerId:'chips-guest',actorToken:'shared_chips_guest_actor_12345678901234567890'};
  assert.equal((await emitAck(guestSocket,'room:join',{key,actorToken:guest.actorToken,playerId:guest.actorPlayerId,playerName:'Guest'})).ok,true);
  const room=async()=>JSON.parse((await emitAck(socket,'shared:get',{key})).value);
  const open=async type=>{
    const current=await room();
    const result=await emitAck(socket,'shared:set',{key,...identity,value:JSON.stringify({...current,currentActivity:type,activityState:{}})});
    assert.equal(result.ok,true,result.error);
  };
  const action=async(actor,name,extra={})=>{
    const game=(await room()).activityState;
    return emitAck(actor===guest?guestSocket:socket,'cards:action',{key,...actor,tableId:game.id,handId:game.handId,version:game.version,actionId:require('node:crypto').randomUUID(),action:name,...extra});
  };
  const expected=new Map([[identity.actorPlayerId,1000],[guest.actorPlayerId,1000]]);
  for(const type of ['texas-holdem','five-card-draw','blackjack']) {
    await open(type);
    for(const actor of [identity,guest]) {
      const joined=await action(actor,'join'); assert.equal(joined.ok,true,joined.error);
      assert.equal(JSON.parse(joined.value).activityState.players.find(p=>p.id===actor.actorPlayerId).stack,expected.get(actor.actorPlayerId));
    }
    assert.equal((await action(guest,'add-chips',{playerId:identity.actorPlayerId,amount:500})).ok,false);
    const credited=await action(guest,'add-chips',{amount:500}); assert.equal(credited.ok,true,credited.error);
    expected.set(guest.actorPlayerId,expected.get(guest.actorPlayerId)+500);
    const creditedHost=await action(identity,'add-chips',{playerId:guest.actorPlayerId,amount:200}); assert.equal(creditedHost.ok,true,creditedHost.error);
    expected.set(guest.actorPlayerId,expected.get(guest.actorPlayerId)+200);
    const beforeDeal=(await room()).activityState;
    assert.equal(beforeDeal.chipBalances.find(b=>b.playerId===guest.actorPlayerId).stack,expected.get(guest.actorPlayerId));
    assert.equal((await action(identity,'deal')).ok,true);
    for(let step=0;step<30;step++) {
      const game=(await room()).activityState;
      if(game.phase==='settled') break;
      assert.equal((await action(identity,'add-chips',{amount:100})).ok,false);
      const actor=game.turnId===identity.actorPlayerId?identity:guest;
      const result=await action(actor,type==='blackjack'?'stand':'fold'); assert.equal(result.ok,true,result.error);
    }
    const completed=(await room()).activityState; assert.equal(completed.phase,'settled');
    if(type==='texas-holdem') assert.ok(completed.players.every(p=>p.shownCards.length===2));
    for(const p of completed.players) expected.set(p.id,p.stack);
    await open(null);
    const stored=JSON.parse(fs.readFileSync(path.join(running.dataDir,'private-card-tables',`${key.slice(5)}.json`),'utf8'));
    assert.equal(stored.deck,undefined); assert.deepEqual(stored.players,[]);
    assert.equal(stored.chipBalances[guest.actorPlayerId].stack,expected.get(guest.actorPlayerId));
  }
  const stopped=new Promise(resolve=>running.child.once('exit',resolve)); running.child.kill('SIGTERM'); await stopped;
  const restarted=await startTestServer(t,{dataDir:running.dataDir});
  socket=await securitySocket(t,restarted.port); guestSocket=await securitySocket(t,restarted.port);
  await open('texas-holdem');
  for(const actor of [identity,guest]) {
    const result=await action(actor,'join'); assert.equal(result.ok,true,result.error);
    assert.equal(JSON.parse(result.value).activityState.players.find(p=>p.id===actor.actorPlayerId).stack,expected.get(actor.actorPlayerId));
  }
  // Leaving and rejoining a seat cannot mint a fresh starting balance.
  assert.equal((await action(guest,'leave')).ok,true);
  const joined=await action(guest,'join'); assert.equal(joined.ok,true,joined.error);
  assert.equal(JSON.parse(joined.value).activityState.players.find(p=>p.id===guest.actorPlayerId).stack,expected.get(guest.actorPlayerId));
  // A top-up action identifier can only commit once.
  const current=(await room()).activityState;
  const payload={key,...guest,tableId:current.id,handId:current.handId,version:current.version,actionId:require('node:crypto').randomUUID(),action:'add-chips',amount:500};
  const first=await emitAck(guestSocket,'cards:action',payload), duplicate=await emitAck(guestSocket,'cards:action',payload);
  assert.equal(first.ok,true,first.error); assert.equal(duplicate.ok,true,duplicate.error);
  assert.equal(JSON.parse(duplicate.value).activityState.players.find(p=>p.id===guest.actorPlayerId).stack,expected.get(guest.actorPlayerId)+500);
});

async function reviewSession(t, activity, activityState = {}, env = {}) {
  const server = await startTestServer(t, { env });
  const key = 'room:FIX123';
  const clients = await Promise.all(['Host', 'Guest', 'Watcher'].map(async (name, index) => {
    const socket = io(`http://127.0.0.1:${server.port}`, { transports: ['websocket'], forceNew: true });
    t.after(() => socket.close());
    await new Promise((resolve, reject) => { socket.once('connect', resolve); socket.once('connect_error', reject); });
    const auth = { key, actorPlayerId: `person-${index}`, actorToken: `${name}_`.padEnd(64, 'x'), actorPlayerName: name };
    return { socket, auth, name, send: (event, extra = {}) => emitAck(socket, event, { ...auth, ...extra }) };
  }));
  const [host, guest, watcher] = clients;
  const initial = { code: 'FIX123', host: 'Host', participants: [{ id: host.auth.actorPlayerId, name: 'Host' }], currentActivity: activity,
    activityState, hostSettings: {}, access: {}, created: Date.now(), lastUpdate: Date.now() };
  const created = await host.send('shared:set', { value: JSON.stringify(initial) });
  assert.equal(created.ok, true, created.error);
  for (const client of [guest, watcher]) {
    const joined = await client.send('room:join', { playerId: client.auth.actorPlayerId, playerName: client.name });
    assert.equal(joined.ok, true, joined.error);
  }
  for (const client of clients) assert.equal((await client.send('room:subscribe')).ok, true);
  const load = async (client = host) => JSON.parse((await client.send('shared:get')).value);
  return { ...server, clients, host, guest, watcher, key, load };
}

test('review: simultaneous trivia answers merge, scoring is authoritative and stale rounds cannot submit', async t => {
  const questions = [
    { q: 'First?', opts: ['A', 'B', 'C', 'D'], ans: 1, tip: 'private explanation' },
    { q: 'Second?', opts: ['E', 'F', 'G', 'H'], ans: 2 }
  ];
  const { host, guest, watcher, load } = await reviewSession(t, 'lightning-trivia', { questions });
  let room = await load();
  const round = { gameId: room.activityState.id, currentQ: 0 };
  const privateView = await load(guest);
  assert.equal(privateView.activityState.questions[0].ans, undefined);
  assert.equal(privateView.activityState.questions[0].tip, undefined);
  const forged = await guest.send('shared:set', { value: JSON.stringify({ ...privateView, activityState: { ...privateView.activityState, revealed: true, scores: { Guest: 999999 }, answers: { Host: 1 } } }) });
  assert.equal(forged.ok, false);
  const answers = await Promise.all([guest, watcher].map(client => client.send('trivia:action', { ...round, action: 'answer', option: 1, answerTime: -500, playerName: 'Host' })));
  assert.ok(answers.every(result => result.ok));
  room = await load();
  assert.deepEqual(room.activityState.answers, { Guest: 1, Watcher: 1 });
  assert.equal((await guest.send('trivia:action', { ...round, action: 'reveal' })).ok, false);
  room = JSON.parse((await host.send('trivia:action', { ...round, action: 'reveal' })).value);
  assert.ok(room.activityState.scores.Guest >= 1000 && room.activityState.scores.Guest <= 2000);
  const score = room.activityState.scores.Guest;
  const replay = await host.send('trivia:action', { ...round, action: 'reveal' });
  assert.equal(JSON.parse(replay.value).activityState.scores.Guest, score);
  const revealed = await load(guest);
  assert.equal(revealed.activityState.questions[0].ans, 1);
  assert.equal(revealed.activityState.questions[1].ans, undefined);
  assert.equal((await host.send('trivia:action', { ...round, action: 'next' })).ok, true);
  assert.equal((await guest.send('trivia:action', { ...round, action: 'answer', option: 1 })).ok, false);
  const subscribed = await guest.send('room:subscribe');
  assert.equal(JSON.parse(subscribed.value).activityState.currentQ, 1);
});

test('review: survey secrets stay out of guest reads, acknowledgements and live broadcasts', async t => {
  const questions = [{ prompt: 'Private prompt', answers: [{ text: 'Secret answer alpha', points: 60, aliases: ['private alias'] }, { text: 'Secret answer beta', points: 40 }] }];
  const { host, guest, watcher, load, key, port } = await reviewSession(t, 'survey-clash', { questions });
  const game = (await load()).activityState;
  const guestRoom = await load(guest);
  assert.equal(JSON.stringify(guestRoom).includes('Secret answer'), false);
  assert.equal(JSON.stringify(guestRoom).includes('private alias'), false);
  const anonymous = io(`http://127.0.0.1:${port}`, { transports: ['websocket'], forceNew: true });
  t.after(() => anonymous.close());
  await new Promise((resolve, reject) => { anonymous.once('connect', resolve); anonymous.once('connect_error', reject); });
  const anonymousView = await emitAck(anonymous, 'room:subscribe', key);
  assert.equal(JSON.stringify(anonymousView).includes('Secret answer'), false);
  const update = new Promise(resolve => guest.socket.once('shared:update', resolve));
  const named = await host.send('family-face-off:action', { action: 'names', gameId: game.id, roundIndex: 0, version: game.version, names: ['A', 'B'] });
  assert.equal(named.ok, true);
  assert.equal(JSON.stringify(await update).includes('Secret answer'), false);
  const picked = await watcher.send('family-face-off:action', { action: 'team', gameId: game.id, roundIndex: 0, version: JSON.parse(named.value).activityState.version, team: 1 });
  assert.equal(picked.ok, true);
  assert.equal(JSON.stringify(picked).includes('Secret answer'), false);
});

test('review: Battleship validates fleets and turns and never shares an opponent fleet', async t => {
  // Start with two captains, then add the spectator.
  const { host, guest, watcher, load } = await reviewSession(t, null);
  let room = await load();
  const started = await host.send('shared:set', { value: JSON.stringify({ ...room, currentActivity: 'battleship', activityState: {} }) });
  assert.equal(started.ok, true, started.error);
  const gameId = JSON.parse(started.value).activityState.id;
  const play = (client, action, extra = {}) => client.send('battleship:action', { gameId, action, ...extra });
  assert.equal((await play(guest, 'place', { shipId: 'carrier', row: -1, col: 0, horizontal: true })).ok, false);
  assert.equal((await play(guest, 'ready', { ready: true })).ok, false);
  assert.equal((await play(watcher, 'randomize')).ok, false);
  const deployed = await Promise.all([host, guest].map(client => play(client, 'randomize', { ready: true })));
  assert.ok(deployed.every(result => result.ok));
  const ownGuest = await load(guest);
  assert.equal(ownGuest.activityState.phase, 'battle');
  assert.equal(ownGuest.activityState.boards.Host.ships.every(ship => ship.cells.length === 0 && ship.row === -1), true);
  const ownHost = await load();
  assert.equal(ownHost.activityState.boards.Guest.ships.every(ship => !ship.cells.length), true);
  const observer = await load(watcher);
  assert.equal(Object.values(observer.activityState.boards).every(board => board.ships.every(ship => !ship.cells.length)), true);
  const hostControls = await host.send('shared:set', { value: JSON.stringify({ ...ownHost, hostSettings: { ...ownHost.hostSettings, voice: { enabled: false } } }) });
  assert.equal(hostControls.ok, true, 'host controls accept a redacted opponent fleet without replacing it');
  const target = ownGuest.activityState.boards.Guest.ships[0].cells[0];
  assert.equal((await play(guest, 'attack', target)).ok, false);
  const shot = await play(host, 'attack', { ...target, result: 'miss', winner: 'Host' });
  assert.equal(shot.ok, true, shot.error);
  assert.equal(JSON.parse(shot.value).activityState.lastShot.result, 'hit');
  assert.equal((await play(host, 'place', { shipId: 'carrier', row: 0, col: 0, horizontal: true })).ok, false);
  const forged = await guest.send('shared:set', { value: JSON.stringify({ ...ownGuest, activityState: { ...ownGuest.activityState, winner: 'Guest', phase: 'finished' } }) });
  assert.equal(forged.ok, false);
});

test('review: host reconnect renames preserve authority and abandoned hosts transfer after a grace period', async t => {
  const { host, guest, load } = await reviewSession(t, null, {}, { HOST_RECONNECT_GRACE_MS: '1000' });
  const rename = await host.send('room:join', { playerId: host.auth.actorPlayerId, playerName: 'Renamed host' });
  assert.equal(rename.ok, true);
  assert.equal(JSON.parse(rename.value).host, 'Renamed host');
  assert.equal(JSON.parse(rename.value).hostPlayerId, host.auth.actorPlayerId);
  let room = await load();
  const settings = await host.send('shared:set', { value: JSON.stringify({ ...room, maxParticipants: 12 }) });
  assert.equal(settings.ok, true, settings.error);
  host.socket.disconnect();
  await new Promise(resolve => setTimeout(resolve, 100));
  host.socket.connect();
  await new Promise(resolve => host.socket.once('connect', resolve));
  assert.equal((await host.send('room:subscribe')).ok, true);
  await new Promise(resolve => setTimeout(resolve, 1100));
  assert.equal((await load()).hostPlayerId, host.auth.actorPlayerId, 'reconnecting during the grace period keeps hosting');
  host.socket.disconnect();
  await new Promise(resolve => setTimeout(resolve, 1500));
  room = await load(guest);
  assert.equal(room.host, 'Guest');
  assert.equal(room.hostPlayerId, guest.auth.actorPlayerId);
  const updated = await guest.send('shared:set', { value: JSON.stringify({ ...room, maxParticipants: 14 }) });
  assert.equal(updated.ok, true, updated.error);
});

test('review: private Battleship fleets recover after restart without exposing opposing coordinates', async t => {
  const session = await reviewSession(t, null);
  const { host, guest, load, key, dataDir, child } = session;
  let room = await load();
  const started = await host.send('shared:set', { value: JSON.stringify({ ...room, currentActivity: 'battleship', activityState: {} }) });
  assert.equal(started.ok, true);
  const gameId = JSON.parse(started.value).activityState.id;
  for (const client of [host, guest]) {
    const result = await client.send('battleship:action', { gameId, action: 'randomize', ready: true });
    assert.equal(result.ok, true, result.error);
  }
  const guestFleet = (await load(guest)).activityState.boards.Guest.ships;
  const exited = new Promise(resolve => child.once('exit', resolve));
  child.kill('SIGTERM'); await exited;
  for (const client of session.clients) client.socket.close();
  for (const name of ['shared-state.json', 'room-meta.json']) assert.equal(fs.statSync(path.join(dataDir, name)).mode & 0o777, 0o600);
  const recovered = await startTestServer(t, { dataDir });
  const socket = io(`http://127.0.0.1:${recovered.port}`, { transports: ['websocket'], forceNew: true });
  t.after(() => socket.close());
  await new Promise((resolve, reject) => { socket.once('connect', resolve); socket.once('connect_error', reject); });
  room = JSON.parse((await emitAck(socket, 'shared:get', { ...guest.auth, key })).value);
  assert.equal(room.activityState.id, gameId);
  assert.deepEqual(room.activityState.boards.Guest.ships, guestFleet);
  assert.ok(room.activityState.boards.Host.ships.every(ship => ship.cells.length === 0));
  const target = guestFleet[0].cells[0];
  const shot = await emitAck(socket, 'battleship:action', { ...host.auth, gameId, action: 'attack', ...target });
  assert.equal(shot.ok, true, shot.error);
  assert.equal(JSON.parse(shot.value).activityState.lastShot.result, 'hit');
});

test('review: switching a public room to private removes subscribers without the room credential', async t => {
  const { host, guest, load } = await reviewSession(t, null);
  const room = await load();
  const update = new Promise(resolve => guest.socket.once('shared:update', resolve));
  const result = await host.send('shared:set', { authToken: 'private_room_credential_1234567890', value: JSON.stringify({
    ...room, access: { privateSession: true }, hostSettings: { privateSession: true }
  }) });
  assert.equal(result.ok, true, result.error);
  assert.equal((await update).value, null);
  const rejected = await guest.send('room:subscribe');
  assert.equal(rejected.code, 'ROOM_UNAVAILABLE');
  const accepted = await guest.send('room:subscribe', { authToken: 'private_room_credential_1234567890' });
  assert.equal(accepted.ok, true);
});
