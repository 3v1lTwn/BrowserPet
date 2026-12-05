(function () {
  'use strict';
  if (typeof window.__browserPetCleanup === 'function') {
    try { window.__browserPetCleanup(); } catch {}
  }
  const existingHost = document.getElementById('browserpet-overlay-host');
  if (existingHost) existingHost.remove();

  const api = typeof browser !== 'undefined' ? browser : chrome;
  const { DEFAULT_SETTINGS, sanitizeSettings, PetBehaviorEngine, PetToyEngine, PettingDetector } = globalThis.BrowserPetEngine;

  let settings = sanitizeSettings(DEFAULT_SETTINGS);
  let activePetProfile = { id: 'builtin-mochi', name: 'Mochi', isBuiltIn: true, poses: null };
  let poseImages = {};
  let isWindowOwner = true;
  let edgeCrossCooldown = 0;

  // Shadow DOM host so page CSS never interferes with BrowserPet
  const host = document.createElement('div');
  host.id = 'browserpet-overlay-host';
  host.style.cssText = 'position:fixed;inset:0;z-index:2147483647;pointer-events:none;';
  const shadow = host.attachShadow({ mode: 'open' });

  const canvas = document.createElement('canvas');
  canvas.style.cssText = 'position:fixed;inset:0;width:100vw;height:100vh;pointer-events:none;';
  shadow.appendChild(canvas);

  const ctx = canvas.getContext('2d');
  document.documentElement.appendChild(host);

  let viewW = window.innerWidth;
  let viewH = window.innerHeight;
  let dpr = Math.min(window.devicePixelRatio || 1, 2);

  function resizeCanvas() {
    viewW = window.innerWidth;
    viewH = window.innerHeight;
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.max(1, Math.floor(viewW * dpr));
    canvas.height = Math.max(1, Math.floor(viewH * dpr));
    engine.bounds = { width: viewW, height: viewH };
    if (activeToy) activeToy.bounds = { width: viewW, height: viewH };
  }

  const engine = new PetBehaviorEngine({ width: viewW, height: viewH }, settings);
  const petting = new PettingDetector();
  let activeToy = null;
  let particles = [];
  let cursorPhys = null;
  let isDraggingPet = false;
  let isDraggingToy = false;
  let dragOffset = { x: 0, y: 0 };
  let lastDragTime = 0;

  resizeCanvas();
  window.addEventListener('resize', resizeCanvas);

  // Detect visible webpage containers/cards/videos/headers for perching & climbing
  function scanDomPerches() {
    if (!settings.perchOnElements) {
      engine.perchSurfaces = [];
      return;
    }
    const selectors = 'video, article, [role="dialog"], header, nav, aside, .card, main > div';
    const els = document.querySelectorAll(selectors);
    const surfaces = [];
    for (let i = 0; i < els.length && surfaces.length < 18; i++) {
      const el = els[i];
      if (el === host || host.contains(el)) continue;
      const r = el.getBoundingClientRect();
      if (r.width < engine.petSize * 1.15 || r.height < 60) continue;
      if (r.width > viewW * 0.94 && r.height > viewH * 0.90) continue;
      if (r.top < 40 || r.top > viewH - 50) continue;
      const bottomY = Math.max(0, viewH - r.bottom);
      const topY = Math.max(0, viewH - r.top);
      if (topY - bottomY < 40) continue;
      surfaces.push({
        x: Math.max(0, r.left),
        y: bottomY,
        width: Math.min(viewW, r.right) - Math.max(0, r.left),
        height: topY - bottomY
      });
    }
    engine.perchSurfaces = surfaces;
    if (activeToy) activeToy.perchSurfaces = surfaces;
  }

  async function loadStorageState() {
    try {
      const data = await api.storage.local.get(['settings', 'pets']);
      settings = sanitizeSettings(data.settings);
      engine.petSize = settings.petSize;
      engine.movementSpeed = settings.movementSpeed;
      engine.behaviorMode = settings.behaviorMode;
      engine.perchOnElements = settings.perchOnElements;
      engine.autonomousLiving = settings.autonomousLiving;

      const pets = Array.isArray(data.pets) ? data.pets : [];
      const found = pets.find(p => p.id === settings.selectedPetId);
      activePetProfile = found || { id: 'builtin-mochi', name: 'Mochi', isBuiltIn: true, poses: null };
      poseImages = {};
      if (activePetProfile.poses) {
        for (const [poseKey, dataUrl] of Object.entries(activePetProfile.poses)) {
          const im = new Image();
          im.src = dataUrl;
          poseImages[poseKey] = im;
        }
      }
    } catch {
      // ignore storage errors
    }
  }

  function spawnToy(kind) {
    const startX = Math.max(60, Math.min(viewW - 60, viewW * 0.5 + (Math.random() - 0.5) * 280));
    const startY = kind === 'ball' ? viewH * 0.65 : viewH * 0.50;
    const vx = kind === 'ball' ? (Math.random() > 0.5 ? 240 : -240) : 0;
    const vy = kind === 'ball' ? 140 : 0;
    activeToy = new PetToyEngine(kind, startX, startY, vx, vy, { width: viewW, height: viewH });
    activeToy.perchSurfaces = engine.perchSurfaces;
  }

  function emitParticles(events) {
    if (!settings.showParticles || !events.length) return;
    const cx = engine.x + engine.petSize * 0.5;
    const cy = viewH - (engine.y + engine.petSize) + 14;
    for (const ev of events) {
      const sym = ev === 'heart' ? '❤️' : ev === 'sleepZ' ? '💤' : ev === 'ateTreat' ? '😋' : ev === 'caughtToy' ? '✨' : null;
      if (sym) particles.push({ sym, x: cx, y: cy, age: 0, maxAge: 1.15 });
    }
  }

  function petScreenRect() {
    return {
      left: engine.x,
      top: viewH - (engine.y + engine.petSize),
      right: engine.x + engine.petSize,
      bottom: viewH - engine.y
    };
  }

  function toyScreenRect() {
    if (!activeToy || !activeToy.isActive) return null;
    const d = activeToy.radius * 2;
    const top = viewH - (activeToy.y + d);
    return { left: activeToy.x - 8, top: top - 8, right: activeToy.x + d + 8, bottom: top + d + 8 };
  }

  function hitRect(r, x, y) {
    return r && x >= r.left && x <= r.right && y >= r.top && y <= r.bottom;
  }

  const onMouseMove = (e) => {
    const x = e.clientX;
    const y = e.clientY;
    cursorPhys = { x, y: viewH - y };

    if (!isWindowOwner || !settings.isVisible) return;

    const now = performance.now() / 1000;
    if (isDraggingToy && activeToy) {
      const dt = Math.max(0.004, now - lastDragTime);
      lastDragTime = now;
      activeToy.updateDrag(x - activeToy.radius, viewH - y - activeToy.radius, dt);
      return;
    }
    if (isDraggingPet) {
      const dt = Math.max(0.004, now - lastDragTime);
      lastDragTime = now;
      const petLeft = x - dragOffset.x;
      const petTop = y - dragOffset.y;
      engine.updateDrag(petLeft, viewH - (petTop + engine.petSize), dt);
      return;
    }

    if (hitRect(petScreenRect(), x, y)) {
      if (petting.recordPoint(cursorPhys.x, cursorPhys.y, now)) {
        emitParticles(engine.handlePetted());
      }
    }
  };

  const onMouseDown = (e) => {
    if (e.button !== 0 || !isWindowOwner || !settings.isVisible) return;
    const x = e.clientX;
    const y = e.clientY;
    const tRect = toyScreenRect();
    if (hitRect(tRect, x, y) && activeToy) {
      isDraggingToy = true;
      lastDragTime = performance.now() / 1000;
      activeToy.beginDrag();
      e.preventDefault();
      return;
    }
    const pRect = petScreenRect();
    if (hitRect(pRect, x, y)) {
      isDraggingPet = true;
      dragOffset = { x: x - pRect.left, y: y - pRect.top };
      lastDragTime = performance.now() / 1000;
      engine.beginDrag();
      e.preventDefault();
    }
  };

  const onMouseUp = () => {
    if (isDraggingToy && activeToy) {
      isDraggingToy = false;
      activeToy.endDrag();
      return;
    }
    if (isDraggingPet) {
      isDraggingPet = false;
      const speed = Math.hypot(engine.vx, engine.vy);
      engine.endDrag();
      if (speed < 18 && engine.y <= 4) {
        emitParticles(engine.handleClick());
      }
    }
  };

  window.addEventListener('mousemove', onMouseMove, { passive: true });
  window.addEventListener('mousedown', onMouseDown);
  window.addEventListener('mouseup', onMouseUp);

  // Side-by-side browser window crossing!
  async function tryCrossBrowserWindow(side) {
    if (!settings.crossBrowserWindows || edgeCrossCooldown > 0) return;
    edgeCrossCooldown = 1.2;
    try {
      const resp = await api.runtime.sendMessage({
        type: 'PET_EDGE_CROSS',
        side,
        yFromBottom: engine.y,
        vx: engine.vx
      });
      if (resp && resp.transferred) {
        isWindowOwner = false;
        ctx.clearRect(0, 0, canvas.width, canvas.height);
      }
    } catch {
      // ignore if extension reloaded
    }
  }

  api.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (msg.type === 'PET_ENTER_FROM_EDGE') {
      isWindowOwner = true;
      edgeCrossCooldown = 1.2;
      engine.enterFromEdge(msg.enterSide, msg.yFromBottom, msg.vx);
      sendResponse({ ok: true });
      return true;
    }
    if (msg.type === 'PET_OWNERSHIP_CHANGED') {
      isWindowOwner = !!msg.isOwner;
      sendResponse({ ok: true });
      return true;
    }
    if (msg.type === 'SPAWN_TOY') {
      if (isWindowOwner) spawnToy(msg.kind || 'ball');
      sendResponse({ ok: true });
      return true;
    }
    if (msg.type === 'SETTINGS_UPDATED') {
      loadStorageState();
      sendResponse({ ok: true });
      return true;
    }
    return false;
  });

  function selectPoseImage() {
    const get = (k) => (poseImages[k] && poseImages[k].complete && poseImages[k].naturalWidth > 0) ? poseImages[k] : null;
    const fallback = get('idle') || Object.values(poseImages).find(im => im.complete && im.naturalWidth > 0) || null;
    if (engine.state === 'sleeping') return get('sleeping') || fallback;
    if (engine.state === 'eating') return get('eating') || get('happy') || fallback;
    if (engine.state === 'happy') return get('happy') || get('jump') || fallback;
    if (engine.state === 'falling' || engine.state === 'dragged') return get('jump') || get('happy') || fallback;
    if (engine.state === 'walking' || engine.state === 'chasingCursor' || engine.state === 'climbing') {
      if (engine.state === 'chasingCursor' && engine.speedRatio > 1.2 && get('run1') && get('run2')) {
        return Math.floor(engine.gaitPhase * 2) % 2 === 0 ? get('run1') : get('run2');
      }
      const frames = ['walk1', 'walk2', 'walk3', 'walk4'].map(get).filter(Boolean);
      if (frames.length) return frames[Math.floor((engine.gaitPhase % 1) * frames.length) % frames.length];
    }
    return fallback;
  }

  function drawMochi(size) {
    const w = size, h = size;
    // Tail
    const wag = Math.sin(engine.animationPhase * (engine.state === 'happy' ? 12 : 4)) * w * 0.08;
    ctx.strokeStyle = '#d07d3a';
    ctx.lineWidth = Math.max(5, w * 0.075);
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(w * 0.24, h * 0.66);
    ctx.quadraticCurveTo(w * 0.06, h * 0.45 + wag, w * 0.16, h * 0.30 + wag);
    ctx.stroke();

    // Body
    ctx.fillStyle = '#f7b267';
    ctx.strokeStyle = '#402a1c';
    ctx.lineWidth = Math.max(1.6, w * 0.018);
    ctx.beginPath();
    ctx.ellipse(w * 0.46, h * 0.68, w * 0.28, h * 0.20, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // Belly
    ctx.fillStyle = '#fff0de';
    ctx.beginPath();
    ctx.ellipse(w * 0.50, h * 0.73, w * 0.16, h * 0.11, 0, 0, Math.PI * 2);
    ctx.fill();

    // Paws
    const stride = (engine.state === 'walking' || engine.state === 'chasingCursor' || engine.state === 'climbing')
      ? Math.sin(engine.gaitPhase * Math.PI * 2) * w * 0.07 : 0;
    ctx.beginPath(); ctx.ellipse(w * 0.33 + stride, h * 0.86, w * 0.07, h * 0.055, 0, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    ctx.beginPath(); ctx.ellipse(w * 0.60 - stride, h * 0.86, w * 0.07, h * 0.055, 0, 0, Math.PI * 2); ctx.fill(); ctx.stroke();

    // Head + ears
    const hx = w * 0.66, hy = h * 0.44, hr = w * 0.22;
    ctx.fillStyle = '#f7b267';
    ctx.beginPath(); ctx.moveTo(hx - hr * 0.72, hy - hr * 0.35); ctx.lineTo(hx - hr * 0.52, hy - hr * 1.25); ctx.lineTo(hx - hr * 0.08, hy - hr * 0.72); ctx.closePath(); ctx.fill(); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(hx + hr * 0.12, hy - hr * 0.72); ctx.lineTo(hx + hr * 0.56, hy - hr * 1.22); ctx.lineTo(hx + hr * 0.72, hy - hr * 0.32); ctx.closePath(); ctx.fill(); ctx.stroke();
    ctx.beginPath(); ctx.ellipse(hx, hy, hr, hr * 0.88, 0, 0, Math.PI * 2); ctx.fill(); ctx.stroke();

    // Eyes
    const sleeping = engine.state === 'sleeping';
    const blink = !sleeping && (engine.animationPhase % 4.2) > 4.05;
    if (sleeping || blink) {
      ctx.beginPath();
      ctx.moveTo(hx - hr * 0.30, hy - 2); ctx.lineTo(hx - hr * 0.06, hy - 2);
      ctx.moveTo(hx + hr * 0.20, hy - 2); ctx.lineTo(hx + hr * 0.44, hy - 2);
      ctx.stroke();
    } else {
      ctx.fillStyle = '#111';
      ctx.beginPath(); ctx.ellipse(hx - hr * 0.16, hy - hr * 0.08, hr * 0.13, hr * 0.15, 0, 0, Math.PI * 2); ctx.fill();
      ctx.beginPath(); ctx.ellipse(hx + hr * 0.34, hy - hr * 0.08, hr * 0.13, hr * 0.15, 0, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#fff';
      ctx.beginPath(); ctx.arc(hx - hr * 0.13, hy - hr * 0.13, hr * 0.045, 0, Math.PI * 2); ctx.fill();
      ctx.beginPath(); ctx.arc(hx + hr * 0.37, hy - hr * 0.13, hr * 0.045, 0, Math.PI * 2); ctx.fill();
    }
    ctx.fillStyle = '#f8b0b8';
    ctx.beginPath(); ctx.ellipse(hx + hr * 0.12, hy + hr * 0.16, hr * 0.10, hr * 0.07, 0, 0, Math.PI * 2); ctx.fill();
  }

  function render() {
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, viewW, viewH);
    if (!isWindowOwner || !settings.isVisible) return;

    // Draw toy
    if (activeToy && activeToy.isActive) {
      const cx = activeToy.center.x;
      const cy = viewH - activeToy.center.y;
      const r = activeToy.radius;
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(activeToy.rotation);
      ctx.scale(1 / Math.sqrt(activeToy.squashY), activeToy.squashY);
      if (activeToy.kind === 'ball') {
        const g = ctx.createRadialGradient(-r * 0.3, -r * 0.3, r * 0.1, 0, 0, r);
        g.addColorStop(0, '#e1ff5f');
        g.addColorStop(1, '#7ebc16');
        ctx.fillStyle = g;
        ctx.beginPath(); ctx.arc(0, 0, r, 0, Math.PI * 2); ctx.fill();
        ctx.strokeStyle = 'rgba(255,255,255,0.85)';
        ctx.lineWidth = 2;
        ctx.beginPath(); ctx.moveTo(-r * 0.45, -r * 0.8); ctx.quadraticCurveTo(r * 0.2, 0, -r * 0.45, r * 0.8); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(r * 0.45, -r * 0.8); ctx.quadraticCurveTo(-r * 0.2, 0, r * 0.45, r * 0.8); ctx.stroke();
      } else {
        ctx.fillStyle = '#d9984a';
        ctx.strokeStyle = '#8a561e';
        ctx.lineWidth = 1.5;
        const k = r * 0.42;
        for (const [bx, by] of [[-r * 0.7, -k * 0.5], [-r * 0.7, k * 0.5], [r * 0.7, -k * 0.5], [r * 0.7, k * 0.5]]) {
          ctx.beginPath(); ctx.arc(bx, by, k, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
        }
        ctx.fillRect(-r * 0.7, -k * 0.6, r * 1.4, k * 1.2);
      }
      ctx.restore();
    }

    // Draw pet
    const size = engine.petSize;
    const left = engine.x;
    const top = viewH - (engine.y + size);

    if (engine.state !== 'dragged' && engine.state !== 'climbing') {
      const sg = ctx.createRadialGradient(left + size * 0.5, top + size - 5, 4, left + size * 0.5, top + size - 5, size * 0.3);
      sg.addColorStop(0, 'rgba(0,0,0,0.32)');
      sg.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = sg;
      ctx.beginPath();
      ctx.ellipse(left + size * 0.5, top + size - 4, size * 0.28, Math.max(6, size * 0.06), 0, 0, Math.PI * 2);
      ctx.fill();
    }

    const t = Math.max(0, Math.min(1, (engine.turnProgress + 1) * 0.5));
    const smooth = t * t * (3 - 2 * t);
    let turnSX = -1 + 2 * smooth;
    if (Math.abs(turnSX) < 0.08) turnSX = turnSX >= 0 ? 0.08 : -0.08;
    const sy = Math.max(0.72, Math.min(1.32, engine.squashY));
    const sx = (1 / Math.sqrt(sy)) * turnSX;
    const bob = (engine.state === 'walking' || engine.state === 'chasingCursor')
      ? -Math.abs(Math.sin(engine.gaitPhase * Math.PI * 2)) * 3.5 : 0;

    ctx.save();
    ctx.translate(left + size * 0.5, top + size + bob);
    if (engine.state === 'climbing') {
      ctx.translate(0, -size * 0.5);
      ctx.rotate(((engine.facing === 'right' ? -52 : 52) * Math.PI) / 180);
      ctx.translate(0, size * 0.5);
    }
    ctx.scale(sx, sy);
    ctx.translate(-size * 0.5, -size);

    const sprite = activePetProfile.isBuiltIn ? null : selectPoseImage();
    if (sprite) ctx.drawImage(sprite, 0, 0, size, size);
    else drawMochi(size);
    ctx.restore();

    // Draw particles
    ctx.font = '20px system-ui, sans-serif';
    ctx.textAlign = 'center';
    for (const p of particles) {
      const prog = Math.min(1, p.age / p.maxAge);
      ctx.globalAlpha = 1 - prog;
      ctx.fillText(p.sym, p.x, p.y - prog * 44);
    }
    ctx.globalAlpha = 1;
  }

  let lastTs = performance.now();
  let lastScan = 0;
  let rafId = 0;
  let aliveTimer = 0;
  let disposed = false;

  function isExtensionAlive() {
    try {
      return Boolean(api.runtime && api.runtime.id && api.runtime.getURL(''));
    } catch {
      return false;
    }
  }

  const onVisibilityChange = async () => {
    if (!api.runtime?.id) {
      window.__browserPetCleanup();
      return;
    }
    if (!document.hidden && edgeCrossCooldown <= 0) {
      isWindowOwner = true;
      await loadStorageState();
      api.runtime.sendMessage({ type: 'PET_TAB_VISIBLE' }).catch(() => {});
    }
  };

  window.__browserPetCleanup = () => {
    if (disposed) return;
    disposed = true;
    if (rafId) cancelAnimationFrame(rafId);
    if (aliveTimer) clearInterval(aliveTimer);
    window.removeEventListener('resize', resizeCanvas);
    window.removeEventListener('mousemove', onMouseMove);
    window.removeEventListener('mousedown', onMouseDown);
    window.removeEventListener('mouseup', onMouseUp);
    document.removeEventListener('visibilitychange', onVisibilityChange);
    host.remove();
  };

  aliveTimer = setInterval(() => {
    if (!isExtensionAlive()) {
      window.__browserPetCleanup();
    }
  }, 800);

  function loop(ts) {
    if (disposed) return;
    // Immediately remove pet & listeners if the extension is disabled, reloaded, or uninstalled!
    if (!isExtensionAlive()) {
      window.__browserPetCleanup();
      return;
    }
    if (window.innerWidth !== viewW || window.innerHeight !== viewH) {
      resizeCanvas();
    }
    const dt = Math.min(0.05, Math.max(0.001, (ts - lastTs) / 1000));
    lastTs = ts;
    if (edgeCrossCooldown > 0) edgeCrossCooldown = Math.max(0, edgeCrossCooldown - dt);

    if (isWindowOwner && settings.isVisible && !settings.isPaused && !document.hidden) {
      if (ts - lastScan > 450) {
        lastScan = ts;
        scanDomPerches();
      }
      if (activeToy) {
        activeToy.step(dt);
        if (!activeToy.isActive) activeToy = null;
      }
      const toyCenter = activeToy && activeToy.isActive ? activeToy.center : null;
      const events = engine.step(dt, cursorPhys, toyCenter, activeToy ? activeToy.kind : 'ball');
      emitParticles(events);
      if (events.includes('caughtToy') && activeToy && activeToy.isActive) {
        activeToy.handlePetCatch(engine.facing);
      }

      // Check side-by-side browser window crossing!
      if (!isDraggingPet && engine.state !== 'climbing') {
        if (engine.x <= 2 && engine.vx < -15) {
          tryCrossBrowserWindow('left');
        } else if (engine.x >= engine.maxX - 2 && engine.vx > 15) {
          tryCrossBrowserWindow('right');
        }
      }

      for (let i = particles.length - 1; i >= 0; i--) {
        particles[i].age += dt;
        if (particles[i].age >= particles[i].maxAge) particles.splice(i, 1);
      }
    }

    render();
    rafId = requestAnimationFrame(loop);
  }

  // Listen directly to storage changes so newly imported pets & settings apply instantly
  api.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && (changes.settings || changes.pets)) {
      loadStorageState();
    }
  });

  // Whenever this tab becomes visible in front of the user, show the pet immediately!
  document.addEventListener('visibilitychange', onVisibilityChange);

  // Start immediately on the visible tab
  (async () => {
    await loadStorageState();
    if (!document.hidden) {
      isWindowOwner = true;
      api.runtime.sendMessage({ type: 'PET_TAB_VISIBLE' }).catch(() => {});
    }
    rafId = requestAnimationFrame(loop);
  })();
})();
