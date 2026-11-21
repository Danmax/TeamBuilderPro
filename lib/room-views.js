const Battleship = require('../assets/js/games/battleship-core');
// Canonical room state stays on the server. Every outbound snapshot uses this view.
function roomView(room, actor) {
  if (!room) return null;
  const view = structuredClone(room);
  const game = view.activityState;
  if (!actor?.isHost) {
    for (const collection of Array.isArray(view.contentCollections) ? view.contentCollections : []) {
      if (collection.activities) {
        for (const activity of ['survey-clash', 'lightning-trivia', 'regular-trivia']) delete collection.activities[activity];
      }
    }
  }
  if (view.currentActivity === 'survey-clash' && !actor?.isHost && game?.questions) {
    const current = game.questionOrder?.[game.roundIndex];
    game.questions = game.questions.map((question, index) => ({
      prompt: index === current && game.phase !== 'setup' ? question.prompt : '',
      answers: question.answers.map((answer, slot) => index === current && game.revealed?.[slot]
        ? { text: answer.text, points: answer.points }
        : { text: '', points: 0 })
    }));
  }
  if (view.currentActivity === 'battleship' && game?.boards) {
    for (const [name, board] of Object.entries(game.boards)) {
      if (actor?.participant.name === name || game.phase === 'finished') continue;
      // Keep fleet counters and public shot history, never undeployed coordinates.
      board.ships = (board.ships || []).map(ship => ({ ...ship, sunk: Battleship.isBattleshipShipSunk(board, ship), row: -1, col: -1, cells: [] }));
    }
  }
  if (['lightning-trivia', 'regular-trivia'].includes(view.currentActivity) && game?.questions && !actor?.isHost) {
    game.questions = game.questions.map(({ ans, tip, ...question }, index) => game.revealed && index === game.questionOrder[game.currentQ] ? { ...question, ans, tip } : question);
  }
  return view;
}
module.exports = { roomView };
