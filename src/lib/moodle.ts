/**
 * Moodle course backup (.mbz) → Echo Sierra course, in the browser.
 *
 * Reads the backup (a .tar.gz, or a .zip from newer Moodle versions), keeps the course's sections,
 * subsections, pages and Moodle "lessons" in order, turns their HTML into the editor's rich text and
 * collects the images they use. Quizzes, books and other activity types are left out.
 * Same rules as tools/moodle (the command-line version).
 */
import { unzipSync, gunzipSync } from 'fflate';
import { generateJSON } from '@tiptap/html';
import { extensions, cleanDoc, type Doc } from './richtext';

export type Files = Map<string, Uint8Array>;
export type Item = { type: 'section'; title: string; items: Item[] } | { type: 'lesson'; title: string; blocks: unknown[] };
export interface MoodleCourse {
  title: string;
  sections: { title: string; lessons: number; items: Item[] }[];
  media: Map<string, { bytes: Uint8Array; type: string }>;
  externalImages: number;
  skippedFiles: string[];
}

// ---------- Reading the archive ----------

async function gunzip(buf: Uint8Array): Promise<Uint8Array> {
  if (typeof DecompressionStream !== 'undefined') {
    const s = new Blob([buf]).stream().pipeThrough(new DecompressionStream('gzip'));
    return new Uint8Array(await new Response(s).arrayBuffer());
  }
  return gunzipSync(buf);
}

