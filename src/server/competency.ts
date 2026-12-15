/**
 * Student competency: for each training (rating or endorsement) a checklist of what a student must
 * show before a mentor considers them ready. Mentors add the students they follow and tick items off.
 */
import { db, now } from './db';
import { trainings } from './trainings';

export type CompItem = { id: string; group: string; text: string };

/** Ratings start with S or C and a digit (S1, S2, S3, C1); everything else is an endorsement. */
export const kindOf = (code: string) => (/^[SC]\d/i.test(code) ? 'rating' : 'endorsement');

/**
 * The S2 course criteria from the VATSIM Scandinavia wiki (S2 Rating, section 8), put in our own words.
 * Used to fill the S2 checklist the first time; training staff can edit it on the site afterwards.
 */
const SEED: Record<string, CompItem[]> = {
  S2: [
    ['General', 'Explains what the tower controller does and which duties belong to the position'],
    ['General', 'Chooses the runway in use from weather, procedures, noise, taxi distance and available approaches'],
    ['General', 'Gives correct take-off and departure instructions, and sees when a non-standard departure needs coordination'],
    ['General', 'Clears take-offs and landings with standard phraseology and knows how each clearance is built'],
    ['General', 'Knows every part of the VFR traffic circuit and handles VFR traffic in it'],
    ['General', 'Applies radar separation, and knows when reduced separation may be used in the CTR'],
    ['General', 'Gives go-around instructions with standard phraseology and can coordinate an alternative go-around'],
    ['General', 'Applies wake turbulence and departure separation, including different spacing at different aerodromes'],
    ['General', 'Transfers aircraft to the next controller with correct phraseology, with radar separation ensured first'],
    ['General', 'Plans ahead so traffic keeps moving smoothly'],
    ['Coordination', 'Coordinates go-arounds with the right controller'],
    ['Coordination', 'Coordinates runway configuration changes with the right controllers and makes the matching EuroScope entries'],
    ['Coordination', 'Coordinates anything else that needs it with the right controllers'],
  ].map(([group, text], i) => ({ id: `s2-${i + 1}`, group, text })),
};

/** Fill in the seeded checklists that don't exist yet (only for trainings that exist). */
export async function seedLists() {
  const codes = await trainings();
  const d = db();
  for (const [code, items] of Object.entries(SEED)) {
    if (!codes.includes(code)) continue;
    await d.prepare('INSERT OR IGNORE INTO comp_lists (training, items, updated_at) VALUES (?, ?, ?)').bind(code, JSON.stringify(items), now()).run();
  }
}

export function parseItems(raw: unknown): CompItem[] {
  let v: unknown = raw;
  if (typeof raw === 'string') {
    try {
      v = JSON.parse(raw);
    } catch {
      return [];
    }
  }
  if (!Array.isArray(v)) return [];
  const seen = new Set<string>();
  const out: CompItem[] = [];
  for (const x of v.slice(0, 200)) {
    const text = String((x as any)?.text ?? '').trim().slice(0, 400);
    if (!text) continue;
    let id = String((x as any)?.id ?? '').slice(0, 40).replace(/[^\w-]/g, '');
    if (!id || seen.has(id)) id = 'i' + Math.random().toString(36).slice(2, 10);
    seen.add(id);
    out.push({ id, group: String((x as any)?.group ?? '').trim().slice(0, 80), text });
  }
  return out;
}
