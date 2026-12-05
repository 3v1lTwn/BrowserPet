import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { findAdjacentBrowserWindow } from '../extension/shared/windowRouter.js';
import { buildSpritePrompt, POSE_LAYOUTS } from '../extension/shared/slicer.js';

const require = createRequire(import.meta.url);
const { DEFAULT_SETTINGS, sanitizeSettings, PetBehaviorEngine, PetToyEngine, PettingDetector } = require('../extension/shared/engine.js');

test('Default settings use 140 px petSize and 150 px/s movementSpeed', () => {
  const s = sanitizeSettings(DEFAULT_SETTINGS);
  assert.equal(s.petSize, 140);
  assert.equal(s.movementSpeed, 150);
  assert.equal(s.crossBrowserWindows, true);
  assert.equal(s.autonomousLiving, true);
});

test('Side-by-side browser window router transfers pet right -> left and left -> right', () => {
  const leftWin = { id: 1, left: 0, top: 40, width: 800, height: 900, type: 'normal', state: 'normal' };
  const rightWin = { id: 2, left: 808, top: 40, width: 800, height: 900, type: 'normal', state: 'normal' };
  const minimizedWin = { id: 3, left: 810, top: 40, width: 800, height: 900, type: 'normal', state: 'minimized' };

  const targetRight = findAdjacentBrowserWindow(leftWin, [leftWin, rightWin, minimizedWin], 'right');
  assert.equal(targetRight?.id, 2);

  const targetLeft = findAdjacentBrowserWindow(rightWin, [leftWin, rightWin, minimizedWin], 'left');
  assert.equal(targetLeft?.id, 1);

  const noneLeft = findAdjacentBrowserWindow(leftWin, [leftWin, rightWin], 'left');
  assert.equal(noneLeft, null);
});

test('Pet jumps to floating element corner first and only climbs once touching its edge', () => {
  const engine = new PetBehaviorEngine({ width: 1200, height: 800 }, { petSize: 100, movementSpeed: 150 });
  const floatingCard = { x: 300, y: 180, width: 520, height: 280 }; // top at y = 460
  engine.perchSurfaces = [floatingCard];
  engine.setPosition(120, 0);

  const ball = { x: 520, y: 470 };
  let jumpedBeforeClimb = false;
  let climbedBelow = false;
  let firstClimbY = null;
  let caught = false;

  for (let i = 0; i < 420; i++) {
    const events = engine.step(1 / 60, null, ball, 'ball');
    if (engine.state === 'falling' && engine.vy > 0 && firstClimbY === null) jumpedBeforeClimb = true;
    if (engine.state === 'climbing') {
      if (firstClimbY === null) firstClimbY = engine.y;
      if (engine.y < floatingCard.y - 4) climbedBelow = true;
    }
    if (events.includes('caughtToy')) { caught = true; break; }
  }

  assert.equal(jumpedBeforeClimb, true);
  assert.equal(climbedBelow, false);
  assert.ok((firstClimbY ?? 0) >= floatingCard.y - 1);
  assert.equal(caught, true);
});

test('PetToyEngine caps rally at 4 bats and consumes treats', () => {
  const ball = new PetToyEngine('ball', 400, 200, 120, 0, { width: 1200, height: 800 });
  for (let i = 0; i < 4; i++) {
    for (let s = 0; s < 5; s++) ball.step(0.1);
    ball.handlePetCatch('right');
  }
  assert.equal(ball.isActive, false);

  const treat = new PetToyEngine('treat', 400, 0, 0, 0, { width: 1200, height: 800 });
  treat.handlePetCatch('left');
  assert.equal(treat.isActive, false);
});

test('PettingDetector triggers on back-and-forth rubbing', () => {
  const d = new PettingDetector();
  let t = 0;
  let triggered = false;
  for (const x of [100, 130, 160, 130, 100, 130, 160]) {
    t += 0.04;
    if (d.recordPoint(x, 100, t)) { triggered = true; break; }
  }
  assert.equal(triggered, true);
});

test('Standard 4x3 layout has 12 poses and builds clear prompt', () => {
  assert.equal(POSE_LAYOUTS['4x3'].poses.length, 12);
  const prompt = buildSpritePrompt('photorealistic');
  assert.ok(prompt.includes('4 columns x 3 rows'));
  assert.ok(prompt.includes('#FFFFFF'));
});

test('Multi-monitor window router finds window across monitors with gap and vertical offset', () => {
  const macbookWin = { id: 10, left: 100, top: 200, width: 1200, height: 800, type: 'normal', state: 'normal' };
  const externalWin = { id: 11, left: 2100, top: 40, width: 1400, height: 950, type: 'normal', state: 'normal' };
  const targetRight = findAdjacentBrowserWindow(macbookWin, [macbookWin, externalWin], 'right');
  assert.equal(targetRight?.id, 11);
  const targetLeft = findAdjacentBrowserWindow(externalWin, [macbookWin, externalWin], 'left');
  assert.equal(targetLeft?.id, 10);
});

test('PetToyEngine emits crossRight when hitting right edge with neighbor and preserves velocity on transfer', () => {
  const ball = new PetToyEngine('ball', 750, 120, 320, 150, { width: 800, height: 600 });
  ball.canCrossRight = true;
  let crossed = false;
  let crossData = null;
  for (let i = 0; i < 40; i++) {
    const events = ball.step(1 / 60);
    if (events.includes('crossRight')) {
      crossed = true;
      crossData = ball.lastEdgeCross;
      break;
    }
  }
  assert.equal(crossed, true);
  assert.ok(crossData && crossData.vx > 200);

  const transferred = PetToyEngine.fromEdgeTransfer('left', crossData, { width: 800, height: 600 });
  assert.ok(transferred.x <= 8);
  assert.ok(transferred.vx > 200);
});

test('PetBehaviorEngine chases toy across window edge and emits crossRight', () => {
  const engine = new PetBehaviorEngine({ width: 800, height: 600 }, { petSize: 120, movementSpeed: 150 });
  engine.canCrossRight = true;
  engine.setPosition(520, 0);
  engine.chaseAcrossEdge('right');

  let crossed = false;
  for (let i = 0; i < 180; i++) {
    const events = engine.step(1 / 60, null, null, 'ball');
    if (events.includes('crossRight')) {
      crossed = true;
      break;
    }
  }
  assert.equal(crossed, true);
  assert.ok(engine.lastEdgeCross && engine.lastEdgeCross.vx > 100);
});

test('PetBehaviorEngine walking to open edge crosses instead of stopping idle', () => {
  const engine = new PetBehaviorEngine({ width: 800, height: 600 }, { petSize: 120, movementSpeed: 150 });
  engine.canCrossRight = true;
  engine.setPosition(600, 0);
  engine.state = 'walking';
  engine.walkTargetX = engine.maxX;
  engine.facing = 'right';

  let crossed = false;
  for (let i = 0; i < 120; i++) {
    const events = engine.step(1 / 60, null, null, 'ball');
    if (events.includes('crossRight')) {
      crossed = true;
      break;
    }
  }
  assert.equal(crossed, true);
});