/** Minimal tar reader (ustar + GNU long names): enough for Moodle backups. */
function untar(buf: Uint8Array): Files {
  const out: Files = new Map();
  const dec = new TextDecoder();
  const str = (o: number, n: number) => dec.decode(buf.subarray(o, o + n)).replace(/\0.*$/s, '');
  let off = 0;
  let longName: string | null = null;
  while (off + 512 <= buf.length) {
    if (buf[off] === 0) break; // end of archive
    let name = str(off, 100);
    const size = parseInt(str(off + 124, 12).trim() || '0', 8);
    const type = String.fromCharCode(buf[off + 156] || 48);
    const prefix = str(off + 345, 155);
    if (prefix) name = `${prefix}/${name}`;
    const start = off + 512;
    if (type === 'L') longName = str(start, size);
    else if (type === '0' || type === '\0') {
      out.set((longName ?? name).replace(/^\.\//, ''), buf.subarray(start, start + size));
      longName = null;
    } else longName = null;
    off = start + Math.ceil(size / 512) * 512;
  }
  return out;
}

export async function readBackup(file: File): Promise<Files> {
  const buf = new Uint8Array(await file.arrayBuffer());
  if (buf[0] === 0x50 && buf[1] === 0x4b) return new Map(Object.entries(unzipSync(buf))); // zip
  if (buf[0] === 0x1f && buf[1] === 0x8b) return untar(await gunzip(buf)); // tar.gz
  throw new Error('This file is not a Moodle backup (.mbz).');
}

// ---------- Converting ----------

const xml = (files: Files, path: string) => {
  const b = files.get(path);
  if (!b) return null;
  return new DOMParser().parseFromString(new TextDecoder().decode(b), 'application/xml');
};
const txt = (el: Element | null | undefined, tag: string) => el?.getElementsByTagName(tag)[0]?.textContent ?? '';
const kids = (el: Element | null | undefined, tag: string) => (el ? Array.from(el.children).filter((c) => c.tagName === tag) : []);

const EXT_OF: Record<string, string> = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp' };
const MAX = 10 * 1024 * 1024;

/** Sections whose names suggest they shouldn't be imported, ticked off by default. */
export const SKIP_HINT = /archive|wip|work in progress|theory tests?$/i;

/** Read the course's structure. Fast: no HTML is converted yet. */
export function outlineOf(files: Files) {
  const mb = xml(files, 'moodle_backup.xml');
  if (!mb) throw new Error('This backup has no moodle_backup.xml. Is it a Moodle course backup?');
  const contents = mb.getElementsByTagName('contents')[0];
  const secTitle = new Map(kids(kids(contents, 'sections')[0], 'section').map((s) => [txt(s, 'sectionid'), txt(s, 'title')]));
  const acts = kids(kids(contents, 'activities')[0], 'activity').map((a) => ({
    moduleid: txt(a, 'moduleid'),
    sectionid: txt(a, 'sectionid'),
    modulename: txt(a, 'modulename'),
    title: txt(a, 'title'),
    directory: txt(a, 'directory'),
  }));
  const title = txt(mb.getElementsByTagName('information')[0], 'original_course_fullname') || 'Imported course';
  const byTitle = new Map<string, string[]>();
  for (const [sid, t] of secTitle) byTitle.set(t, [...(byTitle.get(t) ?? []), sid]);
  const subIds = new Set(acts.filter((a) => a.modulename === 'subsection').flatMap((a) => byTitle.get(a.title) ?? []));
  const order: string[] = [];
  for (const a of acts) if (!order.includes(a.sectionid)) order.push(a.sectionid);
  const tops = order.filter((sid) => !subIds.has(sid));
  return { title, secTitle, acts, byTitle, tops };
}

/** Convert the chosen top-level sections (by Moodle section id) into an Echo Sierra course. */
export function convert(files: Files, chosen: Set<string>, onProgress?: (done: number, total: number) => void): MoodleCourse {
  const { title, secTitle, acts, byTitle, tops } = outlineOf(files);
  const fx = xml(files, 'files.xml');
  type F = { hash: string; mime: string; size: number };
  const byName = new Map<string, F>();
  const byItem = new Map<string, F>();
  for (const f of fx ? Array.from(fx.getElementsByTagName('file')) : []) {
    const rec = { hash: txt(f, 'contenthash'), mime: txt(f, 'mimetype'), size: Number(txt(f, 'filesize')) || 0 };
    const [ctx, comp, area, item, name] = ['contextid', 'component', 'filearea', 'itemid', 'filename'].map((k) => txt(f, k));
    byName.set([ctx, comp, area, name].join('|'), rec);
    byItem.set([ctx, comp, area, item, name].join('|'), rec);
  }
  const media: MoodleCourse['media'] = new Map();
  const skippedFiles = new Set<string>();
  let externalImages = 0;
  const EXT = extensions();

  const fileUrl = (f: F | undefined, label: string) => {
    if (!f) return '#missing';
    const ext = EXT_OF[f.mime];
    if (!ext || f.size > MAX) {
      skippedFiles.add(label);
      return '#file';
    }
    const key = `img/moodle/${f.hash.slice(0, 20)}.${ext}`;
    if (!media.has(key)) {
      const bytes = files.get(`files/${f.hash.slice(0, 2)}/${f.hash}`);
      if (!bytes) return '#missing';
      media.set(key, { bytes, type: f.mime });
    }
    return `/media/${key}`;
  };

  const lessonFrom = (a: (typeof acts)[number]): Item | null => {
    const doc = xml(files, `${a.directory}/${a.modulename}.xml`);
    if (!doc) return null;
    const root = doc.documentElement;
    const ctx = root.getAttribute('contextid') ?? '';
    let body: string;
    let comp: string;
    let area: string;
    if (a.modulename === 'page') {
      body = txt(root, 'content');
      [comp, area] = ['mod_page', 'content'];
    } else {
      body = Array.from(root.getElementsByTagName('page')).map((p) => txt(p, 'contents')).join('\n');
      [comp, area] = ['mod_lesson', 'page_contents'];
    }
    const dec = (s: string) => {
      try {
        return decodeURIComponent(s);
      } catch {
        return s;
      }
    };
    // Files borrowed from another activity (often an old book)
    body = body.replace(/\$@PLUGINFILEBYCONTEXT\*(\d+)@\$\/(\w+)\/(\w+)\/(\d+)\/([^"'?#\s>]+)/g, (_m, c2, co2, ar2, it2, n2) =>
      fileUrl(byItem.get([c2, co2, ar2, it2, dec(n2)].join('|')), dec(n2)),
    );
    // The activity's own files
    body = body.replace(/@@PLUGINFILE@@\/([^"'?#\s>]+)/g, (_m, n) => {
      const name = dec(n).split('/').pop()!;
      let f = byName.get([ctx, comp, area, name].join('|'));
      if (!f && a.modulename === 'lesson') for (const [k, v] of byName) if (k.startsWith(`${ctx}|`) && k.endsWith(`|${name}`)) f = v;
      return fileUrl(f, name);
    });
    // Images on other websites can't be copied: keep them as links so staff can re-upload them.
    body = body.replace(/<img[^>]*src="(https?:\/\/[^"]+)"[^>]*>/gi, (m, src) => {
      externalImages++;
      const alt = m.match(/alt="([^"]*)"/i)?.[1] || 'image';
      return `<a href="${src}">[Image: ${alt}]</a>`;
    });
    // Moodle uses h1–h6; the editor has three heading sizes.
    body = body
      .replace(/<(\/?)h[123](\s[^>]*)?>/gi, '<$1h2>')
      .replace(/<(\/?)h4(\s[^>]*)?>/gi, '<$1h3>')
      .replace(/<(\/?)h[56](\s[^>]*)?>/gi, '<$1h4>');
    const clean = cleanDoc(generateJSON(body, EXT)) ?? { type: 'doc', content: [] };
    return { type: 'lesson', title: a.title, blocks: [{ id: 'b1', type: 'text', md: '', doc: tidy(clean) }] };
  };

  const total = acts.filter((a) => a.modulename === 'page' || a.modulename === 'lesson').length;
  let done = 0;
  const walk = (sid: string, seen: Set<string>): Item[] => {
    const out: Item[] = [];
    for (const a of acts) {
      if (a.sectionid !== sid) continue;
      if (a.modulename === 'subsection') {
        for (const csid of byTitle.get(a.title) ?? []) {
          if (csid === sid || seen.has(csid)) continue;
          seen.add(csid);
          out.push({ type: 'section', title: a.title, items: walk(csid, seen) });
        }
      } else if (a.modulename === 'page' || a.modulename === 'lesson') {
        const l = lessonFrom(a);
        if (l) out.push(l);
        onProgress?.(++done, total);
      }
    }
    return out;
  };
  const count = (items: Item[]): number => items.reduce((n, i) => n + (i.type === 'lesson' ? 1 : count(i.items)), 0);
  const sections = tops
    .filter((sid) => chosen.has(sid))
    .map((sid) => {
      const items = walk(sid, new Set([sid]));
      return { title: secTitle.get(sid) ?? 'Section', lessons: count(items), items };
    })
    .filter((s) => s.lessons > 0);
  return { title, sections, media, externalImages, skippedFiles: [...skippedFiles] };
}

/** How many pages/lessons each top-level section holds, for the import screen. */
export function sectionCounts(files: Files) {
  const { secTitle, acts, byTitle, tops, title } = outlineOf(files);
  const countIn = (sid: string, seen: Set<string>): number =>
    acts
      .filter((a) => a.sectionid === sid)
      .reduce((n, a) => {
        if (a.modulename === 'page' || a.modulename === 'lesson') return n + 1;
        if (a.modulename === 'subsection')
          return n + (byTitle.get(a.title) ?? []).filter((c) => c !== sid && !seen.has(c) && seen.add(c)).reduce((m, c) => m + countIn(c, seen), 0);
        return n;
      }, 0);
  return { title, sections: tops.map((sid) => ({ id: sid, title: secTitle.get(sid) ?? '', lessons: countIn(sid, new Set([sid])) })) };
}

/** Drop empty paragraphs at the start and end, and runs of them in between (Moodle leaves many). */
function tidy(doc: Doc): Doc {
  const empty = (n: Doc) => n.type === 'paragraph' && !(n.content ?? []).length;
  const c = (doc.content ?? []).filter((n, i, a) => !(empty(n) && i > 0 && empty(a[i - 1])));
  while (c.length && empty(c[0])) c.shift();
  while (c.length && empty(c[c.length - 1])) c.pop();
  return { ...doc, content: c.length ? c : [{ type: 'paragraph' }] };
}
