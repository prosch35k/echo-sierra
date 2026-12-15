/**
 * Quizzes and tests on the lesson page, in the browser: the start screen, answering every
 * question type (drag and drop works with a mouse, a finger or the keyboard), the timer,
 * autosave, handing in, and the results. The marking page uses the same question view.
 */
import Sortable from 'sortablejs';
import { ICONS } from './icons';
import { answered, shuffled, type Answer, type StudentQuestion } from './quiz';

const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
const MON = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
export const when = (t: number | null | undefined) => {
  if (!t) return '';
  const d = new Date(t * 1000);
  return `${String(d.getUTCDate()).padStart(2, '0')} ${MON[d.getUTCMonth()]} ${d.getUTCFullYear()} ${String(d.getUTCHours()).padStart(2, '0')}${String(d.getUTCMinutes()).padStart(2, '0')}Z`;
};
const pct = (s: number | null, t: number) => (s === null ? null : t ? Math.round((s / t) * 1000) / 10 : 100);
const fmtPts = (n: number) => (Math.round(n * 100) / 100).toString();

export interface AttemptView {
  id: number;
  status: 'open' | 'submitted' | 'marked';
  mode: 'practice' | 'test';
  seed: number;
  dueAt: number | null;
  startedAt: number;
  submittedAt: number | null;
  score: number | null;
  total: number;
  questions: StudentQuestion[];
  answers: Answer[];
  marks: (number | null)[];
  comments: string[];
  right: Answer[] | null;
  explain: string[] | null;
  graderInfo: string[] | null;
}

// ---------- One question ----------

interface QOpts {
  k: number;
  seed: number;
  readonly: boolean;
  right?: Answer | null;
  mark?: number | null;
  comment?: string;
  explain?: string;
  graderInfo?: string;
  marker?: boolean;
  showMark?: boolean;
}

/** Replace [[1]], [[2]]… in a question's HTML with something made by `make` (a dropdown, a box, a gap). */
function fillGaps(el: HTMLElement, make: (n: number) => HTMLElement) {
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  const nodes: Text[] = [];
  while (walker.nextNode()) if (/\[\[\d+\]\]/.test(walker.currentNode.nodeValue ?? '')) nodes.push(walker.currentNode as Text);
  for (const t of nodes) {
    const parts = (t.nodeValue ?? '').split(/(\[\[\d+\]\])/);
    const frag = document.createDocumentFragment();
    for (const p of parts) {
      const m = p.match(/^\[\[(\d+)\]\]$/);
      frag.append(m ? make(Number(m[1]) - 1) : document.createTextNode(p));
    }
    t.replaceWith(frag);
  }
}

const verdict = (mark: number | null | undefined, points: number) =>
  mark === null || mark === undefined
    ? `<span class="tq-v wait">Waiting for marking</span>`
    : mark >= points - 1e-9 && points > 0
      ? `<span class="tq-v ok">${ICONS.check(15)} ${fmtPts(mark)} of ${fmtPts(points)}</span>`
      : mark > 0
        ? `<span class="tq-v part">${fmtPts(mark)} of ${fmtPts(points)}</span>`
        : `<span class="tq-v no">${ICONS.close(14)} 0 of ${fmtPts(points)}</span>`;

