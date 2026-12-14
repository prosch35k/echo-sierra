/**
 * Lesson content is a list of blocks. Staff build lessons from these in the editor;
 * they are stored as JSON in the database and turned into HTML here.
 */
import { Marked, type Tokens } from 'marked';
import { renderToHTMLString } from '@tiptap/static-renderer/pm/html-string';
import { cleanDoc, extensions, type Doc } from '../lib/richtext';
import { ICONS } from '../lib/icons';

export type Block =
  | { id: string; type: 'text'; md: string; doc?: Doc }
  | { id: string; type: 'callout'; tone: 'note' | 'important'; md: string; doc?: Doc }
  | { id: string; type: 'image'; key: string; alt: string; caption: string }
  | { id: string; type: 'video'; url: string; caption: string }
  | { id: string; type: 'quiz'; title: string; questions: Question[] }
  | { id: string; type: 'sim'; title: string; scenario: string; md: string; doc?: Doc }
  | { id: string; type: 'booking'; title: string; md: string; doc?: Doc };

export interface Question {
  q: string;
  options: string[];
  correct: number;
  explain: string;
}

/** Simulator scenarios a lesson can send students to. Keep in step with echo-sierra-sim. */
export const SCENARIOS: { id: string; name: string }[] = [
  { id: 'warmup', name: 'Warm-up: a few arrivals and departures' },
  { id: 'morning-bank', name: 'Morning bank: mixed traffic' },
  { id: 'arrival-rush', name: 'Arrival rush: 40 arrivals an hour' },
];

const esc = (s: string) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
export { esc };

