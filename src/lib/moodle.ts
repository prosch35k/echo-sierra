/**
 * Moodle course backup (.mbz) → Echo Sierra course, in the browser.
 *
 * Reads the backup (a .tar.gz, or a .zip from newer Moodle versions), keeps the course's sections,
 * subsections, pages and Moodle "lessons" in order, turns their HTML into the editor's rich text and
 * collects the images they use. Quizzes become lessons holding a test, with their questions (and the
 * question pools that random questions are drawn from). Books and other activity types are left out.
 * Same rules as tools/moodle (the command-line version).
 */
import { unzipSync, gunzipSync } from 'fflate';
import { generateJSON } from '@tiptap/html';
import { extensions, cleanDoc, type Doc } from './richtext';
import type { Gap, Item as QItem, Pool, Question } from './quiz';

export type Files = Map<string, Uint8Array>;
/** hidden: it was hidden in Moodle, so it's imported hidden from students and mentors. */
export type Item = { type: 'section'; title: string; items: Item[]; hidden?: boolean } | { type: 'lesson'; title: string; blocks: unknown[]; hidden?: boolean };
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
export const SKIP_HINT = /archive|wip|work in progress/i;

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
  const byArea = new Map<string, F>(); // first file of an area, e.g. a drag-and-drop background
  const byQFile = new Map<string, F>(); // question files: their item ids are unique, no context needed
  for (const f of fx ? Array.from(fx.getElementsByTagName('file')) : []) {
    const rec = { hash: txt(f, 'contenthash'), mime: txt(f, 'mimetype'), size: Number(txt(f, 'filesize')) || 0 };
    const [ctx, comp, area, item, name] = ['contextid', 'component', 'filearea', 'itemid', 'filename'].map((k) => txt(f, k));
    byName.set([ctx, comp, area, name].join('|'), rec);
    byItem.set([ctx, comp, area, item, name].join('|'), rec);
    if (!byArea.has([comp, area, item].join('|'))) byArea.set([comp, area, item].join('|'), rec);
    byQFile.set([comp, area, item, name].join('|'), rec);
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

  const dec = (s: string) => {
    try {
      return decodeURIComponent(s);
    } catch {
      return s;
    }
  };
  /** Moodle HTML → the editor's document. `own` finds a file that the text refers to as @@PLUGINFILE@@/name. */
  const toDoc = (html: string, own: (name: string) => F | undefined): Doc => {
    let body = html.replace(/\$@PLUGINFILEBYCONTEXT\*(\d+)@\$\/(\w+)\/(\w+)\/(\d+)\/([^"'?#\s>]+)/g, (_m, c2, co2, ar2, it2, n2) =>
      fileUrl(byItem.get([c2, co2, ar2, it2, dec(n2)].join('|')), dec(n2)),
    );
    body = body.replace(/@@PLUGINFILE@@\/([^"'?#\s>]+)/g, (_m, n) => {
      const name = dec(n).split('/').pop()!;
      return fileUrl(own(name), name);
    });
    body = body.replace(/<img[^>]*src="(https?:\/\/[^"]+)"[^>]*>/gi, (m, src) => {
      externalImages++;
      const alt = m.match(/alt="([^"]*)"/i)?.[1] || 'image';
      return `<a href="${src}">[Image: ${alt}]</a>`;
    });
    body = body
      .replace(/<(\/?)h[123](\s[^>]*)?>/gi, '<$1h2>')
      .replace(/<(\/?)h4(\s[^>]*)?>/gi, '<$1h3>')
      .replace(/<(\/?)h[56](\s[^>]*)?>/gi, '<$1h4>');
    return tidy(cleanDoc(generateJSON(body, EXT)) ?? { type: 'doc', content: [] });
  };
  const visible = (a: (typeof acts)[number]) => txt(xml(files, `${a.directory}/module.xml`)?.documentElement, 'visible') !== '0';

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
    return { type: 'lesson', title: a.title, blocks: [{ id: 'b1', type: 'text', md: '', doc: tidy(clean) }], hidden: !visible(a) };
  };

  // ---------- Quizzes and their questions ----------
  let bank: ReturnType<typeof readBank> | null = null;
  const readBank = () => {
    const qx = xml(files, 'questions.xml');
    const cats = new Map<string, { name: string; parent: string }>();
    const entries = new Map<string, { cat: string; q: Element }>();
    const byId = new Map<string, Element>();
    const inCat = new Map<string, string[]>();
    if (qx)
      for (const c of Array.from(qx.getElementsByTagName('question_category'))) {
        const cid = c.getAttribute('id') ?? '';
        cats.set(cid, { name: txt(c, 'name'), parent: kids(c, 'parent')[0]?.textContent ?? '0' });
        for (const e of Array.from(c.getElementsByTagName('question_bank_entry'))) {
          let best: { v: number; q: Element } | null = null;
          for (const v of Array.from(e.getElementsByTagName('question_versions'))) {
            const ver = Number(kids(v, 'version')[0]?.textContent ?? 0);
            const status = kids(v, 'status')[0]?.textContent ?? 'ready';
            for (const q of Array.from(v.getElementsByTagName('question'))) {
              byId.set(q.getAttribute('id') ?? '', q);
              if (kids(q, 'parent')[0]?.textContent === '0' && status !== 'hidden' && (!best || ver > best.v)) best = { v: ver, q };
            }
          }
          const eid = e.getAttribute('id') ?? '';
          if (best) {
            entries.set(eid, { cat: cid, q: best.q });
            inCat.set(cid, [...(inCat.get(cid) ?? []), eid]);
          }
        }
      }
    return { cats, entries, byId, inCat };
  };
  const plain = (html: string) => {
    const d = new DOMParser().parseFromString(html.replace(/<br\s*\/?>/gi, '\n').replace(/<\/p>\s*<p[^>]*>/gi, '\n'), 'text/html');
    return (d.body.textContent ?? '').replace(/\u00a0/g, ' ').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  };
  const num = (v: string | null | undefined, d = 0) => (Number.isFinite(Number(v)) ? Number(v) : d);
  const plug = (q: Element) => Array.from(q.children).find((c) => c.tagName.startsWith('plugin_qtype_'));
  const answersOf = (q: Element) =>
    Array.from(plug(q)?.getElementsByTagName('answer') ?? []).filter((a) => a.getAttribute('id')).map((a) => ({
      id: a.getAttribute('id') ?? '',
      text: txt(a, 'answertext'),
      fraction: num(txt(a, 'fraction')),
      feedback: txt(a, 'feedback'),
    }));
  const qFiles = (qid: string, area = 'questiontext', comp = 'question') => (name: string) => byQFile.get([comp, area, qid, name].join('|'));
  const clozeGap = (sub: Element): Gap | null => {
    const t = txt(sub, 'qtype');
    const pts = num(txt(sub, 'defaultmark'), 1) || 1;
    const ans = answersOf(sub);
    if (t === 'multichoice' || t === 'multichoiceh' || t === 'multichoicev')
      return { kind: 'choice', options: ans.map((a) => plain(a.text)), fractions: ans.map((a) => a.fraction), points: pts };
    if (t === 'shortanswer') return { kind: 'short', answers: ans.map((a) => ({ text: plain(a.text), fraction: a.fraction })), caseSensitive: txt(sub, 'usecase') === '1', points: pts };
    if (t === 'numerical') {
      const tol = new Map(Array.from(sub.getElementsByTagName('numerical_record')).map((r) => [txt(r, 'answer'), num(txt(r, 'tolerance'))]));
      return { kind: 'numerical', answers: ans.map((a) => ({ value: a.text.trim() === '*' ? null : num(a.text.replace(',', '.'), NaN), tol: tol.get(a.id) ?? 0, fraction: a.fraction })).filter((a) => a.value === null || !Number.isNaN(a.value)), points: pts };
    }
    return null;
  };
  /** One Moodle question → ours. null for types that can't be shown (e.g. random placeholders). */
  const question = (q: Element, points: number, id: string): Question | null => {
    const t = txt(q, 'qtype');
    const qid = q.getAttribute('id') ?? '';
    let html = txt(q, 'questiontext');
    const explain = plain(txt(q, 'generalfeedback'));
    const base = { id, points, explain };
    const doc = () => toDoc(html, qFiles(qid));
    const ans = answersOf(q);
    switch (t) {
      case 'multichoice':
        return { ...base, text: doc(), t: 'choice', options: ans.map((a) => plain(a.text)), fractions: ans.map((a) => a.fraction), multi: txt(q, 'single') === '0', shuffle: txt(q, 'shuffleanswers') !== '0' };
      case 'truefalse':
        return { ...base, text: doc(), t: 'choice', options: ans.map((a) => plain(a.text)), fractions: ans.map((a) => a.fraction), multi: false, shuffle: false };
      case 'shortanswer':
        return { ...base, text: doc(), t: 'short', answers: ans.map((a) => ({ text: plain(a.text), fraction: a.fraction })), caseSensitive: txt(q, 'usecase') === '1' };
      case 'numerical': {
        const g = clozeGap(q) as Extract<Gap, { kind: 'numerical' }>;
        return { ...base, text: doc(), t: 'numerical', answers: g.answers };
      }
      case 'match':
        return {
          ...base,
          text: doc(),
          t: 'match',
          pairs: Array.from(q.getElementsByTagName('match')).map((m) => ({ q: plain(txt(m, 'questiontext')), a: plain(txt(m, 'answertext')) })),
          shuffle: txt(q, 'shuffleanswers') !== '0',
        };
      case 'ordering':
        return { ...base, text: doc(), t: 'order', items: [...ans].sort((a, b) => a.fraction - b.fraction).map((a) => plain(a.text)) };
      case 'essay':
        return {
          ...base,
          text: doc(),
          t: 'essay',
          lines: num(txt(q, 'responsefieldlines'), 10),
          minWords: num(txt(q, 'minwordlimit')),
          graderInfo: plain(txt(q, 'graderinfo')),
        };
      case 'description':
        return { ...base, points: 0, text: doc(), t: 'info' };
      case 'ddwtos':
      case 'gapselect': {
        const choices = ans.map((a) => ({ text: plain(a.text), group: num(a.feedback.match(/draggroup";(?:s:\d+:"(\d+)"|i:(\d+))/)?.slice(1).find(Boolean), 1) || 1 }));
        const gaps: number[] = [];
        html = html.replace(/\[\[(\d+)\]\]/g, (_m, n) => {
          gaps.push(Math.max(0, Number(n) - 1));
          return `[[${gaps.length}]]`;
        });
        return { ...base, text: doc(), t: 'gapwords', choices, gaps };
      }
      case 'ddimageortext': {
        const bgF = byArea.get(['qtype_ddimageortext', 'bgimage', qid].join('|'));
        const bgUrl = fileUrl(bgF, 'background image');
        const drags = Array.from(q.getElementsByTagName('drag')).sort((a, b) => num(txt(a, 'no')) - num(txt(b, 'no')));
        const items = drags.map((d) => {
          const f = byArea.get(['qtype_ddimageortext', 'dragimage', d.getAttribute('id') ?? ''].join('|'));
          const u = f ? fileUrl(f, 'drag image') : '';
          return { text: plain(txt(d, 'label')), image: u.startsWith('/media/') ? u.slice(7) : '', group: num(txt(d, 'draggroup'), 1) || 1 };
        });
        const nos = drags.map((d) => num(txt(d, 'no')));
        const drops = Array.from(q.getElementsByTagName('drop')).map((d) => ({
          x: num(txt(d, 'xleft')),
          y: num(txt(d, 'ytop')),
          label: plain(txt(d, 'label')),
          item: Math.max(0, nos.indexOf(num(txt(d, 'choice')))),
        }));
        if (!bgUrl.startsWith('/media/')) return null;
        return { ...base, text: doc(), t: 'dragimage', bg: bgUrl.slice(7), items, drops };
      }
      case 'multianswer': {
        const seq = (Array.from(q.getElementsByTagName('sequence'))[0]?.textContent ?? '').split(',').filter(Boolean);
        const gaps: Gap[] = [];
        const at = new Map<number, number>();
        seq.forEach((sid, k) => {
          const sub = bank!.byId.get(sid);
          const g = sub ? clozeGap(sub) : null;
          if (g) {
            gaps.push(g);
            at.set(k + 1, gaps.length);
          }
        });
        html = html.replace(/\{#(\d+)\}/g, (_m, n) => (at.has(Number(n)) ? `[[${at.get(Number(n))}]]` : '…'));
        return { ...base, text: doc(), t: 'cloze', gaps };
      }
      default:
        return null;
    }
  };

  const quizFrom = (a: (typeof acts)[number]): Item | null => {
    const doc = xml(files, `${a.directory}/quiz.xml`);
    if (!doc) return null;
    bank ??= readBank();
    const root = doc.documentElement;
    const quiz = root.getElementsByTagName('quiz')[0];
    const ctx = root.getAttribute('contextid') ?? '';
    const grade = num(txt(quiz, 'grade'), 10) || 10;
    const gx = xml(files, `${a.directory}/grades.xml`);
    const gradepass = num(gx ? txt(gx.documentElement, 'gradepass') : '0');
    const items: QItem[] = [];
    const pools = new Map<string, Pool>();
    const subcats = (cid: string): string[] => [cid, ...[...bank!.cats].filter(([, c]) => c.parent === cid).flatMap(([id]) => subcats(id))];
    const slots = Array.from(quiz.getElementsByTagName('question_instance')).sort((x, y) => num(txt(x, 'slot')) - num(txt(y, 'slot')));
    for (const s of slots) {
      const points = num(txt(s, 'maxmark'), 1);
      const ref = s.getElementsByTagName('question_reference')[0];
      const set = s.getElementsByTagName('question_set_reference')[0];
      if (ref) {
        const e = bank.entries.get(txt(ref, 'questionbankentryid'));
        const q = e ? question(e.q, points, `q${txt(ref, 'questionbankentryid')}`) : null;
        if (q) items.push(q);
      } else if (set) {
        let cat = '';
        let sub = false;
        try {
          const f = JSON.parse(txt(set, 'filtercondition') || '{}');
          cat = String(f?.filter?.category?.values?.[0] ?? f?.questioncategoryid ?? '');
          sub = Boolean(f?.filter?.category?.filteroptions?.includesubcategories ?? f?.includingsubcategories);
        } catch {}
        if (!cat || !bank.cats.has(cat)) continue;
        const pid = `p${cat}`;
        if (!pools.has(pid)) {
          const eids = (sub ? subcats(cat) : [cat]).flatMap((c) => bank!.inCat.get(c) ?? []);
          const qs = eids.map((eid) => question(bank!.entries.get(eid)!.q, 1, `q${eid}`)).filter((q): q is Question => !!q && q.t !== 'info');
          pools.set(pid, { id: pid, name: bank.cats.get(cat)!.name.replace(/^Default for /, ''), questions: qs });
        }
        items.push({ t: 'draw', id: `d${txt(s, 'slot')}`, pool: pid, points });
      }
    }
    const intro = toDoc(txt(quiz, 'intro'), (name) => byName.get([ctx, 'mod_quiz', 'intro', name].join('|')));
    const hasIntro = JSON.stringify(intro).includes('"text"');
    return {
      type: 'lesson',
      title: a.title,
      hidden: !visible(a),
      blocks: [
        {
          id: 'b1',
          type: 'quiz',
          title: '',
          mode: 'test',
          intro: hasIntro ? intro : null,
          items,
          pools: [...pools.values()],
          attempts: num(txt(quiz, 'attempts_number')),
          minutes: Math.round(num(txt(quiz, 'timelimit')) / 60),
          pass: gradepass ? Math.round((gradepass / grade) * 100) : 0,
          shuffle: txt(quiz, 'shuffleanswers') !== '0',
        },
      ],
    };
  };

  // A section hidden in Moodle (sections/section_<id>/section.xml).
  const sectionVisible = (sid: string) => txt(xml(files, `sections/section_${sid}/section.xml`)?.documentElement, 'visible') !== '0';
  const total = acts.filter((a) => a.modulename === 'page' || a.modulename === 'lesson' || a.modulename === 'quiz').length;
  let done = 0;
  const walk = (sid: string, seen: Set<string>): Item[] => {
    const out: Item[] = [];
    for (const a of acts) {
      if (a.sectionid !== sid) continue;
      if (a.modulename === 'subsection') {
        for (const csid of byTitle.get(a.title) ?? []) {
          if (csid === sid || seen.has(csid)) continue;
          seen.add(csid);
          out.push({ type: 'section', title: a.title, items: walk(csid, seen), hidden: !visible(a) || !sectionVisible(csid) });
        }
      } else if (a.modulename === 'page' || a.modulename === 'lesson' || a.modulename === 'quiz') {
        const l = a.modulename === 'quiz' ? quizFrom(a) : lessonFrom(a);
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
      return { title: secTitle.get(sid) ?? 'Section', lessons: count(items), items, hidden: !sectionVisible(sid) };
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
        if (a.modulename === 'page' || a.modulename === 'lesson' || a.modulename === 'quiz') return n + 1;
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
