export const POSE_LAYOUTS = {
  '4x3': {
    cols: 4,
    rows: 3,
    poses: ['walk1', 'walk2', 'walk3', 'walk4', 'run1', 'run2', 'jump', 'idleAlert', 'idle', 'happy', 'eating', 'sleeping']
  },
  '4x2': {
    cols: 4,
    rows: 2,
    poses: ['walk1', 'walk2', 'walk3', 'walk4', 'idle', 'happy', 'eating', 'sleeping']
  },
  '3x2': {
    cols: 3,
    rows: 2,
    poses: ['idle', 'walk1', 'walk2', 'happy', 'eating', 'sleeping']
  },
  '2x2': {
    cols: 2,
    rows: 2,
    poses: ['idle', 'walk1', 'happy', 'sleeping']
  }
};

export function buildSpritePrompt(style = 'photorealistic') {
  const styleDesc = style === '3d'
    ? 'charming 3D Pixar-style animated character render with soft studio lighting, expressive eyes, and exact fur/feather colors and markings from my photo'
    : style === 'pixel'
      ? 'crisp 32-bit retro pixel art sprite with clean dark outlines and exact fur/feather colors and markings from my photo'
      : 'ultra-realistic real-life studio photograph (NOT cartoon, NOT 3D render, NOT illustration), preserving exact real fur/feather texture, breed, markings, colors, eye color, and face';

  return `Turn my pet in this photo into a desktop companion sprite sheet in ${styleDesc}.

IMPORTANT RULES:
1. Even if my reference photo is cropped or only shows part of my pet, reconstruct the COMPLETE full body from head to paws/feet and tail naturally.
2. Keep the exact same pet identity, proportions, and consistent size across every cell.
3. Pure flat solid white background (#FFFFFF) everywhere — NO grid lines, NO borders, NO frames, NO text labels, NO numbers, NO floor shadows, NO props.
4. Leave clean white breathing room around each pose so poses never touch or overlap each other.

Arrange exactly 12 equal-sized poses in a clean 4 columns x 3 rows grid (4:3 landscape aspect ratio):
- Row 1, Col 1: Walk Cycle Frame 1 (contact) — walking to the RIGHT, front-right leg reaching forward, back-left leg pushing off, side profile.
- Row 1, Col 2: Walk Cycle Frame 2 (passing) — walking to the RIGHT, front-right paw planted, side profile.
- Row 1, Col 3: Walk Cycle Frame 3 (contact opposite) — walking to the RIGHT, front-left leg reaching forward, back-right leg pushing off, side profile.
- Row 1, Col 4: Walk Cycle Frame 4 (passing opposite) — walking to the RIGHT, front-left paw planted, side profile.
- Row 2, Col 1: Run Frame 1 (extended) — fast playful run to the RIGHT, side profile.
- Row 2, Col 2: Run Frame 2 (gathered) — fast playful run to the RIGHT, paws tucked under body, side profile.
- Row 2, Col 3: Jump / Leap — joyful mid-air leap to the RIGHT, front paws reaching up and forward, side profile.
- Row 2, Col 4: Idle Alert — standing or sitting attentively facing RIGHT, ears perked up.
- Row 3, Col 1: Idle Relaxed — standing calmly facing RIGHT, relaxed posture, full body visible.
- Row 3, Col 2: Playful / Happy — excited playful pose facing RIGHT with raised front paw (do NOT draw a ball).
- Row 3, Col 3: Eating Treat — happily eating on the ground facing RIGHT (do NOT draw a bowl or food prop).
- Row 3, Col 4: Sleeping — curled up peacefully asleep on the floor, eyes closed, facing RIGHT.`;
}

/**
 * Slices a sprite sheet ImageBitmap/HTMLImageElement into 12 normalized transparent PNG data URLs
 * using border-seeded BFS white background removal (preserving white fur) + shared body-height scaling.
 */
