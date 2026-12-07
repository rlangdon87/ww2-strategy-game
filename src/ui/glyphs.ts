// One glyph, one meaning (round 10.5c "show, don't tell"). Every pictogram the game draws lives here, as a
// 24x24 SVG body in currentColor, so a meaning always looks the same: star = Schwerpunkt only, plane = air
// strike, shield-plane = fighter cover, speech bubble = advice, bullseye = your aim, flag = an HQ.
// firstUse() adds the word beside a new glyph until the player has seen it on 3 different turns.

export const GLYPH: Record<string, string> = {
  plane: '<path d="M2 13l8-2 4-8h2l-2 8 6 1 2-3h1.5l-1 4.5 1 4.5H22l-2-3-6 1 2 8h-2l-4-8-8-2z" fill="currentColor"/>',
  star: '<path d="M12 2l3 6.3 7 1-5 4.9 1.2 6.8L12 17.8 5.8 21l1.2-6.8-5-4.9 7-1z" fill="currentColor"/>',
  bridge: '<path d="M2 15h20M4 15v5M20 15v5M12 15v5" stroke="currentColor" stroke-width="2.2"/><path d="M2 12q10-8 20 0" fill="none" stroke="currentColor" stroke-width="2.2"/>',
  speed: '<path d="M3 7h8M2 12h10M4 17h7" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/><path d="M14 5l7 7-7 7" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linejoin="round"/>',
  chute: '<path d="M3 11a9 7 0 0118 0z" fill="currentColor"/><path d="M4 11l8 8 8-8M12 11v8" stroke="currentColor" stroke-width="1.5" fill="none"/><circle cx="12" cy="20.5" r="2" fill="currentColor"/>',
  shieldPlane: '<path d="M12 2l8.5 3v6.2c0 5.2-3.7 9-8.5 10.8-4.8-1.8-8.5-5.6-8.5-10.8V5z" fill="none" stroke="currentColor" stroke-width="2"/><path d="M7 12.5l4-1 1.6-4h1l-.8 4 3 .5 1-1.4h.8l-.5 2.2.5 2.2h-.8l-1-1.4-3 .5.8 4h-1L11.6 14l-4-1z" fill="currentColor"/>',
  dig: '<path d="M3 19h18" stroke="currentColor" stroke-width="2.2"/><path d="M5 19l2.5-6h9l2.5 6z" fill="currentColor"/><path d="M12 13V3M9 6l3-3 3 3" fill="none" stroke="currentColor" stroke-width="2"/>',
  train: '<rect x="5" y="3" width="14" height="13" rx="3" fill="currentColor"/><path d="M7 21l2-4M17 21l-2-4" stroke="currentColor" stroke-width="2"/><rect x="7.5" y="6" width="9" height="4" rx="1" fill="#1b222b"/>',
  counter: '<path d="M4 18l7-7M4 18v-5M4 18h5" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/><path d="M20 6l-7 7M20 6v5M20 6h-5" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/>',
  boom: '<path d="M12 2l2 6 6-3-3 6 5 3-6 1 1 7-5-5-5 5 1-7-6-1 5-3-3-6 6 3z" fill="currentColor"/>',
  ship: '<path d="M3 15h18l-3 5H6z" fill="currentColor"/><path d="M8 15V9h7l2 6z" fill="currentColor"/><path d="M11 9V4" stroke="currentColor" stroke-width="2"/>',
  sword: '<path d="M14.5 3.5H20.5V9.5L10 20l-6-6z" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linejoin="round"/><path d="M3 21l4-4" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/>',
  advance: '<path d="M3 12h13" stroke="currentColor" stroke-width="3" stroke-linecap="round"/><path d="M13 5l8 7-8 7z" fill="currentColor"/>',
  shield: '<path d="M12 2l8.5 3v6.2c0 5.2-3.7 9-8.5 10.8-4.8-1.8-8.5-5.6-8.5-10.8V5z" fill="currentColor"/>',
  aim: '<circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" stroke-width="2.2"/><circle cx="12" cy="12" r="4.8" fill="none" stroke="currentColor" stroke-width="2.2"/><circle cx="12" cy="12" r="1.8" fill="currentColor"/>',
  flag: '<path d="M5 22V3" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/><path d="M6 3h12l-3 4 3 4H6z" fill="currentColor"/>',
  bubble: '<path d="M4 4h16a2 2 0 012 2v9a2 2 0 01-2 2h-9l-5 4v-4H4a2 2 0 01-2-2V6a2 2 0 012-2z" fill="currentColor"/>',
  clock: '<circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" stroke-width="2.2"/><path d="M12 7v5l3.2 3" stroke="currentColor" stroke-width="2.2" fill="none" stroke-linecap="round"/>',
  die: '<rect x="3" y="3" width="18" height="18" rx="4" fill="none" stroke="currentColor" stroke-width="2.2"/><circle cx="8" cy="8" r="1.8" fill="currentColor"/><circle cx="16" cy="16" r="1.8" fill="currentColor"/><circle cx="12" cy="12" r="1.8" fill="currentColor"/>',
  warn: '<path d="M12 2.5l10.5 18.5h-21z" fill="currentColor"/><path d="M12 9.5v5.5M12 17.6v.4" stroke="#1b222b" stroke-width="2.4" stroke-linecap="round"/>',
  check: '<path d="M4 12.5l5 5L20.5 6" fill="none" stroke="currentColor" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"/>',
  cross: '<path d="M6 6l12 12M18 6L6 18" stroke="currentColor" stroke-width="3.2" stroke-linecap="round"/>',
  cut: '<circle cx="6" cy="18" r="3" fill="none" stroke="currentColor" stroke-width="2"/><circle cx="18" cy="18" r="3" fill="none" stroke="currentColor" stroke-width="2"/><path d="M8 16L19 3M16 16L5 3" stroke="currentColor" stroke-width="2"/>',
  eye: '<path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12z" fill="none" stroke="currentColor" stroke-width="2"/><circle cx="12" cy="12" r="3" fill="currentColor"/>',
  info: '<circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" stroke-width="2"/><path d="M12 11v6M12 7.5v.5" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/>',
  tank: '<rect x="3" y="12" width="18" height="6" rx="3" fill="currentColor"/><rect x="7" y="8" width="9" height="5" rx="1.5" fill="currentColor"/><path d="M15 10h7" stroke="currentColor" stroke-width="2"/>',
  infantry: '<circle cx="12" cy="5" r="3" fill="currentColor"/><path d="M8 22l1-9-3-1 3-3h6l3 3-3 1 1 9z" fill="currentColor"/>',
  truck: '<rect x="2" y="7" width="12" height="9" rx="1.5" fill="currentColor"/><path d="M14 10h4l3.5 3.5V16H14z" fill="currentColor"/><circle cx="6.5" cy="18" r="2.2" fill="currentColor"/><circle cx="17.5" cy="18" r="2.2" fill="currentColor"/>',
  fort: '<path d="M4 20V9h3v2.5h2.5V9h5v2.5H17V9h3v11z" fill="currentColor"/>',
  hand: '<path d="M8 21v-9.5L5.5 9a1.6 1.6 0 012.3-2.2L9 8V4.5a1.5 1.5 0 013 0V3.5a1.5 1.5 0 013 0v1a1.5 1.5 0 013 0V15a6 6 0 01-6 6z" fill="currentColor"/>',
  pip: '<path d="M12 2.5l8.2 4.75v9.5L12 21.5l-8.2-4.75v-9.5z" fill="currentColor"/>',
  // A command-point pip guarded by a headquarters (small flag on it), and the same pip cracked when that HQ is lost.
  expand: '<path d="M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>',
  shrink: '<path d="M9 4v5H4M20 9h-5V4M15 20v-5h5M4 15h5v5" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>',
  menu: '<path d="M4 7h16M4 12h16M4 17h16" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/>',
  boxSelect: '<rect x="3" y="3" width="15" height="15" rx="1.5" fill="none" stroke="currentColor" stroke-width="2" stroke-dasharray="3 2.2"/><path d="M13 12l8 3-3.4 1.3 2.6 3.4-1.6 1.2-2.6-3.4L14 20z" fill="currentColor"/>',
  hqPip: '<path d="M12 2.5l8.2 4.75v9.5L12 21.5l-8.2-4.75v-9.5z" fill="currentColor"/><path d="M9.5 17V7.5" stroke="#fff" stroke-width="1.6" stroke-linecap="round"/><path d="M10 7.5h5.5l-1.4 2 1.4 2H10z" fill="#fff"/>',
  crackedPip: '<path d="M12 2.5l8.2 4.75v9.5L12 21.5l-8.2-4.75v-9.5z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/><path d="M12.5 3l-2.5 6 3.5 3-3 4.5 1 4.5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/>',
  // Restart this turn (a circular arrow) and go back to an earlier turn (two back arrows).
  retry: '<path d="M19 12a7 7 0 11-2.1-5" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/><path d="M18.5 2.5v5h-5" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>',
  rewind: '<path d="M11 6L4 12l7 6zM20 6l-7 6 7 6z" fill="currentColor"/>',
  wall: '<path d="M2 7h20v4H2zM2 13h20v4H2zM2 19h20v2H2zM2 3h20v2H2z" fill="currentColor"/>',
  supply: '<rect x="3" y="8" width="13" height="9" rx="1.5" fill="currentColor"/><path d="M16 11h3.5l2.5 3v3h-6z" fill="currentColor"/><circle cx="7" cy="19" r="2" fill="currentColor"/><circle cx="18" cy="19" r="2" fill="currentColor"/><path d="M6 5h7" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>',
};

