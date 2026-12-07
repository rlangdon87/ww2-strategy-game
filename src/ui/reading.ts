// The history behind the game (round 11.5, history thread's PR 76):
//  - a unit's divisions on its plate, from world.scenario.units[].divisions (newGame doesn't copy them);
//  - a "Further reading" page from src/data/bibliography-1940.json, opened from the start screen, Menu and
//    History's verdict. With no bibliography file the links simply don't show.
import type { Unit } from '../engine/types';
import type { World } from '../engine/world';
import type { UI } from './core';

interface Entry { author: string; title: string; publisher?: string; year?: number; note?: string; topic: string }
interface Bibliography { title: string; intro?: string; topics: { id: string; name: string }[]; entries: Entry[] }
const files = import.meta.glob('../data/bibliography-1940.json', { eager: true, import: 'default' }) as Record<string, unknown>;
const BIB = Object.values(files)[0] as Bibliography | undefined;
export const hasReading = (): boolean => !!BIB?.entries?.length;

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

// The divisions a corps or army stands for, as the history thread listed them (none for most small units).
export function divisionsOf(world: World, u: Pick<Unit, 'id'>): string[] {
  const d = (world.scenario.units as { id: string; divisions?: unknown }[]).find((x) => x.id === u.id)?.divisions;
  return Array.isArray(d) ? d.filter((x): x is string => typeof x === 'string') : [];
}
// Short enough for one plate line: "1st, 2nd, 10th Panzer; Grossdeutschland Infantry Regiment". Numbered divisions
// of the same kind run together, at the place of the first one; anything else keeps its own name and place (a name
// with a bracket, like "48th (South Midland) Division", is never split). If nothing runs together, the list reads
// as written.
type DivGroup = { kind: string; nums: string[] };
export function divisionsShort(list: string[]): string {
  const items: (string | DivGroup)[] = [];
  for (const name of list) {
    const m = name.match(/^(\d+(?:st|nd|rd|th|e|re|er)?)\s+(?:([^()]+?)\s+)?Division$/i);
    if (!m) { items.push(name); continue; }
    const kind = m[2] ?? '';
    const g = items.find((x): x is DivGroup => typeof x !== 'string' && x.kind === kind);
    if (g) g.nums.push(m[1]); else items.push({ kind, nums: [m[1]] });
  }
  if (!items.some((x) => typeof x !== 'string' && x.nums.length > 1)) return list.join(', ');
  return items.map((x) => (typeof x === 'string' ? x : `${x.nums.join(', ')} ${x.kind || 'Division'}`)).join('; ');
}
export function divisionsHtml(world: World, u: Pick<Unit, 'id'>): string {
  const list = divisionsOf(world, u);
  return list.length ? `<div class="uc-divs muted" title="${esc(list.join(', '))}">Divisions: ${esc(divisionsShort(list))}</div>` : '';
}

// The page itself: the books by topic, each with what the game took from it.
export function readingHtml(): string {
  if (!BIB) return '';
  const topics = BIB.topics.filter((t) => BIB.entries.some((e) => e.topic === t.id));
  const entry = (e: Entry) => `<li><b>${esc(e.title)}</b> <span class="muted">· ${esc(e.author)}${e.publisher ? `, ${esc(e.publisher)}` : ''}${e.year ? `, ${e.year}` : ''}</span>${e.note ? `<div class="small">${esc(e.note)}</div>` : ''}</li>`;
  return `<div class="overlay cab-ov reading-ov"><div class="dialog wide reading">
    <div class="cab-top"><h2>${esc(BIB.title)}</h2><button class="ghost" data-action="close-reading" aria-label="Close">✕</button></div>
    ${BIB.intro ? `<p class="muted">${esc(BIB.intro)}</p>` : ''}
    ${topics.map((t) => `<h3>${esc(t.name)}</h3><ul class="rd-list">${BIB.entries.filter((e) => e.topic === t.id).map(entry).join('')}</ul>`).join('')}
  </div></div>`;
}

export const readingLink = (cls = 'link'): string => (hasReading() ? `<button class="${cls}" data-action="reading">Further reading</button>` : '');
export const showReading = (ui: UI): string => (ui.reading ? readingHtml() : '');
