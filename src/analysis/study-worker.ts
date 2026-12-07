// Web Worker for studyBattle (study.ts): runs one replay at a time. The page sends the battle (world and input) once,
// then jobs; each job's result goes back as it finishes. No game data is bundled here: the world comes by message.
import { type Job, type StudyInput, type StudyOptions, runJob } from './winning-move';
import type { World } from '../engine/world';

type Msg = { type: 'battle'; world: World; input: StudyInput; opts: StudyOptions } | { type: 'job'; job: Job };

let battle: { world: World; input: StudyInput; opts: StudyOptions } | null = null;

self.onmessage = (e: MessageEvent<Msg>) => {
  const m = e.data;
  if (m.type === 'battle') { battle = { world: m.world, input: m.input, opts: m.opts }; return; }
  if (m.type === 'job' && battle) {
    try {
      (self as unknown as Worker).postMessage({ type: 'result', result: runJob(battle.world, battle.input, m.job, battle.opts) });
    } catch (err) {
      (self as unknown as Worker).postMessage({ type: 'error', id: m.job.id, message: String((err as Error)?.message ?? err) });
    }
  }
};