/** One question as a card. `get`/`set` read and change the answer; `changed` is called after every change. */
export function questionCard(q: StudentQuestion, ans: Answer, o: QOpts, set: (a: Answer) => void): HTMLElement {
  const card = document.createElement('fieldset');
  card.className = `tq tq-${q.t}`;
  card.dataset.k = String(o.k);
  const ro = o.readonly;
  const head =
    q.t === 'info'
      ? ''
      : `<legend class="tq-h"><span>Question ${o.k + 1}</span><span class="tq-pts">${o.showMark ? verdict(o.mark, q.points) : `${fmtPts(q.points)} ${q.points === 1 ? 'point' : 'points'}`}</span></legend>`;
  card.innerHTML = `${head}<div class="tq-text prose">${q.html || ''}</div><div class="tq-a"></div>`;
  const box = card.querySelector<HTMLElement>('.tq-a')!;
  const text = card.querySelector<HTMLElement>('.tq-text')!;
  const right = o.right;
  const list = (Array.isArray(ans) ? [...ans] : []) as any[];
  const name = `q${o.seed}-${o.k}`;

  switch (q.t) {
    case 'choice': {
      const order = q.shuffle ? shuffled(q.options, o.seed * 31 + o.k) : q.options.map((_: string, i: number) => i);
      const picked = new Set(list as number[]);
      const good = new Set(Array.isArray(right) ? (right as number[]) : []);
      box.innerHTML =
        (q.multi && !ro ? '<p class="small muted">Select every answer that applies.</p>' : '') +
        order
          .map((i: number) => {
            const cls = right ? (good.has(i) ? ' right' : picked.has(i) ? ' wrong' : '') : '';
            return `<label class="quiz-opt${cls}"><input type="${q.multi ? 'checkbox' : 'radio'}" name="${name}" value="${i}"${picked.has(i) ? ' checked' : ''}${ro ? ' disabled' : ''}><span>${esc(q.options[i])}</span></label>`;
          })
          .join('');
      box.addEventListener('change', () => set([...box.querySelectorAll<HTMLInputElement>('input:checked')].map((x) => Number(x.value))));
      break;
    }
    case 'short':
    case 'numerical': {
      const v = typeof ans === 'string' ? ans : '';
      box.innerHTML = `<label class="tq-line"><span class="sr-only">Your answer</span><input type="text" ${q.t === 'numerical' ? 'inputmode="decimal"' : ''} value="${esc(v)}" ${ro ? 'disabled' : ''} placeholder="${ro ? '' : 'Your answer'}" autocomplete="off"></label>${
        right !== undefined && right !== null ? `<p class="tq-right">Right answer: <b>${esc(right)}</b></p>` : ''
      }`;
      box.querySelector('input')!.addEventListener('input', (e) => set((e.target as HTMLInputElement).value));
      break;
    }
    case 'match': {
      const goodList = Array.isArray(right) ? (right as (number | null)[]) : null;
      box.innerHTML = `<div class="tq-match">${q.prompts
        .map((p: string, i: number) => {
          if (!p.trim()) return '';
          const v = list[i];
          const cls = goodList ? (v === goodList[i] ? ' right' : ' wrong') : '';
          return `<div class="tq-mrow${cls}"><div class="tq-mp">${esc(p)}</div><select data-i="${i}" ${ro ? 'disabled' : ''} aria-label="Answer for: ${esc(p.slice(0, 80))}"><option value="">Choose…</option>${q.options
            .map((op: string, j: number) => `<option value="${j}"${v === j ? ' selected' : ''}>${esc(op)}</option>`)
            .join('')}</select>${goodList && v !== goodList[i] && goodList[i] !== null ? `<p class="tq-right">Right: <b>${esc(q.options[goodList[i]!])}</b></p>` : ''}</div>`;
        })
        .join('')}</div>`;
      box.addEventListener('change', () => {
        const out = q.prompts.map(() => null) as (number | null)[];
        box.querySelectorAll<HTMLSelectElement>('select').forEach((s) => (out[Number(s.dataset.i)] = s.value === '' ? null : Number(s.value)));
        set(out);
      });
      break;
    }
    case 'order': {
      let cur: number[] = Array.isArray(ans) && ans.length === q.items.length ? (ans as number[]) : (() => {
        const s = shuffled(q.items, o.seed * 17 + o.k);
        return s.every((v, i) => v === i) && s.length > 1 ? [...s.slice(1), s[0]] : s;
      })();
      if (!Array.isArray(ans) || ans.length !== q.items.length) setTimeout(() => !ro && set([...cur]));
      const draw = () => {
        box.innerHTML = `${ro ? '' : '<p class="small muted">Drag the items, or use the arrows, to put them in the right order.</p>'}<ol class="tq-order">${cur
          .map((i, pos) => {
            const cls = right ? (i === pos ? ' right' : ' wrong') : '';
            return `<li class="tq-oi${cls}" data-i="${i}">${ro ? '' : `<span class="tq-grip" aria-hidden="true">${ICONS.grip(16)}</span>`}<span class="tq-ot">${esc(q.items[i])}</span>${
              ro ? '' : `<span class="tq-ob"><button type="button" data-mv="-1" ${pos === 0 ? 'disabled' : ''} aria-label="Move up">${ICONS.up(14)}</button><button type="button" data-mv="1" ${pos === cur.length - 1 ? 'disabled' : ''} aria-label="Move down">${ICONS.down(14)}</button></span>`
            }</li>`;
          })
          .join('')}</ol>${right ? `<p class="tq-right">Right order: ${(right as number[]).map((i) => `<b>${esc(q.items[i])}</b>`).join(' → ')}</p>` : ''}`;
        if (ro) return;
        const ol = box.querySelector<HTMLOListElement>('.tq-order')!;
        ol.querySelectorAll<HTMLButtonElement>('[data-mv]').forEach((b) =>
          b.addEventListener('click', () => {
            const pos = [...ol.children].indexOf(b.closest('li')!);
            const to = pos + Number(b.dataset.mv);
            [cur[pos], cur[to]] = [cur[to], cur[pos]];
            set([...cur]);
            draw();
            (box.querySelectorAll('li')[to]?.querySelector(`[data-mv="${b.dataset.mv}"]`) as HTMLButtonElement | null)?.focus();
          }),
        );
        Sortable.create(ol, {
          handle: '.tq-grip, .tq-ot',
          forceFallback: true,
          fallbackTolerance: 3,
          animation: 150,
          onEnd: () => {
            cur = [...ol.children].map((li) => Number((li as HTMLElement).dataset.i));
            set([...cur]);
            draw();
          },
        });
      };
      draw();
      break;
    }
    case 'cloze': {
      const goodList = Array.isArray(right) ? right : null;
      fillGaps(text, (g) => {
        const gap = q.gaps[g];
        const span = document.createElement('span');
        span.className = 'tq-gap';
        if (!gap) return span;
        const v = list[g];
        if (goodList) {
          const ok = goodList[g] === v || (gap.kind !== 'choice' && String(v ?? '').trim().toLowerCase() === String(goodList[g] ?? '').trim().toLowerCase());
          span.classList.add(ok ? 'right' : 'wrong');
        }
        if (gap.kind === 'choice') {
          const sel = document.createElement('select');
          sel.disabled = ro;
          sel.setAttribute('aria-label', `Gap ${g + 1}`);
          sel.innerHTML = `<option value="">…</option>${gap.options.map((op: string, j: number) => `<option value="${j}"${v === j ? ' selected' : ''}>${esc(op)}</option>`).join('')}`;
          sel.addEventListener('change', () => {
            list[g] = sel.value === '' ? null : Number(sel.value);
            set([...list]);
          });
          span.append(sel);
          if (goodList && goodList[g] !== v) span.insertAdjacentHTML('beforeend', `<span class="tq-gr">${esc(gap.options[goodList[g] as number])}</span>`);
        } else {
          const inp = document.createElement('input');
          inp.type = 'text';
          inp.disabled = ro;
          inp.value = typeof v === 'string' ? v : '';
          inp.size = Math.max(6, Math.min(24, inp.value.length + 2));
          inp.setAttribute('aria-label', `Gap ${g + 1}`);
          if (gap.kind === 'numerical') inp.inputMode = 'decimal';
          inp.addEventListener('input', () => {
            list[g] = inp.value;
            inp.size = Math.max(6, Math.min(24, inp.value.length + 2));
            set([...list]);
          });
          span.append(inp);
          if (goodList && span.classList.contains('wrong')) span.insertAdjacentHTML('beforeend', `<span class="tq-gr">${esc(goodList[g])}</span>`);
        }
        return span;
      });
      break;
    }
    case 'gapwords':
    case 'dragimage': {
      const isImg = q.t === 'dragimage';
      const slots: (number | null)[] = (isImg ? q.drops : q.gapGroups).map((_: unknown, i: number) => (Number.isInteger(list[i]) ? list[i] : null));
      const items: { text: string; image?: string; group: number }[] = isImg ? q.items : q.choices;
      const groupOf = (i: number) => (isImg ? q.drops[i].group : q.gapGroups[i]);
      const goodList = Array.isArray(right) ? (right as number[]) : null;
      const label = (it: { text: string; image?: string } | undefined) =>
        !it ? '' : it.image ? `<img src="/media/${esc(it.image)}" alt="${esc(it.text || 'image')}">` : esc(it.text);
      let picked: number | null = null;
      const slotHtml = (i: number) => {
        const v = slots[i];
        const cls = goodList ? (v !== null && (v === goodList[i] || items[v]?.text === items[goodList[i]]?.text) ? ' right' : ' wrong') : '';
        const name = isImg ? q.drops[i].label || `Drop zone ${i + 1}` : `Gap ${i + 1}`;
        return `<button type="button" class="tq-slot g${groupOf(i)}${v !== null ? ' full' : ''}${cls}" data-slot="${i}" ${ro ? 'disabled' : ''} aria-label="${esc(name)}${v !== null ? `: ${esc(items[v]?.text ?? '')}` : ', empty'}" title="${esc(name)}">${v !== null ? label(items[v]) : '&nbsp;'}</button>${
          goodList && cls === ' wrong' ? `<span class="tq-gr">${label(items[goodList[i]])}</span>` : ''
        }`;
      };
      const bank = () =>
        ro
          ? ''
          : `<div class="tq-bank" role="group" aria-label="Words to place">${items
              .map((it, i) => (slots.includes(i) ? '' : `<button type="button" class="tq-chip g${it.group}${picked === i ? ' sel' : ''}" data-item="${i}" aria-pressed="${picked === i}">${label(it)}</button>`))
              .join('')}</div><p class="small muted tq-hint">Drag each ${isImg ? 'label onto the image' : 'word into a gap'}, or tap it and then tap where it goes. Tap a filled ${isImg ? 'box' : 'gap'} to empty it.</p>`;
      const draw = () => {
        if (isImg) {
          box.innerHTML = `<div class="tq-img"><img src="/media/${esc(q.bg)}" alt="" draggable="false"><div class="tq-zones"></div></div>${bank()}`;
          const img = box.querySelector<HTMLImageElement>('.tq-img img')!;
          const place = () => {
            const W = img.naturalWidth || 1;
            const H = img.naturalHeight || 1;
            box.querySelector<HTMLElement>('.tq-zones')!.innerHTML = q.drops
              .map((d: { x: number; y: number }, i: number) => `<span class="tq-zone" style="left:${(d.x / W) * 100}%;top:${(d.y / H) * 100}%">${slotHtml(i)}</span>`)
              .join('');
            wire();
          };
          if (img.complete && img.naturalWidth) place();
          else img.addEventListener('load', place, { once: true });
        } else {
          text.innerHTML = q.html || '';
          fillGaps(text, (g) => {
            const s = document.createElement('span');
            s.className = 'tq-gapw';
            s.innerHTML = slotHtml(g);
            return s;
          });
          box.innerHTML = bank();
          wire();
        }
      };
      const put = (item: number | null, slot: number | null) => {
        if (item !== null && slot !== null) {
          if (items[item].group !== groupOf(slot)) return;
          const prev = slots.indexOf(item);
          if (prev >= 0) slots[prev] = null;
          slots[slot] = item;
        } else if (slot !== null) slots[slot] = null;
        picked = null;
        set([...slots]);
        draw();
      };
      const wire = () => {
        if (ro) return;
        card.querySelectorAll<HTMLButtonElement>('[data-slot]').forEach((b) =>
          b.addEventListener('click', () => {
            const i = Number(b.dataset.slot);
            if (picked !== null) put(picked, i);
            else if (slots[i] !== null) put(null, i);
          }),
        );
        card.querySelectorAll<HTMLButtonElement>('[data-item]').forEach((b) => dragChip(b, Number(b.dataset.item)));
      };
      // Drag with mouse or finger; a short tap picks the word up instead.
      const dragChip = (b: HTMLButtonElement, item: number) => {
        b.addEventListener('pointerdown', (e) => {
          if (e.button !== 0) return;
          if (e.pointerType === 'mouse') e.preventDefault(); // no text selection while dragging
          b.focus({ preventScroll: true });
          const x0 = e.clientX;
          const y0 = e.clientY;
          let ghost: HTMLElement | null = null;
          // Near the top or bottom of the window, the page scrolls so every drop place can be reached.
          let lastY = y0;
          let lastX = x0;
          const scroller = window.setInterval(() => {
            if (!ghost) return;
            const edge = 70;
            const dy = lastY < edge ? -(edge - lastY) / 3 : lastY > innerHeight - edge ? (lastY - (innerHeight - edge)) / 3 : 0;
            if (dy) {
              scrollBy(0, dy);
              hover(lastX, lastY);
            }
          }, 16);
          const hover = (x: number, y: number) => {
            card.querySelectorAll('.tq-slot.over').forEach((s) => s.classList.remove('over'));
            if (!ghost) return;
            ghost.style.display = 'none';
            (document.elementFromPoint(x, y)?.closest('[data-slot]') as HTMLElement | null)?.classList.add('over');
            ghost.style.display = '';
          };
          const move = (m: PointerEvent) => {
            lastX = m.clientX;
            lastY = m.clientY;
            if (!ghost && Math.hypot(m.clientX - x0, m.clientY - y0) < 6) return;
            if (!ghost) {
              ghost = b.cloneNode(true) as HTMLElement;
              ghost.classList.add('tq-ghost');
              document.body.append(ghost);
              b.classList.add('lifted');
            }
            ghost.style.left = `${m.clientX}px`;
            ghost.style.top = `${m.clientY}px`;
            hover(m.clientX, m.clientY);
          };
          const up = (u: PointerEvent) => {
            clearInterval(scroller);
            removeEventListener('pointermove', move);
            removeEventListener('pointerup', up);
            removeEventListener('pointercancel', up);
            if (!ghost) {
              picked = picked === item ? null : item;
              draw();
              (card.querySelector(`[data-item="${item}"]`) as HTMLElement | null)?.focus();
              return;
            }
            ghost.style.display = 'none';
            const target = document.elementFromPoint(u.clientX, u.clientY)?.closest('[data-slot]') as HTMLElement | null;
            ghost.remove();
            b.classList.remove('lifted');
            if (target && card.contains(target)) put(item, Number(target.dataset.slot));
          };
          addEventListener('pointermove', move);
          addEventListener('pointerup', up);
          addEventListener('pointercancel', up);
        });
        b.addEventListener('keydown', (e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            picked = picked === item ? null : item;
            draw();
            (card.querySelector(picked === null ? `[data-item="${item}"]` : '[data-slot]') as HTMLElement | null)?.focus();
          }
        });
      };
      draw();
      break;
    }
    case 'essay': {
      const v = typeof ans === 'string' ? ans : '';
      const words = (t: string) => (t.trim() ? t.trim().split(/\s+/).length : 0);
      box.innerHTML = ro
        ? `<div class="tq-essay-ro">${v ? esc(v) : '<span class="muted">No answer.</span>'}</div>`
        : `<textarea rows="${q.lines}" aria-label="Your answer to question ${o.k + 1}">${esc(v)}</textarea><p class="small muted tq-wc"><span data-wc>${words(v)}</span> words${q.minWords ? ` · at least ${q.minWords}` : ''}</p>`;
      const ta = box.querySelector('textarea');
      ta?.addEventListener('input', () => {
        box.querySelector('[data-wc]')!.textContent = String(words(ta.value));
        set(ta.value);
      });
      break;
    }
  }
  if (o.graderInfo) card.insertAdjacentHTML('beforeend', `<div class="tq-note"><b>Notes for markers</b><div>${o.graderInfo}</div></div>`);
  if (o.explain) card.insertAdjacentHTML('beforeend', `<p class="quiz-explain">${esc(o.explain)}</p>`);
  if (o.comment && !o.marker) card.insertAdjacentHTML('beforeend', `<p class="tq-comment"><b>Comment from your marker:</b> ${esc(o.comment)}</p>`);
  return card;
}

