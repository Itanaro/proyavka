#!/usr/bin/env python3
"""Заглушка облачных нейросетей для автотестов — отвечает как OpenRouter, денег не тратит.

    python3 tests/stub.py [порт]        (по умолчанию 8199; tests/run.py запускает её сам)

Что умеет:
  POST /api/v1/images            — картинка: первая присланная (input_references[0]), слегка подкрашенная,
                                   в пропорции aspect_ratio; в подсказке «REFCOPY» — отдаёт второй реф
                                   (так тест изображает модель, которая вернула кадр рефа)
  POST /api/v1/chat/completions  — арт-директор: JSON с двумя замечаниями; «Правка словами» — рецепт слоёв
  GET  /api/v1/models            — пара моделей с картинками на выходе
  GET  /api/v1/key               — ключ «or-good» годится, остальные — 401
  /k/test/…                      — мост ПК: ping, промпт плагина SD (/proyavka/sdpreset), Automatic1111 img2img и progress (№112)
  /k/test/files/…                — «Каты на ПК» (№132): настоящий код моста над временной папкой; POST /_catsedit — «правка в Фотошопе»
  GET  /_log                     — что приходило (модель, пропорция, число картинок) — для проверок в тестах
  POST /_reset                   — очистить журнал
  POST /_noprompt {on}           — плагин SD Inpaint отдаёт пустой промпт (№182)
  /k/test/ideo/…                 — Ideogram на ПК (№223): код заданий моста, «сервер Ideogram» отдаёт кадр с красной полосой сверху; POST /_ideo0 — выключен
  /k/test/pult/…, /k/test/presence — пульт Стейбла (лампочки, тумблеры) и «айпад ↔ ПК вживую» (11.12): код моста; POST /_pult0 — пульт закрыт
  /k/test/psfill/…               — гензаливка Фотошопа (№187): код заданий моста + «плагин» закрашивает выделение синим; POST /_psfill0 — Фотошоп закрыт
"""
import base64, io, json, sys, threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from PIL import Image

LOG, LOCK = [], threading.Lock()
import importlib.util, os, tempfile, urllib.parse
_spec = importlib.util.spec_from_file_location('bridge', os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'pc-bridge', 'bridge.py'))
BRIDGE = importlib.util.module_from_spec(_spec); _spec.loader.exec_module(BRIDGE)
BRIDGE.HERE = tempfile.mkdtemp(prefix='pv-cats-'); open(os.path.join(BRIDGE.HERE, 'cats-folder.txt'), 'w').write(os.path.join(BRIDGE.HERE, 'Каты'))
BRIDGE.PREFS_DIR = os.path.join(BRIDGE.HERE, 'prefs')   # №230
BRIDGE.GENLOG_DIR = os.path.join(BRIDGE.HERE, 'genlog')   # №236
CATS = {'down': False}
VRAM = {'used': 8000}   # №250: POST /_vram?used=N — how full the video card looks to the pult
PULT = {'open': True, 'sd': 'on', 'ps': 'off', 'ideo': 'off', 'krea': 'off'}   # 11.12: the Stable remote on the PC (sdpult) — the bridge's own pult code talks to this
def _fake_pult(path, post=False, timeout=4):
    if not PULT['open']: return None
    m = {'/api/on': ('sd', 'on'), '/api/off': ('sd', 'off'), '/api/ps/on': ('ps', 'on'), '/api/ps/off': ('ps', 'off'), '/api/ideo/on': ('ideo', 'on'), '/api/ideo/off': ('ideo', 'off'), '/api/krea/on': ('krea', 'on'), '/api/krea/off': ('krea', 'off'), '/api/krea/studio': ('krea', 'on')}
    if post and path in m: k, v = m[path]; PULT[k] = v
    return {'state': PULT['sd'], 'model': 'stub.safetensors', 'vram_used': VRAM['used'], 'vram_total': 24564, 'ps': {'state': PULT['ps']}, 'ideo': {'state': PULT['ideo']}, 'krea': {'state': PULT['krea']}}
