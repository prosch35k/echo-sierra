"""
Step 1 of turning a Moodle course backup (.mbz) into Echo Sierra courses.

Reads an unpacked .mbz folder and writes moodle.json: one entry per top-level Moodle section
(becomes one Echo Sierra course), each with its pages in order (subsections flattened, titles
kept with their numbers), the page HTML, and the image files it uses.

  python3 tools/moodle/extract.py <unpacked-mbz-folder> <out.json> [--skip "Archive,WIP,5. Theory Tests"]

Quizzes, books and the Archive/WIP sections are left out (see the README).
"""
import json, re, sys, html
from urllib.parse import unquote
import xml.etree.ElementTree as ET
from pathlib import Path

root = Path(sys.argv[1])
out = Path(sys.argv[2])
skip = {'Archive', 'WIP', '5. Theory Tests'}
if '--skip' in sys.argv:
    skip = {s.strip() for s in sys.argv[sys.argv.index('--skip') + 1].split(',')}

mb = ET.parse(root / 'moodle_backup.xml').getroot().find('.//contents')
sec_title = {s.findtext('sectionid'): s.findtext('title') for s in mb.find('sections')}
acts = [
    {k: a.findtext(k) for k in ('moduleid', 'sectionid', 'modulename', 'title', 'directory')}
    for a in mb.find('activities')
]

# Files: (contextid, component, filearea, filename) -> file
files = {}
files_by_item = {}  # (contextid, component, filearea, itemid, filename) -> file
for f in ET.parse(root / 'files.xml').getroot():
    key = (f.findtext('contextid'), f.findtext('component'), f.findtext('filearea'), f.findtext('filename'))
    rec = {'hash': f.findtext('contenthash'), 'mime': f.findtext('mimetype') or '', 'size': int(f.findtext('filesize') or 0)}
    files[key] = rec
    files_by_item[key[:3] + (f.findtext('itemid'), key[3])] = rec

def section_summary(sid):
    p = root / 'sections' / f'section_{sid}' / 'section.xml'
    if not p.exists():
        return ''
    s = ET.parse(p).getroot().findtext('summary') or ''
    return html.unescape(re.sub(r'\s+', ' ', re.sub(r'<[^>]+>', ' ', s))).strip()

def page_of(a):
    d = root / a['directory']
    kind = a['modulename']
    r = ET.parse(d / f'{kind}.xml').getroot()
    ctx = r.get('contextid')
    if kind == 'page':
        body = r.find('page').findtext('content') or ''
        comp, area = 'mod_page', 'content'
    else:  # Moodle "lesson": join the text of its pages
        L = r.find('lesson')
        body = '\n'.join(p.findtext('contents') or '' for p in L.iter('page'))
        comp, area = 'mod_lesson', 'page_contents'
    used = {}
    # Files borrowed from another activity (often an old book): $@PLUGINFILEBYCONTEXT*<ctx>@$/<component>/<area>/<item>/<name>
    def borrowed(m):
        ctx2, comp2, area2, item2, name2 = m.group(1), m.group(2), m.group(3), m.group(4), m.group(5)
        hit = files_by_item.get((ctx2, comp2, area2, item2, unquote(name2)))
        if not hit:
            return m.group(0)
        alias = f'ctx{ctx2}-{item2}-{name2}'
        used[alias] = hit
        return f'@@PLUGINFILE@@/{alias}'
    body = re.sub(r'\$@PLUGINFILEBYCONTEXT\*(\d+)@\$/(\w+)/(\w+)/(\d+)/([^"\'?#\s>]+)', borrowed, body)
    # Images on other websites can't be copied here: turn them into links so staff can re-upload them.
    def external(m):
        src = re.search(r'src="([^"]+)"', m.group(0)).group(1)
        alt = (re.search(r'alt="([^"]*)"', m.group(0)) or [None, ''])[1] or 'image'
        return f'<a href="{src}">[Image: {alt}]</a>'
    body = re.sub(r'<img[^>]*src="https?://[^"]+"[^>]*>', external, body)
    for m in re.finditer(r'@@PLUGINFILE@@/([^"\'?#\s>]+)', body):
        if m.group(1) in used:
            continue
        name = unquote(m.group(1)).split('/')[-1]
        hit = files.get((ctx, comp, area, name))
        if not hit and kind == 'lesson':
            hit = next((v for k, v in files.items() if k[0] == ctx and k[3] == name), None)
        if hit:
            used[m.group(1)] = hit
    return {'title': a['title'], 'kind': kind, 'html': body, 'files': used}

children = {}  # subsection title -> its section id
for sid, t in sec_title.items():
    children.setdefault(t, []).append(sid)

def walk(sid, seen):
    for a in acts:
        if a['sectionid'] != sid:
            continue
        if a['modulename'] == 'subsection':
            for csid in children.get(a['title'], []):
                if csid != sid and csid not in seen:
                    seen.add(csid)
                    yield from walk(csid, seen)
        elif a['modulename'] in ('page', 'lesson'):
            yield page_of(a)

sub_ids = {csid for a in acts if a['modulename'] == 'subsection' for csid in children.get(a['title'], [])}
courses = []
order = []
for a in acts:
    if a['sectionid'] not in order:
        order.append(a['sectionid'])
for sid in order:
    if sid in sub_ids or sec_title.get(sid) in skip:
        continue
    lessons = list(walk(sid, {sid}))
    if not lessons:
        continue
    courses.append({'title': sec_title[sid], 'summary': section_summary(sid)[:300], 'lessons': lessons})

out.write_text(json.dumps({'courses': courses}, ensure_ascii=False, indent=1))
for c in courses:
    print(f"{c['title']}: {len(c['lessons'])} lessons, {sum(len(l['files']) for l in c['lessons'])} files")
