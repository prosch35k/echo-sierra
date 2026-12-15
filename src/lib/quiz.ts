/**
 * Quiz and test questions: every question type, how answers are marked, and what students
 * may see. Used by the server (marking, checks), the lesson editor and the test page.
 *
 * Text that can be formatted (the question itself) is rich text (a Tiptap document); answer
 * options are plain text. In cloze and drag-the-words questions the text holds gaps written
 * as [[1]], [[2]]… in order.
 */
import type { Doc } from './richtext';

export type QType = 'choice' | 'short' | 'numerical' | 'match' | 'order' | 'cloze' | 'gapwords' | 'dragimage' | 'essay' | 'info';

export const QTYPE_LABEL: Record<QType, string> = {
  choice: 'Multiple choice',
  short: 'Short answer',
  numerical: 'Number',
  match: 'Matching',
  order: 'Put in order',
  cloze: 'Fill in the gaps',
  gapwords: 'Drag words into text',
  dragimage: 'Drag onto image',
  essay: 'Essay (marked by training staff)',
  info: 'Information only',
};

export interface TextAnswer {
  text: string;
  fraction: number;
}
export interface NumAnswer {
  /** null means any number */
  value: number | null;
  tol: number;
  fraction: number;
}
export type Gap =
  | { kind: 'choice'; options: string[]; fractions: number[]; points: number }
  | { kind: 'short'; answers: TextAnswer[]; caseSensitive: boolean; points: number }
  | { kind: 'numerical'; answers: NumAnswer[]; points: number };

interface Base {
  id: string;
  text: Doc | null;
  points: number;
  /** Shown after answering in practice quizzes, and to markers. */
  explain: string;
}
export type Question = Base &
  (
    | { t: 'choice'; options: string[]; fractions: number[]; multi: boolean; shuffle: boolean }
    | { t: 'short'; answers: TextAnswer[]; caseSensitive: boolean }
    | { t: 'numerical'; answers: NumAnswer[] }
    | { t: 'match'; pairs: { q: string; a: string }[]; shuffle: boolean }
    | { t: 'order'; items: string[] }
    | { t: 'cloze'; gaps: Gap[] }
    | { t: 'gapwords'; choices: { text: string; group: number }[]; gaps: number[] }
    | {
        t: 'dragimage';
        bg: string;
        items: { text: string; image: string; group: number }[];
        drops: { x: number; y: number; label: string; item: number }[];
      }
    | { t: 'essay'; lines: number; minWords: number; graderInfo: string }
    | { t: 'info' }
  );

/** A slot in a quiz that draws one random question from a pool. */
export interface Draw {
  t: 'draw';
  id: string;
  pool: string;
  points: number;
}
export type Item = Question | Draw;
export interface Pool {
  id: string;
  name: string;
  questions: Question[];
}

/** What a student sends: one entry per question, its shape depending on the type. */
export type Answer = number[] | string | (number | string | null)[] | null;

// ---------- Cleaning what comes in ----------

const s = (v: unknown, max: number) => String(v ?? '').slice(0, max);
const num = (v: unknown, d = 0) => (Number.isFinite(Number(v)) ? Number(v) : d);
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const frac = (v: unknown) => clamp(num(v), -1, 1);
const pts = (v: unknown, d = 1) => clamp(Math.round(num(v, d) * 100) / 100, 0, 1000);
const arr = <T>(v: unknown, max: number, f: (x: any, i: number) => T): T[] => (Array.isArray(v) ? v.slice(0, max).map(f) : []);
const qid = (v: unknown, i: number) => (/^[\w-]{1,40}$/.test(String(v)) ? String(v) : `q${Date.now().toString(36)}${i}`);
const textAns = (x: any): TextAnswer => ({ text: s(x?.text, 300), fraction: frac(x?.fraction) });
const numAns = (x: any): NumAnswer => ({ value: x?.value === null || x?.value === '' || x?.value === undefined ? null : num(x.value), tol: Math.abs(num(x?.tol)), fraction: frac(x?.fraction) });

/** A plain-text question from the old quiz block, or a question written as text, becomes a document. */
export const textDoc = (t: string): Doc => ({
  type: 'doc',
  content: t.split(/\n{2,}/).map((p) => ({ type: 'paragraph', content: p ? [{ type: 'text', text: p }] : [] })),
});

