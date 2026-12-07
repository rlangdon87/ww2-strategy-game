// studyBattle: "the move that would have won", run in the background after a battle (API notes:
// designs/engine-api/winning-move.md in the project files).
//
// The search replays the battle many times (a quick battle: about 20 to 40 replays of a few seconds each), so it runs
// on Web Workers, one per spare core (at most 4), wave by wave: each wave's replays run side by side, and the next
// wave depends on what came back. Without Web Workers it runs here, one replay per tick (slower, and each tick blocks
// the page while it plays). Same input, same answer.
import { type Job, type JobResult, type StudyInput, type StudyOptions, type WinningMove, findWinningMove, nextJobs, pickWinningMove, planStudy, runJob } from './winning-move';
import { studyWorld } from './worlds';
import type { World } from '../engine/world';

export interface StudyRun {
  workers?: number; // Web Workers to use (default: spare cores, at most 4; 0 runs on this thread)
  onProgress?: (done: number, estimate: number) => void; // replays finished, and about how many the study will take
  signal?: AbortSignal; // stop the study (the promise rejects with an AbortError)
  world?: World; // the battle's world, if the caller has it (default: built from input.scenarioId)
  options?: StudyOptions;
}

const abortError = () => Object.assign(new Error('The study was stopped.'), { name: 'AbortError' });

function defaultWorkers(): number {
  const cores = typeof navigator !== 'undefined' ? navigator.hardwareConcurrency || 2 : 2;
  return Math.max(1, Math.min(4, cores - 1));
}

export function studyBattle(input: StudyInput, run: StudyRun = {}): Promise<WinningMove> {
  const world = run.world ?? studyWorld(input.scenarioId);
  const opts = run.options ?? {};
  if (!world) return Promise.reject(new Error(`No battle called ${input.scenarioId} can be studied.`));
  if (run.signal?.aborted) return Promise.reject(abortError());
  const n = run.workers ?? defaultWorkers();
  if (!n || typeof Worker === 'undefined' || world.scenario.script || !input.final.gameOver) return studyHere(world, input, opts, run);
  return studyOnWorkers(world, input, opts, run, n);
}

// One replay per tick on this thread.
function studyHere(world: World, input: StudyInput, opts: StudyOptions, run: StudyRun): Promise<WinningMove> {
  if (world.scenario.script || !input.final.gameOver) return Promise.resolve(findWinningMove(world, input, opts));
  const t0 = Date.now();
  const plan = planStudy(world, input, opts);
  const results: JobResult[] = [];
  let wave: Job[] = nextJobs(world, input, plan, results);
  return new Promise((resolve, reject) => {
    const tick = () => {
      if (run.signal?.aborted) { reject(abortError()); return; }
      try {
        if (!wave.length) wave = nextJobs(world, input, plan, results);
        if (!wave.length) { resolve(pickWinningMove(world, input, plan, results, Date.now() - t0)); return; }
        results.push(runJob(world, input, wave.shift()!, opts));
        run.onProgress?.(results.length, plan.estimate);
        setTimeout(tick, 0);
      } catch (err) { reject(err); }
    };
    setTimeout(tick, 0);
  });
}

function studyOnWorkers(world: World, input: StudyInput, opts: StudyOptions, run: StudyRun, n: number): Promise<WinningMove> {
  const t0 = Date.now();
  const plan = planStudy(world, input, opts);
  const results: JobResult[] = [];
  const workers: Worker[] = [];
  return new Promise((resolve, reject) => {
    let queue: Job[] = [];
    let running = 0;
    let finished = false;
    const stop = () => { finished = true; for (const w of workers) w.terminate(); run.signal?.removeEventListener('abort', onAbort); };
    const fail = (err: unknown) => { if (!finished) { stop(); reject(err); } };
    const onAbort = () => fail(abortError());
    run.signal?.addEventListener('abort', onAbort);
    const idle: Worker[] = [];
    const pump = () => {
      if (finished) return;
      if (!queue.length && !running) {
        queue = nextJobs(world, input, plan, results);
        if (!queue.length) { stop(); resolve(pickWinningMove(world, input, plan, results, Date.now() - t0)); return; }
      }
      while (queue.length && idle.length) {
        const w = idle.pop()!;
        running++;
        w.postMessage({ type: 'job', job: queue.shift()! });
      }
    };
    try {
      for (let i = 0; i < n; i++) {
        const w = new Worker(new URL('./study-worker.ts', import.meta.url), { type: 'module' });
        w.onmessage = (e: MessageEvent<{ type: 'result'; result: JobResult } | { type: 'error'; message: string }>) => {
          if (finished) return;
          if (e.data.type === 'error') { fail(new Error(e.data.message)); return; }
          running--;
          results.push(e.data.result);
          run.onProgress?.(results.length, plan.estimate);
          idle.push(w);
          pump();
        };
        w.onerror = (e) => fail(new Error(e.message || 'A study worker failed.'));
        w.postMessage({ type: 'battle', world, input, opts });
        workers.push(w);
        idle.push(w);
      }
    } catch (err) {
      // Workers not allowed here (some file:// pages): run on this thread instead.
      stop();
      finished = false;
      studyHere(world, input, opts, run).then(resolve, reject);
      return;
    }
    pump();
  });
}
