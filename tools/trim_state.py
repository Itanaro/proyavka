#!/usr/bin/env python3
"""Держит docs/STATE.md коротким: его читает целиком каждый новый чат.

    python3 tools/trim_state.py

В разделах «Последнее сделанное» и «Проверить вживую» остаются KEEP верхних (самых свежих) пунктов.
Остальные дословно переезжают: сделанное → docs/STATE-ARCHIVE.md, непроверенное → docs/CHECK.md (свежее сверху).
Ничего не удаляет. release.py запускает его сам.
"""
import os, re

KEEP = 10
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
MOVES = [
    ('## Последнее сделанное', 'docs/STATE-ARCHIVE.md',
     '# Сделанное раньше — архив из STATE.md\n\nЦеликом не читать, искать словом. Подробности по версиям — `docs/log/`.\n\n'),
    ('## Проверить вживую', 'docs/CHECK.md',
     '# Проверить вживую — старые пункты\n\nСвежие — в `docs/STATE.md`. Читать, когда спрашивают, что ещё не проверено,\n'
     'или когда правка задевает ту же функцию. Подтвердила — убрать строку.\n\n'),
]

def trim():
    sp = os.path.join(ROOT, 'docs/STATE.md')
    parts = re.split(r'(?m)^(?=## )', open(sp, encoding='utf-8').read())
    out = []
    for title, dest, head in MOVES:
        i = next((k for k, p in enumerate(parts) if p.startswith(title)), None)
        if i is None:
            out.append(f'нет раздела «{title}»'); continue
        items = re.split(r'(?m)^(?=- )', parts[i])
        old = items[1 + KEEP:]
        if not old:
            continue
        dp = os.path.join(ROOT, dest)
        body = open(dp, encoding='utf-8').read() if os.path.exists(dp) else head
        k = re.search(r'(?m)^- ', body)
        k = k.start() if k else len(body)
        # сначала записать архив, потом укоротить STATE — при обрыве пункт задвоится, а не пропадёт
        open(dp, 'w', encoding='utf-8').write(body[:k] + ''.join(old).rstrip('\n') + '\n' + body[k:])
        parts[i] = ''.join(items[:1 + KEEP]).rstrip('\n') + '\n\n'
        open(sp, 'w', encoding='utf-8').write(''.join(parts))
        out.append(f'{len(old)} → {dest}')
    return ', '.join(out) or 'переносить нечего'

if __name__ == '__main__':
    print('STATE.md:', trim())
