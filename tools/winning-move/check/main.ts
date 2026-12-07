// Browser check for studyBattle (tools/winning-move/browser-check.mjs): loads a saved battle, studies it on Web
// Workers, and puts the answer on window.__study for the check to read.
import { studyBattle } from '../../../src/analysis/study';
import type { StudyInput } from '../../../src/analysis/winning-move';

const out = document.getElementById('out')!;
const w = window as unknown as { __study?: unknown; __progress?: number[] };
(async () => {
  const input = (await (await fetch('./input.json')).json()) as StudyInput;
  const t0 = performance.now();
  const workers = Number(new URLSearchParams(location.search).get('workers') ?? '') || undefined;
  try {
    const r = await studyBattle(input, { workers, onProgress: (d, e) => { w.__progress = [d, e]; out.textContent = `studying ${d}/${e}`; } });
    w.__study = { ms: Math.round(performance.now() - t0), cores: navigator.hardwareConcurrency, result: r };
  } catch (err) {
    w.__study = { error: String(err) };
  }
  out.textContent = JSON.stringify(w.__study, null, 1).slice(0, 4000);
})();
