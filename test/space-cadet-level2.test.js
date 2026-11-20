const assert = require('node:assert/strict');
const test = require('node:test');
const C = require('../assets/js/games/space-cadet-core');

function qualified(extra = {}) {
  return { ...C.createCampaign(), repaired: true, trained: true, rescued: true, completed: true, chapter: 2, calibrated: true, discovered: true, ...extra };
}
function step(f, input = {}, seconds = 1) {
  for (let i = 0; i < Math.ceil(seconds * 60); i++) C.tickFlight(f, input, 1 / 60);
}
function bossShot(f, offset = 0) {
  const nextX = 240 + Math.sin((f.time + .01) * .85) * 122;
  f.bullets.push({ x: nextX + offset, y: 60 });
  C.tickFlight(f, {}, .01);
}

test('Level 1 saves migrate without losing qualifications, score or boss checkpoint', () => {
  const old = { version: 1, room: 'hangar', x: 320, y: 220, repaired: true, trained: true, rescued: true, completed: true, checkpoint: 'boss', bestScore: 560 };
  const migrated = C.restoreCampaign(old);
  assert.equal(migrated.version, 2);
  for (const key of ['room', 'x', 'y', 'repaired', 'trained', 'rescued', 'completed', 'checkpoint', 'bestScore']) assert.equal(migrated[key], old[key]);
  assert.equal(migrated.chapter, 1);
  assert.equal(migrated.calibrated, false);
  assert.deepEqual(C.restoreCampaign(migrated), migrated);
  const forged = C.restoreCampaign({ ...C.createCampaign(), chapter: 2, room: 'lab', calibrated: true, discovered: true, level2Completed: true, checkpoint2: 'boss', notes: ['crew', 'crew', 'unknown', '__proto__'] });
  assert.equal(forged.room, 'quarters');
  assert.equal(forged.chapter, 1);
  assert.equal(forged.level2Completed, false);
  assert.equal(forged.checkpoint2, 'hub');
  assert.deepEqual(forged.notes, ['crew']);
  assert.deepEqual(C.restoreCampaign(qualified({ room: 'bridge', notes: ['chart'], checkpoint2: 'boss' })), qualified({ room: 'bridge', notes: ['chart'], checkpoint2: 'boss' }));
});

test('the research wing unlocks after First Launch and all six rooms connect in both directions', () => {
  const state = { ...C.createCampaign(), room: 'hangar', x: 456, y: 170 };
  for (let i = 0; i < 8; i++) C.move(state, 1, 0, .05);
  assert.equal(state.room, 'hangar');
  state.completed = true;
  C.move(state, 1, 0, .05);
  assert.equal(state.room, 'cargo');
  assert.equal(state.chapter, 2);
  const rooms = Object.keys(C.ROOMS);
  for (const name of rooms) {
    for (const door of C.ROOMS[name].doors) {
      state.room = name; state.x = door.side === 'left' ? 23 : 457; state.y = 170;
      assert.equal(C.move(state, door.side === 'left' ? -1 : 1, 0, .05), true, `${name} to ${door.to}`);
      assert.equal(state.room, door.to);
      assert.ok(C.validPosition(state.room, state.x, state.y), `safe entrance to ${door.to}`);
    }
    for (const station of C.ROOMS[name].stations) {
      assert.ok(C.validPosition(name, station.x, station.y), `${name}/${station.id} can be approached`);
      assert.equal(C.nearby({ room: name, x: station.x, y: station.y }).id, station.id);
    }
  }
});

test('the technical job requires a valid pipeline and a correct binary packet, with recoverable errors', () => {
  const job = C.createNetworkJob();
  C.workNetwork(job, 'bit', 0);
  assert.equal(job.bits, 0, 'address switches stay locked before routing');
  assert.equal(C.workNetwork(job, 'test'), false);
  assert.equal(job.stage, 'route');
  assert.match(job.feedback, /module 1/);
  C.workNetwork(job, 'cycle', 99);
  assert.equal(job.route.length, 4);
  for (let i = 0; i < 4; i++) while (job.route[i] !== i) C.workNetwork(job, 'cycle', i);
  assert.equal(C.workNetwork(job, 'test'), false, 'a working chain still needs the address');
  assert.equal(job.stage, 'address');
  assert.equal(C.workNetwork(job, 'test'), false);
  assert.match(job.feedback, /address 0/);
  for (const index of [0, 1, 3]) C.workNetwork(job, 'bit', index);
  assert.equal(job.bits, 13);
  assert.equal(C.workNetwork(job, 'test'), true);
  assert.equal(C.workNetwork(job, 'test'), false, 'completed jobs cannot repeat awards');
  const hinted = C.createNetworkJob();
  for (let i = 0; i < 6; i++) C.workNetwork(hinted, 'hint');
  assert.equal(hinted.hints, 3);
  assert.equal(hinted.stage, 'route', 'hints teach without completing the job');
});