BRIDGE.pult_call = _fake_pult
IDEO = {'on': True}
def _fake_ideo(method, path, body=None, timeout=10):   # №223: the Ideogram server on the PC — the bridge's own job code talks to this
    if not IDEO['on']: raise ConnectionRefusedError('off')
    if path == '/alive': return 200, {'state': 'ready'}
    if path == '/edit':
        j = json.loads(body); im = Image.open(io.BytesIO(base64.b64decode(j['image'].split(',', 1)[-1]))).convert('RGB')
        w, h = im.size; im.paste((255, 0, 0), (0, 0, w, max(1, h // 10)))
        with LOCK: LOG.append({'kind': 'ideo', 'prompt': j['prompt'], 'snapback': j['snapback'], 'w': w, 'h': h})
        o = io.BytesIO(); im.save(o, 'PNG'); return 200, {'image': base64.b64encode(o.getvalue()).decode(), 'width': w, 'height': h, 'seconds': 1.0, 'seed': j.get('seed')}
    return 404, {'error': 'нет такого'}
BRIDGE._ideo_call = _fake_ideo
SD = {'down': False, 'noprompt': False}
PS = {'on': True}   # №187: «Photoshop with the fill plugin is open»

def fake_ps(jid):   # the plugin: takes the job, «fills» the selection with blue, returns the piece
    import time as _t
    with BRIDGE.PSF['cv']:
        if jid in BRIDGE.PSF['queue']: BRIDGE.PSF['queue'].remove(jid)
    j = BRIDGE.PSF['jobs'][jid]; j['state'] = 'work'; j['msg'] = 'Фотошоп: генеративная заливка…'; _t.sleep(0.6)
    m = Image.frombytes('L', (j['w'], j['h']), j['mask']); x0, y0, x1, y1 = m.getbbox() or (0, 0, 8, 8)
    for i, col in enumerate([(30, 60, 220, 255), (30, 200, 60, 255)]):   # two variants, each only over the selection box, like layers inside the generative layer
        v = Image.new('RGBA', (x1 - x0, y1 - y0), col)
        if j['state'] == 'work': BRIDGE._psf_add(j, v.tobytes(), x0, y0, v.width, v.height, 4)
    if j['state'] == 'work': j['state'] = 'done'; j['msg'] = 'готово'
   # №115: «Automatic1111 не запущен», пока тест не попросит запуск

def png_b64(img):
    b = io.BytesIO(); img.save(b, 'PNG'); return base64.b64encode(b.getvalue()).decode()

def decode(url):
    raw = base64.b64decode(url.split(',', 1)[1])
    return Image.open(io.BytesIO(raw)).convert('RGBA')

def answer_image(body):
    refs = [r.get('image_url', {}).get('url', '') for r in body.get('input_references', [])]
    ar = body.get('aspect_ratio', '1:1')
    try:
        aw, ah = [float(x) for x in ar.split(':')]
    except ValueError:
        aw, ah = 1, 1
    side = {'1K': 1024, '2K': 2048, '4K': 4096}.get(body.get('resolution') or '1K', 1024)
    k = side / max(aw, ah)
    W, H = max(64, int(aw * k)), max(64, int(ah * k))
    pick = 1 if 'REFCOPY' in body.get('prompt', '') and len(refs) > 1 else 0
    if refs and refs[pick].startswith('data:'):
        img = decode(refs[pick]).resize((W, H))
        tint = Image.new('RGBA', (W, H), (40, 120, 200, 40))   # лёгкий синий: видно, что ответ «от модели»
        img = Image.alpha_composite(img, tint)
    else:
        img = Image.new('RGBA', (W, H), (120, 160, 200, 255))
    return {'data': [{'b64_json': png_b64(img.convert('RGB'))}], 'usage': {'cost': 0.034}}

class H(BaseHTTPRequestHandler):
    def log_message(self, *a): pass

    def _send(self, code, obj):
        b = json.dumps(obj, ensure_ascii=False).encode()
        self.send_response(code)
        self.send_header('Content-Type', 'application/json')
        self.send_header('Access-Control-Allow-Origin', '*')
        self.send_header('Access-Control-Allow-Headers', '*')
        self.send_header('Access-Control-Allow-Methods', 'GET,POST,OPTIONS')
        self.send_header('Content-Length', str(len(b)))
        self.end_headers(); self.wfile.write(b)

    def do_OPTIONS(self): self._send(204, {})

    def _files(self):   # the bridge's own «Облако» code (cats_api) over a temp folder
        u = urllib.parse.urlsplit(self.path); q = urllib.parse.parse_qs(u.query); act = u.path[len('/k/test'):]
        n = int(self.headers.get('Content-Length') or 0); body = self.rfile.read(n) if n else b''
        if CATS['down']: self.close_connection = True; return self.connection.shutdown(2)
        code, data, ctype, hd = BRIDGE.cats_api(act, q, body, self.command, 'test')
        self.send_response(code); self.send_header('Content-Type', ctype); self.send_header('Access-Control-Allow-Origin', '*')
        for k, v in hd.items(): self.send_header(k, v)
        self.send_header('Content-Length', str(len(data))); self.end_headers(); self.wfile.write(data)

    def _auth(self):
        return 'or-good' in (self.headers.get('Authorization') or '')

    def do_GET(self):
        p = self.path.split('?')[0]
        if p.startswith('/k/test/files/'): return self._files()
        if p == '/_log':
            with LOCK: return self._send(200, LOG)
        if p == '/k/test/pult/state': return self._send(200, BRIDGE.pult_state())   # 11.12
        if p == '/_genlog':   # what the journal holds: its lines + the files of each fill
            f = os.path.join(BRIDGE.GENLOG_DIR, 'журнал.jsonl'); lines = [json.loads(x) for x in open(f, encoding='utf-8')] if os.path.exists(f) else []
            files = {}
            for r, _, fs in os.walk(BRIDGE.GENLOG_DIR):
                if os.path.basename(r)[:2] == '20' and len(os.path.basename(r)) > 10: files[os.path.basename(r)] = sorted(fs)
            return self._send(200, {'lines': lines, 'files': files})
        if p.startswith('/k/test/prefs/'): return self._send(*BRIDGE.prefs_api(p[len('/k/test/prefs/'):], 'GET', b''))   # №230
        if p == '/k/test/ideo/ping': return self._send(200, BRIDGE.ideo_ping())   # №223
        if p.startswith('/k/test/ideo/job/'): return self._send(*BRIDGE.ideo_status(p.rsplit('/', 1)[-1]))
        if p == '/k/test/psfill/ping': return self._send(200, {'ps': PS['on'], 'ver': 'stub'})   # №187
        if p.startswith('/k/test/psfill/job/'):
            q = urllib.parse.parse_qs(urllib.parse.urlsplit(self.path).query)
            code, r = BRIDGE.psf_status(p.rsplit('/', 1)[-1], int((q.get('since') or ['0'])[0])); r['ps'] = PS['on']; return self._send(code, r)
        if p == '/k/test/bridge/ping': return self._send(200, {'ok': True, 'host': 'stub', 'ml': False, 'cats': 3, 'pult': 1, 'presence': 1, 'prefs': 1, 'genlog': 1, 'krea': 1})
        if p == '/k/test/proyavka/sdpreset': return self._send(200, {'prompt': '', 'neg': ''} if SD['noprompt'] else {'prompt': 'STUBPROMPT smooth skin', 'neg': 'stub neg'})
        if p == '/k/test/sdapi/v1/sd-models': return self._send(502 if SD['down'] else 200, [{'title': 'stub.safetensors'}] if not SD['down'] else {'error': 'Automatic1111 не запущен на компьютере'})
        if p == '/k/test/sdapi/v1/progress': return self._send(200, {'progress': 0.5, 'state': {'sampling_step': 30, 'sampling_steps': 60, 'job_count': 1}})
        if not self._auth(): return self._send(401, {'error': {'message': 'bad key'}})
        if p in ('/api/v1/key', '/api/v1/auth/key'):
            return self._send(200, {'data': {'label': 'stub', 'limit': 10, 'usage': 0.5}})
        if p == '/api/v1/models':
            return self._send(200, {'data': [
                {'id': 'google/gemini-nano-banana-2.1', 'name': 'Nano Banana 2.1', 'architecture': {'output_modalities': ['image']}},
                {'id': 'bytedance-seed/seedream-5-0-pro', 'name': 'Seedream 5 Pro', 'architecture': {'output_modalities': ['image']}}]})
        self._send(404, {'error': {'message': 'not found'}})

    def do_POST(self):
        if self.path.startswith('/k/test/files/'): return self._files()
        if self.path.startswith('/k/test/prefs/'):   # №230 shared presets
            n = int(self.headers.get('Content-Length') or 0); return self._send(*BRIDGE.prefs_api(self.path.split('?')[0][len('/k/test/prefs/'):], 'POST', self.rfile.read(n) if n else b''))
        if self.path.startswith('/k/test/genlog/'):   # №236 the genfill journal: the bridge's own code writes into a temp folder
            n = int(self.headers.get('Content-Length') or 0); return self._send(*BRIDGE.genlog_api(self.path.split('?')[0][len('/k/test/genlog/'):], self.rfile.read(n) if n else b'', 'test'))
        if self.path.startswith('/_catsdown'): CATS['down'] = self.path.endswith('1'); return self._send(200, {'ok': True})
        if self.path.startswith('/_catsedit'):   # «the file was changed on the PC»
            rel = urllib.parse.parse_qs(urllib.parse.urlsplit(self.path).query)['p'][0]; _, f = BRIDGE.cats_path(rel)
            import time as _t; _t.sleep(0.01); os.utime(f, None); return self._send(200, {'mtime': BRIDGE._mt(f)})
        if self.path.startswith('/k/test/psfill/'):   # №187: the bridge's own job code; a fake «plugin in Photoshop» answers
            n = int(self.headers.get('Content-Length') or 0); raw = self.rfile.read(n) if n else b''; p = self.path.split('?')[0]
            if p == '/k/test/psfill/job':
                if PS['on']: BRIDGE.PSF['seen'] = __import__('time').time()
                code, r = BRIDGE.psf_new(raw)
                if code == 200:
                    with LOCK: jj = BRIDGE.PSF['jobs'][r['id']]; LOG.append({'kind': 'psfill', 'prompt': json.loads(raw).get('prompt'), 'w': jj['w'], 'h': jj['h'], 'rect': jj['rect']})
                    threading.Thread(target=fake_ps, args=(r['id'],), daemon=True).start()
                return self._send(code, r)
            if p.startswith('/k/test/psfill/cancel/'): return self._send(*BRIDGE.psf_cancel(p.rsplit('/', 1)[-1]))
            return self._send(404, {})
        if self.path.startswith('/k/test/ideo/'):   # №223
            n = int(self.headers.get('Content-Length') or 0); raw = self.rfile.read(n) if n else b''; p = self.path.split('?')[0]
            if p == '/k/test/ideo/job': return self._send(*BRIDGE.ideo_new(raw, 'test'))
            if p.startswith('/k/test/ideo/cancel/'): return self._send(200, {'ok': True})
            return self._send(404, {})
        if self.path.startswith('/k/test/pult/') or self.path.startswith('/k/test/presence'):   # 11.12: pult toggles; iPad ↔ PC presence
            n = int(self.headers.get('Content-Length') or 0); raw = self.rfile.read(n) if n else b''; u = urllib.parse.urlsplit(self.path); q = urllib.parse.parse_qs(u.query)
            if u.path == '/k/test/presence': return self._send(200, BRIDGE.presence(raw, 'test'))
            if u.path == '/k/test/pult/act': return self._send(*BRIDGE.pult_act((q.get('what') or [''])[0], (q.get('on') or [''])[0], 'test'))
            if u.path == '/k/test/pult/open': PULT['open'] = True; return self._send(200, {'ok': True})
            return self._send(404, {})
        if self.path.startswith('/_pult'):
            PULT['open'] = self.path.endswith('1')
            if PULT['open']: PULT.update(sd='on', ps='off', ideo='off', krea='off')   # /_pult1 — a fresh remote: Stable on, the rest off
            return self._send(200, {'ok': True})
        if self.path.startswith('/_vram'): VRAM['used'] = int((urllib.parse.parse_qs(urllib.parse.urlsplit(self.path).query).get('used') or ['8000'])[0]); return self._send(200, {'ok': True})
        if self.path.startswith('/_ideo'): IDEO['on'] = self.path.endswith('1'); return self._send(200, {'ok': True})
        if self.path.startswith('/_psfill'): PS['on'] = self.path.endswith('1'); BRIDGE.PSF['seen'] = 0; return self._send(200, {'ok': True})
        n = int(self.headers.get('Content-Length') or 0)
        try:
            body = json.loads(self.rfile.read(n) or b'{}')
        except ValueError:
            body = {}
        p = self.path.split('?')[0]
        if p == '/_reset':
            with LOCK: LOG.clear()
            __import__('shutil').rmtree(BRIDGE.GENLOG_DIR, ignore_errors=True)   # №236
            return self._send(200, {'ok': True})
        if p == '/_sddown': SD['down'] = True; return self._send(200, {'ok': True})
        if p == '/_noprompt': SD['noprompt'] = bool(body.get('on', True)); return self._send(200, {'ok': True})   # №182: пустой промпт в плагине SD Inpaint
        if p == '/_sdup': SD['down'] = False; return self._send(200, {'ok': True})   # №142: «включила Stable пультом»
        if p == '/k/test/proyavka/sdstart':   # №142: like the bridge — never starts Stable, only says whether it is on
            if SD['down']: return self._send(500, {'error': 'Stable выключен — включи его пультом «Stable Diffusion» на рабочем столе (цифра 2)'})
            return self._send(200, {'state': 'running'})
        if p == '/k/test/sdapi/v1/img2img' and SD['down']: return self._send(502, {'error': 'Automatic1111 не запущен на компьютере'})
        if p == '/k/test/sdapi/v1/img2img':   # Automatic1111: the picture back, a bit greener
            with LOCK: LOG.append({'kind': 'sd', 'prompt': body.get('prompt'), 'neg': body.get('negative_prompt'), 'denoise': body.get('denoising_strength'),
                                   'steps': body.get('steps'), 'cfg': body.get('cfg_scale'), 'sampler': body.get('sampler_name'), 'blur': body.get('mask_blur'),
                                   'w': body.get('width'), 'h': body.get('height'), 'model': (body.get('override_settings') or {}).get('sd_model_checkpoint')})
            img = decode(body['init_images'][0]); img = Image.alpha_composite(img, Image.new('RGBA', img.size, (0, 200, 0, 90)))
            return self._send(200, {'images': [png_b64(img.convert('RGB'))]})
        if not self._auth(): return self._send(401, {'error': {'message': 'bad key'}})
        if p == '/api/v1/images':
            if body.get('n', 1) > 1:   # как настоящий Google через OpenRouter
                return self._send(400, {'error': {'message': 'No provider supports the requested parameter(s): n must be 1'}})
            with LOCK: LOG.append({'kind': 'image', 'model': body.get('model'), 'aspect': body.get('aspect_ratio'),
                                   'res': body.get('resolution'), 'refs': len(body.get('input_references', [])),
                                   'prompt': (body.get('prompt') or '')[:200]})
            return self._send(200, answer_image(body))
        if p == '/api/v1/chat/completions':
            c = (body.get('messages') or [{}])[0].get('content') or []
            txt = ' '.join(x.get('text', '') for x in c if isinstance(x, dict))
            with LOCK: LOG.append({'kind': 'chat', 'model': body.get('model'), 'images': sum(1 for x in c if isinstance(x, dict) and x.get('type') == 'image_url'),
                                   'words': 'Сейчас в кадре уже стоит твоя группа' in txt})
            if 'рецепт из обычных редактируемых слоёв' in txt:   # «Правка словами» (№196)
                rec = {'name': 'Вечер у окна', 'summary': 'Заглушка: вечерний тон, тёплый свет слева, мягкая виньетка.',
                       'layers': [{'type': 'curves', 'name': 'Вечер — тон', 'rgb': [[0, 8], [128, 112], [255, 240]]},
                                  {'type': 'balance', 'name': 'Тепло в светах', 'highlights': [18, 0, -22], 'shadows': [-8, 0, 10]},
                                  {'type': 'light', 'name': 'Свет из окна', 'color': '#ffb070', 'blend': 'soft light', 'opacity': 70,
                                   'mask': {'shape': 'radial', 'x': 0.15, 'y': 0.35, 'rx': 0.5, 'ry': 0.6, 'soft': 0.8}},
                                  {'type': 'shade', 'name': 'Виньетка', 'color': '#1a1c2c', 'blend': 'multiply', 'opacity': 45, 'mask': {'shape': 'vignette'}},
                                  {'type': 'glow', 'name': 'Свечение', 'radius': 0.02, 'threshold': 0.5, 'blend': 'screen', 'opacity': 25},
                                  {'type': 'нечто', 'name': 'непонятный слой'}]}
                return self._send(200, {'choices': [{'message': {'content': json.dumps(rec, ensure_ascii=False)}}], 'usage': {'cost': 0.001}})
            notes = {'summary': 'Заглушка: свет слева, композиция держится.',
                     'notes': [{'x': 0.3, 'y': 0.3, 'r': 0.08, 'kind': 'свет', 'title': 'Тень не туда', 'text': 'проверка'},
                               {'x': 0.7, 'y': 0.6, 'r': 0.06, 'kind': 'стык', 'title': 'Шов', 'text': 'проверка'}]}
            return self._send(200, {'choices': [{'message': {'content': json.dumps(notes, ensure_ascii=False)}}], 'usage': {'cost': 0.002}})
        self._send(404, {'error': {'message': 'not found'}})

def serve(port=8199):
    srv = ThreadingHTTPServer(('127.0.0.1', port), H)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    return srv

if __name__ == '__main__':
    port = int(sys.argv[1]) if len(sys.argv) > 1 else 8199
    print(f'заглушка на http://127.0.0.1:{port}')
    ThreadingHTTPServer(('127.0.0.1', port), H).serve_forever()
