/**
 * Editing a quiz or test block in the lesson editor: settings, the question list, random
 * questions drawn from pools, and every question type.
 */
import { Editor } from '@tiptap/core';
import Sortable from 'sortablejs';
import { extensions } from './richtext';
import { ICONS } from './icons';
import { QTYPE_LABEL, type Draw, type Item, type Pool, type QType, type Question } from './quiz';

export interface QuizB {
  id: string;
  type: 'quiz';
  title: string;
  mode: 'practice' | 'test';
  intro: any;
  items: Item[];
  pools: Pool[];
  attempts: number;
  minutes: number;
  pass: number;
  shuffle: boolean;
}
interface Ctx {
  changed: () => void;
  upload: (f: File) => Promise<string>;
}

const esc = (s: unknown) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
const uid = (p = 'q') => p + Math.random().toString(36).slice(2, 9);
const ORDER: QType[] = ['choice', 'short', 'numerical', 'match', 'order', 'cloze', 'gapwords', 'dragimage', 'essay', 'info'];

export function newQuestion(t: QType): Question {
  const base = { id: uid(), text: null, points: t === 'info' ? 0 : 1, explain: '' };
  switch (t) {
    case 'choice':
      return { ...base, t, options: ['', ''], fractions: [1, 0], multi: false, shuffle: true };
    case 'short':
      return { ...base, t, answers: [{ text: '', fraction: 1 }], caseSensitive: false };
    case 'numerical':
      return { ...base, t, answers: [{ value: 0, tol: 0, fraction: 1 }] };
    case 'match':
      return { ...base, t, pairs: [{ q: '', a: '' }, { q: '', a: '' }], shuffle: true };
    case 'order':
      return { ...base, t, items: ['', '', ''] };
    case 'cloze':
      return { ...base, t, gaps: [{ kind: 'choice', options: ['', ''], fractions: [1, 0], points: 1 }] };
    case 'gapwords':
      return { ...base, t, choices: [{ text: '', group: 1 }, { text: '', group: 1 }], gaps: [0] };
    case 'dragimage':
      return { ...base, t, bg: '', items: [{ text: '', image: '', group: 1 }], drops: [] };
    case 'essay':
      return { ...base, t, lines: 8, minWords: 0, graderInfo: '' };
    default:
      return { ...base, t: 'info', points: 0 };
  }
}

/** Plain text of a question for the collapsed card. */
const preview = (q: Question) => {
  const walk = (n: any): string => (n?.text ?? '') + (n?.content ?? []).map(walk).join(' ');
  return walk(q.text).replace(/\s+/g, ' ').trim().slice(0, 110) || 'No text yet';
};

/** A small rich-text box for a question's text: bold, italic, lists, images. */
function miniEditor(el: HTMLElement, doc: any, onChange: (d: any) => void, upload: (f: File) => Promise<string>, ph: string) {
  el.innerHTML = `<div class="mq-tb" role="toolbar" aria-label="Formatting">
      <button type="button" data-c="bold" title="Bold" aria-label="Bold"><b>B</b></button>
      <button type="button" data-c="italic" title="Italic" aria-label="Italic"><i>I</i></button>
      <button type="button" data-c="underline" title="Underline" aria-label="Underline"><u>U</u></button>
      <button type="button" data-c="bullet" title="Bullet list" aria-label="Bullet list">•≡</button>
      <label class="mq-img" title="Insert image" aria-label="Insert image">Image<input type="file" accept="image/png,image/jpeg,image/webp,image/gif" hidden></label>
    </div><div class="mq-box prose"></div>`;
  const ed = new Editor({
    element: el.querySelector<HTMLElement>('.mq-box')!,
    extensions: extensions({ editing: true }),
    content: doc ?? '',
    editorProps: { attributes: { 'aria-label': ph, 'data-placeholder': ph } },
    onUpdate: () => onChange(ed.getJSON()),
  });
  el.querySelectorAll<HTMLButtonElement>('[data-c]').forEach((b) =>
    b.addEventListener('click', () => {
      const c = ed.chain().focus();
      ({ bold: () => c.toggleBold(), italic: () => c.toggleItalic(), underline: () => c.toggleUnderline(), bullet: () => c.toggleBulletList() })[b.dataset.c as 'bold']().run();
    }),
  );
  const file = el.querySelector<HTMLInputElement>('input[type=file]')!;
  file.addEventListener('change', async () => {
    const f = file.files?.[0];
    if (!f) return;
    try {
      const key = await upload(f);
      ed.chain().focus().setImage({ src: `/media/${key}`, alt: f.name.replace(/\.[^.]+$/, '') }).run();
    } catch (e) {
      alert((e as Error).message);
    }
    file.value = '';
  });
  return ed;
}