test('microscope discovery requires two focused observations, a scan and matching evidence', () => {
  const job = C.createMicroscope();
  assert.equal(C.workMicroscope(job, 'classify', 'new'), false);
  C.workMicroscope(job, 'spectrum');
  assert.equal(job.stage, 'observe');
  C.workMicroscope(job, 'record');
  assert.equal(job.observations.length, 0);
  for (let i = 0; i < 4; i++) C.workMicroscope(job, 'focus', 1);
  C.workMicroscope(job, 'record'); C.workMicroscope(job, 'record');
  assert.deepEqual(job.observations, ['reference'], 'repeated observations cannot substitute for comparison');
  C.workMicroscope(job, 'sample', 'unknown');
  for (let i = 0; i < 3; i++) C.workMicroscope(job, 'focus', 1);
  C.workMicroscope(job, 'record');
  assert.equal(job.observations.length, 1, 'sharpness alone is insufficient at the wrong magnification');
  C.workMicroscope(job, 'zoom', 40);
  C.workMicroscope(job, 'record');
  assert.deepEqual(job.observations, ['reference', 'unknown']);
  C.workMicroscope(job, 'spectrum');
  assert.equal(job.stage, 'compare');
  assert.equal(C.workMicroscope(job, 'classify', 'reference'), false);
  assert.match(job.feedback, /does not match/);
  assert.equal(C.workMicroscope(job, 'classify', 'new'), true);
  assert.equal(C.workMicroscope(job, 'classify', 'new'), false);
});

test('field discoveries are unique, saved, and independent of mission completion', () => {
  const state = C.createCampaign();
  assert.equal(C.recordNote(state, 'fake'), false);
  for (const id of Object.keys(C.FIELD_NOTES)) { assert.equal(C.recordNote(state, id), true); assert.equal(C.recordNote(state, id), false); }
  assert.equal(state.notes.length, 5);
  assert.equal(state.completed, false);
  assert.deepEqual(C.restoreCampaign(state).notes, state.notes);
});

test('Level 2 launch requires all research and restores its own boss checkpoint with fresh resources', () => {
  for (const key of ['completed', 'trained', 'calibrated', 'discovered']) assert.equal(C.createFlight(qualified({ [key]: false })), null);
  const f = C.createFlight(qualified({ checkpoint: 'boss', checkpoint2: 'flight' }));
  assert.equal(f.boss, null, 'Level 1 checkpoint cannot skip Level 2 waves');
  const retry = C.createFlight(qualified({ checkpoint2: 'boss' }));
  assert.equal(retry.chapter, 2);
  assert.equal(retry.hull, 100);
  assert.equal(retry.shield, 100);
  assert.equal(retry.boss.hp, 140);
  assert.equal(retry.boss.emitters.length, 2);
  assert.equal(retry.hazards.length, 0);
  assert.equal(retry.pulseAt, 0);
});

test('invader formations lead to a boss; surviving without targeting cannot win', () => {
  const f = C.createFlight(qualified());
  step(f, {}, 1.1);
  assert.equal(f.hazards.length, 4);
  for (let i = 0; i < 29 * 60; i++) { f.invulnerable = 1; C.tickFlight(f, {}, 1 / 60); }
  assert.ok(f.boss);
  assert.equal(f.hazards.length, 0);
  assert.equal(f.status, 'playing');
  assert.equal(f.boss.hp, 140);
});

