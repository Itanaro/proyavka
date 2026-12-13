# -*- coding: utf-8 -*-
"""Журнал гензаливки Проявки (№236): сводка и обзор по папке genlog моста.

    python genlog_report.py            # всё, что есть
    python genlog_report.py 2026-12    # только этот месяц
    python genlog_report.py --days 7   # последние 7 дней
    python genlog_report.py --open     # и открыть обзор в браузере («Журнал гензаливки.bat»)

Пишет рядом с журналом:
  СВОДКА.md   — цифры и выводы (для Claude и для неё)
  обзор.html  — каждая заливка карточкой: кадр, кусок, выделение, варианты (оставленный обведён), итог
Только стандартная библиотека Python. Ничего никуда не отправляет.
"""
import os, sys, json, html, time, collections, statistics as st

HERE = os.path.dirname(os.path.abspath(__file__))
G = os.path.join(HERE, 'genlog')


def load(month=None, days=None):
    f = os.path.join(G, 'журнал.jsonl'); S = collections.OrderedDict()
    if not os.path.exists(f): return S
    since = time.strftime('%Y%m%d', time.localtime(time.time() - days * 86400)) if days else None
    for line in open(f, encoding='utf-8'):
        try: r = json.loads(line)
        except Exception: continue
        sid = r.get('id') or ''
        if month and not sid.startswith(month.replace('-', '')): continue
        if since and sid[:8] < since: continue
        s = S.setdefault(sid, {'id': sid, 'start': {}, 'runs': [], 'end': None, 'checks': []})
        k = r.get('kind')
        if k == 'start': s['start'] = r
        elif k == 'run': s['runs'].append(r)
        elif k == 'end': s['end'] = r
        elif k == 'check': s['checks'].append(r)
    return S


def outcome(s):
    """Что в итоге стало с заливкой — одной фразой."""
    e = s['end']
    if not e: return 'не закончена'
    if e.get('how') != 'keep': return 'отменила'
    ch = [c for c in s['checks'] if c.get('when') != 'сдан'] or s['checks']
    if not ch: return 'оставила (дальше не проверено)'
    c = ch[-1]; m = c.get('match')
    if not c.get('layer'):
        if m is not None and m >= 0.93: return 'оставила, слой слит/впечён'
        return 'потом удалила или отменила (Ctrl+Z)' if m is not None else 'слой пропал (другой документ)'
    if c.get('visible') is False: return 'оставила, но скрыла'
    if c.get('maskEdit') == 'маску удалила': return 'оставила, маску удалила'
    bits = []
    if (c.get('maskEdit') or 0) >= 0.02: bits.append('подправила маску')
    if (c.get('pixEdit') or 0) >= 0.02: bits.append('дорисовала по слою')
    if m is not None and m < 0.9 and not bits: bits.append('перекрыла сверху другим')
    if (c.get('opacity') or 1) < 0.98: bits.append('убавила непрозрачность до %d%%' % round(c['opacity'] * 100))
    return 'оставила, ' + ', '.join(bits) if bits else 'оставила как есть'


def words(s):
    w = [str(r.get('prompt') or '').strip() for r in s['runs']]
    return [x for i, x in enumerate(w) if x not in w[:i]]


def report(S, title):
    L = [f'# Журнал гензаливки — {title}', '', f'Собрано: {time.strftime("%d.%m.%Y %H:%M")}. Заливок (выделений): **{len(S)}**, прогонов: **{sum(len(s["runs"]) for s in S.values())}**.', '']
    if not S: return '\n'.join(L + ['Пока пусто.'])
    oc = collections.Counter(outcome(s) for s in S.values())
    L += ['## Чем закончилось', ''] + [f'- {k}: {v} ({v * 100 // len(S)} %)' for k, v in oc.most_common()] + ['']
    eng = collections.Counter(); secs = collections.defaultdict(list); errs = collections.Counter()
    for s in S.values():
        for r in s['runs']:
            eng[r.get('engine')] += 1
            if r.get('count'): secs[r.get('engine')].append(r.get('sec') or 0)
            if r.get('error'): errs[r['error']] += 1
    L += ['## Движок и время', ''] + [f'- {k}: {v} прогонов, в среднем {st.mean(secs[k]):.0f} с' if secs[k] else f'- {k}: {v} прогонов' for k, v in eng.most_common()]
    if errs: L += ['', 'Ошибки и остановки:'] + [f'- {k} — {v}' for k, v in errs.most_common(10)]
    kept = [s for s in S.values() if s['end'] and s['end'].get('how') == 'keep']
    if kept:
        runs = [s['end'].get('runs') or len(s['runs']) for s in kept]; of = [s['end'].get('of') or 0 for s in kept]
        pk = collections.Counter(s['end'].get('pick') for s in kept)
        L += ['', '## Перед тем как оставить', '',
              f'- прогонов на одну оставленную заливку: в среднем {st.mean(runs):.1f} (медиана {st.median(runs):g}, максимум {max(runs)})',
              f'- вариантов перед глазами: в среднем {st.mean(of):.1f}',
              '- какой по счёту вариант оставляет: ' + ', '.join(f'№{k} — {v}' for k, v in sorted(pk.items(), key=lambda x: (x[0] is None, x[0] or 0))),
              f'- от выделения до «оставить»: медиана {st.median([s["end"].get("sec") or 0 for s in kept]):.0f} с']
    empty = sum(1 for s in S.values() for r in s['runs'] if not (r.get('words') or '').strip())
    allr = sum(len(s['runs']) for s in S.values()) or 1
    L += ['', '## Что просит', '', f'- пустой промпт (убрать / дорисовать фон): {empty} из {allr} прогонов ({empty * 100 // allr} %)']
    pc = collections.Counter(); pkeep = collections.Counter()
    for s in S.values():
        for w in words(s):
            k = w.lower() or '(пусто)'; pc[k] += 1
            if outcome(s).startswith('оставила'): pkeep[k] += 1
    L += ['', '| промпт | раз | оставила |', '|---|---|---|'] + [f'| {k[:80].replace("|", "/")} | {v} | {pkeep[k]} |' for k, v in pc.most_common(40)]
    ar = []
    for s in S.values():
        a = s['start']
        if a.get('sel') and a.get('docW'): ar.append(a['sel'][2] * a['sel'][3] / (a['docW'] * a['docH']))
    if ar:
        ar.sort(); q = lambda p: ar[min(len(ar) - 1, int(p * len(ar)))] * 100
        L += ['', '## Размер выделения (доля кадра по рамке)', '', f'- медиана {q(.5):.1f} %, четверть меньше {q(.25):.1f} %, четверть больше {q(.75):.1f} %']
    who = collections.Counter(s['start'].get('who') for s in S.values() if s['start'])
    if who: L += ['', 'Откуда: ' + ', '.join(f'{k} — {v}' for k, v in who.items())]
    L += ['', '## По заливкам (новые сверху)', '']
    for s in reversed(list(S.values())):
        a = s['start']; w = ' → '.join(f'«{x}»' if x else '«пусто»' for x in words(s)) or '—'
        L.append(f'- `{s["id"]}` {a.get("doc", "")[:40]} · {w} · прогонов {len(s["runs"])} · {outcome(s)}')
    return '\n'.join(L) + '\n'


