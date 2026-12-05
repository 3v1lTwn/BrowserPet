import { buildSpritePrompt, sliceSpriteSheetImage } from './shared/slicer.js';

const api = typeof browser !== 'undefined' ? browser : chrome;

const dropzone = document.getElementById('dropzone');
const petList = document.getElementById('petList');
const styleSelect = document.getElementById('styleSelect');
const petNameInput = document.getElementById('petName');
const sheetFile = document.getElementById('sheetFile');
const archiveFile = document.getElementById('archiveFile');
const previewCanvas = document.getElementById('previewCanvas');
const previewCtx = previewCanvas.getContext('2d');
const previewTitle = document.getElementById('previewTitle');
const studioPauseBtn = document.getElementById('studioPauseBtn');

let previewFrames = [];
let previewTick = 0;

function updatePreview(settings, pets) {
  const active = pets.find(p => p.id === settings.selectedPetId);
  previewTitle.textContent = active ? `Active Pet: ${active.name}` : 'Active Pet: Mochi (Default Cat)';
  previewFrames = [];
  if (active && active.poses) {
    const keys = ['walk1', 'walk2', 'walk3', 'walk4', 'idle'].filter(k => active.poses[k]);
    for (const k of keys) {
      const im = new Image();
      im.src = active.poses[k];
      previewFrames.push(im);
    }
  }
}

setInterval(() => {
  previewCtx.clearRect(0, 0, previewCanvas.width, previewCanvas.height);
  const ready = previewFrames.filter(im => im.complete && im.naturalWidth > 0);
  if (ready.length > 0) {
    const im = ready[previewTick % ready.length];
    previewCtx.drawImage(im, 0, 0, previewCanvas.width, previewCanvas.height);
    previewTick++;
  } else {
    previewCtx.font = '72px system-ui, sans-serif';
    previewCtx.textAlign = 'center';
    previewCtx.textBaseline = 'middle';
    previewCtx.fillText('🐱', 112, 118);
  }
}, 180);

async function loadState() {
  const data = await api.storage.local.get(['settings', 'pets']);
  const settings = { selectedPetId: 'builtin-mochi', isPaused: false, ...(data.settings || {}) };
  studioPauseBtn.textContent = settings.isPaused ? '▶ Resume' : '⏸ Pause';
  studioPauseBtn.style.background = settings.isPaused ? '#15803d' : '#252936';
  const pets = Array.isArray(data.pets) ? data.pets : [];
  renderPetList(settings, pets);
  updatePreview(settings, pets);
}

studioPauseBtn.addEventListener('click', async () => {
  const data = await api.storage.local.get(['settings']);
  const cur = { ...(data.settings || {}) };
  cur.isPaused = !cur.isPaused;
  await api.storage.local.set({ settings: cur });
  api.runtime.sendMessage({ type: 'SETTINGS_UPDATED' }).catch(() => {});
  loadState();
});

function renderPetList(settings, pets) {
  petList.innerHTML = '';
  const all = [{ id: 'builtin-mochi', name: 'Mochi (Default Cat)', isBuiltIn: true }, ...pets];

  for (const pet of all) {
    const row = document.createElement('div');
    row.className = 'pet-item' + (settings.selectedPetId === pet.id ? ' selected' : '');
    const title = document.createElement('span');
    title.textContent = pet.poses ? `${pet.name} (${Object.keys(pet.poses).length} Poses)` : pet.name;
    row.appendChild(title);

    const actions = document.createElement('div');
    const selBtn = document.createElement('button');
    selBtn.textContent = settings.selectedPetId === pet.id ? 'Active' : 'Select';
    selBtn.addEventListener('click', async () => {
      const data = await api.storage.local.get(['settings']);
      const next = { ...(data.settings || {}), selectedPetId: pet.id };
      await api.storage.local.set({ settings: next });
      api.runtime.sendMessage({ type: 'SETTINGS_UPDATED' }).catch(() => {});
      loadState();
    });
    actions.appendChild(selBtn);

    if (!pet.isBuiltIn) {
      const expBtn = document.createElement('button');
      expBtn.textContent = 'Export';
      expBtn.style.marginLeft = '6px';
      expBtn.addEventListener('click', () => exportPetArchive(pet));
      actions.appendChild(expBtn);

      const delBtn = document.createElement('button');
      delBtn.textContent = 'Delete';
      delBtn.style.marginLeft = '6px';
      delBtn.addEventListener('click', async () => {
        const data = await api.storage.local.get(['settings', 'pets']);
        const filtered = (data.pets || []).filter(p => p.id !== pet.id);
        const nextSettings = { ...(data.settings || {}) };
        if (nextSettings.selectedPetId === pet.id) nextSettings.selectedPetId = 'builtin-mochi';
        await api.storage.local.set({ pets: filtered, settings: nextSettings });
        api.runtime.sendMessage({ type: 'SETTINGS_UPDATED' }).catch(() => {});
        loadState();
      });
      actions.appendChild(delBtn);
    }

    row.appendChild(actions);
    petList.appendChild(row);
  }
}