// ---------- The quiz or test in a lesson ----------

interface State {
  mode: 'practice' | 'test';
  title: string;
  intro: string;
  count: number;
  minutes: number;
  pass: number;
  allowed: number;
  used: number;
  canStart: boolean;
  open: AttemptView | null;
  history: { id: number; status: string; score: number | null; total: number; submittedAt: number | null; passed: boolean }[];
  preview: boolean;
}

export function mountQuiz(root: HTMLElement, lesson: number, block: string, draft: boolean) {
  let st: State;
  let timer = 0;
  const api = async (method: 'GET' | 'POST', q: string, body?: unknown) => {
    const r = await fetch(`/api/learn/test${q}`, method === 'POST' ? { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), keepalive: true } : {});
    if (!r.ok) throw new Error((await r.text()) || 'Something went wrong');
    return r.json();
  };
  const post = (action: string, extra: object = {}) => api('POST', '', { action, lesson, block, draft, ...extra });
  const head = () => `<h3 class="b-h">${ICONS.quiz(22)}<span>${esc(st.title || (st.mode === 'test' ? 'Test' : 'Check your understanding'))}</span></h3>`;
  const fail = (e: unknown) => {
    root.querySelector('[data-msg]')?.replaceChildren(document.createTextNode((e as Error).message));
  };

  const load = async () => {
    try {
      st = await api('GET', `?lesson=${lesson}&block=${encodeURIComponent(block)}${draft ? '&draft' : ''}`);
      if (st.open) return take(st.open);
      if (st.mode === 'practice' && st.canStart) {
        st = await post('start');
        if (st.open) return take(st.open);
      }
      intro();
    } catch (e) {
      root.innerHTML = `<p class="small muted">${esc((e as Error).message)}</p>`;
    }
  };

  // Start screen of a test: what it is, the rules, earlier attempts.
  const intro = () => {
    clearInterval(timer);
    const facts = [
      `${st.count} question${st.count === 1 ? '' : 's'}`,
      st.minutes ? `Time limit: ${st.minutes >= 60 && st.minutes % 60 === 0 ? `${st.minutes / 60} hour${st.minutes === 60 ? '' : 's'}` : `${st.minutes} minutes`}` : 'No time limit',
      st.pass ? `Pass mark: ${st.pass}%` : '',
      st.allowed ? `Attempts: ${st.used} of ${st.allowed} used` : st.mode === 'test' ? 'Unlimited attempts' : '',
    ].filter(Boolean);
    const last = st.history[0];
    root.innerHTML = `${head()}
      ${st.preview ? '<p class="notice">Preview of the draft. Your attempts here are not shown to markers.</p>' : ''}
      ${st.intro ? `<div class="prose tq-intro">${st.intro}</div>` : ''}
      <ul class="tq-facts">${facts.map((f) => `<li>${esc(f)}</li>`).join('')}</ul>
      ${
        st.history.length
          ? `<table class="tq-hist"><thead><tr><th>Attempt</th><th>Handed in</th><th>Result</th><th></th></tr></thead><tbody>${st.history
              .map((h, i) => {
                const p = pct(h.score, h.total);
                const res = h.status === 'submitted' ? '<span class="tq-v wait">Waiting for marking</span>' : `${p}%${st.pass ? (h.passed ? ' <span class="tq-v ok">Passed</span>' : ' <span class="tq-v no">Not passed</span>') : ''}`;
                return `<tr><td>${st.history.length - i}</td><td class="data">${when(h.submittedAt)}</td><td>${res}</td><td><button type="button" class="linkish small" data-review="${h.id}">Review</button></td></tr>`;
              })
              .join('')}</tbody></table>`
          : ''
      }
      <div class="quiz-foot">${
        st.canStart
          ? `<button type="button" class="btn btn-primary btn-small" data-start>${st.history.length ? 'Start a new attempt' : 'Start the test'}</button>`
          : st.allowed && st.used >= st.allowed
            ? `<span class="small muted">${last && last.passed ? 'You have passed this test.' : 'You have used all your attempts. Contact training staff if you need another.'}</span>`
            : ''
      }<span class="small muted" data-msg></span></div>`;
    root.querySelector('[data-start]')?.addEventListener('click', async () => {
      if (st.minutes && !confirm(`The timer starts now: you have ${st.minutes} minutes. Your answers are saved as you go. Start?`)) return;
      try {
        st = await post('start');
        if (st.open) take(st.open);
      } catch (e) {
        fail(e);
      }
    });
    root.querySelectorAll<HTMLButtonElement>('[data-review]').forEach((b) => b.addEventListener('click', () => review(Number(b.dataset.review))));
  };

  // Answering.
  const take = (a: AttemptView) => {
    const answers: Answer[] = a.questions.map((_, k) => a.answers[k] ?? null);
    let saveT = 0;
    let saving: Promise<void> | null = null;
    let pending = false;
    root.innerHTML = `${head()}
      <div class="tq-bar" role="status"><span data-progress></span>${a.dueAt ? '<span class="tq-timer" data-timer></span>' : ''}<span class="small muted" data-saved></span></div>
      <div class="tq-list"></div>
      <div class="quiz-foot"><button type="button" class="btn btn-primary btn-small" data-submit>${a.mode === 'test' ? 'Hand in' : 'Check answers'}</button><span class="small muted" data-msg></span></div>`;
    const listEl = root.querySelector<HTMLElement>('.tq-list')!;
    const progress = () => {
      const n = a.questions.filter((q) => q.t !== 'info').length;
      const done = a.questions.filter((q, k) => q.t !== 'info' && answered(q, answers[k])).length;
      root.querySelector('[data-progress]')!.textContent = `${done} of ${n} answered`;
    };
    const saved = (t: string) => (root.querySelector('[data-saved]')!.textContent = t);
    const save = async () => {
      clearTimeout(saveT);
      if (saving) {
        pending = true;
        return saving;
      }
      saving = (async () => {
        try {
          saved('Saving…');
          await post('save', { attempt: a.id, answers });
          saved('Saved');
        } catch (e) {
          saved((e as Error).message);
          if (/time is up/i.test((e as Error).message)) setTimeout(load, 1500);
        } finally {
          saving = null;
          if (pending) {
            pending = false;
            save();
          }
        }
      })();
      return saving;
    };
    a.questions.forEach((q, k) =>
      listEl.append(
        questionCard(q, answers[k], { k, seed: a.seed, readonly: false }, (v) => {
          answers[k] = v;
          progress();
          saved('');
          clearTimeout(saveT);
          saveT = window.setTimeout(save, 1200);
        }),
      ),
    );
    progress();
    // Save when leaving the page.
    const leave = () => {
      if (saveT) {
        clearTimeout(saveT);
        save();
      }
    };
    addEventListener('pagehide', leave);
    document.addEventListener('visibilitychange', () => document.visibilityState === 'hidden' && leave());
    // The clock.
    clearInterval(timer);
    if (a.dueAt) {
      const tick = () => {
        const left = a.dueAt! - Math.floor(Date.now() / 1000);
        const el = root.querySelector<HTMLElement>('[data-timer]');
        if (!el) return clearInterval(timer);
        const v = Math.max(0, left);
        const h = Math.floor(v / 3600);
        const m = Math.floor((v % 3600) / 60);
        const s = v % 60;
        el.textContent = `${h ? `${h}:` : ''}${String(m).padStart(h ? 2 : 1, '0')}:${String(s).padStart(2, '0')} left`;
        el.classList.toggle('low', v < 300);
        if (left <= 0) {
          clearInterval(timer);
          submit(true);
        }
      };
      tick();
      timer = window.setInterval(tick, 1000);
    }
    const submit = async (auto = false) => {
      const missing = a.questions.filter((q, k) => q.t !== 'info' && !answered(q, answers[k])).length;
      if (!auto && a.mode === 'test' && !confirm(`${missing ? `${missing} question${missing === 1 ? ' is' : 's are'} not answered. ` : ''}Hand in now? You can't change your answers afterwards.`)) return;
      clearTimeout(saveT);
      try {
        if (saving) await saving;
        const r = await post('submit', { attempt: a.id, answers });
        clearInterval(timer);
        st = r.state;
        results(r.attempt, r.passed);
        root.scrollIntoView({ behavior: 'smooth', block: 'start' });
      } catch (e) {
        fail(e);
        if (/time is up/i.test((e as Error).message)) setTimeout(load, 1500);
      }
    };
    root.querySelector('[data-submit]')!.addEventListener('click', () => submit());
  };

  const review = async (id: number) => {
    try {
      const r = await api('GET', `?attempt=${id}`);
      results(r.attempt, r.passed);
      root.scrollIntoView({ behavior: 'smooth', block: 'start' });
    } catch (e) {
      fail(e);
    }
  };

  // After handing in.
  const results = (a: AttemptView, passed: boolean) => {
    clearInterval(timer);
    const p = pct(a.score, a.total);
    const summary =
      a.status === 'submitted'
        ? `<div class="tq-result wait"><b>Handed in.</b> Training staff will mark the written answers. You'll get a notification when your result is ready.</div>`
        : `<div class="tq-result ${a.mode === 'practice' ? '' : passed ? 'ok' : 'no'}"><span class="tq-big">${p}%</span><span>${fmtPts(a.score ?? 0)} of ${fmtPts(a.total)} points${
            a.mode === 'test' && st.pass ? ` · ${passed ? 'Passed' : `Not passed (pass mark ${st.pass}%)`}` : ''
          }</span></div>`;
    root.innerHTML = `${head()}${summary}<div class="tq-list"></div><div class="quiz-foot">${
      a.mode === 'practice'
        ? '<button type="button" class="btn btn-quiet btn-small" data-again>Try again</button>'
        : '<button type="button" class="btn btn-quiet btn-small" data-back>Back to the test</button>'
    }<span class="small muted" data-msg></span></div>`;
    const listEl = root.querySelector<HTMLElement>('.tq-list')!;
    const marked = a.status === 'marked' || a.marks.length > 0;
    a.questions.forEach((q, k) =>
      listEl.append(
        questionCard(q, a.answers[k] ?? null, {
          k,
          seed: a.seed,
          readonly: true,
          right: a.right?.[k] ?? null,
          explain: a.explain?.[k] || '',
          mark: a.marks[k] ?? null,
          comment: a.comments[k] || '',
          showMark: marked && !(a.mode === 'practice' && q.t === 'essay'),
        }, () => {}),
      ),
    );
    root.querySelector('[data-again]')?.addEventListener('click', async () => {
      try {
        st = await post('start');
        if (st.open) take(st.open);
      } catch (e) {
        fail(e);
      }
    });
    root.querySelector('[data-back]')?.addEventListener('click', () => load());
  };

  load();
}
