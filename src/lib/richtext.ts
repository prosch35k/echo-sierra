/**
 * Rich text for lessons: the same Tiptap extensions are used by the editor (in the browser)
 * and by the server when it turns a saved lesson into HTML for students.
 * Text is stored as Tiptap's JSON. Everything is checked on save (cleanDoc) so only
 * known formatting, safe links, our own images and the palette colours below get stored.
 */
import StarterKit from '@tiptap/starter-kit';
import { TableKit } from '@tiptap/extension-table';
import { TextStyle, Color } from '@tiptap/extension-text-style';
import TextAlign from '@tiptap/extension-text-align';
import Highlight from '@tiptap/extension-highlight';
import Image from '@tiptap/extension-image';
import { Markdown } from '@tiptap/markdown';

export type Doc = { type: string; attrs?: Record<string, unknown>; marks?: Doc[]; content?: Doc[]; text?: string };

/** Colours staff can choose. Text colours are dark enough to read on white. */
export const TEXT_COLORS: { name: string; value: string }[] = [
  { name: 'Magenta', value: '#a1136c' },
  { name: 'Red', value: '#b42318' },
  { name: 'Orange', value: '#b54708' },
  { name: 'Green', value: 'var(--ok-ink)' },
  { name: 'Blue', value: '#1d5fa8' },
  { name: 'Grey', value: '#5f7487' },
];
export const HIGHLIGHTS: { name: string; value: string }[] = [
  { name: 'Yellow', value: 'var(--warn-bg)' },
  { name: 'Pink', value: 'var(--magenta-soft)' },
  { name: 'Green', value: '#dcf1e3' },
  { name: 'Blue', value: '#dbe9f7' },
];

export function extensions(opts: { editing?: boolean } = {}) {
  return [
    StarterKit.configure({
      heading: { levels: [2, 3, 4] },
      link: { openOnClick: false, autolink: true, HTMLAttributes: { rel: 'noopener noreferrer', target: '_blank' } },
    }),
    TextStyle,
    Color,
    Highlight.configure({ multicolor: true }),
    TextAlign.configure({ types: ['heading', 'paragraph'] }),
    Image.configure({ inline: true, HTMLAttributes: { loading: 'lazy' } }),
    TableKit.configure({ table: { resizable: false } }),
    // Only needed to open lessons written before the editor stored JSON.
    ...(opts.editing ? [Markdown] : []),
  ];
}

const NODES = new Set([
  'doc', 'paragraph', 'text', 'heading', 'bulletList', 'orderedList', 'listItem', 'blockquote', 'hardBreak',
  'horizontalRule', 'codeBlock', 'image', 'table', 'tableRow', 'tableHeader', 'tableCell',
]);
const MARKS = new Set(['bold', 'italic', 'underline', 'strike', 'code', 'link', 'textStyle', 'highlight']);
const ALIGN = new Set(['left', 'center', 'right', 'justify']);
const safeHref = (h: unknown) => typeof h === 'string' && /^(https?:\/\/|mailto:|\/(?!\/)|#)/i.test(h.trim()) && h.length < 2000;
const safeImg = (s: unknown) => typeof s === 'string' && /^\/media\/img\/[\w./-]+$/.test(s);
const inList = (v: unknown, list: { value: string }[]) => typeof v === 'string' && list.some((c) => c.value === v.toLowerCase());

/** Keep only known nodes, marks and safe attribute values. Unknown things are dropped, their text kept. */
export function cleanDoc(input: unknown, depth = 0): Doc | null {
  const n = input as Doc;
  if (!n || typeof n !== 'object' || depth > 40) return null;
  if (!NODES.has(n.type)) {
    // keep the text inside an unknown node
    const kids = (Array.isArray(n.content) ? n.content : []).map((c) => cleanDoc(c, depth + 1)).filter(Boolean) as Doc[];
    return kids.length ? { type: 'paragraph', content: kids.filter((k) => k.type === 'text' || k.type === 'hardBreak') } : null;
  }
  const out: Doc = { type: n.type };
  const a = n.attrs ?? {};
  const attrs: Record<string, unknown> = {};
  if (n.type === 'heading') attrs.level = [2, 3, 4].includes(Number(a.level)) ? Number(a.level) : 2;
  if ((n.type === 'heading' || n.type === 'paragraph') && ALIGN.has(String(a.textAlign)) && a.textAlign !== 'left') attrs.textAlign = a.textAlign;
  if (n.type === 'orderedList' && Number.isInteger(a.start) && (a.start as number) > 1) attrs.start = a.start;
  if (n.type === 'image') {
    if (!safeImg(a.src)) return null;
    attrs.src = a.src;
    attrs.alt = String(a.alt ?? '').slice(0, 300);
  }
  if ((n.type === 'tableCell' || n.type === 'tableHeader') && a) {
    if (Number(a.colspan) > 1) attrs.colspan = Math.min(Number(a.colspan), 20);
    if (Number(a.rowspan) > 1) attrs.rowspan = Math.min(Number(a.rowspan), 50);
  }
  if (Object.keys(attrs).length) out.attrs = attrs;
  if (n.type === 'text') {
    out.text = String(n.text ?? '').slice(0, 20000);
    if (!out.text) return null;
    const marks = (Array.isArray(n.marks) ? n.marks : [])
      .map((m) => {
        if (!MARKS.has(m?.type)) return null;
        const ma = m.attrs ?? {};
        if (m.type === 'link') return safeHref(ma.href) ? { type: 'link', attrs: { href: String(ma.href).trim() } } : null;
        if (m.type === 'textStyle') return inList(ma.color, TEXT_COLORS) ? { type: 'textStyle', attrs: { color: String(ma.color).toLowerCase() } } : null;
        if (m.type === 'highlight') return { type: 'highlight', ...(inList(ma.color, HIGHLIGHTS) ? { attrs: { color: String(ma.color).toLowerCase() } } : {}) };
        return { type: m.type };
      })
      .filter(Boolean) as Doc[];
    if (marks.length) out.marks = marks;
    return out;
  }
  if (Array.isArray(n.content)) {
    const kids = n.content.slice(0, 5000).map((c) => cleanDoc(c, depth + 1)).filter(Boolean) as Doc[];
    if (kids.length) out.content = kids;
  }
  return out;
}
