import path from '../data/path.json';

/** Training codes in path order: S1, S2, the endorsements, S3, ... Used for course access. */
export const TRAININGS: string[] = path.stops.flatMap((s: any) => (s.kind === 'group' ? s.items.map((i: any) => i.code) : [s.code]));