const safeHref = (h: string) => /^(https?:|mailto:|\/|#)/i.test(h.trim());

// Markdown without raw HTML, and only safe link targets.
const md = new Marked({
  gfm: true,
  breaks: true,
  renderer: {
    html(t: Tokens.HTML | Tokens.Tag) {
      return esc(t.text);
    },
    link(t: Tokens.Link) {
      const text = this.parser.parseInline(t.tokens);
      if (!safeHref(t.href)) return text;
      const ext = /^https?:/i.test(t.href);
      return `<a href="${esc(t.href)}"${ext ? ' target="_blank" rel="noopener noreferrer"' : ''}>${text}</a>`;
    },
    image(t: Tokens.Image) {
      if (!safeHref(t.href)) return esc(t.text);
      return `<img src="${esc(t.href)}" alt="${esc(t.text)}" loading="lazy">`;
    },
  },
});
export const markdown = (s: string) => md.parse(String(s ?? ''), { async: false }) as string;

/** YouTube and Vimeo links become embedded players; anything else stays a link. */
export function videoEmbed(url: string): string | null {
  try {
    const u = new URL(url);
    const h = u.hostname.replace(/^www\.|^m\./, '');
    let id: string | null = null;
    if (h === 'youtu.be') id = u.pathname.slice(1);
    else if (h === 'youtube.com' || h === 'youtube-nocookie.com')
      id = u.searchParams.get('v') ?? u.pathname.match(/^\/(?:embed|shorts|live)\/([^/?]+)/)?.[1] ?? null;
    if (id && /^[\w-]{6,20}$/.test(id)) return `https://www.youtube-nocookie.com/embed/${id}`;
    if (h === 'vimeo.com' || h === 'player.vimeo.com') {
      const v = u.pathname.match(/(\d{6,12})/)?.[1];
      if (v) return `https://player.vimeo.com/video/${v}`;
    }
  } catch {}
  return null;
}

const str = (v: unknown, max = 20000) => String(v ?? '').slice(0, max);

/** Rich text from the editor (JSON), or Markdown for lessons written before it. */
const richIn = (b: any, max: number) => {
  const doc = b?.doc ? cleanDoc(b.doc) : null;
  return doc ? { md: '', doc } : { md: str(b?.md, max) };
};
const EXT = extensions();
export function rich(b: { md: string; doc?: Doc }) {
  if (b.doc) {
    try {
      return renderToHTMLString({ content: b.doc as any, extensions: EXT });
    } catch {
      return '';
    }
  }
  return markdown(b.md);
}

/** Check and tidy blocks sent from the editor before they are saved. */
export function cleanBlocks(input: unknown): Block[] {
  if (!Array.isArray(input)) throw new Error('Lesson content is not a list of blocks.');
  return input.slice(0, 200).map((b: any, i): Block => {
    const id = /^[\w-]{1,40}$/.test(b?.id) ? b.id : `b${Date.now().toString(36)}${i}`;
    switch (b?.type) {
      case 'text':
        return { id, type: 'text', ...richIn(b, 20000) };
      case 'callout':
        return { id, type: 'callout', tone: b.tone === 'important' ? 'important' : 'note', ...richIn(b, 4000) };
      case 'image':
        return { id, type: 'image', key: /^[\w./-]{1,120}$/.test(b.key) ? b.key : '', alt: str(b.alt, 300), caption: str(b.caption, 500) };
      case 'video':
        return { id, type: 'video', url: str(b.url, 500), caption: str(b.caption, 500) };
      case 'booking':
        return { id, type: 'booking', title: str(b.title, 200), ...richIn(b, 4000) };
      case 'sim':
        return { id, type: 'sim', title: str(b.title, 200), scenario: SCENARIOS.some((s) => s.id === b.scenario) ? b.scenario : SCENARIOS[0].id, ...richIn(b, 4000) };
      case 'quiz':
        return {
          id,
          type: 'quiz',
          title: str(b.title, 200),
          questions: (Array.isArray(b.questions) ? b.questions : []).slice(0, 50).map((q: any) => {
            const options = (Array.isArray(q?.options) ? q.options : []).slice(0, 8).map((o: unknown) => str(o, 500));
            const correct = Number.isInteger(q?.correct) && q.correct >= 0 && q.correct < options.length ? q.correct : 0;
            return { q: str(q?.q, 1000), options, correct, explain: str(q?.explain, 2000) };
          }),
        };
      default:
        throw new Error(`Unknown block type: ${String(b?.type)}`);
    }
  });
}

export const parseBlocks = (json: string | null | undefined): Block[] => {
  try {
    return JSON.parse(json || '[]');
  } catch {
    return [];
  }
};

/** Quizzes as students see them: without the answers. */
export const quizForStudent = (b: Extract<Block, { type: 'quiz' }>) => ({
  id: b.id,
  title: b.title,
  questions: b.questions.map((q) => ({ q: q.q, options: q.options })),
});

/** Turn a lesson into HTML for reading. Quizzes are filled in by the page script. */
export function renderBlocks(blocks: Block[], opts: { simBase: string; mediaBase: string }) {
  return blocks
    .map((b) => {
      switch (b.type) {
        case 'text':
          return `<div class="b-text prose">${rich(b)}</div>`;
        case 'callout':
          return `<aside class="b-callout ${b.tone}" aria-label="${b.tone === 'important' ? 'Important' : 'Note'}">${b.tone === 'important' ? ICONS.alert(20) : ICONS.info(20)}<div class="prose">${rich(b)}</div></aside>`;
        case 'image':
          return b.key
            ? `<figure class="b-image"><img src="${esc(opts.mediaBase + b.key)}" alt="${esc(b.alt)}" loading="lazy">${b.caption ? `<figcaption>${esc(b.caption)}</figcaption>` : ''}</figure>`
            : '';
        case 'video': {
          const src = videoEmbed(b.url);
          const body = src
            ? `<div class="b-frame"><iframe src="${esc(src)}" title="${esc(b.caption || 'Video')}" allow="accelerometer; encrypted-media; picture-in-picture; fullscreen" allowfullscreen loading="lazy" referrerpolicy="strict-origin-when-cross-origin"></iframe></div>`
            : b.url
              ? `<p><a href="${esc(b.url)}" target="_blank" rel="noopener noreferrer">Watch the video</a></p>`
              : '';
          return body ? `<figure class="b-video">${body}${b.caption ? `<figcaption>${esc(b.caption)}</figcaption>` : ''}</figure>` : '';
        }
        case 'sim': {
          const sc = SCENARIOS.find((s) => s.id === b.scenario);
          return `<section class="b-sim"><h3 class="b-h">${ICONS.radar(22)}<span>${esc(b.title || sc?.name || 'Simulator exercise')}</span></h3>${b.md || b.doc ? `<div class="prose">${rich(b)}</div>` : ''}
            <p class="b-sim-row"><a class="btn btn-primary btn-small" href="${esc(opts.simBase)}?s=${encodeURIComponent(b.scenario)}" target="_blank" rel="noopener">Open the simulator</a><span class="muted">${esc(sc?.name ?? b.scenario)}. Practice only: it doesn't count as a training session.</span></p></section>`;
        }
        case 'quiz':
          return `<section class="b-quiz" data-quiz="${esc(b.id)}"></section>`;
        case 'booking':
          return `<section class="b-book"><h3 class="b-h">${ICONS.calendar(22)}<span>${esc(b.title || 'Book a session')}</span></h3>${b.md || b.doc ? `<div class="prose">${rich(b)}</div>` : ''}<div class="book" data-book="${esc(b.id)}"><p class="small muted">Loading sessions…</p></div></section>`;
      }
    })
    .join('\n');
}
