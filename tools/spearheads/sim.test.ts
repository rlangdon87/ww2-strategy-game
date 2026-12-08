// Balance sim for the Spearheads prototype: SPEAR_SIM=1 npx vitest run tools/spearheads/sim.test.ts
import { test } from 'vitest';
import { newGame, total } from '../../src/spearheads/model';
import { BATTLES } from '../../src/spearheads/battles';
import { playOut } from '../../src/spearheads/bot';
test.skipIf(!process.env.SPEAR_SIM)('sim', () => {
  for (const b of BATTLES) for (const style of ['mixed', 'cities']) {
    const res: string[] = [];
    let sum = 0;
    for (let seed = 1; seed <= 12; seed++) {
      const s = playOut(newGame(b, seed), style);
      const t = total(s); sum += t.all;
      res.push(`${t.all}(r${t.rings} s${t.surrendered} c${t.cities})`);
      if (seed === 1) console.log(s.log.map((e) => `D${e.day} ${e.text}`).join('\n'));
    }
    console.log(b.id, style, 'avg', (sum / 12).toFixed(1), res.join(' '));
  }
}, 600000);