// An inline pictogram. `cls` styles it (colour via CSS); `title` gives it a hover word.
export function ic(name: string, size = 16, cls = '', title = ''): string {
  return `<svg class="ic ${cls}" viewBox="0 0 24 24" width="${size}" height="${size}" aria-hidden="${title ? 'false' : 'true'}"${title ? ` role="img" aria-label="${title.replace(/"/g, '&quot;')}"` : ''}>${title ? `<title>${title}</title>` : ''}${GLYPH[name] ?? ''}</svg>`;
}

// The same glyph inside the map's SVG, centred on (x, y) with size s (in map units).
export function mapGlyph(name: string, x: number, y: number, s: number, cls = ''): string {
  return `<g class="mg ${cls}" transform="translate(${(x - s / 2).toFixed(2)} ${(y - s / 2).toFixed(2)}) scale(${(s / 24).toFixed(4)})">${GLYPH[name] ?? ''}</g>`;
}

// ---------- first-use labels ----------
// A glyph the player has not met yet shows its word beside it. Each turn it is on screen counts as one sighting;
// after 3 sightings the word fades away for good (kept in localStorage, like the lessons).
const FU_KEY = 'ww2-glyphs-seen';
let fuStore: Record<string, { n: number; last: string }> | null = null;
let fuTurn = '';
function store() {
  if (!fuStore) { try { fuStore = JSON.parse(localStorage.getItem(FU_KEY) ?? '{}') ?? {}; } catch { fuStore = {}; } }
  return fuStore!;
}
// Called once per render with the turn's key (scenario|turn|side), so sightings count per turn, not per redraw.
export function firstUseTurn(key: string) { fuTurn = key; }
// Whether the word still shows for this glyph (counts one sighting per turn). For labels drawn inside the map's SVG.
export function firstUseOn(key: string): boolean {
  const s = store();
  const e = s[key] ?? { n: 0, last: '' };
  if (e.n >= 3) return false;
  if (fuTurn && e.last !== fuTurn) {
    e.n += 1; e.last = fuTurn; s[key] = e;
    try { localStorage.setItem(FU_KEY, JSON.stringify(s)); } catch { /* blocked */ }
  }
  return true;
}
export function firstUse(key: string, word: string): string {
  if (!firstUseOn(key)) return '';
  return `<span class="fu${(store()[key]?.n ?? 0) >= 3 ? ' fading' : ''}">${word}</span>`;
}
// For tests and the How to play "show labels again" link.
export function resetFirstUse() { fuStore = {}; try { localStorage.removeItem(FU_KEY); } catch { /* blocked */ } }

// The general as a portrait chip: initials in a circle, the surname beside it.
export function generalChip(advisor: string | undefined): string {
  if (!advisor) return '';
  const name = advisor.split(',')[0].replace(/^General\s+/, '');
  const parts = name.split(' ').filter(Boolean);
  const surname = parts[parts.length - 1] ?? '';
  const initials = (parts[0]?.[0] ?? '') + (surname[0] ?? '');
  return `<span class="gen-chip" title="${advisor.replace(/"/g, '&quot;')}"><span class="gen-face">${initials}</span><b>${surname}</b></span>`;
}
