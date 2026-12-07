import { readdirSync, readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it, vi } from 'vitest';

// A tiny localStorage for Node, so the settings code can be exercised.
const store = new Map<string, string>();
(globalThis as any).localStorage = {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => void store.set(k, String(v)),
  removeItem: (k: string) => void store.delete(k),
};
const fresh = async () => { vi.resetModules(); return import('../src/audio'); };

describe('sound manager', () => {
  beforeEach(() => store.clear());

  it('starts on, at a low volume', async () => {
    const a = await fresh();
    expect(a.isMuted()).toBe(false);
    expect(a.getVolume()).toBe(a.DEFAULT_VOLUME);
    expect(a.DEFAULT_VOLUME).toBeGreaterThan(0);
    expect(a.DEFAULT_VOLUME).toBeLessThanOrEqual(0.5);
  });

  it('saves volume and mute, and reads them back', async () => {
    let a = await fresh();
    a.setVolume(0.8); a.setMuted(true);
    a = await fresh();
    expect(a.getVolume()).toBe(0.8);
    expect(a.isMuted()).toBe(true);
    expect(a.toggleMuted()).toBe(false);
    a.setVolume(7); expect(a.getVolume()).toBe(1);
    a.setVolume(-1); expect(a.getVolume()).toBe(0);
  });

  it('ignores corrupt saved settings', async () => {
    store.set('ww2-sound', '{not json');
    const a = await fresh();
    expect(a.getVolume()).toBe(a.DEFAULT_VOLUME);
  });

  it('tells listeners when settings change', async () => {
    const a = await fresh();
    let n = 0;
    const off = a.onChange(() => n++);
    a.setVolume(0.5); a.setMuted(true);
    off(); a.setVolume(0.2);
    expect(n).toBe(2);
  });

  it('does nothing, without errors, where there is no Web Audio (Node, tests, blocked browsers)', async () => {
    const a = await fresh();
    expect(() => {
      a.play('order'); a.play('no-such-sound'); a.play('combat', { pan: -2, volume: 3 });
      a.startTheme({ loop: true }); a.startAmbience(0.5); a.setIntensity(1);
      a.stopMusic(); a.stopAmbience(); a.stopAll(); a.preloadEffects();
    }).not.toThrow();
    expect(a.isReady()).toBe(false);
  });

  it('has the cues the screens thread calls', async () => {
    const a = await fresh();
    for (const n of ['order', 'dice', 'stamp', 'bell', 'alarm', 'radio', 'click', 'turn', 'destroyed', 'victory', 'defeat', 'reveal']) expect(a.EFFECTS).toContain(n);
  });
});

describe('sound files', () => {
  const dir = 'assets/sound';
  const manifest = JSON.parse(readFileSync(`${dir}/sounds.json`, 'utf8'));
  const files = new Set(readdirSync(dir));

  it('has a file for every sound, and no stray audio files', () => {
    for (const [name, s] of Object.entries<any>(manifest.sounds)) {
      expect(s.file).toBe(`${name}.mp3`);
      expect(files.has(s.file)).toBe(true);
      expect(s.gain).toBeGreaterThan(0);
      expect(s.gain).toBeLessThanOrEqual(1);
    }
    const mp3s = [...files].filter((f) => f.endsWith('.mp3'));
    expect(mp3s.sort()).toEqual(Object.values<any>(manifest.sounds).map((s) => s.file).sort());
  });

  it('stays small: under 750 KB for the whole kit, under 260 KB for the theme', () => {
    expect(manifest.totalBytes).toBeLessThan(750 * 1024);
    expect(manifest.sounds.theme.bytes).toBeLessThan(260 * 1024);
    const effects = Object.values<any>(manifest.sounds).filter((s) => s.bus === 'sfx').reduce((a, s) => a + s.bytes, 0);
    expect(effects).toBeLessThan(200 * 1024);
  });

  it('loops only the two ambience beds', () => {
    const loops = Object.entries<any>(manifest.sounds).filter(([, s]) => s.loop).map(([k]) => k).sort();
    expect(loops).toEqual(['front', 'tanks']);
  });
});
