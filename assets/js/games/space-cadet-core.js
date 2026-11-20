(function (root) {
  'use strict';
  const WIDTH = 480, HEIGHT = 270;
  const clamp = (n, min, max) => Math.max(min, Math.min(max, n));
  const rect = (x, y, w, h, kind) => ({ x, y, w, h, kind });
  const ROOMS = {
    quarters: { title: 'Crew quarters', subtitle: 'Deck 03 · Relief vessel Aurora', props: [rect(36, 70, 62, 76, 'bunk'), rect(122, 62, 98, 40, 'desk'), rect(302, 62, 132, 42, 'kitchen'), rect(294, 171, 62, 34, 'table'), rect(38, 188, 44, 28, 'locker')], stations: [{ id: 'journal', x: 180, y: 114, label: 'Read your assignment' }], doors: [{ side: 'right', to: 'engineering', label: 'ENGINEERING' }] },
    engineering: { title: 'Engineering & training', subtitle: 'Deck 02 · Bring the Aurora back online', props: [rect(40, 62, 90, 50, 'relay'), rect(186, 62, 100, 44, 'training'), rect(342, 65, 84, 58, 'reactor'), rect(350, 187, 64, 29, 'crates')], stations: [{ id: 'relay', x: 85, y: 128, label: 'Repair the power relay' }, { id: 'training', x: 236, y: 122, label: 'Cadet flight simulator' }], doors: [{ side: 'left', to: 'quarters', label: 'QUARTERS' }, { side: 'right', to: 'hangar', label: 'HANGAR' }] },
    hangar: { title: 'Hangar 01', subtitle: 'Sparrow trainer · Your first launch awaits', props: [rect(172, 83, 120, 104, 'ship'), rect(38, 62, 68, 40, 'desk'), rect(370, 195, 60, 25, 'crates')], stations: [{ id: 'ship', x: 232, y: 208, label: 'Board the Sparrow' }], doors: [{ side: 'left', to: 'engineering', label: 'ENGINEERING' }] }
  };
  ROOMS.quarters.stations.push({ id: 'crew', x: 60, y: 230, label: 'Read the crew time capsule' });
  ROOMS.engineering.stations.push({ id: 'reactor-note', x: 384, y: 140, label: 'Inspect the reactor coolant loop' });
  ROOMS.hangar.doors.push({ side: 'right', to: 'cargo', label: 'RESEARCH WING', requires: 'completed' });
  ROOMS.cargo = { title: 'Cargo & signal workshop', subtitle: 'Deck 04 · Follow the recovered signal', props: [rect(40, 62, 100, 46, 'network'), rect(210, 64, 82, 40, 'crates'), rect(345, 66, 85, 42, 'desk'), rect(190, 198, 74, 30, 'crates')], stations: [{ id: 'network', x: 90, y: 128, label: 'Repair the research signal bus' }, { id: 'manifest', x: 385, y: 128, label: 'Investigate the sealed manifest' }], doors: [{ side: 'left', to: 'hangar', label: 'HANGAR' }, { side: 'right', to: 'lab', label: 'SCIENCE LAB' }] };
  ROOMS.lab = { title: 'Xenoscience laboratory', subtitle: 'Deck 04 · Observe, compare, test', props: [rect(40, 62, 112, 44, 'microscope'), rect(205, 64, 88, 42, 'specimen'), rect(350, 62, 80, 50, 'garden')], stations: [{ id: 'microscope', x: 96, y: 130, label: 'Examine samples at the microscope' }, { id: 'botany', x: 390, y: 132, label: 'Explore the hydroponic garden' }], doors: [{ side: 'left', to: 'cargo', label: 'CARGO BAY' }, { side: 'right', to: 'bridge', label: 'OBSERVATION' }] };
  ROOMS.bridge = { title: 'Observation bridge', subtitle: 'Deck 01 · The prism frontier', props: [rect(40, 66, 96, 42, 'desk'), rect(180, 50, 120, 48, 'viewport'), rect(344, 64, 90, 44, 'training'), rect(205, 200, 68, 26, 'table')], stations: [{ id: 'chart', x: 88, y: 128, label: 'Decode the navigation chart' }, { id: 'mission', x: 390, y: 130, label: 'Briefing: the Prism Warden' }], doors: [{ side: 'left', to: 'lab', label: 'SCIENCE LAB' }] };
  const FIELD_NOTES = {
    crew: { title: 'A ship worth exploring', skill: 'Observation', text: 'A previous cadet left a sketch of six connected areas: quarters, engineering, hangar, cargo, lab, and observation bridge. Small clues can reveal the shape of a larger system.' },
    'reactor-note': { title: 'A closed coolant loop', skill: 'Systems thinking', text: 'Coolant absorbs reactor heat, carries it to a radiator, and returns cooled. Follow the whole loop when diagnosing a fault; a working pump alone does not prove the system is healthy.' },
    manifest: { title: 'The missing research cargo', skill: 'Evidence checking', text: 'The recovered manifest lists ordinary machine parts, but the original container record says research sample. Comparing independent records exposed the altered label. The unknown fragment is waiting in the laboratory.' },
    botany: { title: 'A garden in orbit', skill: 'Controlled experiments', text: 'The crew grows two trays with equal light and water, changing only the nutrient mix. Changing one variable at a time makes a comparison easier to interpret.' },
    chart: { title: 'A warning in the star chart', skill: 'Pattern recognition', text: 'Three marked sectors repeat the Warden’s attack: shield emitters, aimed bursts, then a sweeping beam. Read its windup, move out of the marked lane, and fire when the emitters are exposed.' }
  };
  function createCampaign() { return { version: 2, chapter: 1, room: 'quarters', x: 142, y: 176, facing: 'down', repaired: false, trained: false, rescued: false, completed: false, calibrated: false, discovered: false, level2Completed: false, notes: [], checkpoint: 'hub', checkpoint2: 'hub', bestScore: 0, bestScore2: 0 }; }
  function validPosition(room, x, y) {
    return x >= 20 && x <= 460 && y >= 114 && y <= 246 && !ROOMS[room].props.some(p => x + 7 > p.x && x - 7 < p.x + p.w && y > p.y && y - 9 < p.y + p.h);
  }
  function restoreCampaign(raw) {
    const state = createCampaign();
    if (!raw || ![1, 2].includes(raw.version) || !Object.hasOwn(ROOMS, raw.room)) return state;
    for (const key of ['repaired', 'trained', 'rescued', 'completed']) state[key] = raw[key] === true;
    state.trained = state.repaired && state.trained;
    state.rescued = state.trained && state.rescued;
    state.completed = state.rescued && state.completed;
    state.calibrated = state.completed && raw.calibrated === true;
    state.discovered = state.calibrated && raw.discovered === true;
    state.level2Completed = state.discovered && raw.level2Completed === true;
    state.chapter = state.completed && raw.chapter === 2 ? 2 : 1;
    state.notes = Array.isArray(raw.notes) ? [...new Set(raw.notes.filter(id => Object.hasOwn(FIELD_NOTES, id)))] : [];
    state.room = ['cargo', 'lab', 'bridge'].includes(raw.room) && !state.completed ? 'quarters' : raw.room;
    if (['up', 'down', 'left', 'right'].includes(raw.facing)) state.facing = raw.facing;
    if (Number.isFinite(raw.x) && Number.isFinite(raw.y) && validPosition(state.room, raw.x, raw.y)) { state.x = raw.x; state.y = raw.y; }
    state.bestScore = clamp(Math.floor(Number(raw.bestScore) || 0), 0, 1000000);
    state.bestScore2 = clamp(Math.floor(Number(raw.bestScore2) || 0), 0, 1000000);
    state.checkpoint2 = state.discovered && ['flight', 'boss'].includes(raw.checkpoint2) ? raw.checkpoint2 : 'hub';
    state.checkpoint = state.trained && ['flight', 'boss'].includes(raw.checkpoint) ? raw.checkpoint : 'hub';
    if (state.checkpoint === 'boss' && !state.rescued) state.checkpoint = 'flight';
    return state;
  }
  function move(state, dx, dy, dt) {
    if (!Number.isFinite(dt) || dt <= 0 || !Number.isFinite(dx) || !Number.isFinite(dy)) return false;
    const magnitude = Math.hypot(dx, dy) || 1, step = 84 * Math.min(dt, .05);
    const x = state.x + dx / magnitude * step, y = state.y + dy / magnitude * step;
    if (Math.abs(dx) > Math.abs(dy)) state.facing = dx > 0 ? 'right' : 'left';
    else if (dy) state.facing = dy > 0 ? 'down' : 'up';
    if (validPosition(state.room, x, state.y)) state.x = x;
    if (validPosition(state.room, state.x, y)) state.y = y;
    const door = ROOMS[state.room].doors.find(d => state.y > 144 && state.y < 194 && (d.side === 'left' ? x < 23 : x > 457));
    if (door && (!door.requires || state[door.requires])) { state.room = door.to; state.x = door.side === 'left' ? 448 : 32; state.y = 170; if (['cargo', 'lab', 'bridge'].includes(state.room)) state.chapter = 2; return true; }
    return false;
  }
  function nearby(state) {
    return ROOMS[state.room].stations.find(s => Math.hypot(state.x - s.x, state.y - s.y) < 36) || null;
  }
  function objective(state) {
    if (state.chapter === 2) {
      if (state.level2Completed) return 'The Hidden Element complete. Find all five field notes or replay the Warden encounter.';
      if (!state.calibrated) return 'Explore the cargo bay. Restore its signal chain and encode the laboratory address.';
      if (!state.discovered) return 'Use the laboratory microscope. Compare two samples, then test their composition.';
      return state.checkpoint2 === 'boss' ? 'Prism Warden checkpoint saved. Pulse its shield, destroy both emitters, then attack the core.' : 'Launch from the observation bridge or hangar. Use resonance pulses to expose the Warden’s emitters.';
    }
    if (state.completed) return 'First Launch complete. Enter the research wing through the hangar’s right door to begin Level 2.';
    if (!state.repaired) return 'Scan the engineering relays, reroute power, and pass the load test.';
    if (!state.trained) return 'Pass navigation, gunnery, and shield drills at the cyan simulator.';
    return state.checkpoint === 'boss' ? 'Disable Scrap Maw’s core. Your boss checkpoint is saved.' : 'Board the Sparrow. Rescue the supply pod and stop Scrap Maw.';
  }
  // Switches route power through linked circuits. Starting at 000, B then C solves it.
  function toggleRelay(mask, index) { return Number.isInteger(index) && index >= 0 && index < 3 ? (mask ^ [3, 6, 1][index]) & 7 : mask; }
  function createRelayJob() { return { stage: 'inspect', mask: 0, inspected: -1, feedback: 'Scan the relay housings to locate the fault.' }; }
  function workRelay(job, action, index) {
    if (!job || job.stage === 'complete') return false;
    if (action === 'scan' && job.stage === 'inspect' && Number.isInteger(index) && index >= 0 && index < 3) {
      job.inspected = index;
      if (index === 2) { job.stage = 'route'; job.feedback = 'Relay C has a blown bypass. Route power around it using the linked switches.'; }
      else job.feedback = `Relay ${index === 0 ? 'A' : 'B'} checks out. Keep scanning for the blown bypass.`;
    } else if (action === 'switch' && job.stage === 'route') {
      job.mask = toggleRelay(job.mask, index);
      job.feedback = job.mask === 7 ? 'All circuits are lit. Run the load test to confirm the repair.' : 'Power rerouted. Bring all three circuits online before testing.';
    } else if (action === 'test' && job.stage === 'route') {
      if (job.mask === 7) { job.stage = 'complete'; job.feedback = 'Load stable. Life support, navigation, and hangar doors are online.'; return true; }
      job.feedback = 'Load test failed safely: one or more circuits are still offline. Adjust the switches and try again.';
    }
    return false;
  }
  const SIGNAL_MODULES = ['Sensor', 'Filter', 'Decoder', 'Uplink'];
  const NETWORK_HINTS = ['Follow the data: collect it, remove noise, translate it, then transmit it.', 'The correct chain is Sensor, Filter, Decoder, Uplink. The destination address is decimal 13.', 'Binary places are worth 8, 4, 2, 1. Turn on 8 + 4 + 1, leaving 2 off: 1101.'];
  function createNetworkJob() { return { stage: 'route', route: [3, 2, 1, 0], bits: 0, hints: 0, feedback: 'Build a working signal chain. Select a module to cycle its function, then test the chain.' }; }
  function workNetwork(job, action, index) {
    if (!job || job.stage === 'complete') return false;
    if (action === 'hint') { job.hints = Math.min(NETWORK_HINTS.length, job.hints + 1); job.feedback = NETWORK_HINTS[job.hints - 1]; }
    if (action === 'cycle' && job.stage === 'route' && Number.isInteger(index) && index >= 0 && index < 4) {
      job.route[index] = (job.route[index] + 1) % 4; job.feedback = 'Module updated. A valid chain uses each function once, in data-processing order.';
    }
    if (action === 'bit' && job.stage === 'address' && Number.isInteger(index) && index >= 0 && index < 4) {
      job.bits ^= 1 << (3 - index); job.feedback = `Address value: ${job.bits}. The laboratory expects decimal 13.`;
    }
    if (action === 'test' && job.stage === 'route') {
      const fault = job.route.findIndex((value, i) => value !== i);
      if (fault === -1) { job.stage = 'address'; job.feedback = 'Signal clean. Encode decimal 13 using the four binary switches, then send a test packet.'; }
      else job.feedback = `Signal stops at module ${fault + 1}. ${['Collect the raw signal before processing it.', 'Remove noise before translating the signal.', 'Translate the filtered data before transmission.', 'Transmit only after the data has been decoded.'][fault]}`;
    } else if (action === 'test' && job.stage === 'address') {
      if (job.bits === 13) { job.stage = 'complete'; job.feedback = 'Packet delivered to address 13. Research systems online.'; return true; }
      job.feedback = `Packet reached address ${job.bits}, not 13. Add the place values of the switches set to 1.`;
    }
    return false;
  }
  const SAMPLES = { reference: { title: 'Reference crystal', zoom: 10, focus: 4, peaks: '2 · 4 · 7' }, unknown: { title: 'Unknown fragment', zoom: 40, focus: 7, peaks: '2 · 5 · 8' } };
  const MICROSCOPE_HINTS = ['Start with the reference slide at 10×. Adjust focus until its edges are sharp, then record it.', 'Reference focus is 4; unknown focus is 7 at 40×. Focus within one step is sharp enough to record.', 'Record both slides, run the composition scan, and compare their spectral peaks. The unknown matches no entry in the ship’s reference library.'];
  function createMicroscope() { return { stage: 'observe', sample: 'reference', zoom: 10, focus: 0, observations: [], hints: 0, feedback: 'Start with the reference crystal. Find sharp edges at 10×, then record your observation.' }; }
  function microscopeQuality(job) {
    const sample = SAMPLES[job.sample];
    return sample ? { sharp: Math.abs(job.focus - sample.focus) <= 1, correctZoom: job.zoom === sample.zoom, clarity: Math.max(0, 100 - Math.abs(job.focus - sample.focus) * 18) } : { sharp: false, correctZoom: false, clarity: 0 };
  }
  function workMicroscope(job, action, value) {
    if (!job || job.stage === 'complete') return false;
    if (action === 'hint') { job.hints = Math.min(MICROSCOPE_HINTS.length, job.hints + 1); job.feedback = MICROSCOPE_HINTS[job.hints - 1]; }
    if (job.stage === 'observe') {
      if (action === 'sample' && Object.hasOwn(SAMPLES, value)) { job.sample = value; job.feedback = `${SAMPLES[value].title} loaded. ${value === 'unknown' ? 'Try 40× to resolve the smaller lattice.' : 'Use 10× for the reference lattice.'}`; }
      if (action === 'zoom' && [10, 40, 100].includes(value)) { job.zoom = value; job.feedback = `${value}× selected. Higher magnification is useful only when it fits the detail you need to see.`; }
      if (action === 'focus' && [-1, 1].includes(value)) { job.focus = clamp(job.focus + value, 0, 10); job.feedback = microscopeQuality(job).sharp ? 'Edges are sharp. Check magnification, then record your observation.' : 'Edges are soft. Adjust the focus and watch the clarity reading.'; }
      if (action === 'record') {
        const quality = microscopeQuality(job);
        if (!quality.correctZoom) job.feedback = `Use ${SAMPLES[job.sample].zoom}× to frame this sample’s diagnostic structure.`;
        else if (!quality.sharp) job.feedback = 'Image too soft to compare reliably. Bring the edges into focus first.';
        else { if (!job.observations.includes(job.sample)) job.observations.push(job.sample); job.feedback = `${SAMPLES[job.sample].title} recorded. ${job.observations.length === 2 ? 'Both structures are documented. Run the spectrometer to test composition.' : 'Now load the unknown fragment and compare its structure.'}`; }
      }
      if (action === 'spectrum') {
        if (job.observations.length === 2) { job.stage = 'compare'; job.feedback = 'Composition scan ready. Compare the spectral peaks with the reference library before classifying the fragment.'; }
        else job.feedback = 'Record both sharply focused slides before running a composition comparison.';
      }
    } else if (job.stage === 'compare' && action === 'classify') {
      if (value === 'new') { job.stage = 'complete'; job.feedback = 'Repeat scan confirms the unknown signature. Aurora provisionally names this fictional element Aurorium (Ao).'; return true; }
      job.feedback = 'That reference does not match all three peaks. Compare each position, not just the shape under the microscope.';
    }
    return false;
  }
  function recordNote(state, id) {
    if (!Object.hasOwn(FIELD_NOTES, id) || state.notes.includes(id)) return false;
    state.notes.push(id); return true;
  }
  function completeTraining(state, simulation) {
    if (!state.repaired || simulation?.status !== 'complete' || simulation?.beacons !== 3 || simulation?.hits !== 3 || simulation?.blocks !== 2) return false;
    state.trained = true; return true;
  }
  function createTraining() {
    return { stage: 'navigate', status: 'playing', time: 0, x: 240, y: 226, shield: 100, shieldActive: false, fireAt: 0, pulseAt: 0, beacons: 0, hits: 0, blocks: 0, bullets: [], shots: [], targets: [{ x: 110, y: 66, hp: 1 }, { x: 240, y: 66, hp: 1 }, { x: 370, y: 66, hp: 1 }] };
  }
  const TRAINING_BEACONS = [{ x: 120, y: 190 }, { x: 360, y: 146 }, { x: 240, y: 210 }];
  function tickTraining(f, input, dt) {
    if (f.status !== 'playing' || !Number.isFinite(dt) || dt <= 0) return;
    dt = Math.min(dt, .05); f.time += dt;
    const dx = Number(Boolean(input.right)) - Number(Boolean(input.left)), dy = Number(Boolean(input.down)) - Number(Boolean(input.up)), length = Math.hypot(dx, dy) || 1;
    f.x = clamp(f.x + dx / length * 150 * dt, 18, 462); f.y = clamp(f.y + dy / length * 150 * dt, 110, 248);
    f.shieldActive = Boolean(input.shield) && f.shield > 0;
    f.shield = clamp(f.shield + (f.shieldActive ? -35 : 20) * dt, 0, 100);
    if (f.stage === 'navigate') {
      if (circleHit(f, TRAINING_BEACONS[f.beacons], 20)) f.beacons++;
      if (f.beacons === 3) f.stage = 'gunnery';
    } else if (f.stage === 'gunnery') {
      if (input.fire && f.time >= f.fireAt) { f.bullets.push({ x: f.x, y: f.y - 20 }); f.fireAt = f.time + .22; }
      for (const b of f.bullets) {
        b.y -= 240 * dt;
        const target = f.targets.find(t => t.hp && circleHit(t, b, 16));
        if (target) { target.hp = 0; b.y = -100; f.hits++; }
      }
      f.bullets = f.bullets.filter(b => b.y > -20);
      if (f.hits === 3) { f.stage = 'shield'; f.shield = 100; f.pulseAt = f.time + .5; f.bullets = []; }
    } else if (f.stage === 'shield') {
      if (f.time >= f.pulseAt) { f.shots.push({ x: f.x, y: f.y - 65 }); f.pulseAt = f.time + 1.2; }
      for (const b of f.shots) {
        b.y += 120 * dt;
        if (circleHit(f, b, 18)) { if (f.shieldActive) f.blocks++; b.y = 300; }
      }
      f.shots = f.shots.filter(b => b.y < 290);
      if (f.blocks >= 2) { f.blocks = 2; f.stage = 'complete'; f.status = 'complete'; }
    }
  }
  function createFlight(campaign) {
    if (campaign.chapter === 2) return createLevel2Flight(campaign);
    if (!campaign.trained) return null;
    const boss = campaign.checkpoint === 'boss';
    return { time: boss ? 31 : 0, x: 240, y: 226, hull: 100, shield: 100, shieldActive: false, invulnerable: 0, fireAt: 0, spawnAt: boss ? 9999 : 1, enemyAt: 0, bullets: [], hazards: [], shots: [], pickups: [], pod: boss || campaign.rescued ? null : { x: 240, y: -15 }, rescued: boss || campaign.rescued, boss: boss ? { hp: 80, x: 240, y: 52 } : null, bossShotAt: 0, rapid: 0, score: 0, status: 'playing', event: '' };
  }
  function circleHit(a, b, radius) { return Math.hypot(a.x - b.x, a.y - b.y) < radius; }
  function tickFlight(f, input, dt) {
    if (f.chapter === 2) { tickLevel2Flight(f, input, dt); return; }
    if (f.status !== 'playing' || !Number.isFinite(dt) || dt <= 0) return;
    dt = Math.min(dt, .05); f.time += dt; f.event = '';
    f.invulnerable = Math.max(0, f.invulnerable - dt); f.rapid = Math.max(0, f.rapid - dt);
    let dx = (input.right ? 1 : 0) - (input.left ? 1 : 0), dy = (input.down ? 1 : 0) - (input.up ? 1 : 0);
    const length = Math.hypot(dx, dy) || 1;
    f.x = clamp(f.x + dx / length * 150 * dt, 18, 462); f.y = clamp(f.y + dy / length * 150 * dt, 110, 248);
    f.shieldActive = Boolean(input.shield) && f.shield > 0;
    f.shield = clamp(f.shield + (f.shieldActive ? -35 : 13) * dt, 0, 100);
    if (input.fire && f.time >= f.fireAt) { f.bullets.push({ x: f.x, y: f.y - 20 }); f.fireAt = f.time + (f.rapid ? .1 : .22); }
    if (!f.boss && f.time < 30 && f.time >= f.spawnAt) {
      const index = Math.floor(f.time / 1.5);
      f.hazards.push({ x: 32 + (index * 113) % 416, y: -14, hp: 2, kind: index % 3 ? 'drone' : 'asteroid', age: 0 });
      f.spawnAt = f.time + 1.5;
    }
    if (!f.boss && f.time >= 31) { f.boss = { hp: 80, x: 240, y: 52 }; f.event = 'boss'; }
    for (const h of f.hazards) { h.age += dt; h.y += (h.kind === 'drone' ? 40 : 29) * dt; }
    if (f.time >= f.enemyAt) {
      for (const h of f.hazards.filter(h => h.kind === 'drone' && h.y > 10 && h.y < 180)) f.shots.push({ x: h.x, y: h.y + 10, vx: 0, vy: 78 });
      f.enemyAt = f.time + 1.7;
    }
    if (f.boss) {
      f.boss.x = 240 + Math.sin(f.time * .7) * 135;
      if (f.boss.hp > 0 && f.time >= f.bossShotAt) {
        const spread = f.boss.hp < 40 ? [-55, -28, 0, 28, 55] : [-40, 0, 40];
        for (const vx of spread) f.shots.push({ x: f.boss.x, y: 76, vx, vy: 75 });
        f.bossShotAt = f.time + 1.3;
      }
    }
    for (const b of f.bullets) b.y -= 240 * dt;
    for (const b of f.shots) { b.x += b.vx * dt; b.y += b.vy * dt; }
    for (const b of f.bullets) {
      const target = f.hazards.find(h => h.hp > 0 && circleHit(b, h, h.kind === 'asteroid' ? 17 : 14));
      if (target) {
        b.y = -100; target.hp--; f.score += 10;
        if (!target.hp && f.score % 40 === 0) f.pickups.push({ x: target.x, y: target.y, kind: f.score % 80 ? 'repair' : 'rapid' });
      } else if (f.boss && f.boss.hp > 0 && Math.abs(b.x - f.boss.x) < 27 && b.y < 75 && b.y > 25) { f.boss.hp--; b.y = -100; f.score += 5; }
    }
    const hit = f.shots.find(b => circleHit(b, f, 13)) || f.hazards.find(h => h.hp > 0 && circleHit(h, f, 24));
    if (hit && !f.invulnerable) { if (!f.shieldActive) f.hull = Math.max(0, f.hull - 20); hit.y = 300; f.invulnerable = .65; }
    if (f.pod) {
      f.pod.y = Math.min(175, f.pod.y + dt * 17);
      if (circleHit(f.pod, f, 29)) { f.pod = null; f.rescued = true; f.score += 100; f.event = 'rescue'; }
    }
    for (const p of f.pickups) {
      p.y += 28 * dt;
      if (circleHit(p, f, 23)) { if (p.kind === 'repair') f.hull = Math.min(100, f.hull + 20); else f.rapid = 8; p.y = 400; }
    }
    f.bullets = f.bullets.filter(b => b.y > -25);
    f.shots = f.shots.filter(b => b.y < 290 && b.x > -20 && b.x < 500);
    f.hazards = f.hazards.filter(h => h.y < 300 && h.hp > 0);
    f.pickups = f.pickups.filter(p => p.y < 290);
    if (!f.hull) f.status = 'failed';
    else if (f.boss && f.boss.hp <= 0 && f.rescued) { f.status = 'complete'; f.score += 500; }
  }
  function createWarden() { return { hp: 140, maxHp: 140, x: 240, y: 52, emitters: [{ offset: -48, hp: 6 }, { offset: 48, hp: 6 }] }; }
  function wardenPhase(f) { return f.boss?.emitters.some(e => e.hp > 0) ? 1 : f.boss?.hp > 70 ? 2 : 3; }
  function createLevel2Flight(campaign) {
    if (!campaign.completed || !campaign.trained || !campaign.calibrated || !campaign.discovered) return null;
    const boss = campaign.checkpoint2 === 'boss';
    return { chapter: 2, time: boss ? 28 : 0, x: 240, y: 226, hull: 100, shield: 100, shieldActive: false, invulnerable: 0, fireAt: 0, spawnAt: boss ? 9999 : 1, enemyAt: 2, bullets: [], hazards: [], shots: [], pickups: [], pod: null, rescued: true, boss: boss ? createWarden() : null, bossShotAt: boss ? 29.4 : 0, beamAt: 0, beams: [], pulseAt: 0, overloadUntil: 0, pulseFlash: 0, rapid: 0, wave: 0, score: 0, status: 'playing', event: '' };
  }
  function tickLevel2Flight(f, input, dt) {
    if (f.status !== 'playing' || !Number.isFinite(dt) || dt <= 0) return;
    dt = Math.min(dt, .05); f.time += dt; f.event = '';
    f.invulnerable = Math.max(0, f.invulnerable - dt); f.rapid = Math.max(0, f.rapid - dt); f.pulseFlash = Math.max(0, f.pulseFlash - dt);
    const dx = Number(Boolean(input.right)) - Number(Boolean(input.left)), dy = Number(Boolean(input.down)) - Number(Boolean(input.up)), length = Math.hypot(dx, dy) || 1;
    f.x = clamp(f.x + dx / length * 158 * dt, 18, 462); f.y = clamp(f.y + dy / length * 158 * dt, 110, 248);
    f.shieldActive = Boolean(input.shield) && f.shield > 0;
    f.shield = clamp(f.shield + (f.shieldActive ? -35 : 16) * dt, 0, 100);
    if (input.fire && f.time >= f.fireAt) { f.bullets.push({ x: f.x, y: f.y - 20 }); f.fireAt = f.time + (f.rapid ? .09 : .18); }
    if (input.pulse && f.time >= f.pulseAt) {
      f.overloadUntil = f.time + 4; f.pulseAt = f.time + 6; f.pulseFlash = .35;
      f.shots = f.shots.filter(b => !circleHit(b, f, 100)); f.event = 'pulse';
    }
    if (!f.boss && f.time < 25 && f.time >= f.spawnAt) {
      for (let i = 0; i < 4; i++) f.hazards.push({ baseX: 92 + i * 96, x: 92 + i * 96, y: -12 - i % 2 * 18, hp: 2, kind: 'invader', age: 0, wave: f.wave });
      f.wave++; f.spawnAt = f.time + 5;
    }
    for (const h of f.hazards) { h.age += dt; h.x = h.baseX + Math.sin(h.age * 1.6 + h.wave) * 32; h.y += 25 * dt; }
    if (!f.boss && f.time >= f.enemyAt) {
      for (const h of f.hazards.filter(h => h.y > 12 && h.y < 180).slice(0, 6)) f.shots.push({ x: h.x, y: h.y + 10, vx: clamp((f.x - h.x) * .22, -45, 45), vy: 95 });
      f.enemyAt = f.time + 1.8;
    }
    if (!f.boss && f.time >= 28) { f.boss = createWarden(); f.hazards = []; f.shots = []; f.bossShotAt = f.time + 1.4; f.event = 'boss'; }
    if (f.boss && f.boss.hp > 0) {
      f.boss.x = 240 + Math.sin(f.time * .85) * 122;
      const phase = wardenPhase(f);
      if (f.time >= f.bossShotAt) {
        const aim = phase === 1 ? 0 : clamp((f.x - f.boss.x) / Math.max(60, f.y - 76) * 100, -100, 100);
        for (const spread of phase === 3 ? [-66, -44, -22, 0, 22, 44, 66] : [-48, -24, 0, 24, 48]) f.shots.push({ x: f.boss.x, y: 80, vx: aim + spread, vy: phase === 3 ? 120 : 100 });
        f.bossShotAt = f.time + (phase === 3 ? 1.05 : 1.45);
      }
      if (phase === 3 && f.time >= f.beamAt) { f.beams.push({ x: clamp(f.x, 45, 435), width: 68, age: 0 }); f.beamAt = f.time + 4.6; }
    }
    for (const beam of f.beams) beam.age += dt;
    f.beams = f.beams.filter(b => b.age < 1.85);
    for (const b of f.bullets) {
      b.y -= 260 * dt;
      const target = f.hazards.find(h => h.hp > 0 && circleHit(b, h, 16));
      if (target) {
        b.y = -100; target.hp--; f.score += 15;
        if (!target.hp && f.score % 120 === 0) f.pickups.push({ x: target.x, y: target.y, kind: f.score % 240 ? 'repair' : 'rapid' });
      } else if (f.boss && f.boss.hp > 0 && b.y < 80 && b.y > 20) {
        const emitter = f.boss.emitters.find(e => e.hp > 0 && Math.abs(b.x - f.boss.x - e.offset) < 17);
        if (emitter) { b.y = -100; if (f.time < f.overloadUntil) { emitter.hp--; f.score += 10; if (!emitter.hp) f.pickups.push({ x: f.boss.x + emitter.offset, y: 85, kind: 'repair' }); } }
        else if (Math.abs(b.x - f.boss.x) < 27) { b.y = -100; if (wardenPhase(f) > 1) { f.boss.hp--; f.score += 5; } }
      }
    }
    for (const b of f.shots) { b.x += b.vx * dt; b.y += b.vy * dt; }
    const hit = f.shots.find(b => circleHit(b, f, 13)) || f.hazards.find(h => h.hp > 0 && circleHit(h, f, 24));
    const beamHit = f.beams.some(b => b.age >= 1.4 && Math.abs(b.x - f.x) < b.width / 2 + 10);
    if ((hit || beamHit) && !f.invulnerable) { if (!f.shieldActive) f.hull = Math.max(0, f.hull - 20); if (hit) hit.y = 400; f.invulnerable = .65; }
    for (const p of f.pickups) {
      p.y += 35 * dt;
      if (circleHit(p, f, 23)) { if (p.kind === 'repair') f.hull = Math.min(100, f.hull + 25); else f.rapid = 8; p.y = 400; }
    }
    f.bullets = f.bullets.filter(b => b.y > -25);
    f.shots = f.shots.filter(b => b.y < 290 && b.x > -20 && b.x < 500);
    f.hazards = f.hazards.filter(h => h.y < 300 && h.hp > 0);
    f.pickups = f.pickups.filter(p => p.y < 290);
    if (!f.hull) f.status = 'failed';
    else if (f.boss && f.boss.hp <= 0) { f.status = 'complete'; f.score += 900; }
  }
  const api = { WIDTH, HEIGHT, ROOMS, FIELD_NOTES, SIGNAL_MODULES, NETWORK_HINTS, SAMPLES, MICROSCOPE_HINTS, createCampaign, restoreCampaign, validPosition, move, nearby, objective, toggleRelay, createRelayJob, workRelay, createNetworkJob, workNetwork, createMicroscope, microscopeQuality, workMicroscope, recordNote, createTraining, tickTraining, TRAINING_BEACONS, completeTraining, createFlight, tickFlight, wardenPhase };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.SpaceCadetCore = api;
})(typeof window === 'undefined' ? globalThis : window);
