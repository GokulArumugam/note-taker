/**
 * A tiny fuzzy matcher tuned for note titles.
 * Returns null when the query does not match, otherwise a score (higher wins).
 */
export function fuzzyScore(query: string, text: string): number | null {
  const q = query.trim().toLowerCase();
  if (!q) return 0;
  const t = text.toLowerCase();

  const direct = t.indexOf(q);
  if (direct !== -1) {
    let score = 120 - direct * 0.6 - (t.length - q.length) * 0.15;
    if (direct === 0) score += 40;
    if (direct > 0 && /[\s/_-]/.test(t[direct - 1])) score += 25;
    return score;
  }

  let score = 0;
  let ti = 0;
  let consecutive = 0;
  for (let qi = 0; qi < q.length; qi++) {
    const ch = q[qi];
    let found = -1;
    for (let i = ti; i < t.length; i++) {
      if (t[i] === ch) {
        found = i;
        break;
      }
    }
    if (found === -1) return null;
    score += 10;
    if (found === ti) {
      consecutive++;
      score += consecutive * 3;
    } else {
      consecutive = 0;
      score -= Math.min(8, found - ti);
    }
    if (found === 0 || /[\s/_-]/.test(t[found - 1])) score += 12;
    ti = found + 1;
  }
  score -= Math.max(0, t.length - q.length) * 0.2;
  return score;
}

export function highlightRanges(query: string, text: string): [number, number][] {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  const t = text.toLowerCase();
  const ranges: [number, number][] = [];
  const direct = t.indexOf(q);
  if (direct !== -1) {
    let i = 0;
    while (i < t.length) {
      const idx = t.indexOf(q, i);
      if (idx === -1) break;
      ranges.push([idx, idx + q.length]);
      i = idx + q.length;
    }
    return ranges;
  }
  let ti = 0;
  for (const ch of q) {
    const idx = t.indexOf(ch, ti);
    if (idx === -1) break;
    ranges.push([idx, idx + 1]);
    ti = idx + 1;
  }
  return ranges;
}