async function importSpriteFile(file) {
  try {
    dropzone.textContent = 'Slicing 12 poses & removing background locally...';
    const url = URL.createObjectURL(file);
    const img = new Image();
    await new Promise((res, rej) => { img.onload = res; img.onerror = rej; img.src = url; });
    URL.revokeObjectURL(url);

    const poses = await sliceSpriteSheetImage(img, '4x3', true, 224);
    const name = (petNameInput.value || '').trim() || file.name.replace(/\.[^.]+$/, '');
    const pet = { id: `pet-${Date.now()}`, name, isBuiltIn: false, poses };

    const data = await api.storage.local.get(['settings', 'pets']);
    const pets = [...(data.pets || []), pet];
    const settings = { ...(data.settings || {}), selectedPetId: pet.id };
    await api.storage.local.set({ pets, settings });
    api.runtime.sendMessage({ type: 'SETTINGS_UPDATED' }).catch(() => {});
    dropzone.textContent = `🎉 Imported "${name}" with 12 animated poses!`;
    loadState();
  } catch (err) {
    dropzone.textContent = `⚠️ Could not slice image: ${err.message}`;
  }
}

async function importArchiveFile(file) {
  try {
    const text = await file.text();
    const payload = JSON.parse(text);
    const poses = {};
    const rawPoses = payload.posesBase64 || payload.PosesBase64 || payload.poses || {};
    for (const [k, v] of Object.entries(rawPoses)) {
      const key = k.charAt(0).toLowerCase() + k.slice(1);
      poses[key] = v.startsWith('data:') ? v : `data:image/png;base64,${v}`;
    }
    const baseB64 = payload.baseImageBase64 || payload.BaseImageBase64;
    if (!poses.idle && baseB64) {
      poses.idle = baseB64.startsWith('data:') ? baseB64 : `data:image/png;base64,${baseB64}`;
    }
    const pet = {
      id: `pet-${Date.now()}`,
      name: payload.name || payload.Name || file.name.replace(/\.[^.]+$/, ''),
      isBuiltIn: false,
      poses
    };
    const data = await api.storage.local.get(['settings', 'pets']);
    const pets = [...(data.pets || []), pet];
    const settings = { ...(data.settings || {}), selectedPetId: pet.id };
    await api.storage.local.set({ pets, settings });
    api.runtime.sendMessage({ type: 'SETTINGS_UPDATED' }).catch(() => {});
    dropzone.textContent = `🎉 Imported archive "${pet.name}"!`;
    loadState();
  } catch (err) {
    dropzone.textContent = `⚠️ Invalid archive: ${err.message}`;
  }
}

function exportPetArchive(pet) {
  const posesBase64 = {};
  for (const [k, dataUrl] of Object.entries(pet.poses || {})) {
    posesBase64[k] = dataUrl.replace(/^data:image\/\w+;base64,/, '');
  }
  const payload = {
    version: 1,
    name: pet.name,
    backgroundRemoved: true,
    baseImageBase64: posesBase64.idle || Object.values(posesBase64)[0] || '',
    posesBase64
  };
  const blob = new Blob([JSON.stringify(payload)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `${pet.name}.browserpet`;
  a.click();
}

document.getElementById('copyPromptBtn').addEventListener('click', async () => {
  await navigator.clipboard.writeText(buildSpritePrompt(styleSelect.value));
  dropzone.textContent = '✅ 12-pose 4×3 prompt copied! Paste it with your pet photo in Gemini, ChatGPT, or Claude.';
});
document.getElementById('geminiBtn').addEventListener('click', () => window.open('https://gemini.google.com/app', '_blank'));
document.getElementById('chatgptBtn').addEventListener('click', () => window.open('https://chatgpt.com/', '_blank'));
document.getElementById('claudeBtn').addEventListener('click', () => window.open('https://claude.ai/', '_blank'));
document.getElementById('importSheetBtn').addEventListener('click', () => sheetFile.click());
document.getElementById('importArchiveBtn').addEventListener('click', () => archiveFile.click());

sheetFile.addEventListener('change', () => { if (sheetFile.files[0]) importSpriteFile(sheetFile.files[0]); });
archiveFile.addEventListener('change', () => { if (archiveFile.files[0]) importArchiveFile(archiveFile.files[0]); });

dropzone.addEventListener('dragover', (e) => { e.preventDefault(); dropzone.classList.add('over'); });
dropzone.addEventListener('dragleave', () => dropzone.classList.remove('over'));
dropzone.addEventListener('drop', (e) => {
  e.preventDefault();
  dropzone.classList.remove('over');
  const file = e.dataTransfer?.files?.[0];
  if (!file) return;
  if (/\.(macpet|winpet|browserpet|json)$/i.test(file.name)) importArchiveFile(file);
  else importSpriteFile(file);
});

loadState();
