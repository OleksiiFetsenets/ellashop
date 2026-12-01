// Visual navigation for the photo grid: cards are laid out by CSS auto-fill, so the arrow keys
// follow rows and columns the user sees, not the array order. Pure maths over card rectangles.
//
// rects: one { top, left, width, height } per card, in DOM order.
// Returns the index to select, or null when the move stays put (a single card, or no row above/below).
// Horizontal arrows wrap at the ends of the grid; vertical arrows stop at the first and last row.

export function gridTarget(rects, index, key, rtl = false) {
  if (!rects.length || index < 0 || index >= rects.length) return null;
  const centre = i => rects[i].left + rects[i].width / 2;

  // Group cards into rows by their top edge (1px tolerance for sub-pixel layout).
  const rows = [];
  rects.forEach((r, i) => {
    const row = rows.find(x => Math.abs(x.top - r.top) < 2);
    if (row) row.items.push(i); else rows.push({ top: r.top, items: [i] });
  });
  rows.sort((a, b) => a.top - b.top);
  for (const row of rows) row.items.sort((a, b) => rtl ? centre(b) - centre(a) : centre(a) - centre(b));

  const row = rows.find(r => r.items.includes(index));
  const flat = rows.flatMap(r => r.items);

  if (key === 'ArrowLeft' || key === 'ArrowRight') {
    const forward = key === (rtl ? 'ArrowLeft' : 'ArrowRight');
    const at = flat.indexOf(index);
    const next = flat[(at + (forward ? 1 : -1) + flat.length) % flat.length];
    return next === index ? null : next;
  }
  if (key === 'ArrowUp' || key === 'ArrowDown') {
    const to = rows.indexOf(row) + (key === 'ArrowDown' ? 1 : -1);
    if (to < 0 || to >= rows.length) return null;
    // The card in that row whose horizontal centre is closest (clamps to the row's last card).
    const mine = centre(index);
    return rows[to].items.reduce((best, i) => Math.abs(centre(i) - mine) < Math.abs(centre(best) - mine) ? i : best);
  }
  return null;
}
