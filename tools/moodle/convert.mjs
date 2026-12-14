/**
 * Step 2: turn moodle.json (from extract.py) into an Echo Sierra import file (.zip) that training
 * staff upload under Edit courses → Import courses.
 *
 *   node tools/moodle/convert.mjs moodle.json <unpacked-mbz-folder> out.zip [--training S1]
 *
 * Page HTML becomes the editor's rich text (same rules as typing it in), images are copied in,
 * links to files that aren't images are kept as plain text.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { zipSync, strToU8 } from 'fflate';
import { generateJSON } from '@tiptap/html/server';
import { extensions, cleanDoc } from '../../src/lib/richtext.ts';

const [, , inJson, mbz, outZip] = process.argv;
const training = process.argv.includes('--training') ? process.argv[process.argv.indexOf('--training') + 1] : 'S1';
const src = JSON.parse(readFileSync(inJson, 'utf8'));
const EXT = extensions();
const EXT_OF = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp' };
const MAX = 10 * 1024 * 1024;

const media = {}; // key -> file bytes
const report = { images: 0, droppedFiles: new Set(), bigImages: [] };

function prepare(html, files) {
  let h = html;
  // Images and file links
  h = h.replace(/@@PLUGINFILE@@\/([^"'?#\s>]+)/g, (m, name) => {
    const f = files[name];
    if (!f) return '#missing';
    const ext = EXT_OF[f.mime];
    if (!ext) {
      report.droppedFiles.add(decodeURIComponent(name));
      return '#file';
    }
    if (f.size > MAX) {
      report.bigImages.push(decodeURIComponent(name));
      return '#missing';
    }
    const key = `img/moodle/${f.hash.slice(0, 20)}.${ext}`;
    if (!media[key]) {
      media[key] = readFileSync(`${mbz}/files/${f.hash.slice(0, 2)}/${f.hash}`);
      report.images++;
    }
    return `/media/${key}`;
  });
  // Moodle uses h3–h6; the editor has three heading sizes.
  h = h
    .replace(/<(\/?)h[123](\s[^>]*)?>/gi, '<$1h2>')
    .replace(/<(\/?)h4(\s[^>]*)?>/gi, '<$1h3>')
    .replace(/<(\/?)h[56](\s[^>]*)?>/gi, '<$1h4>');
  return h;
}

/** Drop empty paragraphs at the start and end, and runs of them in between (Moodle leaves many). */
function tidy(doc) {
  const empty = (n) => n.type === 'paragraph' && !(n.content ?? []).length;
  let c = (doc?.content ?? []).filter((n, i, a) => !(empty(n) && i > 0 && empty(a[i - 1])));
  while (c.length && empty(c[0])) c.shift();
  while (c.length && empty(c[c.length - 1])) c.pop();
  return { ...doc, content: c.length ? c : [{ type: 'paragraph' }] };
}

const convert = (items) =>
  items.map((it) =>
    it.type === 'section'
      ? { type: 'section', title: it.title, items: convert(it.items) }
      : { type: 'lesson', title: it.title, blocks: [{ id: 'b1', type: 'text', md: '', doc: tidy(cleanDoc(generateJSON(prepare(it.html, it.files), EXT))) }] },
  );
const title = process.argv.includes('--title') ? process.argv[process.argv.indexOf('--title') + 1] : src.course.title;
const courses = [{ title, summary: '', training, position: 1, items: convert(src.course.items) }];
const countL = (items) => items.reduce((a, i) => a + (i.type === 'lesson' ? 1 : countL(i.items)), 0);

const bundle = { format: 'echo-sierra-courses', version: 2, source: 'Moodle backup', courses };
const zip = { 'courses.json': strToU8(JSON.stringify(bundle)) };
for (const [k, v] of Object.entries(media)) zip[k] = new Uint8Array(v);
writeFileSync(outZip, zipSync(zip, { level: 6 }));

const n = countL(courses[0].items);
console.log(`${courses.length} courses, ${n} lessons, ${report.images} images`);
if (report.droppedFiles.size) console.log('Non-image files left out (links kept as text):', [...report.droppedFiles].join(', '));
if (report.bigImages.length) console.log('Images over 10 MB left out:', report.bigImages.join(', '));