def page(S, title):
    e = html.escape; out = [f'<!doctype html><meta charset="utf-8"><title>Журнал гензаливки — {e(title)}</title>',
        '<style>body{font:14px system-ui;background:#1d1e22;color:#ddd;margin:20px}h1{font-weight:500}.s{background:#26282e;border-radius:10px;padding:12px;margin:0 0 16px}'
        '.h{color:#aaa;margin-bottom:8px}.h b{color:#fff}.row{display:flex;gap:8px;flex-wrap:wrap;align-items:flex-start}.c{text-align:center;font-size:12px;color:#999}'
        '.c img{display:block;max-height:220px;max-width:300px;border-radius:6px;border:3px solid transparent;background:#111}.c.on img{border-color:#5fd07a}.c.fin img{border-color:#7aa7ff}'
        '.m img{background:#000}</style>', f'<h1>Журнал гензаливки — {e(title)}</h1>']
    for s in reversed(list(S.values())):
        a = s['start']; d = os.path.join(s['id'][:4] + '-' + s['id'][4:6], s['id']); pick = (s['end'] or {}).get('pick')
        im = lambda f, cap, cls='': f'<div class="c {cls}"><img loading="lazy" src="{e(d + "/" + f)}">{e(cap)}</div>' if os.path.exists(os.path.join(G, d, f)) else ''
        out.append(f'<div class="s"><div class="h"><b>{e(s["id"])}</b> · {e(a.get("doc", ""))} · {e(a.get("who", ""))} · <b>{e(outcome(s))}</b></div><div class="row">')
        out += [im('frame.jpg', 'кадр'), im('src.jpg', 'кусок'), '<span class="m">' + im('mask.png', 'выделение') + '</span>']
        for r in s['runs']:
            for i in range(r.get('count') or 0):
                v = (r.get('first') or 1) + i; mdl = (r.get('models') or [None] * 99)[i] if i < len(r.get('models') or []) else None
                out.append(im(f'r{r["run"]}-v{v}.jpg', f'{v} · «{(r.get("prompt") or "пусто")[:30]}»' + (f' · {mdl}' if mdl and mdl != 'Фотошоп' else ''), 'on' if v == pick else ''))
        out.append(im('final.jpg', 'итог в кадре', 'fin') + '</div></div>')
    return '\n'.join(out)


if __name__ == '__main__':
    a = sys.argv[1:]; month = next((x for x in a if len(x) == 7 and x[4] == '-'), None)
    days = int(a[a.index('--days') + 1]) if '--days' in a else None
    S = load(month, days); title = month or (f'последние {days} дн.' if days else 'всё время')
    os.makedirs(G, exist_ok=True)
    open(os.path.join(G, 'СВОДКА.md'), 'w', encoding='utf-8').write(report(S, title))
    open(os.path.join(G, 'обзор.html'), 'w', encoding='utf-8').write(page(S, title))
    size = sum(os.path.getsize(os.path.join(r, f)) for r, _, fs in os.walk(G) for f in fs)
    if '--open' in a and hasattr(os, 'startfile'): os.startfile(os.path.join(G, 'обзор.html'))
    print(f'Заливок: {len(S)} · папка журнала: {size / 1e6:.1f} МБ · {os.path.join(G, "СВОДКА.md")}')