export function quizEditor(root: HTMLElement, b: QuizB, ctx: Ctx) {
  const open = new Set<string>();
  const minis: Editor[] = [];
  let poolsOpen = new Set<string>();
  const kill = () => {
    minis.splice(0).forEach((e) => e.destroy());
  };
  const changed = () => ctx.changed();

  const qEditor = (q: Question, scope: string) => {
    const pts = q.t === 'info' ? '' : `<label class="field mq-n">Points<input type="number" min="0" step="any" data-f="points" value="${q.points}"></label>`;
    const list = (rows: string, add: string, label: string) => `<div class="mq-list">${rows}</div><button type="button" class="linkish small" data-add="${add}">+ ${label}</button>`;
    const del = (what: string, k: number) => `<button type="button" class="mq-x" data-del="${what}" data-k="${k}" aria-label="Remove">${ICONS.close(14)}</button>`;
    const credit = (f: number, what: string, k: number) =>
      `<label class="mq-cr" title="Credit for this answer">Credit <input type="number" min="-100" max="100" step="any" data-cr="${what}" data-k="${k}" value="${Math.round(f * 1000) / 10}">%</label>`;
    let body = '';
    switch (q.t) {
      case 'choice':
        body = `<div class="mq-flags"><label class="chk"><input type="checkbox" data-flag="multi" ${q.multi ? 'checked' : ''}> More than one right answer</label>
          <label class="chk"><input type="checkbox" data-flag="shuffle" ${q.shuffle ? 'checked' : ''}> Shuffle the answers</label></div>
          <p class="small muted">Answers: tick the right one${q.multi ? 's' : ''}.</p>
          ${list(
            q.options
              .map(
                (o, k) => `<div class="mq-row"><input type="${q.multi ? 'checkbox' : 'radio'}" name="ok-${scope}" data-ok="${k}" ${q.fractions[k] > 0 ? 'checked' : ''} aria-label="Answer ${k + 1} is right">
                  <input type="text" data-opt="${k}" value="${esc(o)}" placeholder="Answer ${k + 1}">${del('opt', k)}</div>`,
              )
              .join(''),
            'opt',
            'Add answer',
          )}`;
        break;
      case 'short':
        body = `<label class="chk"><input type="checkbox" data-flag="caseSensitive" ${q.caseSensitive ? 'checked' : ''}> Capital letters must match</label>
          <p class="small muted">Accepted answers. Use * as a wildcard, e.g. <code>standard instrument dep*</code>.</p>
          ${list(q.answers.map((a, k) => `<div class="mq-row"><input type="text" data-ans="${k}" value="${esc(a.text)}" placeholder="Answer">${credit(a.fraction, 'ans', k)}${del('ans', k)}</div>`).join(''), 'ans', 'Add answer')}`;
        break;
      case 'numerical':
        body = `<p class="small muted">Accepted numbers, each with how far off an answer may be.</p>
          ${list(
            q.answers
              .map(
                (a, k) => `<div class="mq-row"><label>Number <input type="number" step="any" data-num="${k}" value="${a.value ?? ''}" placeholder="any"></label><label>± <input type="number" step="any" min="0" data-tol="${k}" value="${a.tol}"></label>${credit(a.fraction, 'num', k)}${del('num', k)}</div>`,
              )
              .join(''),
            'num',
            'Add number',
          )}`;
        break;
      case 'match':
        body = `<p class="small muted">Each item and its right answer. Leave the item empty to add an extra wrong answer.</p>
          ${list(q.pairs.map((p, k) => `<div class="mq-row two"><input type="text" data-pq="${k}" value="${esc(p.q)}" placeholder="Item"><span aria-hidden="true">→</span><input type="text" data-pa="${k}" value="${esc(p.a)}" placeholder="Right answer">${del('pair', k)}</div>`).join(''), 'pair', 'Add pair')}`;
        break;
      case 'order':
        body = `<p class="small muted">Write the items in the right order. Students get them shuffled.</p>
          ${list(q.items.map((it, k) => `<div class="mq-row"><span class="mq-k">${k + 1}.</span><input type="text" data-it="${k}" value="${esc(it)}" placeholder="Item ${k + 1}">${del('item', k)}</div>`).join(''), 'item', 'Add item')}`;
        break;
      case 'cloze':
        body = `<p class="small muted">Write <code>[[1]]</code>, <code>[[2]]</code>… in the text where the gaps go.</p>
          ${list(
            q.gaps
              .map(
                (g, k) => `<div class="mq-gap"><div class="mq-row"><b>Gap ${k + 1}</b><select data-gk="${k}"><option value="choice"${g.kind === 'choice' ? ' selected' : ''}>Dropdown</option><option value="short"${g.kind === 'short' ? ' selected' : ''}>Typed word</option><option value="numerical"${g.kind === 'numerical' ? ' selected' : ''}>Typed number</option></select>
                  <label>Weight <input type="number" min="0" step="any" data-gp="${k}" value="${g.points}"></label>${del('gap', k)}</div>
                  ${
                    g.kind === 'choice'
                      ? `<textarea rows="2" data-gopts="${k}" placeholder="One option per line. Put * before the right one.">${esc(g.options.map((o, j) => (g.fractions[j] > 0 ? '*' : '') + o).join('\n'))}</textarea>`
                      : g.kind === 'short'
                        ? `<input type="text" data-gans="${k}" value="${esc(g.answers.filter((a) => a.fraction > 0).map((a) => a.text).join(' | '))}" placeholder="Right answer (several: separate with |)">`
                        : `<span class="mq-row"><label>Number <input type="number" step="any" data-gnum="${k}" value="${g.answers[0]?.value ?? ''}"></label><label>± <input type="number" step="any" min="0" data-gtol="${k}" value="${g.answers[0]?.tol ?? 0}"></label></span>`
                  }</div>`,
              )
              .join(''),
            'gap',
            'Add gap',
          )}`;
        break;
      case 'gapwords':
        body = `<p class="small muted">Write <code>[[1]]</code>, <code>[[2]]</code>… in the text where the gaps go, then pick the right word for each. Extra words are distractors. Words only fit gaps of the same group.</p>
          <p class="mq-sub">Words</p>
          ${list(q.choices.map((c, k) => `<div class="mq-row"><input type="text" data-wt="${k}" value="${esc(c.text)}" placeholder="Word ${k + 1}"><label>Group <input type="number" min="1" max="20" data-wg="${k}" value="${c.group}"></label>${del('word', k)}</div>`).join(''), 'word', 'Add word')}
          <p class="mq-sub">Gaps</p>
          ${list(
            q.gaps
              .map(
                (g, k) => `<div class="mq-row"><b>Gap ${k + 1}</b><select data-gw="${k}">${q.choices.map((c, j) => `<option value="${j}"${g === j ? ' selected' : ''}>${esc(c.text || `Word ${j + 1}`)}</option>`).join('')}</select>${del('wgap', k)}</div>`,
              )
              .join(''),
            'wgap',
            'Add gap',
          )}`;
        break;
      case 'dragimage':
        body = `<div class="mq-row"><label class="btn btn-quiet btn-small">${q.bg ? 'Replace background image' : 'Upload background image'}<input type="file" accept="image/png,image/jpeg,image/webp,image/gif" data-bg hidden></label></div>
          ${q.bg ? `<p class="small muted">Click the image to add a drop zone there.</p><div class="mq-img-ed" data-bgbox><img src="/media/${esc(q.bg)}" alt="" draggable="false"><div class="mq-dz"></div></div>` : ''}
          <p class="mq-sub">Labels to drag</p>
          ${list(q.items.map((c, k) => `<div class="mq-row"><span class="mq-k">${k + 1}.</span><input type="text" data-dt="${k}" value="${esc(c.text)}" placeholder="Label ${k + 1}"><label>Group <input type="number" min="1" max="20" data-dg="${k}" value="${c.group}"></label>${del('ditem', k)}</div>`).join(''), 'ditem', 'Add label')}
          <p class="mq-sub">Drop zones</p>
          ${q.drops.length ? '' : '<p class="small muted">None yet.</p>'}
          <div class="mq-list">${q.drops
            .map(
              (d, k) => `<div class="mq-row"><b>${k + 1}</b><label>x <input type="number" data-dx="${k}" value="${d.x}"></label><label>y <input type="number" data-dy="${k}" value="${d.y}"></label>
                <label>Right label <select data-di="${k}">${q.items.map((c, j) => `<option value="${j}"${d.item === j ? ' selected' : ''}>${esc(c.text || `Label ${j + 1}`)}</option>`).join('')}</select></label>
                <input type="text" data-dl="${k}" value="${esc(d.label)}" placeholder="Name for screen readers">${del('drop', k)}</div>`,
            )
            .join('')}</div>`;
        break;
      case 'essay':
        body = `<div class="mq-row"><label>Answer box height <input type="number" min="2" max="40" data-ef="lines" value="${q.lines}"> lines</label><label>At least <input type="number" min="0" data-ef="minWords" value="${q.minWords}"> words</label></div>
          <label class="field"><span>Notes for markers <span class="hint">(students never see these)</span></span><textarea rows="3" data-grader>${esc(q.graderInfo)}</textarea></label>`;
        break;
    }
    return `<div class="mq-body">
      <div class="mq-text" data-text></div>
      ${body}
      <div class="mq-foot">${pts}${q.t === 'info' ? '' : `<label class="field mq-ex"><span>Explanation <span class="hint">(shown after a practice quiz, and to markers)</span></span><textarea rows="2" data-f="explain">${esc(q.explain)}</textarea></label>`}</div>
    </div>`;
  };

  const wireQ = (el: HTMLElement, q: Question, redraw: () => void) => {
    const anyQ = q as any;
    minis.push(miniEditor(el.querySelector<HTMLElement>('[data-text]')!, q.text, (d) => ((q.text = d), changed()), ctx.upload, q.t === 'info' ? 'Text shown to students…' : 'The question…'));
    const on = (sel: string, ev: string, f: (x: HTMLInputElement, k: number) => void, structural = false) =>
      el.querySelectorAll<HTMLInputElement>(sel).forEach((x) =>
        x.addEventListener(ev, () => {
          const attr = sel.match(/\[data-([\w-]+)/)?.[1] ?? '';
          f(x, Number(x.dataset.k ?? x.dataset[attr.replace(/-(\w)/g, (_m, c) => c.toUpperCase())] ?? 0));
          changed();
          if (structural) redraw();
        }),
      );
    on('[data-f]', 'input', (x) => (anyQ[x.dataset.f!] = x.dataset.f === 'points' ? Math.max(0, Number(x.value) || 0) : x.value));
    on('[data-flag]', 'change', (x) => {
      anyQ[x.dataset.flag!] = x.checked;
      if (q.t === 'choice' && x.dataset.flag === 'multi') fixFractions(q);
    }, true);
    // choice
    on('[data-opt]', 'input', (x, k) => q.t === 'choice' && (q.options[k] = x.value));
    on('[data-ok]', 'change', (x, k) => {
      if (q.t !== 'choice') return;
      if (!q.multi) q.fractions = q.options.map((_, j) => (j === k ? 1 : Math.min(0, q.fractions[j] ?? 0)));
      else q.fractions[k] = x.checked ? 1 : 0;
      fixFractions(q);
    });
    // short / numerical
    on('[data-ans]', 'input', (x, k) => q.t === 'short' && (q.answers[k].text = x.value));
    on('[data-num]', 'input', (x, k) => q.t === 'numerical' && (q.answers[k].value = x.value === '' ? null : Number(x.value)));
    on('[data-tol]', 'input', (x, k) => q.t === 'numerical' && (q.answers[k].tol = Math.abs(Number(x.value) || 0)));
    on('[data-cr]', 'input', (x, k) => {
      const f = Math.max(-1, Math.min(1, (Number(x.value) || 0) / 100));
      if (q.t === 'short' && x.dataset.cr === 'ans') q.answers[k].fraction = f;
      if (q.t === 'numerical' && x.dataset.cr === 'num') q.answers[k].fraction = f;
    });
    // match / order
    on('[data-pq]', 'input', (x, k) => q.t === 'match' && (q.pairs[k].q = x.value));
    on('[data-pa]', 'input', (x, k) => q.t === 'match' && (q.pairs[k].a = x.value));
    on('[data-it]', 'input', (x, k) => q.t === 'order' && (q.items[k] = x.value));
    // cloze
    on('[data-gk]', 'change', (x, k) => {
      if (q.t !== 'cloze') return;
      const pts = q.gaps[k].points;
      q.gaps[k] =
        x.value === 'short'
          ? { kind: 'short', answers: [{ text: '', fraction: 1 }], caseSensitive: false, points: pts }
          : x.value === 'numerical'
            ? { kind: 'numerical', answers: [{ value: 0, tol: 0, fraction: 1 }], points: pts }
            : { kind: 'choice', options: ['', ''], fractions: [1, 0], points: pts };
    }, true);
    on('[data-gp]', 'input', (x, k) => q.t === 'cloze' && (q.gaps[k].points = Math.max(0, Number(x.value) || 0)));
    el.querySelectorAll<HTMLTextAreaElement>('[data-gopts]').forEach((x) =>
      x.addEventListener('input', () => {
        if (q.t !== 'cloze') return;
        const k = Number(x.dataset.gopts);
        const lines = x.value.split('\n').filter((l) => l.trim());
        q.gaps[k] = { kind: 'choice', options: lines.map((l) => l.replace(/^\*\s*/, '')), fractions: lines.map((l) => (l.trim().startsWith('*') ? 1 : 0)), points: q.gaps[k].points };
        changed();
      }),
    );
    on('[data-gans]', 'input', (x, k) => {
      if (q.t !== 'cloze' || q.gaps[k].kind !== 'short') return;
      (q.gaps[k] as any).answers = x.value.split('|').map((t) => ({ text: t.trim(), fraction: 1 })).filter((a) => a.text);
    });
    on('[data-gnum]', 'input', (x, k) => q.t === 'cloze' && q.gaps[k].kind === 'numerical' && ((q.gaps[k] as any).answers = [{ value: Number(x.value), tol: (q.gaps[k] as any).answers[0]?.tol ?? 0, fraction: 1 }]));
    on('[data-gtol]', 'input', (x, k) => q.t === 'cloze' && q.gaps[k].kind === 'numerical' && ((q.gaps[k] as any).answers[0].tol = Math.abs(Number(x.value) || 0)));
    // gap words
    on('[data-wt]', 'input', (x, k) => q.t === 'gapwords' && (q.choices[k].text = x.value));
    on('[data-wg]', 'input', (x, k) => q.t === 'gapwords' && (q.choices[k].group = Math.max(1, Number(x.value) || 1)));
    on('[data-gw]', 'change', (x, k) => q.t === 'gapwords' && (q.gaps[k] = Number(x.value)));
    // drag onto image
    on('[data-dt]', 'input', (x, k) => q.t === 'dragimage' && (q.items[k].text = x.value));
    on('[data-dg]', 'input', (x, k) => q.t === 'dragimage' && (q.items[k].group = Math.max(1, Number(x.value) || 1)));
    on('[data-dx]', 'input', (x, k) => q.t === 'dragimage' && (q.drops[k].x = Number(x.value) || 0));
    on('[data-dy]', 'input', (x, k) => q.t === 'dragimage' && (q.drops[k].y = Number(x.value) || 0));
    on('[data-di]', 'change', (x, k) => q.t === 'dragimage' && (q.drops[k].item = Number(x.value)));
    on('[data-dl]', 'input', (x, k) => q.t === 'dragimage' && (q.drops[k].label = x.value));
    const bgIn = el.querySelector<HTMLInputElement>('[data-bg]');
    bgIn?.addEventListener('change', async () => {
      const f = bgIn.files?.[0];
      if (!f || q.t !== 'dragimage') return;
      try {
        q.bg = await ctx.upload(f);
        changed();
        redraw();
      } catch (e) {
        alert((e as Error).message);
      }
    });
    const bgBox = el.querySelector<HTMLElement>('[data-bgbox]');
    if (bgBox && q.t === 'dragimage') {
      const img = bgBox.querySelector('img')!;
      const marks = () => {
        const W = img.naturalWidth || 1;
        const H = img.naturalHeight || 1;
        bgBox.querySelector('.mq-dz')!.innerHTML = q.drops.map((d, k) => `<span style="left:${(d.x / W) * 100}%;top:${(d.y / H) * 100}%">${k + 1}</span>`).join('');
      };
      if (img.complete) marks();
      else img.addEventListener('load', marks, { once: true });
      img.addEventListener('click', (e) => {
        const r = img.getBoundingClientRect();
        q.drops.push({ x: Math.round(((e.clientX - r.left) / r.width) * img.naturalWidth), y: Math.round(((e.clientY - r.top) / r.height) * img.naturalHeight), label: '', item: 0 });
        changed();
        redraw();
      });
    }
    // essay
    on('[data-ef]', 'input', (x) => q.t === 'essay' && ((q as any)[x.dataset.ef!] = Math.max(0, Number(x.value) || 0)));
    el.querySelector<HTMLTextAreaElement>('[data-grader]')?.addEventListener('input', (e) => q.t === 'essay' && ((q.graderInfo = (e.target as HTMLTextAreaElement).value), changed()));
    // adding and removing rows
    el.querySelectorAll<HTMLButtonElement>('[data-add]').forEach((x) =>
      x.addEventListener('click', () => {
        const w = x.dataset.add;
        if (q.t === 'choice' && w === 'opt') (q.options.push(''), q.fractions.push(0));
        if (q.t === 'short' && w === 'ans') q.answers.push({ text: '', fraction: 1 });
        if (q.t === 'numerical' && w === 'num') q.answers.push({ value: 0, tol: 0, fraction: 1 });
        if (q.t === 'match' && w === 'pair') q.pairs.push({ q: '', a: '' });
        if (q.t === 'order' && w === 'item') q.items.push('');
        if (q.t === 'cloze' && w === 'gap') q.gaps.push({ kind: 'choice', options: ['', ''], fractions: [1, 0], points: 1 });
        if (q.t === 'gapwords' && w === 'word') q.choices.push({ text: '', group: 1 });
        if (q.t === 'gapwords' && w === 'wgap') q.gaps.push(0);
        if (q.t === 'dragimage' && w === 'ditem') q.items.push({ text: '', image: '', group: 1 });
        changed();
        redraw();
      }),
    );
    el.querySelectorAll<HTMLButtonElement>('[data-del]').forEach((x) =>
      x.addEventListener('click', () => {
        const k = Number(x.dataset.k);
        const w = x.dataset.del;
        if (q.t === 'choice' && w === 'opt') (q.options.splice(k, 1), q.fractions.splice(k, 1));
        if (q.t === 'short' && w === 'ans') q.answers.splice(k, 1);
        if (q.t === 'numerical' && w === 'num') q.answers.splice(k, 1);
        if (q.t === 'match' && w === 'pair') q.pairs.splice(k, 1);
        if (q.t === 'order' && w === 'item') q.items.splice(k, 1);
        if (q.t === 'cloze' && w === 'gap') q.gaps.splice(k, 1);
        if (q.t === 'gapwords' && w === 'word') {
          q.choices.splice(k, 1);
          q.gaps = q.gaps.map((g) => (g === k ? 0 : g > k ? g - 1 : g));
        }
        if (q.t === 'gapwords' && w === 'wgap') q.gaps.splice(k, 1);
        if (q.t === 'dragimage' && w === 'ditem') {
          q.items.splice(k, 1);
          q.drops.forEach((d) => (d.item = d.item === k ? 0 : d.item > k ? d.item - 1 : d.item));
        }
        if (q.t === 'dragimage' && w === 'drop') q.drops.splice(k, 1);
        changed();
        redraw();
      }),
    );
  };
  const fixFractions = (q: Extract<Question, { t: 'choice' }>) => {
    if (q.multi) {
      const n = q.fractions.filter((f) => f > 0).length || 1;
      q.fractions = q.fractions.map((f) => (f > 0 ? 1 / n : Math.min(0, f)));
    } else {
      const best = q.fractions.indexOf(Math.max(...q.fractions));
      q.fractions = q.fractions.map((f, j) => (j === best ? 1 : Math.min(0, f)));
    }
  };

  // A list of questions (the quiz itself, or a pool), with collapsible cards.
  const questionList = (box: HTMLElement, items: Item[], scope: string, pools: Pool[] | null) => {
    box.innerHTML = `<ol class="mq-items">${items
      .map((it, k) => {
        if (it.t === 'draw') {
          const d = it as Draw;
          return `<li class="mq-item draw" data-k="${k}"><div class="mq-head"><span class="mq-grip" aria-hidden="true">${ICONS.grip(16)}</span><span class="mq-num">${k + 1}</span>
            <span class="mq-sum">Random question from <select data-pool="${k}">${(pools ?? []).map((p) => `<option value="${esc(p.id)}"${p.id === d.pool ? ' selected' : ''}>${esc(p.name || 'Unnamed pool')}</option>`).join('')}</select></span>
            <label class="mq-pts">Points <input type="number" min="0" step="any" data-dpts="${k}" value="${d.points}"></label>
            <button type="button" class="mq-x" data-rm="${k}" aria-label="Remove">${ICONS.trash(16)}</button></div></li>`;
        }
        const q = it as Question;
        const isOpen = open.has(`${scope}:${q.id}`);
        return `<li class="mq-item${isOpen ? ' open' : ''}" data-k="${k}"><div class="mq-head"><span class="mq-grip" aria-hidden="true">${ICONS.grip(16)}</span><span class="mq-num">${k + 1}</span>
          <button type="button" class="mq-sum" data-toggle="${k}" aria-expanded="${isOpen}"><span class="mq-type">${esc(QTYPE_LABEL[q.t])}${q.t === 'info' ? '' : ` · ${q.points} pt`}</span><span class="mq-prev">${esc(preview(q))}</span></button>
          <button type="button" class="mq-x" data-rm="${k}" aria-label="Remove question">${ICONS.trash(16)}</button></div>
          ${isOpen ? `<div class="mq-edit" data-edit="${k}">${qEditor(q, `${scope}-${q.id}`)}</div>` : ''}</li>`;
      })
      .join('')}</ol>
      <div class="mq-addrow"><select data-newtype aria-label="Question type">${ORDER.map((t) => `<option value="${t}">${esc(QTYPE_LABEL[t])}</option>`).join('')}</select>
      <button type="button" class="btn btn-quiet btn-small" data-newq>+ Add question</button>
      ${pools && pools.length ? '<button type="button" class="btn btn-quiet btn-small" data-newdraw>+ Add random question from a pool</button>' : ''}</div>`;
    const ol = box.querySelector<HTMLOListElement>('.mq-items')!;
    box.querySelectorAll<HTMLElement>('[data-edit]').forEach((el) => {
      const k = Number(el.dataset.edit);
      wireQ(el, items[k] as Question, draw);
    });
    box.querySelectorAll<HTMLButtonElement>('[data-toggle]').forEach((x) =>
      x.addEventListener('click', () => {
        const q = items[Number(x.dataset.toggle)] as Question;
        const key = `${scope}:${q.id}`;
        if (open.has(key)) open.delete(key);
        else open.add(key);
        draw();
      }),
    );
    box.querySelectorAll<HTMLButtonElement>('[data-rm]').forEach((x) =>
      x.addEventListener('click', () => {
        if (!confirm('Remove this question?')) return;
        items.splice(Number(x.dataset.rm), 1);
        changed();
        draw();
      }),
    );
    box.querySelectorAll<HTMLSelectElement>('[data-pool]').forEach((x) => x.addEventListener('change', () => (((items[Number(x.dataset.pool)] as Draw).pool = x.value), changed())));
    box.querySelectorAll<HTMLInputElement>('[data-dpts]').forEach((x) => x.addEventListener('input', () => (((items[Number(x.dataset.dpts)] as Draw).points = Math.max(0, Number(x.value) || 0)), changed())));
    box.querySelector('[data-newq]')!.addEventListener('click', () => {
      const q = newQuestion(box.querySelector<HTMLSelectElement>('[data-newtype]')!.value as QType);
      items.push(q);
      open.add(`${scope}:${q.id}`);
      changed();
      draw();
    });
    box.querySelector('[data-newdraw]')?.addEventListener('click', () => {
      items.push({ t: 'draw', id: uid('d'), pool: pools![0].id, points: 1 });
      changed();
      draw();
    });
    Sortable.create(ol, {
      handle: '.mq-grip',
      forceFallback: true,
      fallbackTolerance: 3,
      animation: 150,
      onEnd: (e) => {
        if (e.oldIndex === e.newIndex || e.oldIndex === undefined || e.newIndex === undefined) return;
        const [m] = items.splice(e.oldIndex, 1);
        items.splice(e.newIndex, 0, m);
        changed();
        draw();
      },
    });
  };

  const draw = () => {
    kill();
    const test = b.mode === 'test';
    root.innerHTML = `
      <div class="mq-set">
        <label class="field"><span>Title <span class="hint">(optional)</span></span><input type="text" data-s="title" value="${esc(b.title)}" placeholder="${test ? 'Test' : 'Check your understanding'}"></label>
        <fieldset class="mq-mode"><legend class="small">Kind</legend>
          <label class="chk"><input type="radio" name="mode-${b.id}" value="practice" ${!test ? 'checked' : ''}> Practice quiz <span class="muted small">· retake any time, answers shown</span></label>
          <label class="chk"><input type="radio" name="mode-${b.id}" value="test" ${test ? 'checked' : ''}> Test <span class="muted small">· limited attempts, marked, pass mark</span></label>
        </fieldset>
        ${
          test
            ? `<div class="mq-row mq-tset"><label>Attempts <input type="number" min="0" max="99" data-s="attempts" value="${b.attempts}"></label><span class="small muted">0 = unlimited</span>
               <label>Time limit <input type="number" min="0" max="1440" data-s="minutes" value="${b.minutes}"> min</label><span class="small muted">0 = none</span>
               <label>Pass mark <input type="number" min="0" max="100" data-s="pass" value="${b.pass}"> %</label></div>`
            : ''
        }
        <label class="chk"><input type="checkbox" data-shuffle ${b.shuffle ? 'checked' : ''}> Shuffle answer options</label>
        <div class="field"><span>Introduction <span class="hint">(optional, shown before starting)</span></span><div class="mq-text" data-intro></div></div>
      </div>
      <h4 class="mq-h">Questions <span class="muted small">${b.items.length}</span></h4>
      <div data-items></div>
      <details class="mq-pools"${b.pools.length && poolsOpen.size ? ' open' : ''}><summary><h4 class="mq-h">Question pools <span class="muted small">${b.pools.length}</span></h4><span class="small muted">Random questions are drawn from these, a different one for each attempt.</span></summary>
        <div data-pools></div>
        <button type="button" class="btn btn-quiet btn-small" data-newpool>+ Add pool</button>
      </details>`;
    minis.push(miniEditor(root.querySelector<HTMLElement>('[data-intro]')!, b.intro, (d) => ((b.intro = d), changed()), ctx.upload, 'What the student should know before starting…'));
    root.querySelectorAll<HTMLInputElement>('[data-s]').forEach((x) =>
      x.addEventListener('input', () => {
        const k = x.dataset.s as 'title' | 'attempts' | 'minutes' | 'pass';
        (b as any)[k] = k === 'title' ? x.value : Math.max(0, Number(x.value) || 0);
        changed();
      }),
    );
    root.querySelectorAll<HTMLInputElement>(`input[name="mode-${b.id}"]`).forEach((x) =>
      x.addEventListener('change', () => {
        b.mode = x.value as 'practice' | 'test';
        changed();
        draw();
      }),
    );
    root.querySelector<HTMLInputElement>('[data-shuffle]')!.addEventListener('change', (e) => ((b.shuffle = (e.target as HTMLInputElement).checked), changed()));
    questionList(root.querySelector<HTMLElement>('[data-items]')!, b.items, 'main', b.pools);
    const pbox = root.querySelector<HTMLElement>('[data-pools]')!;
    pbox.innerHTML = b.pools
      .map(
        (p, k) => `<div class="mq-pool" data-pk="${k}"><div class="mq-row"><input type="text" data-pname="${k}" value="${esc(p.name)}" placeholder="Pool name"><span class="small muted">${p.questions.length} question${p.questions.length === 1 ? '' : 's'}</span>
          <button type="button" class="linkish small" data-popen="${k}">${poolsOpen.has(p.id) ? 'Hide questions' : 'Show questions'}</button>
          <button type="button" class="mq-x" data-pdel="${k}" aria-label="Remove pool">${ICONS.trash(16)}</button></div>
          ${poolsOpen.has(p.id) ? '<div data-pq></div>' : ''}</div>`,
      )
      .join('');
    b.pools.forEach((p, k) => {
      const el = pbox.querySelector<HTMLElement>(`[data-pk="${k}"] [data-pq]`);
      if (el) questionList(el, p.questions, `pool-${p.id}`, null);
    });
    pbox.querySelectorAll<HTMLInputElement>('[data-pname]').forEach((x) => x.addEventListener('input', () => ((b.pools[Number(x.dataset.pname)].name = x.value), changed())));
    pbox.querySelectorAll<HTMLButtonElement>('[data-popen]').forEach((x) =>
      x.addEventListener('click', () => {
        const id = b.pools[Number(x.dataset.popen)].id;
        if (poolsOpen.has(id)) poolsOpen.delete(id);
        else poolsOpen.add(id);
        draw();
      }),
    );
    pbox.querySelectorAll<HTMLButtonElement>('[data-pdel]').forEach((x) =>
      x.addEventListener('click', () => {
        const p = b.pools[Number(x.dataset.pdel)];
        const used = b.items.filter((it) => it.t === 'draw' && it.pool === p.id).length;
        if (!confirm(`Remove the pool “${p.name}” and its ${p.questions.length} questions?${used ? ` ${used} random question${used === 1 ? '' : 's'} using it will be removed too.` : ''}`)) return;
        b.pools.splice(Number(x.dataset.pdel), 1);
        b.items = b.items.filter((it) => !(it.t === 'draw' && it.pool === p.id));
        changed();
        draw();
      }),
    );
    root.querySelector('[data-newpool]')!.addEventListener('click', () => {
      const p: Pool = { id: uid('p'), name: '', questions: [] };
      b.pools.push(p);
      poolsOpen.add(p.id);
      changed();
      draw();
    });
    root.querySelector<HTMLDetailsElement>('.mq-pools')!.addEventListener('toggle', (e) => {
      if ((e.target as HTMLDetailsElement).open && !poolsOpen.size) poolsOpen = new Set(['_']);
    });
  };
  draw();
  return kill;
}
