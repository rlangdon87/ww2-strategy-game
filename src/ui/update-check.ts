// "A newer version is out" (Round 11.27). Rob played on in a tab opened before commander play was published and
// never saw it: the game is one page, so an open tab keeps its old build until it reloads. Now and then (a minute
// after load, every 15 minutes, and when the tab comes back into view, at most once in 4 minutes) the game fetches
// its own index.html, uncached, and compares the build's script name with the one it is running. When they differ,
// a small notice offers Reload; the game is saved on every action, so reloading picks up where you left off.
let found = false;
let later = false; // "Later" hides the notice for the rest of this visit
let last = 0;
let mine: string | null = null;
const scriptName = (html: string): string | null => html.match(/assets\/index-[\w-]+\.js/)?.[0] ?? null;

// The build script this page runs: null on the dev server or a page without the built script (no checks then).
function running(): string | null {
  const src = document.querySelector<HTMLScriptElement>('script[type="module"][src*="assets/index-"]')?.getAttribute('src');
  return src ? scriptName(src) : null;
}

export async function checkForUpdate(force = false): Promise<boolean> {
  if (found || !mine || (!force && Date.now() - last < 4 * 60_000)) return found;
  last = Date.now();
  try {
    const r = await fetch(`./index.html?check=${Date.now()}`, { cache: 'no-store' });
    if (!r.ok) return false;
    const now = scriptName(await r.text());
    if (now && now !== mine) found = true;
  } catch { /* offline: try again later */ }
  return found;
}

export function startUpdateChecks(onNew: () => void): void {
  mine = running();
  if (!mine) return;
  const check = () => { void checkForUpdate().then((f) => { if (f) onNew(); }); };
  setTimeout(check, 60_000);
  setInterval(check, 15 * 60_000);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') check(); });
  window.addEventListener('focus', check);
}

export const newBuildOut = (): boolean => found;
export const dismissNewBuild = (): void => { later = true; };

export function renderNewBuild(): string {
  return found && !later ? '<div class="new-build" role="status"><span>A newer version of the game is out. Your game is saved.</span><button class="primary" data-action="reload-build">Reload</button><button class="ghost" data-action="later-build">Later</button></div>' : '';
}
