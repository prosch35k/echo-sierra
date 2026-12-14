/** Small helpers for the JSON API routes. */
import type { User } from './auth';

export const bad = (msg: string, status = 400) => new Response(msg, { status, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
export const json = (data: unknown, status = 200) => Response.json(data, { status });

export async function body<T = any>(req: Request): Promise<T> {
  try {
    return (await req.json()) as T;
  } catch {
    throw new Error('The request was not valid JSON.');
  }
}

export function need(u: User | null, role?: 'staff'): User {
  if (!u) throw Object.assign(new Error('Please log in again.'), { status: 401 });
  if (role === 'staff' && u.role !== 'staff') throw Object.assign(new Error('Only training staff can do that.'), { status: 403 });
  return u;
}

/** Run an API handler and turn thrown errors into plain-text responses. */
export async function handle(fn: () => Promise<Response>) {
  try {
    return await fn();
  } catch (e: any) {
    return bad(e?.message ?? 'Something went wrong', e?.status ?? 400);
  }
}
