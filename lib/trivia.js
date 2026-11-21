const { randomUUID } = require('node:crypto');
const TYPES = ['lightning-trivia', 'regular-trivia'];
const check = (ok, message) => { if (!ok) throw new Error(message); };
function create(source) {
  const questions = (source.questions || []).slice(0, 200).map(q => {
    check(typeof q.q === 'string' && Array.isArray(q.opts) && q.opts.length === 4 && q.opts.every(o => typeof o === 'string')
      && Number.isInteger(q.ans) && q.ans >= 0 && q.ans < 4, 'Add a valid trivia question pack.');
    return { q: q.q.slice(0, 1000), opts: q.opts.map(o => o.slice(0, 500)), ans: q.ans, tip: String(q.tip || '').slice(0, 1000) };
  });
  check(questions.length, 'Add a trivia question pack before starting.');
  const requested = Array.isArray(source.questionOrder) ? source.questionOrder : [];
  const order = [...new Set(requested.filter(i => Number.isInteger(i) && questions[i]))];
  return { id: randomUUID(), questions, questionOrder: order.length ? order : questions.map((_, i) => i), currentQ: 0,
    revealed: false, answers: {}, answerTimes: {}, scores: {}, lastPoints: {}, reactions: [], startTime: Date.now() };
}
function action(room, actor, type, payload, defaults = {}, now = Date.now()) {
  const game = structuredClone(room.activityState), settings = { ...defaults, ...room.hostSettings };
  check(payload.gameId === game.id && payload.currentQ === game.currentQ, 'The question changed. Choose again.');
  const question = game.questions[game.questionOrder[game.currentQ]];
  if (type === 'answer') {
    check(question && !game.revealed, 'This question is closed.');
    check(room.currentActivity !== 'lightning-trivia' || now < game.startTime + 20000, 'Time is up.');
    check(Number.isInteger(payload.option) && payload.option >= 0 && payload.option < 4, 'Choose an answer.');
    check(settings.allowAnswerChanges !== false || !Object.hasOwn(game.answers, actor.participant.name), 'Your answer is already saved.');
    game.answers = { ...game.answers, [actor.participant.name]: payload.option };
    game.answerTimes = { ...game.answerTimes, [actor.participant.name]: Math.max(0, Math.min(20, (now - game.startTime) / 1000)) };
  } else if (type === 'reaction') {
    check(['👍', '👏', '🔥', '😄', '🤯', '🎉', '⚡', '💯'].includes(payload.emoji), 'Choose a supported reaction.');
    game.reactions = [...game.reactions, { emoji: payload.emoji, player: actor.participant.name, left: 18 + Math.random() * 64, drift: 0, ts: now }].slice(-25);
  } else {
    check(actor.isHost, 'Only the host can reveal or advance questions.');
    if (type === 'reveal') {
      if (game.revealed || !question) return game;
      game.revealed = true;
      for (const [name, answer] of Object.entries(game.answers)) {
        const base = room.currentActivity === 'lightning-trivia' ? 1000 : 500;
        const ratio = Math.max(0, 1 - (game.answerTimes[name] ?? 20) / 20);
        const points = answer === question.ans ? Math.round(base * (settings.dynamicScoring === false ? 1 : 1 + ratio)) : 0;
        game.lastPoints = { ...game.lastPoints, [name]: points };
        game.scores = { ...game.scores, [name]: (Object.hasOwn(game.scores, name) ? game.scores[name] : 0) + points };
      }
    } else if (type === 'next') {
      check(game.revealed && question, 'Reveal this question before moving on.');
      game.currentQ++; game.revealed = false; game.answers = {}; game.answerTimes = {}; game.lastPoints = {}; game.reactions = []; game.startTime = now;
    } else throw new Error('Unknown trivia action.');
  }
  return game;
}
module.exports = { TYPES, create, action };
