import path from '../data/path.json';
import { db } from './db';

/** The trainings the site started with, in path order. Only used to fill the trainings table the first time. */
export const SEED: string[] = path.stops.flatMap((s: any) => (s.kind === 'group' ? s.items.map((i: any) => i.code) : [s.code]));

/** Trainings in the order staff set on the Trainings page. Courses and students belong to one of these. */
export async function trainings(): Promise<string[]> {
  const { results } = await db().prepare('SELECT code FROM trainings ORDER BY position, code').all<{ code: string }>();
  return results.map((r) => r.code);
}