export async function sliceSpriteSheetImage(img, layoutKey = '4x3', removeBg = true, outDim = 224) {
  const spec = POSE_LAYOUTS[layoutKey] || POSE_LAYOUTS['4x3'];
  const cellW = Math.floor(img.width / spec.cols);
  const cellH = Math.floor(img.height / spec.rows);
  if (cellW < 24 || cellH < 24) {
    throw new Error(`Sprite sheet (${img.width}x${img.height}) is too small for ${layoutKey}.`);
  }

  const trimmed = [];
  let maxExtent = 1;

  for (let i = 0; i < spec.poses.length; i++) {
    const col = i % spec.cols;
    const row = Math.floor(i / spec.cols);

    const c = document.createElement('canvas');
    c.width = cellW;
    c.height = cellH;
    const ctx = c.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(img, col * cellW, row * cellH, cellW, cellH, 0, 0, cellW, cellH);

    const imgData = ctx.getImageData(0, 0, cellW, cellH);
    if (removeBg) {
      removeWhiteBackgroundBFS(imgData.data, cellW, cellH);
      defringeWhiteEdges(imgData.data, cellW, cellH);
      ctx.putImageData(imgData, 0, 0);
    }

    const bounds = findOpaqueBounds(imgData.data, cellW, cellH);
    maxExtent = Math.max(maxExtent, bounds.w, bounds.h);
    trimmed.push({ pose: spec.poses[i], canvas: c, bounds });
  }

  const scale = (outDim * 0.90) / maxExtent;
  const result = {};

  for (const item of trimmed) {
    const out = document.createElement('canvas');
    out.width = outDim;
    out.height = outDim;
    const octx = out.getContext('2d');
    const sw = Math.max(1, Math.round(item.bounds.w * scale));
    const sh = Math.max(1, Math.round(item.bounds.h * scale));
    const ox = Math.floor((outDim - sw) / 2);
    const oy = Math.max(0, outDim - sh - Math.floor(outDim * 0.04));
    octx.drawImage(item.canvas, item.bounds.x, item.bounds.y, item.bounds.w, item.bounds.h, ox, oy, sw, sh);
    result[item.pose] = out.toDataURL('image/png');
  }

  return result;
}

function removeWhiteBackgroundBFS(data, w, h) {
  const visited = new Uint8Array(w * h);
  const queue = new Int32Array(w * h);
  let head = 0;
  let tail = 0;

  const isNearWhite = (idx) => {
    const o = idx * 4;
    if (data[o + 3] < 10) return true;
    const r = data[o], g = data[o + 1], b = data[o + 2];
    const minC = Math.min(r, g, b);
    const maxC = Math.max(r, g, b);
    return minC >= 224 && (maxC - minC) <= 26;
  };

  const push = (x, y) => {
    const idx = y * w + x;
    if (visited[idx] || !isNearWhite(idx)) return;
    visited[idx] = 1;
    queue[tail++] = idx;
  };

  for (let x = 0; x < w; x++) { push(x, 0); push(x, h - 1); }
  for (let y = 0; y < h; y++) { push(0, y); push(w - 1, y); }

  while (head < tail) {
    const idx = queue[head++];
    data[idx * 4 + 3] = 0;
    const x = idx % w;
    const y = (idx - x) / w;
    if (x > 0) push(x - 1, y);
    if (x + 1 < w) push(x + 1, y);
    if (y > 0) push(x, y - 1);
    if (y + 1 < h) push(x, y + 1);
  }
}

function defringeWhiteEdges(data, w, h) {
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const o = (y * w + x) * 4;
      if (data[o + 3] < 20) continue;
      const touches =
        data[((y * w + (x - 1)) * 4) + 3] < 10 ||
        data[((y * w + (x + 1)) * 4) + 3] < 10 ||
        data[(((y - 1) * w + x) * 4) + 3] < 10 ||
        data[(((y + 1) * w + x) * 4) + 3] < 10;
      if (!touches) continue;
      const minC = Math.min(data[o], data[o + 1], data[o + 2]);
      const maxC = Math.max(data[o], data[o + 1], data[o + 2]);
      if (minC >= 205 && (maxC - minC) <= 32) {
        const factor = Math.max(0, Math.min(1, (245 - minC) / 40));
        data[o + 3] = Math.round(data[o + 3] * factor * 0.55);
      }
    }
  }
}

function findOpaqueBounds(data, w, h) {
  let minX = w, minY = h, maxX = -1, maxY = -1;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (data[(y * w + x) * 4 + 3] > 14) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  if (maxX < minX || maxY < minY) return { x: 0, y: 0, w, h };
  return { x: minX, y: minY, w: maxX - minX + 1, h: maxY - minY + 1 };
}
