// The prototype's battles: two short lessons, then the full drive from Sedan to the sea.
// Coordinates are map units on the drawn map (see map.ts CITIES).
import type { Battle } from './model';

export const BATTLES: Battle[] = [
  {
    id: 'ring', title: '1. Close the ring', days: 2, alliesActive: false, noSea: true,
    blurb: 'Two Allied armies stand near Arras and Lille. Drive Guderian to the sea and his trail traps them.',
    groups: [{ id: 'g', name: 'Guderian', at: [472, 536], str: 4, via: [[790, 585], [702, 574], [580, 575]] }],
    armies: [
      { id: 'bef', name: 'British', nat: 'uk', at: [403, 423], str: 3, city: 'Arras' },
      { id: 'a1', name: '1st Army', nat: 'fr', at: [443, 348], str: 3, city: 'Lille' },
    ],
    reserves: [],
    marks: [8, 10],
    tips: [
      'Your gold piece is a tank group. The gold line behind it is its supply trail. The Allies can never cross a trail.',
      'Drag Guderian west toward the sea. The dashed line is the move, the number is the hours it costs from your 16-hour day.',
      'Reach the coast and the armies to the north are cut off: a ring. Trapped armies surrender overnight.',
    ],
  },
  {
    id: 'finish', title: '2. Break, then finish', days: 2,
    blurb: 'An army holds St-Quentin. Break it with one tank group, then finish it with the other before nightfall.',
    groups: [
      { id: 'g', name: 'Guderian', at: [580, 575], str: 4, via: [[790, 585], [702, 574]] },
      { id: 'r', name: 'Reinhardt', at: [560, 470], str: 3, via: [[775, 500], [700, 470], [630, 470]] },
    ],
    armies: [
      { id: 'a9', name: '9th Army', nat: 'fr', at: [472, 536], str: 3, city: 'St-Quentin' },
      { id: 'a6', name: '6th Army', nat: 'fr', at: [524, 593], str: 2, city: 'Laon' },
    ],
    reserves: [{ id: 'dcr4', name: 'de Gaulle\'s 4th Armoured', at: [350, 705], str: 2 }],
    marks: [6, 10],
    tips: [
      'A broken army falls back and the glowing line shows "cut their way out here". It recovers overnight unless you hit it again today.',
      'The group that broke it is spent for the day. Your other group must finish the job.',
      'Hit it again from behind (past the glowing line) and it surrenders: +4. From the front it is only destroyed: +2.',
    ],
  },
  {
    id: 'sedan', title: '3. Sedan to the sea', days: 6,
    blurb: 'May 1940. Three tank groups in the Ardennes. Break the Meuse, then choose: ring the armies in Belgium, finish them one by one, or hold a line of cities.',
    groups: [
      { id: 'g', name: 'Guderian', at: [790, 585], str: 5 },
      { id: 'r', name: 'Reinhardt', at: [778, 500], str: 4 },
      { id: 'h', name: 'Hoth', at: [790, 428], str: 4 },
    ],
    armies: [
      { id: 'a2', name: '2nd Army', nat: 'fr', at: [702, 574], str: 3, city: 'Sedan' },
      { id: 'a9', name: '9th Army', nat: 'fr', at: [732, 423], str: 2, city: 'Dinant' },
      { id: 'a1', name: '1st Army', nat: 'fr', at: [731, 386], str: 4, city: 'Namur' },
      { id: 'bef', name: 'British', nat: 'uk', at: [630, 292], str: 4, city: 'Brussels' },
      { id: 'be', name: 'Belgians', nat: 'be', at: [644, 197], str: 3, city: 'Antwerp' },
      { id: 'a7', name: '7th Army', nat: 'fr', at: [536, 238], str: 3, city: 'Ghent' },
      { id: 'ff', name: 'Arras force', nat: 'uk', at: [403, 423], str: 2, city: 'Arras' },
    ],
    reserves: [
      { id: 'dcr4', name: 'de Gaulle\'s 4th Armoured', at: [524, 600], str: 3 },
      { id: 'dcr2', name: '2nd Armoured', at: [472, 545], str: 2 },
      { id: 'dcr1', name: '1st Armoured', at: [600, 660], str: 2 },
    ],
    marks: [24, 36],
    tips: [
      'Three ways to score: trap armies in a ring, finish broken armies, and hold cities your safe trails reach on the last day.',
      'Dashed trails are stretched: an army nearby can cut them. Dig in (3 h) to make a trail safe.',
      'Your air can support one attack (+2) or slow their reserves for the day. Use it before you drag.',
    ],
  },
];
