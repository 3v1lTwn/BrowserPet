const api = typeof browser !== 'undefined' ? browser : chrome;

const defaults = {
  selectedPetId: 'builtin-mochi',
  petSize: 140,
  movementSpeed: 150,
  behaviorMode: 'roam',
  perchOnElements: true,
  autonomousLiving: true,
  showParticles: true,
  isVisible: true,
  isPaused: false,
  crossBrowserWindows: true
};

let settings = { ...defaults };

const els = {
  visible: document.getElementById('visible'),
  living: document.getElementById('living'),
  crossWin: document.getElementById('crossWin'),
  mode: document.getElementById('mode'),
  size: document.getElementById('size'),
  sizeVal: document.getElementById('sizeVal'),
  speed: document.getElementById('speed'),
  speedVal: document.getElementById('speedVal'),
  pauseBtn: document.getElementById('pauseBtn')
};

function updatePauseButton() {
  els.pauseBtn.textContent = settings.isPaused ? '▶ Resume' : '⏸ Pause';
  els.pauseBtn.style.background = settings.isPaused ? '#15803d' : '#252936';
  els.pauseBtn.style.borderColor = settings.isPaused ? '#22c55e' : '#363c4e';
}

async function save() {
  await api.storage.local.set({ settings });
  api.runtime.sendMessage({ type: 'SETTINGS_UPDATED' }).catch(() => {});
}

(async () => {
  const data = await api.storage.local.get(['settings']);
  settings = { ...defaults, ...(data.settings || {}) };
  els.visible.checked = settings.isVisible;
  els.living.checked = settings.autonomousLiving;
  els.crossWin.checked = settings.crossBrowserWindows;
  els.mode.value = settings.behaviorMode;
  els.size.value = settings.petSize;
  els.sizeVal.textContent = `${settings.petSize} px`;
  els.speed.value = settings.movementSpeed;
  els.speedVal.textContent = `${settings.movementSpeed} px/s`;
  updatePauseButton();
})();

els.pauseBtn.addEventListener('click', () => {
  settings.isPaused = !settings.isPaused;
  updatePauseButton();
  save();
});

els.visible.addEventListener('change', () => { settings.isVisible = els.visible.checked; save(); });
els.living.addEventListener('change', () => { settings.autonomousLiving = els.living.checked; save(); });
els.crossWin.addEventListener('change', () => { settings.crossBrowserWindows = els.crossWin.checked; save(); });
els.mode.addEventListener('change', () => { settings.behaviorMode = els.mode.value; save(); });
els.size.addEventListener('input', () => { settings.petSize = Number(els.size.value); els.sizeVal.textContent = `${settings.petSize} px`; save(); });
els.speed.addEventListener('input', () => { settings.movementSpeed = Number(els.speed.value); els.speedVal.textContent = `${settings.movementSpeed} px/s`; save(); });

document.getElementById('ballBtn').addEventListener('click', () => {
  api.runtime.sendMessage({ type: 'SPAWN_TOY', kind: 'ball' }).catch(() => {});
});
document.getElementById('treatBtn').addEventListener('click', () => {
  api.runtime.sendMessage({ type: 'SPAWN_TOY', kind: 'treat' }).catch(() => {});
});
document.getElementById('studioBtn').addEventListener('click', () => {
  api.runtime.openOptionsPage();
});
