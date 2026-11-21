const test = require('node:test');
const assert = require('node:assert/strict');
const Trivia = require('../lib/trivia');
const Battleship = require('../lib/battleship');
const { roomView } = require('../lib/room-views');
const questions = [{ q: 'Question', opts: ['A', 'B', 'C', 'D'], ans: 1 }];
const actor = (name, isHost = false) => ({ playerId: name, participant: { name }, isHost });

test('trivia timestamps come from the server and answer locks, deadlines and scoring are enforced', () => {
  let game = Trivia.create({ questions }); game.startTime = 1000;
  let room = { currentActivity: 'lightning-trivia', activityState: game, hostSettings: { allowAnswerChanges: false } };
  const payload = { gameId: game.id, currentQ: 0, option: 1, answerTime: -1000 };
  game = Trivia.action(room, actor('Guest'), 'answer', payload, {}, 1000);
  assert.equal(game.answerTimes.Guest, 0);
  room.activityState = game;
  assert.throws(() => Trivia.action(room, actor('Guest'), 'answer', payload, {}, 1001), /already saved/);
  assert.throws(() => Trivia.action(room, actor('Other'), 'answer', payload, {}, 21000), /Time is up/);
  game = Trivia.action(room, actor('Host', true), 'reveal', payload, {}, 22000);
  assert.equal(game.scores.Guest, 2000);
  assert.equal(game.lastPoints.Guest, 2000);
  assert.deepEqual(room.activityState.scores, {}, 'reducers do not mutate the previous state');
});

test('record-shaped display names can answer and score without inherited object properties', () => {
  let game = Trivia.create({ questions });
  const room = { currentActivity: 'regular-trivia', activityState: game, hostSettings: { dynamicScoring: false } };
  for (const name of ['__proto__', 'constructor', 'toString']) {
    game = Trivia.action({ ...room, activityState: game }, actor(name), 'answer', { gameId: game.id, currentQ: 0, option: 1 });
  }
  game = Trivia.action({ ...room, activityState: game }, actor('Host', true), 'reveal', { gameId: game.id, currentQ: 0 });
  for (const name of ['__proto__', 'constructor', 'toString']) assert.equal(game.scores[name], 500);
});

test('Battleship supports record-shaped captain names and keeps computer fleet coordinates private', () => {
  let game = Battleship.create([{ name: '__proto__' }]);
  assert.equal(game.boards.__proto__.ships.length, 5);
  const captain = actor('__proto__', true);
  game = Battleship.action(game, captain, 'computer', { gameId: game.id }, []);
  const room = { currentActivity: 'battleship', activityState: game };
  const visible = roomView(room, captain);
  assert.ok(visible.activityState.boards['Computer Fleet'].ships.every(ship => !ship.cells.length));
  assert.ok(game.boards['Computer Fleet'].ships.every(ship => ship.cells.length === ship.length));
});
