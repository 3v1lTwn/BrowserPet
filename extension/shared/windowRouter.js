/**
 * Finds the nearest side-by-side browser window when a pet walks off the left or right edge
 * of `sourceWindow`. Works for Chrome, Opera, and Safari normal windows.
 *
 * @param {object} sourceWindow - { id, left, top, width, height, state }
 * @param {Array<object>} allWindows - list of open normal browser windows
 * @param {'left'|'right'} exitSide - which edge the pet exited from
 * @returns {object|null} target window to transfer the pet into, or null
 */
export function findAdjacentBrowserWindow(sourceWindow, allWindows, exitSide) {
  if (!sourceWindow || !Array.isArray(allWindows) || allWindows.length < 2) {
    return null;
  }

  const srcLeft = sourceWindow.left ?? 0;
  const srcTop = sourceWindow.top ?? 0;
  const srcWidth = sourceWindow.width ?? 0;
  const srcHeight = sourceWindow.height ?? 0;
  const srcRight = srcLeft + srcWidth;
  const srcBottom = srcTop + srcHeight;

  let best = null;
  let bestScore = Infinity;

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

    // Require vertical overlap so windows are actually side-by-side
    const overlapY = Math.min(srcBottom, wBottom) - Math.max(srcTop, wTop);
    if (overlapY < 80) continue;

    if (exitSide === 'right') {
      // Candidate should sit to the right of sourceWindow (allowing slight overlap or up to 360px gap)
      const gap = wLeft - srcRight;
      if (wLeft <= srcLeft + 40 || gap < -120 || gap > 360) continue;
      const score = Math.abs(gap);
      if (score < bestScore) {
        bestScore = score;
        best = win;
      }
    } else if (exitSide === 'left') {
      // Candidate should sit to the left of sourceWindow
      const gap = srcLeft - wRight;
      if (wRight >= srcRight - 40 || gap < -120 || gap > 360) continue;
      const score = Math.abs(gap);
      if (score < bestScore) {
        bestScore = score;
        best = win;
      }
    }
  }

  return best;
}
