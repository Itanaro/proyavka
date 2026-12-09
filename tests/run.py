#!/usr/bin/env python3
"""Автотесты Проявки одной командой.

    python3 tests/run.py                 — все экраны (ПК 1920, ПК 1366, iPad альбом, iPad портрет)
    python3 tests/run.py pc1920 ipadL    — только эти экраны
    python3 tests/run.py --only смарт    — только шаги, в названии которых есть «смарт»
    python3 tests/run.py --out /путь     — куда класть отчёт и скриншоты
    python3 tests/run.py --alisa         — только «как у Алисы» (tests/alisa.js: сценарий + слияния, картинка та же)
    python3 tests/run.py --smoke         — только основной набор (tests/smoke.js)

Сам поднимает сайт (http://127.0.0.1:8766) и заглушку нейросетей (tests/stub.py, :8199),
гоняет tests/smoke.js, затем tests/alisa.js в Chromium и печатает итог. Код выхода 0 — всё зелёное.
Отчёт: <out>/report.json, скриншоты: <out>/*.png. По умолчанию out — временная папка
вне репозитория (в репозиторий ничего не пишется).
"""
import functools, http.server, os, subprocess, sys, tempfile, threading
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import stub

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SITE_PORT, STUB_PORT = 8766, 8199

class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a): pass
    def end_headers(self):
        self.send_header('Cache-Control', 'no-store'); super().end_headers()

def main():
    args = sys.argv[1:]
    out = os.environ.get('PROYAVKA_TEST_OUT') or os.path.join(tempfile.gettempdir(), 'proyavka-tests')
    if '--out' in args:
        i = args.index('--out'); out = args[i + 1]; del args[i:i + 2]
    suites = ['smoke.js', 'alisa.js']
    if '--alisa' in args: args.remove('--alisa'); suites = ['alisa.js']
    if '--smoke' in args: args.remove('--smoke'); suites = ['smoke.js']
    os.makedirs(out, exist_ok=True)
    site = http.server.ThreadingHTTPServer(('127.0.0.1', SITE_PORT), functools.partial(Quiet, directory=ROOT))
    threading.Thread(target=site.serve_forever, daemon=True).start()
    stub.serve(STUB_PORT)
    env = dict(os.environ, NODE_PATH=os.environ.get('NODE_PATH') or '/opt/node22/lib/node_modules', PROYAVKA_TEST_OUT=out,
               PROYAVKA_URL=f'http://127.0.0.1:{SITE_PORT}/', PROYAVKA_STUB=f'http://127.0.0.1:{STUB_PORT}')
    node = '/opt/node22/bin/node' if os.path.exists('/opt/node22/bin/node') else 'node'
    code = 0
    for suite in suites:
        if len(suites) > 1: print(f'\n════════ {suite} ════════')
        r = subprocess.run([node, os.path.join(ROOT, 'tests', suite), *args],
                           env=dict(env, PROYAVKA_TEST_OUT=os.path.join(out, suite[:-3]) if len(suites) > 1 else out))
        code = code or r.returncode
    site.shutdown()
    print(f'\nОтчёт и скриншоты: {out}')
    if len(suites) > 1: print('✓ Все наборы зелёные.' if code == 0 else '✗ Есть красные шаги — смотри выше.')
    sys.exit(code)

if __name__ == '__main__':
    main()
