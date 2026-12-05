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