export function cleanQuestion(x: any, i: number, cleanText: (d: unknown) => Doc | null): Question {
  const base = {
    id: qid(x?.id, i),
    text: x?.text ? cleanText(x.text) : typeof x?.q === 'string' ? textDoc(x.q) : null,
    points: pts(x?.points, 1),
    explain: s(x?.explain, 4000),
  };
  // The old quiz block: { q, options, correct }
  const t: QType = x?.t ?? (Array.isArray(x?.options) ? 'choice' : 'info');
  switch (t) {
    case 'choice': {
      const options = arr(x.options, 12, (o) => s(o, 1000));
      const fractions = Array.isArray(x.fractions)
        ? options.map((_, k) => frac(x.fractions[k]))
        : options.map((_, k) => (k === (Number.isInteger(x.correct) ? x.correct : 0) ? 1 : 0));
      return { ...base, t, options, fractions, multi: Boolean(x.multi), shuffle: x.shuffle !== false };
    }
    case 'short':
      return { ...base, t, answers: arr(x.answers, 20, textAns), caseSensitive: Boolean(x.caseSensitive) };
    case 'numerical':
      return { ...base, t, answers: arr(x.answers, 20, numAns) };
    case 'match':
      return { ...base, t, pairs: arr(x.pairs, 30, (p) => ({ q: s(p?.q, 1000), a: s(p?.a, 500) })), shuffle: x.shuffle !== false };
    case 'order':
      return { ...base, t, items: arr(x.items, 30, (o) => s(o, 500)) };
    case 'cloze':
      return {
        ...base,
        t,
        gaps: arr(x.gaps, 60, (g): Gap => {
          const p = pts(g?.points, 1);
          if (g?.kind === 'numerical') return { kind: 'numerical', answers: arr(g.answers, 20, numAns), points: p };
          if (g?.kind === 'short') return { kind: 'short', answers: arr(g.answers, 20, textAns), caseSensitive: Boolean(g.caseSensitive), points: p };
          const options = arr(g?.options, 20, (o) => s(o, 300));
          return { kind: 'choice', options, fractions: options.map((_, k) => frac(g?.fractions?.[k])), points: p };
        }),
      };
    case 'gapwords': {
      const choices = arr(x.choices, 40, (c) => ({ text: s(c?.text, 300), group: clamp(Math.round(num(c?.group, 1)), 1, 20) }));
      return { ...base, t, choices, gaps: arr(x.gaps, 60, (g) => clamp(Math.round(num(g)), 0, Math.max(0, choices.length - 1))) };
    }
    case 'dragimage': {
      const items = arr(x.items, 40, (c) => ({ text: s(c?.text, 300), image: /^[\w./-]{1,120}$/.test(c?.image) ? c.image : '', group: clamp(Math.round(num(c?.group, 1)), 1, 20) }));
      return {
        ...base,
        t,
        bg: /^[\w./-]{1,120}$/.test(x.bg) ? x.bg : '',
        items,
        drops: arr(x.drops, 60, (d) => ({ x: Math.max(0, num(d?.x)), y: Math.max(0, num(d?.y)), label: s(d?.label, 300), item: clamp(Math.round(num(d?.item)), 0, Math.max(0, items.length - 1)) })),
      };
    }
    case 'essay':
      return { ...base, t, lines: clamp(Math.round(num(x.lines, 8)), 2, 40), minWords: clamp(Math.round(num(x.minWords)), 0, 5000), graderInfo: s(x.graderInfo, 8000) };
    default:
      return { ...base, t: 'info', points: 0 };
  }
}

export function cleanItems(x: unknown, cleanText: (d: unknown) => Doc | null): Item[] {
  return arr(x, 300, (it: any, i): Item =>
    it?.t === 'draw' ? { t: 'draw', id: qid(it.id, i), pool: s(it.pool, 40), points: pts(it.points, 1) } : cleanQuestion(it, i, cleanText),
  );
}
export function cleanPools(x: unknown, cleanText: (d: unknown) => Doc | null): Pool[] {
  return arr(x, 60, (p: any, i) => ({ id: /^[\w-]{1,40}$/.test(p?.id) ? p.id : `p${i}`, name: s(p?.name, 200), questions: arr(p?.questions, 500, (q, k) => cleanQuestion(q, k, cleanText)) }));
}