test('Warden shields resist normal shots; pulse opens emitters temporarily and has a cooldown', () => {
  const f = C.createFlight(qualified({ checkpoint2: 'boss' }));
  bossShot(f, -48); bossShot(f);
  assert.equal(f.boss.emitters[0].hp, 6);
  assert.equal(f.boss.hp, 140);
  f.shots.push({ x: f.x, y: f.y, vx: 0, vy: 0 });
  C.tickFlight(f, { pulse: true }, .01);
  assert.equal(f.hull, 100, 'pulse clears nearby shots');
  const opensUntil = f.overloadUntil;
  bossShot(f, -48);
  assert.equal(f.boss.emitters[0].hp, 5);
  C.tickFlight(f, { pulse: true }, .01);
  assert.equal(f.overloadUntil, opensUntil, 'holding pulse cannot bypass the cooldown');
  f.time = opensUntil + .1;
  bossShot(f, 48);
  assert.equal(f.boss.emitters[1].hp, 6, 'shields return after the opening');
});

test('destroying both emitters exposes the core; final phase beams telegraph before doing damage', () => {
  const f = C.createFlight(qualified({ checkpoint2: 'boss' }));
  C.tickFlight(f, { pulse: true }, .01);
  for (const offset of [-48, 48]) for (let i = 0; i < 6; i++) bossShot(f, offset);
  assert.equal(C.wardenPhase(f), 2);
  bossShot(f);
  assert.equal(f.boss.hp, 139);
  f.boss.hp = 70; f.shots = []; f.bossShotAt = f.time + 10;
  C.tickFlight(f, {}, .01);
  assert.equal(C.wardenPhase(f), 3);
  assert.equal(f.beams.length, 1);
  assert.equal(f.hull, 100, 'charging lane is harmless');
  step(f, {}, 1.2);
  assert.equal(f.hull, 100);
  step(f, {}, .3);
  assert.equal(f.hull, 80, 'staying in a charged lane costs hull');
  f.beams = []; f.boss.hp = 1;
  bossShot(f);
  assert.equal(f.status, 'complete');
  const score = f.score;
  step(f, { fire: true }, 3);
  assert.equal(f.score, score);
});

test('a telegraphed beam can be dodged or shielded, and a failed sortie can retry', () => {
  for (const input of [{ right: true }, { shield: true }]) {
    const f = C.createFlight(qualified({ checkpoint2: 'boss' }));
    f.boss.emitters.forEach(e => { e.hp = 0; }); f.boss.hp = 70; f.bossShotAt = 100;
    C.tickFlight(f, {}, .01);
    step(f, input, 1.7);
    assert.equal(f.hull, 100);
  }
  const f = C.createFlight(qualified({ checkpoint2: 'boss' }));
  f.hull = 20; f.shots.push({ x: f.x, y: f.y, vx: 0, vy: 0 });
  C.tickFlight(f, {}, .01);
  assert.equal(f.status, 'failed');
  assert.equal(C.createFlight(qualified({ checkpoint2: 'boss' })).hull, 100);
});

test('a pilot can defeat all three Warden phases using legal movement, aim, pulse and timed shields', () => {
  const f = C.createFlight(qualified({ checkpoint2: 'boss' }));
  const phases = new Set();
  for (let i = 0; i < 60 * 120 && f.status === 'playing'; i++) {
    phases.add(C.wardenPhase(f));
    const emitter = f.boss.emitters.find(e => e.hp > 0), lead = (f.y - 60) / 260;
    let target = 240 + Math.sin((f.time + lead) * .85) * 122 + (emitter?.offset || 0);
    for (const beam of f.beams) if (Math.abs(f.x - beam.x) < beam.width / 2 + 24) target = beam.x + (f.x < beam.x ? -1 : 1) * (beam.width / 2 + 35);
    const danger = f.shots.some(b => {
      const arrival = (f.y - b.y) / b.vy;
      return arrival >= 0 && arrival < .3 && Math.abs(b.x + b.vx * arrival - f.x) < 24;
    }) || f.beams.some(b => b.age > 1.25 && Math.abs(b.x - f.x) < b.width / 2 + 15);
    C.tickFlight(f, { left: f.x > target + 3, right: f.x < target - 3, fire: true, pulse: true, shield: danger }, 1 / 60);
  }
  assert.deepEqual([...phases], [1, 2, 3]);
  assert.equal(f.status, 'complete');
  assert.ok(f.hull > 0);
});
