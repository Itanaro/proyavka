#!/usr/bin/env python3
"""Метки файлов кода в index.html: js/*.js?v=… и css/*.css?v=… (8 знаков отпечатка содержимого).

    python3 tools/assets.py          — проставить метки (release.py делает это сам)
    python3 tools/assets.py --check  — только проверить: код 1, если метка не совпадает с файлом

Зачем: офлайн-кэш (sw.js) хранит каждый файл кода под его адресом с меткой. Поменялся файл —
поменялась метка — айпад и ПК берут новый файл, а не старый из кэша. Забытая метка = айпад
останется на старом файле, поэтому tools/check.py её сверяет.
"""
import hashlib, os, re, sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
REF = re.compile(r'((?:src|href)=")((?:js|css)/[\w.-]+\.(?:js|css))(?:\?v=([0-9a-z]+))?(")')  # 11.12: и без метки — новый файл тоже получает метку

def digest(path):
    return hashlib.sha1(open(os.path.join(ROOT, path), 'rb').read()).hexdigest()[:8]

def stale(html=None):
    html = html if html is not None else open(os.path.join(ROOT, 'index.html'), encoding='utf-8').read()
    out = []
    for m in REF.finditer(html):
        p = m.group(2)
        if not os.path.exists(os.path.join(ROOT, p)): out.append((p, 'нет файла'))
        elif digest(p) != m.group(3): out.append((p, 'метка устарела'))
    return out

def stamp():
    path = os.path.join(ROOT, 'index.html')
    html = open(path, encoding='utf-8').read()
    new = REF.sub(lambda m: m.group(1) + m.group(2) + '?v=' + digest(m.group(2)) + m.group(4), html)
    if new != html: open(path, 'w', encoding='utf-8').write(new)
    return len(REF.findall(new))

if __name__ == '__main__':
    if '--check' in sys.argv:
        bad = stale()
        for p, why in bad: print(f'{p}: {why}')
        sys.exit(1 if bad else 0)
    print('меток проставлено:', stamp())
