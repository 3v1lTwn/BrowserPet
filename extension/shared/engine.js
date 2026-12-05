(function (root) {
  'use strict';

  const DEFAULT_SETTINGS = Object.freeze({
    selectedPetId: 'builtin-mochi',
    petSize: 140,
    movementSpeed: 150,
    behaviorMode: 'roam', // 'roam' | 'followMouse' | 'stayPut'
    perchOnElements: true,
    autonomousLiving: true,
    showParticles: true,
    isVisible: true,
    isPaused: false,
    crossBrowserWindows: true
  });

  const GRAVITY = 1500;
  const CURSOR_STOP_DIST = 65;
  const MAX_TOSS_SPEED = 900;
  const WALK_ACCEL = 420;
  const WALK_DECEL = 520;
  const CHASE_ACCEL = 680;

  function clamp(v, lo, hi) {
    return Number.isFinite(v) ? Math.min(Math.max(v, lo), hi) : lo;
  }

  function moveToward(cur, target, maxDelta) {
    if (Math.abs(target - cur) <= maxDelta) return target;
    return cur + (target > cur ? maxDelta : -maxDelta);
  }

  function sanitizeSettings(raw) {
    const merged = Object.assign({}, DEFAULT_SETTINGS, raw || {});
    merged.petSize = clamp(Number(merged.petSize), 64, 280);
    merged.movementSpeed = clamp(Number(merged.movementSpeed), 30, 300);
    if (!['roam', 'followMouse', 'stayPut'].includes(merged.behaviorMode)) {
      merged.behaviorMode = 'roam';
    }
    merged.perchOnElements = merged.perchOnElements !== false;
    merged.autonomousLiving = merged.autonomousLiving !== false;
    merged.showParticles = merged.showParticles !== false;
    merged.isVisible = merged.isVisible !== false;
    merged.isPaused = merged.isPaused === true;
    merged.crossBrowserWindows = merged.crossBrowserWindows !== false;
    return merged;
  }

  class PettingDetector {
    constructor() {
      this.reset();
    }
    reset() {
      this.lastPoint = null;
      this.lastTime = -1;
      this.lastDir = null;
      this.reversals = 0;
      this.distance = 0;
      this.lastTrigger = -100;
    }
    recordPoint(x, y, t) {
      if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(t)) return false;
      if (!this.lastPoint || t - this.lastTime > 0.65) {
        this.lastPoint = { x, y };
        this.lastTime = t;
        this.lastDir = null;
        this.reversals = 0;
        this.distance = 0;
        return false;
      }
      const dx = x - this.lastPoint.x;
      const dy = y - this.lastPoint.y;
      const dist = Math.hypot(dx, dy);
      if (dist < 8) return false;
      const dir = { dx: dx / dist, dy: dy / dist };
      if (this.lastDir) {
        const dot = this.lastDir.dx * dir.dx + this.lastDir.dy * dir.dy;
        if (dot < -0.35) {
          this.reversals++;
          this.lastDir = dir;
        } else if (dot > 0.2) {
          this.lastDir = dir;
        }
      } else {
        this.lastDir = dir;
      }
      this.distance += dist;
      this.lastPoint = { x, y };
      this.lastTime = t;
      if (this.reversals >= 2 && this.distance >= 85 && t - this.lastTrigger >= 0.85) {
        this.lastTrigger = t;
        this.lastDir = null;
        this.reversals = 0;
        this.distance = 0;
        return true;
      }
      return false;
    }
  }

  class PetToyEngine {
    constructor(kind, x, y, vx, vy, bounds, radius = 18) {
      this.kind = kind; // 'ball' | 'treat'
      this.x = x;
      this.y = y;
      this.vx = vx;
      this.vy = vy;
      this.bounds = bounds; // { width, height } bottom-left Y-up
      this.radius = Math.max(10, radius);
      this.rotation = 0;
      this.squashY = 1;
      this.isActive = true;
      this.isDragged = false;
      this.perchSurfaces = [];
      this.lifetime = 0;
      this.maxLifetime = kind === 'ball' ? 22 : 28;
      this.catchCooldown = 0;
      this.batCount = 0;
      this.maxBats = 4;
      this.canCrossLeft = false;
      this.canCrossRight = false;
      this.lastEdgeCross = null;
      this.isEnteringEdge = false;
    }
    static fromEdgeTransfer(enterSide, data, bounds) {
      const radius = Math.max(10, data?.radius || 18);
      const maxY = Math.max(0, (bounds.height || 600) - radius * 2);
      // Start just outside the edge so the ball slides smoothly into view!
      const x = enterSide === 'left' ? -radius * 1.5 : (bounds.width || 800) - radius * 0.5;
      const y = clamp(data?.y ?? 20, 0, maxY);
      const speedX = Math.max(120, Math.abs(data?.vx ?? 220));
      const vx = enterSide === 'left' ? speedX : -speedX;
      const vy = Number.isFinite(data?.vy) ? data.vy : 80;
      const toy = new PetToyEngine(data?.kind || 'ball', x, y, vx, vy, bounds, radius);
      toy.batCount = Math.max(0, Number(data?.batCount) || 0);
      toy.lifetime = Math.max(0, Number(data?.lifetime) || 0);
      toy.rotation = Number.isFinite(data?.rotation) ? data.rotation : 0;
      toy.isEnteringEdge = true;
      return toy;
    }
    bounceFromEdge(side) {
      const maxX = Math.max(0, this.bounds.width - this.radius * 2);
      if (side === 'left') {
        this.x = 0;
        this.vx = Math.abs(this.vx) * 0.72;
      } else if (side === 'right') {
        this.x = maxX;
        this.vx = -Math.abs(this.vx) * 0.72;
      }
      this.lastEdgeCross = null;
    }
    get center() {
      return { x: this.x + this.radius, y: this.y + this.radius };
    }
    step(rawDt) {
      if (!this.isActive || !Number.isFinite(rawDt) || rawDt <= 0) return [];
      const dt = Math.min(rawDt, 0.08);
      const events = [];
      if (this.catchCooldown > 0) this.catchCooldown = Math.max(0, this.catchCooldown - dt);
      if (this.isDragged) {
        this.squashY += (1 - this.squashY) * Math.min(1, dt * 14);
        return events;
      }
      this.lifetime += dt;
      if (this.lifetime >= this.maxLifetime) {
        this.isActive = false;
        return ['expired'];
      }
      this.squashY += (1 - this.squashY) * Math.min(1, dt * 12);
      const prevY = this.y;
      this.vy -= 1350 * dt;
      this.x += this.vx * dt;
      this.y += this.vy * dt;

      const restitution = this.kind === 'ball' ? 0.68 : 0.25;
      const friction = this.kind === 'ball' ? 0.992 : 0.92;
      const maxX = Math.max(0, this.bounds.width - this.radius * 2);
      this.lastEdgeCross = null;

      if (this.isEnteringEdge) {
        // Allow ball to smoothly slide across the border until fully inside bounds
        if (this.x >= 0 && this.x <= maxX) {
          this.isEnteringEdge = false;
        }
      } else if (this.x <= 0) {
        this.x = 0;
        if (this.canCrossLeft && this.vx < -20) {
          this.lastEdgeCross = {
            side: 'left',
            y: this.y,
            vx: this.vx,
            vy: this.vy,
            kind: this.kind,
            radius: this.radius,
            rotation: this.rotation,
            batCount: this.batCount,
            lifetime: this.lifetime
          };
          events.push('crossLeft');
        } else {
          this.vx = Math.abs(this.vx) * 0.72;
        }
      } else if (this.x >= maxX) {
        this.x = maxX;
        if (this.canCrossRight && this.vx > 20) {
          this.lastEdgeCross = {
            side: 'right',
            y: this.y,
            vx: this.vx,
            vy: this.vy,
            kind: this.kind,
            radius: this.radius,
            rotation: this.rotation,
            batCount: this.batCount,
            lifetime: this.lifetime
          };
          events.push('crossRight');
        } else {
          this.vx = -Math.abs(this.vx) * 0.72;
        }
      }

      let landed = false;
      if (this.vy <= 0) {
        const cx = this.x + this.radius;
        let hitY = null;
        for (const s of this.perchSurfaces) {
          const topY = s.y + s.height;
          if (topY <= 8) continue;
          if (cx < s.x + 4 || cx > s.x + s.width - 4) continue;
          if (prevY >= topY - 4 && this.y <= topY) {
            hitY = hitY === null ? topY : Math.max(hitY, topY);
          }
        }
        if (hitY !== null) {
          this.y = hitY;
          if (Math.abs(this.vy) > 95) {
            this.vy = Math.abs(this.vy) * restitution;
            this.squashY = this.kind === 'ball' ? 0.74 : 0.88;
            events.push('bounced');
          } else {
            this.vy = 0;
            this.vx *= friction;
            if (Math.abs(this.vx) < 8) this.vx = 0;
          }
          landed = true;
        }
      }

      if (!landed && this.y <= 0) {
        this.y = 0;
        if (Math.abs(this.vy) > 95) {
          this.vy = Math.abs(this.vy) * restitution;
          this.squashY = this.kind === 'ball' ? 0.72 : 0.88;
          events.push('bounced');
        } else {
          this.vy = 0;
          this.vx *= friction;
          if (Math.abs(this.vx) < 8) this.vx = 0;
        }
      }

      if (this.kind === 'ball') {
        this.rotation -= (this.vx * dt) / Math.max(8, this.radius);
      }
      return events;
    }
    beginDrag() {
      this.isDragged = true;
      this.vx = 0;
      this.vy = 0;
      this.lifetime = 0;
      this.batCount = 0;
    }
    updateDrag(x, y, dt) {
      if (!this.isDragged) return;
      if (dt > 0.001) {
        const cdt = Math.min(dt, 0.1);
        const nvx = clamp((x - this.x) / cdt, -1100, 1100);
        const nvy = clamp((y - this.y) / cdt, -1100, 1100);
        this.vx = this.vx * 0.35 + nvx * 0.65;
        this.vy = this.vy * 0.35 + nvy * 0.65;
      }
      this.x = x;
      this.y = y;
    }
    endDrag() {
      this.isDragged = false;
    }
    handlePetCatch(facing) {
      if (!this.isActive || this.isDragged || this.catchCooldown > 0) return [];
      if (this.kind === 'treat') {
        this.isActive = false;
        return ['caught', 'consumed'];
      }
      this.batCount++;
      if (this.batCount >= this.maxBats) {
        this.isActive = false;
        return ['caught', 'expired'];
      }
      const dir = facing === 'right' ? 1 : -1;
      this.vx = dir * 320;
      this.vy = 440;
      this.squashY = 0.72;
      this.catchCooldown = 0.35;
      return ['caught'];
    }
  }

  class PetBehaviorEngine {
    constructor(bounds, opts = {}) {
      this.bounds = { width: Math.max(200, bounds.width || 1200), height: Math.max(200, bounds.height || 800) };
      this.petSize = clamp(opts.petSize ?? 140, 32, 280);
      this.movementSpeed = clamp(opts.movementSpeed ?? 150, 20, 300);
      this.behaviorMode = opts.behaviorMode || 'roam';
      this.perchOnElements = opts.perchOnElements !== false;
      this.autonomousLiving = opts.autonomousLiving !== false;
      this.perchSurfaces = [];

      this.x = Math.max(0, (this.bounds.width - this.petSize) * 0.5);
      this.y = 0;
      this.vx = 0;
      this.vy = 0;
      this.state = 'idle';
      this.facing = 'right';
      this.animationPhase = 0;
      this.gaitPhase = 0;
      this.speedRatio = 0;
      this.turnProgress = 1;
      this.horizontalAcceleration = 0;
      this.squashY = 1;

      this.stateTimer = 0;
      this.stateDuration = 2.0;
      this.sleepParticleTimer = 0;
      this.dragIdleTime = 0;
      this.dropThroughTimer = 0;
      this.windowLeapCooldown = 0;
      this.climbingTargetY = null;
      this.climbingLandingX = null;
      this.pendingClimbSurface = null;
      this.pendingClimbFromLeft = true;
      this.pendingClimbLatchY = 0;
      this.walkTargetX = null;
      this.roamSpeedMultiplier = 1;
      this.idleStreak = 0;
      this.canCrossLeft = false;
      this.canCrossRight = false;
      this.pendingCrossDirection = null;
      this.lastEdgeCross = null;
      this.isEnteringEdge = false;
      this.rngState = (opts.seed || 0x5eedcafe) >>> 0;
      if (this.rngState === 0) this.rngState = 1;
    }

    get maxX() { return Math.max(0, this.bounds.width - this.petSize); }
    get maxY() { return Math.max(0, this.bounds.height - this.petSize); }
    get center() { return { x: this.x + this.petSize * 0.5, y: this.y + this.petSize * 0.5 }; }

    nextRand() {
      let x = this.rngState;
      x ^= x << 13;
      x ^= x >>> 17;
      x ^= x << 5;
      this.rngState = x >>> 0;
      return this.rngState / 4294967296;
    }

    setPosition(x, y) {
      this.x = clamp(x, 0, this.maxX);
      this.y = clamp(y, 0, this.maxY);
    }

    enterFromEdge(side, yFromBottom, vx, vy = 0, opts = {}) {
      this.y = clamp(yFromBottom || 0, 0, this.maxY);
      // Start off-screen so the pet's nose peeks in smoothly as its tail exits the previous window!
      this.x = side === 'left' ? -this.petSize * 0.85 : this.bounds.width - this.petSize * 0.15;
      this.facing = side === 'left' ? 'right' : 'left';
      this.turnProgress = this.facing === 'right' ? 1 : -1;
      const speed = Math.max(this.movementSpeed * 0.9, Math.abs(vx || 0));
      this.vx = side === 'left' ? speed : -speed;
      this.vy = Number.isFinite(vy) ? vy : 0;
      if (Number.isFinite(opts.gaitPhase)) this.gaitPhase = opts.gaitPhase;
      if (Number.isFinite(opts.animationPhase)) this.animationPhase = opts.animationPhase;
      this.isEnteringEdge = true;
      this.pendingCrossDirection = null;
      this.lastEdgeCross = null;
      this.pendingClimbSurface = null;
      this.climbingTargetY = null;
      if (this.y > 4 || this.vy > 20) {
        this.state = 'falling';
        this.walkTargetX = null;
      } else {
        this.y = 0;
        this.state = 'walking';
        this.walkTargetX = side === 'left'
          ? Math.min(this.maxX, Math.max(this.petSize * 1.2, this.bounds.width * 0.45))
          : Math.max(0, Math.min(this.maxX - this.petSize * 1.2, this.bounds.width * 0.55 - this.petSize));
      }
    }

    chaseAcrossEdge(side) {
      if (side !== 'left' && side !== 'right') return;
      if (this.state === 'sleeping') this.wakeUp();
      if (this.state === 'dragged' || this.state === 'climbing') return;
      this.pendingCrossDirection = side;
      this.facing = side;
      this.state = 'chasingCursor';
      this.walkTargetX = side === 'left' ? 0 : this.maxX;
    }

    handleClick() {
      if (this.state === 'sleeping') this.wakeUp();
      this.state = 'happy';
      this.stateTimer = 0;
      this.stateDuration = 1.4;
      this.vx = 0;
      this.vy = 260;
      this.squashY = 1.22;
      return ['clicked', 'heart'];
    }

    handlePetted() {
      if (this.state === 'sleeping') this.wakeUp();
      this.state = 'happy';
      this.stateTimer = 0;
      this.stateDuration = 1.6;
      this.vx = 0;
      this.squashY = 0.86;
      return ['heart'];
    }

    beginDrag() {
      this.state = 'dragged';
      this.vx = 0;
      this.vy = 0;
      this.dragIdleTime = 0;
      this.walkTargetX = null;
      this.climbingTargetY = null;
      this.climbingLandingX = null;
      this.pendingClimbSurface = null;
      this.squashY = 1.08;
    }

    updateDrag(x, y, dt) {
      if (this.state !== 'dragged') return;
      this.dragIdleTime = 0;
      if (dt > 0.001) {
        const cdt = Math.min(dt, 0.1);
        const nvx = clamp((x - this.x) / cdt, -MAX_TOSS_SPEED, MAX_TOSS_SPEED);
        const nvy = clamp((y - this.y) / cdt, -MAX_TOSS_SPEED, MAX_TOSS_SPEED);
        this.vx = this.vx * 0.4 + nvx * 0.6;
        this.vy = this.vy * 0.4 + nvy * 0.6;
        if (Math.abs(nvx) > 25) this.facing = nvx >= 0 ? 'right' : 'left';
      }
      this.setPosition(x, y);
    }

    endDrag() {
      if (this.state !== 'dragged') return;
      if (this.y > 1 || this.vy > 20) {
        this.state = 'falling';
      } else {
        this.y = 0;
        this.vx = 0;
        this.vy = 0;
        this.state = 'idle';
        this.stateTimer = 0;
        this.stateDuration = 1.8;
        this.squashY = 0.82;
      }
    }

    toggleSleep() {
      if (this.state === 'sleeping') {
        this.wakeUp();
      } else {
        this.state = 'sleeping';
        this.vx = 0;
        this.vy = 0;
        this.walkTargetX = null;
        this.climbingTargetY = null;
        this.pendingClimbSurface = null;
        this.y = 0;
        this.sleepParticleTimer = 1.5;
        this.squashY = 0.9;
      }
    }

    wakeUp() {
      if (this.state !== 'sleeping') return;
      this.state = 'idle';
      this.stateTimer = 0;
      this.stateDuration = 1.8;
      this.idleStreak = 0;
      this.squashY = 1.12;
    }

    step(rawDt, cursor = null, toy = null, toyKind = 'ball') {
      if (!Number.isFinite(rawDt) || rawDt <= 0) return [];
      const dt = Math.min(rawDt, 0.1);
      const events = [];
      const prevX = this.x;
      const prevVx = this.vx;
      this.lastEdgeCross = null;

      this.animationPhase += dt;
      if (this.dropThroughTimer > 0) this.dropThroughTimer = Math.max(0, this.dropThroughTimer - dt);
      if (this.windowLeapCooldown > 0) this.windowLeapCooldown = Math.max(0, this.windowLeapCooldown - dt);
      this.squashY += (1 - this.squashY) * Math.min(1, dt * 10);

      if (this.state === 'dragged') {
        this.squashY = 1.08;
        this.dragIdleTime += dt;
        if (this.dragIdleTime > 0.06) {
          const decay = Math.max(0, 1 - dt * 18);
          this.vx *= decay;
          this.vy *= decay;
          if (Math.hypot(this.vx, this.vy) < 5) { this.vx = 0; this.vy = 0; }
        }
        this._updateTelemetry(dt, prevX, prevVx);
        return events;
      }

      if (this.state === 'falling') {
        this._stepFalling(dt, events);
      } else if (this.state === 'climbing') {
        this._stepClimbing(dt, events);
      } else if (this.state === 'sleeping') {
        this.vx = 0; this.vy = 0;
        const p = this._activePerch();
        if (p) this.y = p.y + p.height;
        else if (this.y > 1) { this.state = 'falling'; this._stepFalling(dt, events); }
        else this.y = 0;
        this.sleepParticleTimer += dt;
        if (this.sleepParticleTimer >= 1.8) {
          this.sleepParticleTimer = 0;
          events.push('sleepZ');
        }
      } else if (this.state === 'happy') {
        this._stepHappy(dt);
      } else if (this.state === 'eating') {
        this.stateTimer += dt;
        this.vx = 0; this.vy = 0;
        if (this.stateTimer >= this.stateDuration) {
          this.state = 'idle';
          this.stateTimer = 0;
          this.stateDuration = 2.0;
        }
      } else {
        const support = this._activePerch();
        const supportY = support ? support.y + support.height : 0;
        if (this.y > supportY + 2) {
          this.state = 'falling';
          this._stepFalling(dt, events);
        } else {
          this.y = supportY;
          if (toy) {
            this.pendingCrossDirection = null;
            this._stepChasingToy(dt, toy, toyKind, support, events);
          } else {
            this._stepGrounded(dt, cursor, support, events);
          }
        }
      }

      if (this.isEnteringEdge) {
        if (this.x >= 0 && this.x <= this.maxX) {
          this.isEnteringEdge = false;
          this.x = clamp(this.x, 0, this.maxX);
        } else {
          this.x = clamp(this.x, -this.petSize, this.bounds.width);
        }
      } else {
        this.x = clamp(this.x, 0, this.maxX);
      }
      this.y = clamp(this.y, 0, this.maxY);
      this._updateTelemetry(dt, prevX, prevVx);
      return events;
    }

    _stepFalling(dt, events) {
      const prevY = this.y;
      this.vy -= GRAVITY * dt;
      this.x += this.vx * dt;
      this.y += this.vy * dt;

      if (this.isEnteringEdge) {
        if (this.x >= 0 && this.x <= this.maxX) {
          this.isEnteringEdge = false;
        }
      } else if (this.x <= 0) {
        this.x = 0;
        if (this.canCrossLeft && this.vx < -20 && !this.pendingClimbSurface) {
          this.lastEdgeCross = { side: 'left', y: this.y, vx: this.vx, vy: this.vy };
          events.push('crossLeft');
        } else {
          this.vx = Math.abs(this.vx) * 0.45;
          this.facing = 'right';
        }
      } else if (this.x >= this.maxX) {
        this.x = this.maxX;
        if (this.canCrossRight && this.vx > 20 && !this.pendingClimbSurface) {
          this.lastEdgeCross = { side: 'right', y: this.y, vx: this.vx, vy: this.vy };
          events.push('crossRight');
        } else {
          this.vx = -Math.abs(this.vx) * 0.45;
          this.facing = 'left';
        }
      }

      if (this.y >= this.maxY) {
        this.y = this.maxY;
        if (this.vy > 0) this.vy = -this.vy * 0.25;
      }

      // Leap-to-corner-then-climb latch onto floating element
      if (this.pendingClimbSurface) {
        if (!this.perchOnElements) {
          this.pendingClimbSurface = null;
        } else {
          const s = this.pendingClimbSurface;
          const climbX = this.pendingClimbFromLeft
            ? Math.max(0, s.x - this.petSize * 0.42)
            : Math.min(this.maxX, s.x + s.width - this.petSize * 0.58);
          const reachedCorner = this.y >= s.y - 4;
          const reachedLatch = this.y >= this.pendingClimbLatchY - 8 || this.vy <= 40;
          if (reachedCorner && reachedLatch) {
            const landX = this.pendingClimbFromLeft
              ? Math.min(this.maxX, s.x + 24)
              : Math.max(0, s.x + s.width - this.petSize - 24);
            this.x = climbX;
            this.y = Math.max(s.y, this.y);
            this.facing = this.pendingClimbFromLeft ? 'right' : 'left';
            this.climbingTargetY = s.y + s.height;
            this.climbingLandingX = landX;
            this.pendingClimbSurface = null;
            this.state = 'climbing';
            this.vx = 0;
            this.vy = this.movementSpeed * 0.90;
            this.squashY = 0.88;
            return;
          }
        }
      }

      if (this.perchOnElements && this.dropThroughTimer <= 0 && this.vy <= 0) {
        const cx = this.center.x;
        let landedY = null;
        for (const s of this.perchSurfaces) {
          const topY = s.y + s.height;
          if (topY <= 8 || topY > this.maxY) continue;
          if (cx < s.x + 12 || cx > s.x + s.width - 12) continue;
          if (prevY >= topY - 4 && this.y <= topY) {
            landedY = landedY === null ? topY : Math.max(landedY, topY);
          }
        }
        if (landedY !== null) {
          this.pendingClimbSurface = null;
          this.y = landedY;
          this.vx = 0; this.vy = 0;
          this.state = 'idle';
          this.stateTimer = 0;
          this.stateDuration = 1.8;
          this.squashY = 0.76;
          events.push('landed');
          return;
        }
      }

      if (this.y <= 0) {
        this.pendingClimbSurface = null;
        this.y = 0;
        this.vx = 0; this.vy = 0;
        this.state = 'idle';
        this.stateTimer = 0;
        this.stateDuration = 1.5;
        this.squashY = 0.74;
        events.push('landed');
      }
    }

    _stepHappy(dt) {
      this.stateTimer += dt;
      const support = this._activePerch();
      const supportY = support ? support.y + support.height : 0;
      if (this.y > supportY || this.vy > 0) {
        this.vy -= GRAVITY * dt;
        this.y += this.vy * dt;
        if (this.y <= supportY) {
          this.y = supportY;
          this.vy = 0;
          this.squashY = 0.84;
        }
      }
      if (this.stateTimer >= this.stateDuration && this.y <= supportY + 0.5) {
        this.state = 'idle';
        this.stateTimer = 0;
        this.stateDuration = 2.0;
      }
    }

    _stepChasingToy(dt, toy, toyKind, support, events) {
      const dx = toy.x - this.center.x;
      const dy = toy.y - this.center.y;
      const dir = dx >= 0 ? 1 : -1;

      if (Math.abs(dx) <= this.petSize * 0.42 && Math.abs(dy) <= this.petSize * 0.75) {
        this.facing = dir > 0 ? 'right' : 'left';
        this.stateTimer = 0;
        if (toyKind === 'treat') {
          this.state = 'eating';
          this.stateDuration = 1.8;
          this.vx = 0; this.vy = 0;
          this.squashY = 0.9;
          events.push('ateTreat', 'caughtToy', 'heart');
        } else {
          this.state = 'happy';
          this.stateDuration = 0.42;
          this.vx = dir * 90;
          this.vy = 270;
          this.squashY = 1.24;
          events.push('caughtToy', 'heart');
        }
        return;
      }

      if (support && toy.y < this.y - 24) {
        this._triggerDrop(toy.x);
        return;
      }

      if (this.perchOnElements && toy.y > this.y + this.petSize * 0.85) {
        const target = this._surfaceSupporting(toy);
        if (target) {
          const nearL = Math.abs(this.center.x - target.x) <= 65;
          const nearR = Math.abs(this.center.x - (target.x + target.width)) <= 65;
          if (nearL || nearR) {
            this._startClimbing(target, nearL);
            return;
          }
          if (this.center.x >= target.x && this.center.x <= target.x + target.width) {
            const dL = Math.abs(this.center.x - target.x);
            const dR = Math.abs(this.center.x - (target.x + target.width));
            const eDir = dL <= dR ? -1 : 1;
            this.state = 'chasingCursor';
            this.vx = moveToward(this.vx, eDir * this.movementSpeed * 1.48, CHASE_ACCEL * dt);
            this.vy = 0;
            this.facing = eDir > 0 ? 'right' : 'left';
            this.x += this.vx * dt;
            return;
          }
        }
      }

      if (Math.abs(dx) <= this.petSize * 0.45 && toy.y > this.y + this.petSize * 0.75) {
        this.facing = dir > 0 ? 'right' : 'left';
        this.state = 'idle';
        this.vx = 0; this.vy = 0;
        return;
      }

      const minBX = support ? Math.max(0, support.x) : 0;
      const maxBX = support ? Math.min(this.maxX, Math.max(support.x, support.x + support.width - this.petSize)) : this.maxX;
      const blockedL = dx < 0 && this.x <= minBX + 0.5;
      const blockedR = dx > 0 && this.x >= maxBX - 0.5;
      if (!blockedL && !blockedR) {
        this.state = 'chasingCursor';
        const isRev = this.vx * dir < -15;
        this.vx = moveToward(this.vx, dir * this.movementSpeed * 1.48, (isRev ? WALK_DECEL * 2 : CHASE_ACCEL) * dt);
        this.vy = 0;
        if (!isRev || Math.abs(this.vx) < 35) this.facing = dir > 0 ? 'right' : 'left';
        this.x += this.vx * dt;
      } else {
        this.facing = dir > 0 ? 'right' : 'left';
        this.state = 'idle';
        this.vx = 0; this.vy = 0;
      }
    }

    _stepGrounded(dt, cursor, support, events = []) {
      const minBX = support ? Math.max(0, support.x) : 0;
      const maxBX = support ? Math.min(this.maxX, Math.max(support.x, support.x + support.width - this.petSize)) : this.maxX;

      // Chasing a toy that just crossed into the adjacent browser window!
      if (this.pendingCrossDirection) {
        const dirSide = this.pendingCrossDirection;
        const canCross = dirSide === 'left' ? this.canCrossLeft : this.canCrossRight;
        if (!canCross) {
          this.pendingCrossDirection = null;
        } else {
          if (support && this.y > 2) {
            this._triggerDrop(dirSide === 'left' ? 0 : this.bounds.width);
            return;
          }
          const dir = dirSide === 'left' ? -1 : 1;
          this.state = 'chasingCursor';
          this.facing = dirSide;
          this.vx = moveToward(this.vx, dir * this.movementSpeed * 1.48, CHASE_ACCEL * dt);
          this.x += this.vx * dt;
          if (dirSide === 'left' && this.x <= 3) {
            this.x = 0;
            this.lastEdgeCross = { side: 'left', y: this.y, vx: Math.min(this.vx, -this.movementSpeed * 1.2), vy: 0 };
            this.pendingCrossDirection = null;
            events.push('crossLeft');
            return;
          }
          if (dirSide === 'right' && this.x >= this.maxX - 3) {
            this.x = this.maxX;
            this.lastEdgeCross = { side: 'right', y: this.y, vx: Math.max(this.vx, this.movementSpeed * 1.2), vy: 0 };
            this.pendingCrossDirection = null;
            events.push('crossRight');
            return;
          }
          return;
        }
      }

      if (this.behaviorMode === 'stayPut') {
        this.state = 'idle';
        this.vx = 0; this.vy = 0;
        if (cursor) this.facing = cursor.x >= this.center.x ? 'right' : 'left';
        return;
      }

      if (this.behaviorMode === 'followMouse') {
        if (!cursor) { this.state = 'idle'; this.vx = 0; return; }
        if (support && cursor.y < this.y - 70) { this._triggerDrop(cursor.x); return; }
        const dx = cursor.x - this.center.x;
        const dir = dx >= 0 ? 1 : -1;
        const blockedL = dx < 0 && this.x <= minBX + 0.5;
        const blockedR = dx > 0 && this.x >= maxBX - 0.5;
        if (Math.abs(dx) > CURSOR_STOP_DIST && !blockedL && !blockedR) {
          this.state = 'chasingCursor';
          const ease = clamp((Math.abs(dx) - CURSOR_STOP_DIST) / 55, 0.28, 1);
          const targetVx = dir * this.movementSpeed * 1.35 * ease;
          const isRev = this.vx * dir < -15;
          const rate = isRev ? WALK_DECEL * 2 : (Math.abs(targetVx) > Math.abs(this.vx) ? CHASE_ACCEL : WALK_DECEL);
          this.vx = moveToward(this.vx, targetVx, rate * dt);
          if (!isRev || Math.abs(this.vx) < 35) this.facing = dir > 0 ? 'right' : 'left';
          this.x += this.vx * dt;
        } else {
          this.vx = moveToward(this.vx, 0, WALK_DECEL * 1.35 * dt);
          if (Math.abs(this.vx) < 8) { this.vx = 0; this.state = 'idle'; this.facing = dir > 0 ? 'right' : 'left'; }
          else this.x += this.vx * dt;
        }
        return;
      }

      // Roam mode
      this.stateTimer += dt;
      if (this.state === 'walking') {
        if (this.walkTargetX === null) { this._enterIdle(); return; }
        const targetX = clamp(this.walkTargetX, minBX, maxBX);
        const dx = targetX - this.x;
        const dist = Math.abs(dx);
        const wantsLeftCross = !support && this.canCrossLeft && targetX <= 4 && this.x > 0;
        const wantsRightCross = !support && this.canCrossRight && targetX >= this.maxX - 4 && this.x < this.maxX;
        const arrival = Math.max(3, Math.abs(this.vx) * dt * 1.15);
        if (dist <= arrival) {
          this.x = targetX;
          if (!support && this.canCrossLeft && targetX <= 4) {
            const crossVx = Math.min(this.vx, -this.movementSpeed * 0.9);
            this.lastEdgeCross = { side: 'left', y: this.y, vx: crossVx, vy: 0 };
            events.push('crossLeft');
            return;
          }
          if (!support && this.canCrossRight && targetX >= this.maxX - 4) {
            const crossVx = Math.max(this.vx, this.movementSpeed * 0.9);
            this.lastEdgeCross = { side: 'right', y: this.y, vx: crossVx, vy: 0 };
            events.push('crossRight');
            return;
          }
          this.squashY = 0.96;
          this._enterIdle();
        } else {
          const dir = dx > 0 ? 1 : -1;
          this.facing = dir > 0 ? 'right' : 'left';
          const cruise = this.movementSpeed * this.roamSpeedMultiplier;
          // Don't brake when walking off an open edge into an adjacent browser window!
          const braking = (wantsLeftCross || wantsRightCross) ? cruise : Math.sqrt(2 * WALK_DECEL * dist);
          const targetVx = dir * Math.min(cruise, Math.max(20, braking));
          const rate = (Math.abs(targetVx) >= Math.abs(this.vx) && this.vx * targetVx >= 0) ? WALK_ACCEL : WALK_DECEL;
          this.vx = moveToward(this.vx, targetVx, rate * dt);
          this.x += this.vx * dt;

          if (this.autonomousLiving && this.perchOnElements && this.windowLeapCooldown <= 0 && this.y <= 2) {
            const approaching = this._approachingSurface(dir);
            if (approaching) {
              this._startClimbing(approaching, dir > 0);
            }
          }
        }
      } else {
        this.state = 'idle';
        this.vx = 0;
        if (this.stateTimer >= this.stateDuration) {
          if (this.y > 2 && (this.idleStreak >= 2 || this.nextRand() < 0.30)) {
            this._triggerDrop(this.x + (this.nextRand() - 0.5) * 260);
            return;
          }
          if (this.idleStreak >= 4 && this.nextRand() < 0.25) {
            this.state = 'sleeping';
            this.sleepParticleTimer = 1.2;
            this.idleStreak = 0;
          } else {
            this._pickWalkTarget(minBX, maxBX);
          }
        }
      }
    }

    _startClimbing(s, fromLeft) {
      const climbX = fromLeft
        ? Math.max(0, s.x - this.petSize * 0.42)
        : Math.min(this.maxX, s.x + s.width - this.petSize * 0.58);
      const landX = fromLeft
        ? Math.min(this.maxX, s.x + 24)
        : Math.max(0, s.x + s.width - this.petSize - 24);
      const topY = s.y + s.height;
      const latchOffset = Math.min(44, Math.max(16, s.height * 0.14));
      const latchY = Math.min(topY - 24, s.y + latchOffset);

      if (this.y < s.y - 8) {
        const peakY = Math.min(this.maxY, Math.max(latchY + 26, this.y + 60));
        const riseH = Math.max(24, peakY - this.y);
        const vy = Math.sqrt(2 * GRAVITY * riseH);
        const tUp = vy / GRAVITY;
        const remH = Math.max(0, peakY - latchY);
        const tLatch = Math.max(0.12, tUp - Math.sqrt((2 * remH) / GRAVITY));
        const vx = clamp((climbX - this.x) / tLatch, -420, 420);

        this.pendingClimbSurface = s;
        this.pendingClimbFromLeft = fromLeft;
        this.pendingClimbLatchY = latchY;
        this.climbingTargetY = null;
        this.climbingLandingX = null;
        this.facing = fromLeft ? 'right' : 'left';
        this.vx = vx;
        this.vy = vy;
        this.state = 'falling';
        this.squashY = 1.28;
        this.walkTargetX = null;
        this.idleStreak = 0;
        this.windowLeapCooldown = 7.5;
        return;
      }

      this.pendingClimbSurface = null;
      this.x = climbX;
      this.facing = fromLeft ? 'right' : 'left';
      this.climbingTargetY = topY;
      this.climbingLandingX = landX;
      this.state = 'climbing';
      this.vx = 0;
      this.vy = this.movementSpeed * 0.90;
      this.walkTargetX = null;
      this.idleStreak = 0;
      this.windowLeapCooldown = 7.5;
    }

    _stepClimbing(dt, events) {
      const targetY = this.climbingTargetY;
      if (!this.perchOnElements || targetY === null ||
          !this.perchSurfaces.some(s => Math.abs((s.y + s.height) - targetY) <= 18)) {
        this.climbingTargetY = null;
        this.climbingLandingX = null;
        this.state = 'falling';
        return;
      }
      const speed = Math.max(55, this.movementSpeed * 0.90);
      this.vx = 0;
      this.vy = speed;
      this.y += speed * dt;
      this.gaitPhase = (this.gaitPhase + (speed * dt) / Math.max(60, this.petSize * 0.95)) % 1;
      if (this.y >= targetY) {
        this.y = targetY;
        this.x = clamp(this.climbingLandingX ?? this.x, 0, this.maxX);
        this.climbingTargetY = null;
        this.climbingLandingX = null;
        this.vx = 0; this.vy = 0;
        this.state = 'idle';
        this.stateTimer = 0;
        this.stateDuration = 1.6;
        this.squashY = 0.8;
        events.push('landed');
      }
    }

    _surfaceSupporting(pt) {
      let best = null;
      for (const s of this.perchSurfaces) {
        const topY = s.y + s.height;
        if (topY <= this.y + 30 || topY > this.maxY + 20) continue;
        if (pt.x < s.x - 40 || pt.x > s.x + s.width + 40) continue;
        if (pt.y >= topY - 60 && pt.y <= topY + 180) {
          if (!best || topY < best.y + best.height) best = s;
        }
      }
      return best;
    }

    _approachingSurface(dir) {
      const cx = this.center.x;
      for (const s of this.perchSurfaces) {
        const topY = s.y + s.height;
        if (topY <= 35 || topY > this.maxY - 12 || s.width < this.petSize * 1.15) continue;
        if (dir > 0 && cx >= s.x - 110 && cx <= s.x + 20) return s;
        if (dir < 0 && cx >= s.x + s.width - 20 && cx <= s.x + s.width + 110) return s;
      }
      return null;
    }

    _triggerDrop(targetX) {
      const dx = targetX - this.center.x;
      this.vx = clamp(dx * 1.1, -240, 240);
      this.vy = 170;
      this.facing = dx >= 0 ? 'right' : 'left';
      this.dropThroughTimer = 0.65;
      this.state = 'falling';
      this.squashY = 1.2;
      this.walkTargetX = null;
      this.idleStreak = 0;
    }

    _activePerch() {
      if (!this.perchOnElements || this.dropThroughTimer > 0) return null;
      const cx = this.center.x;
      let best = null;
      for (const s of this.perchSurfaces) {
        const topY = s.y + s.height;
        if (topY <= 8 || topY > this.maxY) continue;
        if (cx < s.x + 10 || cx > s.x + s.width - 10) continue;
        if (Math.abs(this.y - topY) <= 6) {
          if (!best || topY > best.y + best.height) best = s;
        }
      }
      return best;
    }

    _enterIdle() {
      this.state = 'idle';
      this.vx = 0;
      this.walkTargetX = null;
      this.stateTimer = 0;
      this.stateDuration = 1.5 + this.nextRand() * 3.5;
      this.idleStreak++;
    }

    _pickWalkTarget(minBX, maxBX) {
      const span = maxBX - minBX;
      if (span <= 20) { this._enterIdle(); return; }
      const onFloor = this.y <= 2 && minBX <= 2 && maxBX >= this.maxX - 2;
      // When an adjacent browser window exists, frequently walk straight off the edge to visit it!
      if (onFloor && (this.canCrossLeft || this.canCrossRight) && this.nextRand() < 0.40) {
        if (this.canCrossLeft && this.canCrossRight) {
          this.walkTargetX = this.nextRand() < 0.5 ? 0 : this.maxX;
        } else {
          this.walkTargetX = this.canCrossRight ? this.maxX : 0;
        }
        this.roamSpeedMultiplier = 0.90 + this.nextRand() * 0.25;
        this.facing = this.walkTargetX >= this.x ? 'right' : 'left';
        this.state = 'walking';
        this.stateTimer = 0;
        return;
      }
      let cand = minBX + this.nextRand() * span;
      if (Math.abs(cand - this.x) < Math.min(80, span * 0.4)) {
        const mid = (minBX + maxBX) * 0.5;
        cand = clamp(this.x < mid ? maxBX - 10 : minBX + 10, minBX, maxBX);
      }
      this.walkTargetX = cand;
      this.roamSpeedMultiplier = 0.78 + this.nextRand() * 0.40;
      this.facing = cand >= this.x ? 'right' : 'left';
      this.state = 'walking';
      this.stateTimer = 0;
    }

    _updateTelemetry(dt, prevX, prevVx) {
      const dx = this.x - prevX;
      const sign = this.facing === 'right' ? 1 : -1;
      if ((this.state === 'walking' || this.state === 'chasingCursor') && Math.abs(dx) > 0.0001 && dx * sign >= 0) {
        const stride = Math.max(36, this.petSize * (this.state === 'chasingCursor' ? 0.96 : 0.82));
        this.gaitPhase = (this.gaitPhase + Math.abs(dx) / stride) % 10000;
      }
      const targetSR = Math.min(2, Math.abs(this.vx) / Math.max(1, this.movementSpeed));
      this.speedRatio += (targetSR - this.speedRatio) * Math.min(1, dt * 14);
      if (this.speedRatio < 0.005) this.speedRatio = 0;

      const rawA = clamp((this.vx - prevVx) / Math.max(0.001, dt), -1200, 1200);
      this.horizontalAcceleration += (rawA - this.horizontalAcceleration) * Math.min(1, dt * 12);
      const targetTurn = this.facing === 'right' ? 1 : -1;
      this.turnProgress = moveToward(this.turnProgress, targetTurn, dt * 16);
    }
  }

  const api = {
    DEFAULT_SETTINGS,
    sanitizeSettings,
    PetBehaviorEngine,
    PetToyEngine,
    PettingDetector
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
  root.BrowserPetEngine = api;
})(typeof globalThis !== 'undefined' ? globalThis : self);
