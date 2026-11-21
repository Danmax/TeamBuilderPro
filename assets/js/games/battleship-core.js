(function(root) {
const staticData = typeof module !== 'undefined' && module.exports ? require('../static-data') : root.TEAM_BUILDER_STATIC_DATA;
const BATTLESHIP_BOARD_SIZE = staticData.BATTLESHIP_BOARD_SIZE;
const BATTLESHIP_COLUMN_LABELS = staticData.BATTLESHIP_COLUMN_LABELS;
const BATTLESHIP_SHIP_SET = staticData.BATTLESHIP_SHIP_SET;
const BATTLESHIP_COMPUTER_PLAYER = 'Computer Fleet';
function createBattleshipShipState(template) {
  return {
    id: template.id,
    label: template.label,
    role: template.role || '',
    accent: template.accent || '#8af1ff',
    length: template.length,
    horizontal: true,
    row: -1,
    col: -1,
    cells: []
  };
}

function createBattleshipPlayerState() {
  return {
    ready: false,
    ships: BATTLESHIP_SHIP_SET.map(createBattleshipShipState),
    shotsTaken: [],
    shotsReceived: []
  };
}

function createBattleshipState(participants, previousState = null) {
  const now = Date.now();
  const players = Array.from(new Set((participants || [])
    .map(player => String(player?.name || '').trim())
    .filter(Boolean)))
    .slice(0, 2);
  const previousBoards = previousState?.boards && typeof previousState.boards === 'object'
    ? previousState.boards
    : {};
  const boards = Object.create(null);
  players.forEach(playerName => {
    const previousBoard = Object.hasOwn(previousBoards, playerName) ? previousBoards[playerName] : null;
    boards[playerName] = previousBoard && typeof previousBoard === 'object'
      ? previousBoard
      : createBattleshipPlayerState();
  });
  return {
    vsComputer: false,
    phase: 'setup',
    players,
    boards,
    turn: players[0] || '',
    winner: '',
    lastAction: '',
    shotLog: [],
    startedAt: now,
    updatedAt: now
  };
}

function createBattleshipComputerMatchState(playerName, previousState = null) {
  const humanName = String(playerName || '').trim();
  const state = createBattleshipState([{ name: humanName }], previousState);
  if (!humanName) return state;
  const humanPreviousBoard = previousState?.phase === 'setup' ? previousState?.boards?.[humanName] : null;
  const computerBoard = randomizeBattleshipBoard(createBattleshipPlayerState());
  computerBoard.ready = true;
  state.vsComputer = true;
  state.phase = 'setup';
  state.players = [humanName, BATTLESHIP_COMPUTER_PLAYER];
  state.boards = {
    [humanName]: humanPreviousBoard && typeof humanPreviousBoard === 'object'
      ? normalizeBattleshipBoard(humanPreviousBoard)
      : createBattleshipPlayerState(),
    [BATTLESHIP_COMPUTER_PLAYER]: computerBoard
  };
  state.turn = humanName;
  state.winner = '';
  state.lastAction = 'Computer fleet is deployed. Place your ships and ready up.';
  state.updatedAt = Date.now();
  return state;
}

function getBattleshipPlayers(state) {
  return Array.isArray(state?.players) ? state.players.filter(Boolean).slice(0, 2) : [];
}

function getBattleshipOpponent(state, playerName) {
  return getBattleshipPlayers(state).find(name => name !== playerName) || '';
}

function isBattleshipComputerPlayer(playerName) {
  return String(playerName || '') === BATTLESHIP_COMPUTER_PLAYER;
}

function getBattleshipBoard(state, playerName) {
  const boards = state?.boards && typeof state.boards === 'object' ? state.boards : {};
  const board = Object.hasOwn(boards, playerName) ? boards[playerName] : null;
  return board && typeof board === 'object' ? board : null;
}

function getBattleshipShipCells(row, col, length, horizontal) {
  return Array.from({ length }, (_, idx) => ({
    row: horizontal ? row : row + idx,
    col: horizontal ? col + idx : col
  }));
}

function normalizeBattleshipBoard(board) {
  const base = board && typeof board === 'object' ? board : {};
  return {
    ready: base.ready === true,
    ships: Array.isArray(base.ships) ? base.ships.map(ship => ({
      id: String(ship?.id || ''),
      label: String(ship?.label || ''),
      length: Number(ship?.length) || 0,
      ...(typeof ship?.sunk === 'boolean' ? { sunk: ship.sunk } : {}),
      horizontal: ship?.horizontal !== false,
      row: Number.isInteger(ship?.row) ? ship.row : -1,
      col: Number.isInteger(ship?.col) ? ship.col : -1,
      cells: Array.isArray(ship?.cells) ? ship.cells.map(cell => ({
        row: Number(cell?.row),
        col: Number(cell?.col)
      })).filter(cell => Number.isInteger(cell.row) && Number.isInteger(cell.col)) : []
    })) : BATTLESHIP_SHIP_SET.map(createBattleshipShipState),
    shotsTaken: Array.isArray(base.shotsTaken) ? base.shotsTaken.map(shot => ({
      row: Number(shot?.row),
      col: Number(shot?.col),
      result: String(shot?.result || 'miss'),
      shipId: String(shot?.shipId || ''),
      at: Number(shot?.at) || 0,
      attacker: String(shot?.attacker || ''),
      defender: String(shot?.defender || '')
    })).filter(shot => Number.isInteger(shot.row) && Number.isInteger(shot.col)) : [],
    shotsReceived: Array.isArray(base.shotsReceived) ? base.shotsReceived.map(shot => ({
      row: Number(shot?.row),
      col: Number(shot?.col),
      result: String(shot?.result || 'miss'),
      shipId: String(shot?.shipId || ''),
      at: Number(shot?.at) || 0,
      attacker: String(shot?.attacker || ''),
      defender: String(shot?.defender || '')
    })).filter(shot => Number.isInteger(shot.row) && Number.isInteger(shot.col)) : []
  };
}

function findBattleshipShip(board, shipId) {
  return normalizeBattleshipBoard(board).ships.find(ship => ship.id === shipId) || null;
}

function getBattleshipShipAtCell(board, row, col, excludeShipId = '') {
  const safeBoard = normalizeBattleshipBoard(board);
  for (const ship of safeBoard.ships) {
    if (excludeShipId && ship.id === excludeShipId) continue;
    if (ship.cells.some(cell => cell.row === row && cell.col === col)) {
      return ship;
    }
  }
  return null;
}

function canPlaceBattleshipShip(board, shipId, row, col, horizontal) {
  const safeBoard = normalizeBattleshipBoard(board);
  const ship = safeBoard.ships.find(entry => entry.id === shipId);
  if (!ship) return false;
  const cells = getBattleshipShipCells(row, col, ship.length, horizontal);
  if (cells.some(cell => cell.row < 0 || cell.col < 0 || cell.row >= BATTLESHIP_BOARD_SIZE || cell.col >= BATTLESHIP_BOARD_SIZE)) {
    return false;
  }
  return cells.every(cell => !getBattleshipShipAtCell(safeBoard, cell.row, cell.col, shipId));
}

function placeBattleshipShip(board, shipId, row, col, horizontal) {
  const safeBoard = normalizeBattleshipBoard(board);
  const ship = safeBoard.ships.find(entry => entry.id === shipId);
  if (!ship) return safeBoard;
  ship.horizontal = horizontal !== false;
  ship.row = row;
  ship.col = col;
  ship.cells = getBattleshipShipCells(row, col, ship.length, ship.horizontal);
  safeBoard.ready = false;
  return safeBoard;
}

function clearBattleshipBoard(board) {
  const safeBoard = normalizeBattleshipBoard(board);
  safeBoard.ready = false;
  safeBoard.ships = BATTLESHIP_SHIP_SET.map(createBattleshipShipState);
  safeBoard.shotsTaken = [];
  safeBoard.shotsReceived = [];
  return safeBoard;
}

function areBattleshipShipsPlaced(board) {
  return normalizeBattleshipBoard(board).ships.every(ship => Array.isArray(ship.cells) && ship.cells.length === ship.length);
}

function getBattleshipShotsByCell(shots) {
  const map = new Map();
  (Array.isArray(shots) ? shots : []).forEach(shot => {
    map.set(`${shot.row}:${shot.col}`, shot);
  });
  return map;
}

function isBattleshipShipSunk(board, ship) {
  if (typeof ship?.sunk === 'boolean') return ship.sunk;
  if (!ship || !Array.isArray(ship.cells) || !ship.cells.length) return false;
  const receivedMap = getBattleshipShotsByCell(normalizeBattleshipBoard(board).shotsReceived);
  return ship.cells.every(cell => receivedMap.get(`${cell.row}:${cell.col}`)?.result === 'hit');
}

function areAllBattleshipShipsSunk(board) {
  const safeBoard = normalizeBattleshipBoard(board);
  return safeBoard.ships.length > 0 && safeBoard.ships.every(ship => isBattleshipShipSunk(safeBoard, ship));
}

function getBattleshipLivingShips(board) {
  return normalizeBattleshipBoard(board).ships.filter(ship => !isBattleshipShipSunk(board, ship)).length;
}

function getBattleshipUnfiredCells(board) {
  const safeBoard = normalizeBattleshipBoard(board);
  const fired = new Set(safeBoard.shotsTaken.map(shot => `${shot.row}:${shot.col}`));
  const cells = [];
  for (let row = 0; row < BATTLESHIP_BOARD_SIZE; row++) {
    for (let col = 0; col < BATTLESHIP_BOARD_SIZE; col++) {
      if (!fired.has(`${row}:${col}`)) cells.push({ row, col });
    }
  }
  return cells;
}

function getBattleshipComputerTargetCell(computerBoard) {
  const available = getBattleshipUnfiredCells(computerBoard);
  if (!available.length) return null;
  const recentHits = normalizeBattleshipBoard(computerBoard).shotsTaken
    .filter(shot => shot.result === 'hit')
    .slice(-4);
  const fired = new Set(normalizeBattleshipBoard(computerBoard).shotsTaken.map(shot => `${shot.row}:${shot.col}`));
  const candidates = [];
  recentHits.forEach(shot => {
    [[1, 0], [-1, 0], [0, 1], [0, -1]].forEach(([dr, dc]) => {
      const row = shot.row + dr;
      const col = shot.col + dc;
      if (row < 0 || col < 0 || row >= BATTLESHIP_BOARD_SIZE || col >= BATTLESHIP_BOARD_SIZE) return;
      if (!fired.has(`${row}:${col}`)) candidates.push({ row, col });
    });
  });
  const pool = candidates.length ? candidates : available;
  return pool[Math.floor(Math.random() * pool.length)] || null;
}

function applyBattleshipShotToState(state, attacker, defender, row, col) {
  const attackerBoard = normalizeBattleshipBoard(getBattleshipBoard(state, attacker));
  const defenderBoard = normalizeBattleshipBoard(getBattleshipBoard(state, defender));
  if (attackerBoard.shotsTaken.some(shot => shot.row === row && shot.col === col)) return null;

  const targetShip = getBattleshipShipAtCell(defenderBoard, row, col);
  const result = targetShip ? 'hit' : 'miss';
  const shot = { row, col, result, shipId: targetShip?.id || '', attacker, defender, at: Date.now() };
  attackerBoard.shotsTaken = [...attackerBoard.shotsTaken, shot];
  defenderBoard.shotsReceived = [...defenderBoard.shotsReceived, shot];

  let actionLabel = `${attacker} missed at ${BATTLESHIP_COLUMN_LABELS[col]}${row + 1}.`;
  if (targetShip) {
    const sunk = isBattleshipShipSunk(defenderBoard, targetShip);
    const hitsOnShip = getBattleshipShipHits(defenderBoard, targetShip);
    const remainingHits = Math.max(0, Number(targetShip.length) - hitsOnShip);
    const remainingLabel = remainingHits === 1 ? '1 more hit' : `${remainingHits} more hits`;
    actionLabel = sunk
      ? `${attacker} sank ${defender}'s ${targetShip.label}.`
      : `${attacker} hit ${defender}'s ${targetShip.label} at ${BATTLESHIP_COLUMN_LABELS[col]}${row + 1}. ${remainingLabel} to sink it.`;
  }

  state.boards[attacker] = attackerBoard;
  state.boards[defender] = defenderBoard;
  state.lastAction = actionLabel;
  state.lastShot = shot;
  state.lastPlayerShot = shot;
  state.shotLog = Array.isArray(state.shotLog) ? [...state.shotLog, shot].slice(-120) : [shot];
  if (areAllBattleshipShipsSunk(defenderBoard)) {
    state.phase = 'finished';
    state.winner = attacker;
    state.turn = '';
  } else {
    state.turn = defender;
  }
  return { shot, actionLabel, attackerBoard, defenderBoard };
}

function randomizeBattleshipBoard(board) {
  let nextBoard = clearBattleshipBoard(board);
  for (const ship of nextBoard.ships) {
    let placed = false;
    for (let attempt = 0; attempt < 200 && !placed; attempt++) {
      const horizontal = Math.random() >= 0.5;
      const maxRow = horizontal ? BATTLESHIP_BOARD_SIZE - 1 : BATTLESHIP_BOARD_SIZE - ship.length;
      const maxCol = horizontal ? BATTLESHIP_BOARD_SIZE - ship.length : BATTLESHIP_BOARD_SIZE - 1;
      const row = Math.floor(Math.random() * (maxRow + 1));
      const col = Math.floor(Math.random() * (maxCol + 1));
      if (!canPlaceBattleshipShip(nextBoard, ship.id, row, col, horizontal)) continue;
      nextBoard = placeBattleshipShip(nextBoard, ship.id, row, col, horizontal);
      placed = true;
    }
  }
  return nextBoard;
}

function getBattleshipShipHits(board, ship) {
  if (!ship) return 0;
  const safeBoard = normalizeBattleshipBoard(board);
  const receivedMap = getBattleshipShotsByCell(safeBoard.shotsReceived);
  return (ship.cells || []).filter(cell => receivedMap.has(`${cell.row}:${cell.col}`)).length;
}


const api = { createBattleshipShipState, createBattleshipPlayerState, createBattleshipState, createBattleshipComputerMatchState, getBattleshipPlayers, getBattleshipOpponent, isBattleshipComputerPlayer, getBattleshipBoard, getBattleshipShipCells, normalizeBattleshipBoard, findBattleshipShip, getBattleshipShipAtCell, canPlaceBattleshipShip, placeBattleshipShip, clearBattleshipBoard, areBattleshipShipsPlaced, getBattleshipShotsByCell, isBattleshipShipSunk, areAllBattleshipShipsSunk, getBattleshipLivingShips, getBattleshipUnfiredCells, getBattleshipComputerTargetCell, applyBattleshipShotToState, randomizeBattleshipBoard, getBattleshipShipHits };
if (typeof module !== 'undefined' && module.exports) module.exports = api;
else { root.TeamBuilderBattleship = api; Object.assign(root, api); }
})(typeof window !== 'undefined' ? window : globalThis);
