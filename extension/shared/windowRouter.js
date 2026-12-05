/**
 * Finds adjacent browser windows when a pet or toy exits the left or right edge
 * of `sourceWindow`. Supports side-by-side windows on the same monitor as well as
 * windows across multiple monitors (including negative coordinates and vertical offsets).
 *
 * @param {object} sourceWindow - { id, left, top, width, height, state }
 * @param {Array<object>} allWindows - list of open browser windows
 * @param {'left'|'right'} exitSide - which edge the pet/toy exited from
 * @returns {Array<object>} candidate target windows sorted from nearest to farthest
 */
export function findAdjacentBrowserWindows(sourceWindow, allWindows, exitSide) {
  if (!sourceWindow || !Array.isArray(allWindows) || allWindows.length < 2) {
    return [];
  }

  const srcLeft = sourceWindow.left ?? 0;
  const srcTop = sourceWindow.top ?? 0;
  const srcWidth = sourceWindow.width ?? 0;
  const srcHeight = sourceWindow.height ?? 0;
  const srcRight = srcLeft + srcWidth;
  const srcBottom = srcTop + srcHeight;
  const srcCenterX = srcLeft + srcWidth * 0.5;

  const candidates = [];

  for (const win of allWindows) {
    if (!win || win.id === sourceWindow.id) continue;
    if (win.state === 'minimized') continue;
    if (win.type && win.type !== 'normal') continue;

    const wLeft = win.left ?? 0;
    const wTop = win.top ?? 0;
    const wWidth = win.width ?? 0;
    const wHeight = win.height ?? 0;
    const wRight = wLeft + wWidth;
    const wBottom = wTop + wHeight;
    const wCenterX = wLeft + wWidth * 0.5;

    // Calculate vertical overlap or vertical gap (tolerant for multi-monitor vertical offsets)
    const overlapY = Math.min(srcBottom, wBottom) - Math.max(srcTop, wTop);
    const verticalGap = overlapY >= 0 ? 0 : -overlapY;
    if (verticalGap > 600) continue;

    if (exitSide === 'right') {
      // Candidate window must sit further right than sourceWindow
      const gap = wLeft - srcRight;
      if (wCenterX <= srcCenterX + 20) continue;
      if (wLeft <= srcLeft + 20) continue;
      if (gap < -Math.min(srcWidth * 0.55, 360) || gap > 4000) continue;
      const score = Math.abs(gap) + verticalGap * 1.5;
      candidates.push({ win, score });
    } else if (exitSide === 'left') {
      // Candidate window must sit further left than sourceWindow
      const gap = srcLeft - wRight;
      if (wCenterX >= srcCenterX - 20) continue;
      if (wRight >= srcRight - 20) continue;
      if (gap < -Math.min(srcWidth * 0.55, 360) || gap > 4000) continue;
      const score = Math.abs(gap) + verticalGap * 1.5;
      candidates.push({ win, score });
    }
  }

  candidates.sort((a, b) => a.score - b.score);
  return candidates.map(c => c.win);
}

/**
 * Convenience wrapper returning the single best adjacent browser window or null.
 */
export function findAdjacentBrowserWindow(sourceWindow, allWindows, exitSide) {
  const list = findAdjacentBrowserWindows(sourceWindow, allWindows, exitSide);
  return list.length > 0 ? list[0] : null;
}