/** Points a question is worth (gaps in cloze questions carry their own weights, scaled to the question's points). */
export const worth = (q: Question) => (q.t === 'info' ? 0 : q.points);

// ---------- Marking ----------

const norm = (t: string, cs: boolean) => {
  const v = t.trim().replace(/\s+/g, ' ');
  return cs ? v : v.toLowerCase();
};
/** Moodle short answers may use * as a wildcard. */
const textMatch = (given: string, want: string, cs: boolean) => {
  if (want.trim() === '*') return given.trim() !== '';
  const re = new RegExp('^' + norm(want, cs).split('*').map((p) => p.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*') + '$', cs ? '' : 'i');
  return re.test(norm(given, cs));
};
const bestText = (given: unknown, answers: TextAnswer[], cs: boolean) => {
  const g = typeof given === 'string' ? given : '';
  if (!g.trim()) return 0;
  return answers.reduce((best, a) => (textMatch(g, a.text, cs) ? Math.max(best, a.fraction) : best), 0);
};
const parseNum = (v: unknown) => {
  const m = String(v ?? '').replace(/\s/g, '').replace(',', '.').match(/^[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?/i);
  return m ? Number(m[0]) : NaN;
};
const bestNum = (given: unknown, answers: NumAnswer[]) => {
  const n = parseNum(given);
  if (Number.isNaN(n)) return 0;
  return answers.reduce((best, a) => (a.value === null || Math.abs(n - a.value) <= a.tol + 1e-9 ? Math.max(best, a.fraction) : best), 0);
};
const choiceScore = (picked: number[], fractions: number[], multi: boolean) => {
  const p = [...new Set(picked.filter((k) => Number.isInteger(k) && k >= 0 && k < fractions.length))];
  if (!p.length) return 0;
  if (!multi) return Math.max(0, fractions[p[0]] ?? 0);
  return clamp(p.reduce((t, k) => t + (fractions[k] ?? 0), 0), 0, 1);
};

/** How much of a question is right, from 0 to 1. null: a person has to mark it (essays). */
export function score(q: Question, a: Answer): number | null {
  const list = Array.isArray(a) ? a : [];
  switch (q.t) {
    case 'choice': {
      const max = q.multi ? 1 : Math.max(0, ...q.fractions);
      return max > 0 ? Math.min(1, choiceScore(list as number[], q.fractions, q.multi) / max) : 0;
    }
    case 'short':
      return bestText(a, q.answers, q.caseSensitive);
    case 'numerical':
      return bestNum(a, q.answers);
    case 'match': {
      const real = q.pairs.map((p, k) => ({ p, k })).filter((x) => x.p.q.trim());
      const opts = matchOptions(q);
      if (!real.length) return 0;
      return real.filter(({ p, k }) => opts[list[k] as number] === p.a).length / real.length;
    }
    case 'order': {
      if (q.items.length < 2) return 0;
      return list.filter((v, k) => v === k).length / q.items.length;
    }
    case 'cloze': {
      const total = q.gaps.reduce((t, g) => t + g.points, 0) || 1;
      return (
        q.gaps.reduce((t, g, k) => {
          const v = list[k];
          const f =
            g.kind === 'choice' ? choiceScore(Number.isInteger(v) ? [v as number] : [], g.fractions, false) / Math.max(1e-9, Math.max(0, ...g.fractions)) : g.kind === 'short' ? bestText(v, g.answers, g.caseSensitive) : bestNum(v, g.answers);
          return t + g.points * Math.max(0, Math.min(1, f));
        }, 0) / total
      );
    }
    case 'gapwords':
      return q.gaps.length ? q.gaps.filter((want, k) => list[k] === want || (list[k] !== null && list[k] !== undefined && q.choices[list[k] as number]?.text === q.choices[want]?.text)).length / q.gaps.length : 0;
    case 'dragimage':
      return q.drops.length ? q.drops.filter((d, k) => list[k] === d.item || (list[k] !== null && list[k] !== undefined && sameItem(q, list[k] as number, d.item))).length / q.drops.length : 0;
    case 'essay':
      return null;
    default:
      return 0;
  }
}
const sameItem = (q: Extract<Question, { t: 'dragimage' }>, a: number, b: number) =>
  !!q.items[a] && !!q.items[b] && q.items[a].text === q.items[b].text && q.items[a].image === q.items[b].image;

/** The answers a matching question offers, each once, in a fixed order. */
export const matchOptions = (q: Extract<Question, { t: 'match' }>) => [...new Set(q.pairs.map((p) => p.a).filter((a) => a.trim()))].sort((x, y) => x.localeCompare(y));

// ---------- What students see ----------

/** A question without anything that gives the answer away. `html` is the question text, ready to show. */
export function forStudent(q: Question, html: (d: Doc | null) => string) {
  const base = { id: q.id, t: q.t, html: html(q.text), points: worth(q) };
  switch (q.t) {
    case 'choice':
      return { ...base, options: q.options, multi: q.multi, shuffle: q.shuffle };
    case 'match':
      return { ...base, prompts: q.pairs.map((p) => p.q), options: matchOptions(q), shuffle: q.shuffle };
    case 'order':
      return { ...base, items: q.items };
    case 'cloze':
      return { ...base, gaps: q.gaps.map((g) => (g.kind === 'choice' ? { kind: g.kind, options: g.options } : { kind: g.kind })) };
    case 'gapwords':
      return { ...base, choices: q.choices, gapGroups: q.gaps.map((g) => q.choices[g]?.group ?? 1) };
    case 'dragimage':
      return { ...base, bg: q.bg, items: q.items, drops: q.drops.map((d) => ({ x: d.x, y: d.y, label: d.label, group: q.items[d.item]?.group ?? 1 })) };
    case 'essay':
      return { ...base, lines: q.lines, minWords: q.minWords };
    default:
      return base;
  }
}
export type StudentQuestion = ReturnType<typeof forStudent> & Record<string, any>;

/** The right answer, in the same shape as a student's answer, for showing after a practice quiz. */
export function rightAnswer(q: Question): Answer {
  switch (q.t) {
    case 'choice': {
      const best = Math.max(...q.fractions);
      return q.multi ? q.fractions.map((f, k) => (f > 0 ? k : -1)).filter((k) => k >= 0) : [q.fractions.indexOf(best)];
    }
    case 'short':
      return q.answers.find((a) => a.fraction >= 1)?.text ?? q.answers[0]?.text ?? '';
    case 'numerical': {
      const a = q.answers.find((x) => x.fraction >= 1 && x.value !== null) ?? q.answers.find((x) => x.value !== null);
      return a ? String(a.value) : '';
    }
    case 'match': {
      const opts = matchOptions(q);
      return q.pairs.map((p) => (p.q.trim() ? opts.indexOf(p.a) : null));
    }
    case 'order':
      return q.items.map((_, k) => k);
    case 'cloze':
      return q.gaps.map((g) =>
        g.kind === 'choice' ? g.fractions.indexOf(Math.max(...g.fractions)) : g.kind === 'short' ? (g.answers.find((a) => a.fraction >= 1)?.text ?? '') : String(g.answers.find((a) => a.fraction >= 1 && a.value !== null)?.value ?? ''),
      );
    case 'gapwords':
      return q.gaps;
    case 'dragimage':
      return q.drops.map((d) => d.item);
    default:
      return null;
  }
}

/** Has the student given an answer to this question at all? */
export const answered = (q: { t: QType }, a: Answer) => {
  if (q.t === 'info') return true;
  if (a === null || a === undefined) return false;
  if (typeof a === 'string') return a.trim() !== '';
  if (q.t === 'order') return true;
  return (a as unknown[]).some((v) => v !== null && v !== undefined && v !== '');
};

/** A small deterministic shuffle, so an attempt shows the same order every time it's opened. */
export function shuffled<T>(list: T[], seed: number): number[] {
  const idx = list.map((_, k) => k);
  let x = (seed * 2654435761) % 4294967296 || 1;
  for (let k = idx.length - 1; k > 0; k--) {
    x = (x * 1664525 + 1013904223) % 4294967296;
    const j = x % (k + 1);
    [idx[k], idx[j]] = [idx[j], idx[k]];
  }
  return idx;
}
