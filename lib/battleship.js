const Core = require('../assets/js/games/battleship-core');
const { randomUUID } = require('node:crypto');
const check = (ok, message) => { if (!ok) throw new Error(message); };
function create(participants, previous = null, computerName = '') {
  const game = computerName ? Core.createBattleshipComputerMatchState(computerName, previous) : Core.createBattleshipState(participants, previous);
  return { ...game, id: randomUUID(), version: 0 };
}
function action(source, actor, type, payload, participants) {
  const game = structuredClone(source), name = actor.participant.name;
  check(payload.gameId === game.id, 'This match changed. Choose again.');
  if (type === 'restart') {
    check(actor.isHost, 'Only the host can restart the match.');
    return create(participants, null, game.vsComputer ? name : '');
  }
  check(game.players.includes(name), 'Only an assigned captain can play.');
  if (type === 'computer') {
    check(game.phase === 'setup', 'Switch to computer play before the match starts.');
    check(name !== 'Computer Fleet', 'Choose a different display name before playing the computer fleet.');
    check(game.players.length < 2 || game.vsComputer, 'Computer play is available when only one captain is seated.');
    return create(participants, game, name);
  }
  if (type === 'attack') {
    check(game.phase === 'battle' && game.turn === name, 'Wait for your turn.');
    const { row, col } = payload;
    check(Number.isInteger(row) && row >= 0 && row < 10 && Number.isInteger(col) && col >= 0 && col < 10, 'Choose a square on the board.');
    const opponent = Core.getBattleshipOpponent(game, name);
    const shot = Core.applyBattleshipShotToState(game, name, opponent, row, col);
    check(shot, 'You already fired at that square.');
    if (game.vsComputer && game.phase === 'battle') {
      const target = Core.getBattleshipComputerTargetCell(game.boards[opponent]);
      if (target) {
        const reply = Core.applyBattleshipShotToState(game, opponent, name, target.row, target.col);
        game.lastComputerShot = reply.shot;
        if (game.phase === 'battle') game.lastAction = `${shot.actionLabel} ${reply.actionLabel}`;
        game.lastPlayerShot = shot.shot;
      }
    }
  } else {
    check(game.phase === 'setup', 'Fleets are locked once battle starts.');
    let board = game.boards[name];
    if (type === 'place') {
      const { row, col, shipId, horizontal } = payload;
      check(Number.isInteger(row) && Number.isInteger(col) && typeof horizontal === 'boolean' && Core.findBattleshipShip(board, shipId)
        && Core.canPlaceBattleshipShip(board, shipId, row, col, horizontal), 'That ship does not fit there.');
      board = Core.placeBattleshipShip(board, shipId, row, col, horizontal);
    } else if (type === 'randomize') {
      board = Core.randomizeBattleshipBoard(board);
      board.ready = payload.ready === true;
    } else if (type === 'clear') board = Core.clearBattleshipBoard(board);
    else if (type === 'ready') board.ready = payload.ready === true;
    else throw new Error('Unknown Battleship action.');
    check(!board.ready || Core.areBattleshipShipsPlaced(board), 'Place all ships before marking ready.');
    game.boards[name] = board;
    if (game.players.length === 2 && game.players.every(player => game.boards[player].ready)) {
      game.phase = 'battle'; game.turn = game.players[0]; game.lastAction = `${game.turn} has the first shot.`;
    }
  }
  game.updatedAt = Date.now(); game.version++;
  return game;
}
module.exports = { create, action };
