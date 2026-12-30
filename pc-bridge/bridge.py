# -*- coding: utf-8 -*-
"""Мост «Проявка» → Automatic1111.
iPad открывает «Проявку» по HTTPS, а Safari не пускает HTTPS-страницу к обычному http://компьютеру.
Мост слушает домашнюю сеть по HTTPS (свой сертификат) и передаёт запросы в Automatic1111 на этом же компьютере.
Automatic1111 и Photoshop при этом работают как раньше, на http://127.0.0.1:7860.
"""
import os, sys, ssl, socket, secrets, subprocess, http.client, json, time
from http.server import ThreadingHTTPServer, BaseHTTPRequestHandler

HERE = os.path.dirname(os.path.abspath(__file__))
SD_ROOT = os.path.join(os.path.dirname(HERE), 'stable-diffusion-portable-main')
OPENSSL = os.path.join(SD_ROOT, 'git', 'mingw64', 'bin', 'openssl.exe')  # native build: no MSYS path mangling of '/CN=…'
if not os.path.exists(OPENSSL): OPENSSL = os.path.join(SD_ROOT, 'git', 'usr', 'bin', 'openssl.exe')
UPSTREAM = ('127.0.0.1', 7860)
PORT = 7861
DESKTOP = os.path.join(os.path.expanduser('~'), 'Desktop')

def p(*a): print(*a, flush=True)

def lan_ip():
    s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    try:
        s.connect(('192.168.0.1', 9)); return s.getsockname()[0]
    except Exception:
        return socket.gethostbyname(socket.gethostname())
    finally: s.close()

def remote_ip():
    """The PC's address in Tailscale (100.64.0.0/10), if Tailscale is installed: the iPad reaches the bridge there from any network."""
    ips = []
    try: ips += socket.gethostbyname_ex(socket.gethostname())[2]
    except Exception: pass
    if os.name == 'nt':  # the hostname lookup often misses the Tailscale adapter on Windows — ask Tailscale itself, then ipconfig
        for exe in (r'C:\Program Files\Tailscale\tailscale.exe', 'tailscale'):
            try:
                r = subprocess.run([exe, 'ip', '-4'], capture_output=True, text=True, timeout=5, creationflags=0x08000000)
                ips += r.stdout.split(); break
            except Exception: pass
        try:
            r = subprocess.run(['ipconfig'], capture_output=True, timeout=5, creationflags=0x08000000)
            ips += _re.findall(r'\b100\.\d+\.\d+\.\d+\b', r.stdout.decode('cp866', 'ignore'))
        except Exception: pass
    for a in ips:
        try:
            o = [int(x) for x in a.split('.')]
            if o[0] == 100 and 64 <= o[1] <= 127: return a
        except Exception: pass
    return ''

def ossl(*args):
    env = dict(os.environ); env['OPENSSL_CONF'] = os.path.join(HERE, 'openssl.cnf'); env['MSYS2_ARG_CONV_EXCL'] = '*'; env['MSYS_NO_PATHCONV'] = '1'
    r = subprocess.run([OPENSSL, *args], cwd=HERE, capture_output=True, text=True, env=env, stdin=subprocess.DEVNULL, creationflags=0x08000000 if os.name == 'nt' else 0)  # 27.11: без чёрного окна
    if r.returncode: raise RuntimeError('openssl: ' + (r.stderr or r.stdout))

def ensure_certs(ip, rip=''):
    host = socket.gethostname()
    with open(os.path.join(HERE, 'openssl.cnf'), 'w', encoding='ascii') as f:
        f.write('[req]\ndistinguished_name=dn\n[dn]\n[ca]\nbasicConstraints=critical,CA:TRUE\nkeyUsage=critical,keyCertSign,cRLSign\nsubjectKeyIdentifier=hash\n'
                '[srv]\nbasicConstraints=CA:FALSE\nkeyUsage=critical,digitalSignature,keyEncipherment\nextendedKeyUsage=serverAuth\n'
                f'subjectAltName=IP:{ip},' + (f'IP:{rip},' if rip else '') + f'DNS:{host},DNS:{host}.local,DNS:localhost,IP:127.0.0.1\n')
    ca_key, ca_crt = os.path.join(HERE, 'rootCA.key'), os.path.join(HERE, 'rootCA.crt')
    if not os.path.exists(ca_crt):
        p('Создаю свой корневой сертификат (один раз)…')
        ossl('req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', 'rootCA.key', '-out', 'rootCA.crt', '-days', '3650',
             '-subj', '/CN=Proyavka Home CA', '-extensions', 'ca', '-config', 'openssl.cnf')
        dst = os.path.join(DESKTOP, 'Проявка-сертификат-для-iPad.crt')
        try:
            with open(ca_crt, 'rb') as a, open(dst, 'wb') as b: b.write(a.read())
            p('Сертификат для iPad лежит на рабочем столе: Проявка-сертификат-для-iPad.crt')
        except Exception as e: p('Не смогла положить сертификат на рабочий стол:', e)
    stamp = os.path.join(HERE, 'server.ip')
    old = open(stamp).read().strip() if os.path.exists(stamp) else ''
    want = ip + ('+' + rip if rip else '')
    if old != want or not os.path.exists(os.path.join(HERE, 'server.crt')):
        p('Делаю сертификат моста для адреса', want)
        ossl('req', '-newkey', 'rsa:2048', '-nodes', '-keyout', 'server.key', '-out', 'server.csr', '-subj', '/CN=' + ip, '-config', 'openssl.cnf')
        ossl('x509', '-req', '-in', 'server.csr', '-CA', 'rootCA.crt', '-CAkey', 'rootCA.key', '-CAcreateserial', '-out', 'server.crt',
             '-days', '800', '-sha256', '-extfile', 'openssl.cnf', '-extensions', 'srv')
        open(stamp, 'w').write(want)

def token():
    f = os.path.join(HERE, 'token.txt')
    if not os.path.exists(f): open(f, 'w').write(secrets.token_urlsafe(9))
    return open(f).read().strip()


# ---------- нейросети «Проявки» на компьютере: те же ONNX-модели, что и на iPad, но в памяти ПК ----------
MODEL_PARTS = {'isnet': ('isnet', 4), 'sam_enc': ('msam_enc', 3), 'sam_dec': ('msam_dec', 2), 'migan': ('migan', 3), 'depth': ('depth', 3), 'parse': ('parse', 2)}  # №222 parse — разметка персонажа
MODEL_URL = 'https://itanaro.github.io/proyavka/models/{}.{}.wasm'
MODEL_DIR = os.path.join(HERE, 'models')
_sessions = {}; _lock = __import__('threading').Lock(); _used = {}
# №150 LaMa — нейросеть удаления крупнее MI-GAN (208 МБ): живёт только на ПК, качается один раз с Hugging Face в фоне.
MODEL_DIRECT = {'lama': ('https://huggingface.co/Carve/LaMa-ONNX/resolve/main/lama_fp32.onnx', 208044816)}
_dl = {}
def direct_state(name):
    path = os.path.join(MODEL_DIR, name + '.onnx')
    if os.path.exists(path): return 'ready'
    st = _dl.get(name)
    if st == 'loading': return 'loading'
    def go():
        import urllib.request
        _dl[name] = 'loading'
        try:
            os.makedirs(MODEL_DIR, exist_ok=True); url, size = MODEL_DIRECT[name]; p('Скачиваю модель', name, '(~', size // 1048576, 'МБ) …')
            with urllib.request.urlopen(url, timeout=120) as r, open(path + '.part', 'wb') as f:
                while True:
                    b = r.read(1 << 20)
                    if not b: break
                    f.write(b)
            if os.path.getsize(path + '.part') != size: raise ValueError('размер не совпал')
            os.replace(path + '.part', path); _dl[name] = 'ready'; p('Модель', name, 'скачана')
        except Exception as e:
            _dl[name] = 'error'; p('Модель', name, 'не скачалась:', e)
    if st != 'error' or time.time() - _dl.get(name + '_t', 0) > 600:
        _dl[name + '_t'] = time.time(); __import__('threading').Thread(target=go, daemon=True).start(); return 'loading'
    return 'error'
DT = {'uint8': 'uint8', 'float32': 'float32', 'int32': 'int32', 'int64': 'int64', 'bool': 'bool', 'float16': 'float16', 'int8': 'int8'}
# Видеокарта для ONNX-моделей: onnxruntime-gpu ищет библиотеки CUDA 12 и cuDNN 9. Их кладёт в cuda-libs\ батник
# «Подключить видеокарту к мосту.bat» (отдельно от Automatic1111 — его Python не трогаем). Здесь мост показывает их Windows.
_cuda_done = {'v': False}
def _cuda_dlls(ort):
    if _cuda_done['v']: return
    _cuda_done['v'] = True
    import glob
    libs = os.path.join(HERE, 'cuda-libs'); dirs = []
    dirs += glob.glob(os.path.join(libs, 'nvidia', '*', 'bin')) + glob.glob(os.path.join(libs, 'nvidia', '*', 'lib'))
    try:
        import importlib.util; t = importlib.util.find_spec('torch')
        if t and t.origin: dirs.append(os.path.join(os.path.dirname(t.origin), 'lib'))
    except Exception: pass
    dirs = [d for d in dirs if os.path.isdir(d)]
    for d in dirs:
        try: os.add_dll_directory(d)
        except Exception: pass
    os.environ['PATH'] = os.pathsep.join(dirs + [os.environ.get('PATH', '')])
    if os.path.isdir(libs) and libs not in sys.path: sys.path.insert(0, libs)
    try:
        if hasattr(ort, 'preload_dlls'): ort.preload_dlls(directory='')
    except Exception as e: p('Видеокарта: preload_dlls —', e)
    p('Видеокарта: onnxruntime', ort.__version__, '· папок с библиотеками:', len(dirs), '· доступно:', ', '.join(x.replace('ExecutionProvider', '') for x in ort.get_available_providers()))
def ort_session(name):
    import onnxruntime as ort, urllib.request
    with _lock:
        _used[name] = time.time()
        if name in _sessions: return _sessions[name]
        if name not in MODEL_PARTS and name not in MODEL_DIRECT: raise ValueError('нет такой модели: ' + name)
        os.makedirs(MODEL_DIR, exist_ok=True); path = os.path.join(MODEL_DIR, name + '.onnx')
        if name in MODEL_DIRECT and not os.path.exists(path): raise ValueError('модель ' + name + ' ещё скачивается')
        if not os.path.exists(path):
            stem, n = MODEL_PARTS[name]; p('Скачиваю модель', name, '…'); data = b''
            for i in range(n): data += urllib.request.urlopen(MODEL_URL.format(stem, i), timeout=120).read()
            open(path + '.part', 'wb').write(data); os.replace(path + '.part', path)
        _cuda_dlls(ort)
        prov = [x for x in ('CUDAExecutionProvider', 'CPUExecutionProvider') if x in ort.get_available_providers()]
        # 03.12: the GPU memory pool grows only by what is asked (not doubling) — the card is shared with Stable and Проявка
        prov = [(x, {'arena_extend_strategy': 'kSameAsRequested'}) if x == 'CUDAExecutionProvider' else x for x in prov]
        try: s = ort.InferenceSession(path, providers=prov)
        except Exception as e: p('Видеокарта не подключилась для', name, '—', e); s = ort.InferenceSession(path, providers=['CPUExecutionProvider'])
        p('Модель', name, 'готова ·', s.get_providers()[0].replace('ExecutionProvider', ''))
        _sessions[name] = s; return s
def ort_run(name, body):
    import numpy as np, struct
    hl = struct.unpack('<I', body[:4])[0]; head = json.loads(body[4:4 + hl].decode()); off = 4 + hl; feeds = {}
    for k, t in head['feeds'].items():
        n = t['len']; feeds[k] = np.frombuffer(body[off:off + n], dtype=DT[t['type']]).reshape(t['dims']); off += n
    s = ort_session(name); t0 = time.time()
    want = head.get('outputs') or [s.get_outputs()[0].name]  # «Проявке» нужен только главный результат — промежуточные слои сети не гоняем по Wi-Fi
    outs = s.run(want, feeds)
    meta = []; blobs = []
    for nm, v in zip(want, outs):
        v = np.ascontiguousarray(v); typ = str(v.dtype); b = v.tobytes(); meta.append({'name': nm, 'type': typ, 'dims': list(v.shape), 'len': len(b)}); blobs.append(b)
    h = json.dumps({'out': meta, 'ms': round((time.time() - t0) * 1000)}).encode()
    return struct.pack('<I', len(h)) + h + b''.join(blobs)


# ---------- плагины Фотошопа внутри «Проявки»: код читается прямо из папки, куда его ставит Photoshop ----------
# Плагин правят в одном месте (папка UXP), а «Проявка» каждый раз берёт свежую копию отсюда —
# так Фотошоп и «Проявка» всегда работают на одном и том же main.js.
import urllib.request, urllib.error, urllib.parse, re as _re, ipaddress
UXP_DIR = os.path.join(os.environ.get('APPDATA') or os.path.join(os.path.expanduser('~'), 'AppData', 'Roaming'), 'Adobe', 'UXP')
PLUGIN_IDS = ('com.alisa.aiedit', 'com.alisa.sdinpaint')
PLUGIN_FILES = ('index.html', 'main.js', 'manifest.json', 'team-config.json')
def _ver(s): return tuple(int(x) for x in _re.findall(r'\d+', s))
def sd_preset():
    """№112: prompt and negative of the Photoshop plugin SD Inpaint (its F2 command) — read from Photoshop's storage of that plugin,
    so Проявка's F2 uses the very same text. Newest file wins; the .log holds the latest writes."""
    root = os.path.join(os.environ.get('APPDATA', ''), 'Adobe', 'UXP', 'PluginsStorage')
    files = []
    for app in ('PHSP', 'PHSPBETA'):
        base = os.path.join(root, app)
        if not os.path.isdir(base): continue
        for ver in os.listdir(base):
            d = os.path.join(base, ver, 'External', 'com.alisa.sdinpaint', 'LocalStorage')
            if os.path.isdir(d):
                files += [os.path.join(d, f) for f in os.listdir(d) if f.endswith(('.log', '.ldb'))]
    best, best_t = None, -1
    for f in files:
        try: raw = open(f, 'rb').read(); t = os.path.getmtime(f)
        except Exception: continue
        txt = raw.decode('utf-8', 'ignore'); dec = json.JSONDecoder(); i = 0
        while True:  # every stored value of the key; the last one in the newest file is current
            i = txt.find('sdInpaintSettings', i)
            if i < 0: break
            k = txt.find('{', i, i + 40); i += 17
            if k < 0: continue
            try: j, _ = dec.raw_decode(txt, k)
            except Exception: continue
            if isinstance(j, dict) and 'prompt' in j and t >= best_t: best, best_t = j, t
    if not best: return None
    return {'prompt': best.get('prompt', ''), 'neg': best.get('negPrompt', '')}

def sd_running():
    try: socket.create_connection(UPSTREAM, 0.6).close(); return True
    except Exception: return False

def sd_start():
    """27.11.2026: Проявка больше НЕ запускает Stable сама. Его включают пультом «Stable Diffusion» на рабочем столе —
    тогда один и тот же Stable работает и для Photoshop, и для Проявки. Мост только говорит, включён он или нет."""
    if sd_running(): return 'running'
    raise RuntimeError('Stable выключен — включи его пультом «Stable Diffusion» на рабочем столе (цифра 2)')

def plugin_dir(pid):
    base = os.path.join(UXP_DIR, 'Plugins', 'External'); best = None
    for n in os.listdir(base) if os.path.isdir(base) else []:
        if (n == pid or n.startswith(pid + '_')) and os.path.isfile(os.path.join(base, n, 'main.js')):
            if best is None or _ver(n) > _ver(best): best = n
    return os.path.join(base, best) if best else None
def plugin_data_dir(pid):
    # PluginsStorage/PHSP/<версия Photoshop>/External/<id>/PluginData — берём ту, где плагин работал последним
    root = os.path.join(UXP_DIR, 'PluginsStorage', 'PHSP'); best = None; bt = -1
    for v in os.listdir(root) if os.path.isdir(root) else []:
        d = os.path.join(root, v, 'External', pid, 'PluginData')
        if os.path.isdir(d):
            t = max([os.path.getmtime(os.path.join(d, f)) for f in os.listdir(d)] + [os.path.getmtime(d)])
            if t > bt: best, bt = d, t
    if not best: best = os.path.join(HERE, 'plugin-data', pid); os.makedirs(best, exist_ok=True)
    return best
# №128: what a Photoshop plugin keeps in its own localStorage (the AI Edit prompt library) — read straight from
# Photoshop's LevelDB, read-only. Photoshop may hold the folder open; the files are only read. Blocks of .ldb are
# Snappy-compressed — a tiny decoder below; the .log holds the latest writes. The newest version folder wins.
UXP_STORE_KEYS = {'com.alisa.aiedit': ('aiEditLibrary', 'aiEditLibSeed')}
def _lv_varint(b, p):
    r = s = 0
    while True:
        c = b[p]; p += 1; r |= (c & 127) << s; s += 7
        if c < 128: return r, p
def _lv_unsnappy(b):
    _, p = _lv_varint(b, 0); o = bytearray()
    while p < len(b):
        t = b[p]; p += 1; k = t & 3
        if k == 0:
            l = t >> 2
            if l >= 60: nb = l - 59; l = int.from_bytes(b[p:p + nb], 'little'); p += nb
            l += 1; o += b[p:p + l]; p += l; continue
        if k == 1: l = ((t >> 2) & 7) + 4; off = ((t >> 5) << 8) | b[p]; p += 1
        elif k == 2: l = (t >> 2) + 1; off = int.from_bytes(b[p:p + 2], 'little'); p += 2
        else: l = (t >> 2) + 1; off = int.from_bytes(b[p:p + 4], 'little'); p += 4
        for _ in range(l): o.append(o[-off])
    return bytes(o)
def _lv_block(b):
    import struct
    nr = struct.unpack('<I', b[-4:])[0]; end = len(b) - 4 - 4 * nr; p = 0; last = b''; out = []
    while p < end:
        sh, p = _lv_varint(b, p); ns, p = _lv_varint(b, p); vl, p = _lv_varint(b, p)
        k = last[:sh] + b[p:p + ns]; p += ns; out.append((k, b[p:p + vl])); p += vl; last = k
    return out
def _lv_table(f):
    import struct
    def rb(off, size): raw = f[off:off + size]; return _lv_unsnappy(raw) if f[off + size] == 1 else raw
    ft = f[-48:]; p = 0; _, p = _lv_varint(ft, p); _, p = _lv_varint(ft, p); io, p = _lv_varint(ft, p); isz, p = _lv_varint(ft, p)
    for _, h in _lv_block(rb(io, isz)):
        q = 0; o, q = _lv_varint(h, q); sz, q = _lv_varint(h, q)
        for kk, vv in _lv_block(rb(o, sz)):
            tag = struct.unpack('<Q', kk[-8:])[0]; yield kk[:-8], tag, (vv if (tag & 255) == 1 else None)
def _lv_log(f):
    import struct
    p = 0; data = bytearray()
    while p + 7 <= len(f):
        if 32768 - (p % 32768) < 7: p += 32768 - (p % 32768); continue
        l = struct.unpack('<H', f[p + 4:p + 6])[0]; t = f[p + 6]; data += f[p + 7:p + 7 + l]; p += 7 + l
        if t in (1, 4):
            r = bytes(data); data = bytearray()
            if len(r) < 12: continue
            seq = struct.unpack('<Q', r[:8])[0]; cnt = struct.unpack('<I', r[8:12])[0]; q = 12
            for i in range(cnt):
                ty = r[q]; q += 1; kl, q = _lv_varint(r, q); k = r[q:q + kl]; q += kl; v = None
                if ty == 1: vl, q = _lv_varint(r, q); v = r[q:q + vl]; q += vl
                yield k, ((seq + i) << 8) | ty, v
def uxp_storage(pid, key):
    root = os.path.join(UXP_DIR, 'PluginsStorage', 'PHSP'); best = None; bt = -1
    for v in os.listdir(root) if os.path.isdir(root) else []:
        d = os.path.join(root, v, 'External', pid, 'LocalStorage')
        if os.path.isdir(d):
            t = max([os.path.getmtime(os.path.join(d, f)) for f in os.listdir(d)] + [0])
            if t > bt: best, bt = d, t
    if not best: return None
    want = b'/' + key.encode('utf-8'); found = None
    for f in sorted(os.listdir(best)):
        if not f.endswith(('.ldb', '.log')): continue
        try:
            raw = open(os.path.join(best, f), 'rb').read()
            for k, tag, v in (_lv_table(raw) if f.endswith('.ldb') else _lv_log(raw)):
                if k == want and (found is None or tag > found[0]): found = (tag, v)
        except Exception as e: p('Хранилище плагина: не прочитала', f, '—', e)
    if not found or found[1] is None: return None
    return {'value': found[1].decode('utf-8', 'replace'), 'mtime': bt}
def plugin_manifest(pid):
    d = plugin_dir(pid)
    if not d: return None
    files = {f: os.path.getmtime(os.path.join(d, f)) for f in PLUGIN_FILES if os.path.isfile(os.path.join(d, f))}
    ver = ''
    try: ver = json.load(open(os.path.join(d, 'manifest.json'), encoding='utf-8')).get('version', '')
    except Exception: pass
    return {'id': pid, 'dir': os.path.basename(d), 'version': ver, 'files': files, 'mtime': max(files.values()) if files else 0}

# ---------- сеть для плагина: у Фотошопа нет CORS, у браузера есть — запросы к сервисам идут через мост ----------
HOP = {'host', 'content-length', 'connection', 'accept-encoding', 'origin', 'referer', 'cookie', 'transfer-encoding'}
def _private(host):  # только явные адреса домашней сети; имена не резолвим — VPN может отдавать «подставные» адреса
    if host.lower() in ('localhost',) or host.lower().endswith('.local'): return True
    try: a = ipaddress.ip_address(host.strip('[]')); return a.is_private or a.is_loopback or a.is_link_local
    except ValueError: return False
def net_proxy(h, body):
    url = urllib.parse.unquote(h.headers.get('X-Proxy-Url') or '')
    method = (h.headers.get('X-Proxy-Method') or 'GET').upper()
    try: hdr = json.loads(urllib.parse.unquote(h.headers.get('X-Proxy-Headers') or '') or '{}')
    except Exception: hdr = {}
    u = urllib.parse.urlsplit(url)
    if u.scheme == 'http' and u.hostname in ('127.0.0.1', 'localhost') and u.port == PS_PORT and u.path == '/aiedit/matte':  # 10.12: AI Edit из Проявки — «PNG без фона» считает сам мост
        try: return 200, aiedit_matte(body, urllib.parse.parse_qs(u.query)), 'application/octet-stream', url
        except Exception as e: p('AI Edit, PNG без фона — ошибка:', e); return 500, json.dumps({'error': str(e)}, ensure_ascii=False).encode(), 'application/json', url
    if u.scheme not in ('http', 'https') or not u.hostname or _private(u.hostname):
        return 400, json.dumps({'error': 'мост не ходит по этому адресу'}, ensure_ascii=False).encode(), 'application/json', ''
    hdr = {k: v for k, v in hdr.items() if k.lower() not in HOP}
    # Python's own «Python-urllib» name is banned by Cloudflare (error 1010) — speak as a browser does
    if not any(k.lower() == 'user-agent' for k in hdr): hdr['User-Agent'] = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36 Proyavka-bridge'
    if body is not None and not any(k.lower() == 'content-type' for k in hdr) and h.headers.get('Content-Type') and 'x-proyavka-raw' not in h.headers.get('Content-Type'):
        hdr['Content-Type'] = h.headers.get('Content-Type')
    req = urllib.request.Request(url, data=body if method not in ('GET', 'HEAD') else None, method=method, headers=hdr)
    t0 = time.time()
    def slow(code, n=0):  # 10.12: a request to a service that took long goes to bridge.log — to tell «the service was slow» from «the bridge hung»
        dt = time.time() - t0
        if dt > 40: p(time.strftime('%H:%M:%S'), 'сеть: долгий ответ', u.hostname, f'{dt:.0f} с', code, f'{n / 1048576:.1f} МБ' if n else '')
    try:
        r = urllib.request.urlopen(req, timeout=600)  # a thinking model (Argon) may stay silent for minutes
        data = r.read(); slow(r.status, len(data))
        return r.status, data, r.headers.get('Content-Type') or 'application/octet-stream', r.geturl()
    except urllib.error.HTTPError as e:
        data = e.read(); slow(e.code, len(data))
        return e.code, data, e.headers.get('Content-Type') or 'text/plain', url
    except Exception as e:
        slow('нет связи')
        return 599, json.dumps({'error': 'нет связи с ' + u.hostname + ': ' + str(getattr(e, 'reason', e))}, ensure_ascii=False).encode(), 'application/json', ''

# ---------- «Выделить объект» на видеокарте: BiRefNet_HR (birefnet/subject.py) ----------
_subj = None
# ---------- «Облако» (бывш. «Каты на ПК»): рабочая папка, которую Проявка на iPad открывает и куда сохраняет ----------
# Папка по умолчанию — Документы\Проявка; другую можно вписать одной строкой в cats-folder.txt рядом с мостом.
# Перед перезаписью прежний файл откладывается в _версии (последние 5 на файл) — страховка от случайной перезаписи.
CATS_EXT = ('.psd', '.psb', '.png', '.jpg', '.jpeg', '.webp')
VERSIONS = '_версии'
def cats_root():
    f = os.path.join(HERE, 'cats-folder.txt'); d = ''
    if os.path.exists(f):
        try: d = open(f, encoding='utf-8-sig').read().strip().strip('"')
        except Exception: d = ''
    d = d or os.path.join(os.path.expanduser('~'), 'Documents', 'Проявка')
    os.makedirs(d, exist_ok=True); return os.path.realpath(d)
def cats_path(rel):
    root = cats_root(); rel = (rel or '').replace('\\', '/').strip('/')
    if any(x in ('..', VERSIONS, TRASH) or x.startswith('.') for x in rel.split('/') if x): raise ValueError('недопустимый путь')
    full = os.path.realpath(os.path.join(root, *[x for x in rel.split('/') if x]))
    if full != root and not full.startswith(root + os.sep): raise ValueError('путь вне рабочей папки')
    return root, full
def _mt(f): return int(os.path.getmtime(f) * 1000)
def cats_list(rel):
    root, d = cats_path(rel)
    if not os.path.isdir(d): raise FileNotFoundError('папки нет')
    items = []
    for e in os.scandir(d):
        if e.name.endswith('.part'):
            try:
                if time.time() - e.stat().st_mtime > 3600: os.remove(e.path)
            except OSError: pass
            continue
        if e.name.startswith('.') or e.name in (VERSIONS, TRASH): continue
        try:
            if e.is_dir(): items.append({'name': e.name, 'dir': True, 'mtime': _mt(e.path)})
            elif e.name.lower().endswith(CATS_EXT): st = e.stat(); items.append({'name': e.name, 'dir': False, 'size': st.st_size, 'mtime': int(st.st_mtime * 1000)})
        except OSError: pass
    return {'root': os.path.basename(root), 'path': '' if d == root else os.path.relpath(d, root).replace('\\', '/'), 'items': items}
_cats_locks = {}; _cats_glock = __import__('threading').Lock()  # 10.12: свой замок — загрузка нейросети (под _lock) больше не тормозит сохранения
VER_KEEP = 6  # версий на файл в _версии
def _verdir(f): return os.path.join(os.path.dirname(f), VERSIONS)
def _vername(f, ms):
    stem, ext = os.path.splitext(os.path.basename(f)); return stem + time.strftime(' %Y-%m-%d %H-%M-%S', time.localtime(ms / 1000)) + ext
def _vermeta(vd, upd=None):  # кто сохранил версию: «Проявка» (айпад / этот ПК) — остальное записал кто-то на ПК (Фотошоп)
    mf = os.path.join(vd, '.who.json')
    try: m = json.load(open(mf, encoding='utf-8'))
    except Exception: m = {}
    if upd is not None:
        m.update(upd); live = set(os.listdir(vd)); m = {k: v for k, v in m.items() if k in live}
        try: json.dump(m, open(mf, 'w', encoding='utf-8'), ensure_ascii=False)
        except Exception: pass
    return m
def _verkeep(f, ms, who=None):  # копия файла в _версии; имя по времени файла — одна и та же версия не плодится
    vd = _verdir(f); os.makedirs(vd, exist_ok=True); nm = _vername(f, ms)
    import shutil; shutil.copy2(f, os.path.join(vd, nm))
    stem, ext = os.path.splitext(os.path.basename(f))
    old = sorted(x for x in os.listdir(vd) if x.startswith(stem + ' ') and x.endswith(ext) and len(x) == len(stem) + 20 + len(ext))
    for x in old[:-VER_KEEP]:
        try: os.remove(os.path.join(vd, x))
        except OSError: pass
    _vermeta(vd, {nm: who} if who else {})
AUTO_VER_GAP = 15 * 60  # 30.11 (№168): автосохранение Проявки откладывает прежнее в _версии не чаще раза в 15 мин — версии не вымываются
_cats_ours = {}  # файл → (mtime, кто): что записала сама Проявка (подпись версии вместо «на компьютере»)
def _ver_newest(f):
    vd = _verdir(f); stem, ext = os.path.splitext(os.path.basename(f))
    try: return max((os.path.getmtime(os.path.join(vd, x)) for x in os.listdir(vd) if x.startswith(stem + ' ') and x.endswith(ext)), default=0)
    except OSError: return 0
def cats_put(rel, data, base, force, who='iPad', auto=False):
    root, f = cats_path(rel)
    with _cats_glock: lk = _cats_locks.setdefault(os.path.normcase(f), __import__('threading').Lock())
    with lk: return _cats_put(root, f, data, base, force, who, auto)
def _cats_put(root, f, data, base, force, who, auto=False):
    if not f.lower().endswith(CATS_EXT): raise ValueError('сохраняются только PSD и картинки')
    if os.path.isfile(f):
        cur = _mt(f)
        if not force and abs(cur - base) > 2: return 409, {'error': 'файл на компьютере изменился', 'mtime': cur, 'size': os.path.getsize(f)}
        ours = _cats_ours.get(os.path.normcase(f)); ours = ours[1] if ours and abs(ours[0] - cur) <= 2 else None
        if not auto or time.time() - _ver_newest(f) > AUTO_VER_GAP:
            try: _verkeep(f, cur, ours)  # то, что лежало, — в _версии (если это прошлое сохранение Проявки, копия уже там под тем же именем)
            except Exception as e: p('Не отложила прежнюю версию:', e)
    else:
        if base > 0 and not force and _was_deleted(root, f): return 410, {'error': 'файл удалили из облачной папки', 'gone': True}
        os.makedirs(os.path.dirname(f), exist_ok=True)
    tmp = f + '.' + secrets.token_hex(3) + '.part'
    try:
        with open(tmp, 'wb') as fh: fh.write(data)
        os.replace(tmp, f)
    except Exception:
        try: os.remove(tmp)
        except OSError: pass
        raise
    if base <= 0 or force:
        rl = os.path.relpath(f, root).replace('\\', '/'); m = _deleted(root)
        if rl in m: _deleted(root, drop=rl)  # сохранили заново под этим именем — больше не «удалённый»
    ms = _mt(f); _cats_ours[os.path.normcase(f)] = (ms, 'Проявка · ' + who + (' · авто' if auto else ''))
    if not auto:
        try: _verkeep(f, ms, 'Проявка · ' + who)  # 29.11: и само сохранение — в _версии: если Фотошоп потом затрёт файл, работа с айпада не пропадёт
        except Exception as e: p('Не отложила копию сохранения:', e)
    p(time.strftime('%H:%M:%S'), 'Облако: ' + ('автосохранение' if auto else 'сохранено') + ' с ' + who, os.path.relpath(f, root), f'{len(data) / 1048576:.1f} МБ')
    return 200, {'ok': True, 'mtime': ms, 'size': len(data)}
# 08.12 (№200): «Удалить» из окна облачной папки — файл или папка уходит в Корзину Windows (оттуда можно вернуть);
# если Корзина не взяла (или это не Windows) — в скрытую папку «_удалённые» в корне облачной папки. Версии файла в _версии остаются.
# Удалённые пути помним в .deleted.json: старая копия на айпаде, привязанная к такому файлу, не воскресит его автосохранением (ответ 410).
TRASH = '_удалённые'
def _recycle(full):
    if os.name != 'nt': return False
    try:
        import ctypes
        from ctypes import wintypes
        class SHFOS(ctypes.Structure):
            _fields_ = [('hwnd', wintypes.HWND), ('wFunc', wintypes.UINT), ('pFrom', wintypes.LPCWSTR), ('pTo', wintypes.LPCWSTR),
                        ('fFlags', ctypes.c_ushort), ('fAnyOperationsAborted', wintypes.BOOL), ('hNameMappings', ctypes.c_void_p), ('lpszProgressTitle', wintypes.LPCWSTR)]
        # FO_DELETE=3; FOF_ALLOWUNDO 0x40 | FOF_NOCONFIRMATION 0x10 | FOF_SILENT 0x4 | FOF_NOERRORUI 0x400
        op = SHFOS(None, 3, full + '\0', None, 0x40 | 0x10 | 0x4 | 0x400, False, None, None)
        r = ctypes.windll.shell32.SHFileOperationW(ctypes.byref(op))
        return r == 0 and not op.fAnyOperationsAborted and not os.path.exists(full)
    except Exception as e:
        p('Корзина не взяла:', e); return False
def _deleted(root, add=None, drop=None):
    mf = os.path.join(root, '.deleted.json')
    try: m = json.load(open(mf, encoding='utf-8'))
    except Exception: m = {}
    if add is None and drop is None: return m
    if add: m[add] = int(time.time())
    if drop: m.pop(drop, None)
    m = dict(sorted(m.items(), key=lambda kv: kv[1])[-500:])
    try: json.dump(m, open(mf, 'w', encoding='utf-8'), ensure_ascii=False)
    except Exception: pass
    return m
def cats_delete(rel):
    root, full = cats_path(rel)
    if full == root: raise ValueError('саму облачную папку удалить нельзя')
    if not os.path.exists(full): raise FileNotFoundError('уже нет')
    isdir = os.path.isdir(full); rel = os.path.relpath(full, root).replace('\\', '/')
    with _cats_glock: lk = _cats_locks.setdefault(os.path.normcase(full), __import__('threading').Lock())
    with lk:
        where = 'recycle' if _recycle(full) else ''
        if not where:
            import shutil
            td = os.path.join(root, TRASH); os.makedirs(td, exist_ok=True)
            stem, ext = os.path.splitext(os.path.basename(full)) if not isdir else (os.path.basename(full), '')
            shutil.move(full, os.path.join(td, stem + time.strftime(' (удалён %Y-%m-%d %H-%M-%S)') + ext)); where = 'folder'
    _deleted(root, add=rel + ('/' if isdir else ''))
    for k in [k for k in _cats_ours if k == os.path.normcase(full) or k.startswith(os.path.normcase(full) + os.sep)]: _cats_ours.pop(k, None)
    p(time.strftime('%H:%M:%S'), 'Облако: удалено (' + ('в Корзину' if where == 'recycle' else 'в ' + TRASH) + ')', rel)
    return {'ok': True, 'where': where, 'dir': isdir}
def _was_deleted(root, f):
    rel = os.path.relpath(f, root).replace('\\', '/'); m = _deleted(root)
    return rel in m or any(k.endswith('/') and rel.startswith(k) for k in m)
def cats_versions(rel):
    _, f = cats_path(rel); vd = _verdir(f)
    if not os.path.isdir(vd): return {'items': []}
    stem, ext = os.path.splitext(os.path.basename(f)); meta = _vermeta(vd)
    cur = _mt(f) if os.path.isfile(f) else 0; out = []
    for x in sorted(os.listdir(vd), reverse=True):
        if not (x.startswith(stem + ' ') and x.endswith(ext) and len(x) == len(stem) + 20 + len(ext)): continue
        try: t = int(time.mktime(time.strptime(x[len(stem) + 1:len(stem) + 20], '%Y-%m-%d %H-%M-%S')) * 1000)
        except ValueError: continue
        out.append({'v': x, 'mtime': t, 'size': os.path.getsize(os.path.join(vd, x)), 'who': meta.get(x) or 'на компьютере', 'current': abs(t - cur) < 1000})
    return {'items': out}
def cats_ver_path(rel, v):
    _, f = cats_path(rel); stem, ext = os.path.splitext(os.path.basename(f))
    if not v or '/' in v or '\\' in v or v.startswith('.') or not (v.startswith(stem + ' ') and v.endswith(ext)): raise ValueError('нет такой версии')
    fv = os.path.join(_verdir(f), v)
    if not os.path.isfile(fv): raise FileNotFoundError('версии нет')
    return fv
_thumb_sem = __import__('threading').Semaphore(2)
def cats_thumb(rel, w):  # миниатюра JPEG из сведённой картинки PSD / PNG / JPEG; кэш рядом с мостом
    import hashlib
    _, f = cats_path(rel)
    if not os.path.isfile(f): raise FileNotFoundError('файла нет')
    w = max(64, min(int(w or 240), 512)); key = hashlib.sha1(f'{os.path.normcase(f)}|{_mt(f)}|{w}'.encode()).hexdigest()
    td = os.path.join(HERE, 'thumbs'); tf = os.path.join(td, key + '.jpg')
    if os.path.isfile(tf): return open(tf, 'rb').read()
    with _thumb_sem:
        from PIL import Image
        im0 = Image.open(f); im = im0; im.draft('RGB', (w * 2, w * 2))
        if im.mode in ('RGBA', 'LA', 'P', 'PA'):
            im = im.convert('RGBA'); bg = Image.new('RGB', im.size, (255, 255, 255)); bg.paste(im, mask=im.split()[3]); im = bg
        else: im = im.convert('RGB')
        im.thumbnail((w, w)); import io; b = io.BytesIO(); im.save(b, 'JPEG', quality=82); data = b.getvalue()
        im0.close()  # 10.12: файл не держим открытым
    try:
        os.makedirs(td, exist_ok=True); open(tf, 'wb').write(data)
        old = sorted((os.path.getmtime(os.path.join(td, x)), x) for x in os.listdir(td))
        for _, x in old[:-800]: os.remove(os.path.join(td, x))
    except Exception: pass
    return data
def cats_api(act, q, body, method, who):
    """«Облако» (папка на ПК). → (код, байты, тип, доп. заголовки). Тот же код гоняют тесты (tests/stub.py)."""
    rel = (q.get('p') or [''])[0]
    J = lambda code, o: (code, json.dumps(o, ensure_ascii=False).encode(), 'application/json', {})
    try:
        if act == '/files/list': return J(200, cats_list(rel))
        if act == '/files/stat':
            _, f = cats_path(rel)
            if not os.path.isfile(f): return J(404, {'error': 'файла нет'})
            return J(200, {'mtime': _mt(f), 'size': os.path.getsize(f)})
        if act == '/files/get':
            _, f = cats_path(rel)
            if not os.path.isfile(f): return J(404, {'error': 'файла нет'})
            return 200, open(f, 'rb').read(), 'application/octet-stream', {'X-Mtime': str(_mt(f)), 'Access-Control-Expose-Headers': 'X-Mtime'}
        if act == '/files/thumb':
            return 200, cats_thumb(rel, (q.get('w') or ['240'])[0]), 'image/jpeg', {'Cache-Control': 'max-age=86400'}
        if act == '/files/versions': return J(200, cats_versions(rel))
        if act == '/files/getver':
            fv = cats_ver_path(rel, (q.get('v') or [''])[0])
            return 200, open(fv, 'rb').read(), 'application/octet-stream', {}
        if act == '/files/put' and method == 'POST':
            code, o = cats_put(rel, body or b'', int((q.get('base') or ['0'])[0] or 0), (q.get('force') or ['0'])[0] == '1', who, (q.get('auto') or ['0'])[0] == '1'); return J(code, o)
        if act == '/files/mkdir' and method == 'POST':
            root, d = cats_path(rel); os.makedirs(d, exist_ok=True)
            rl = os.path.relpath(d, root).replace('\\', '/') + '/'
            if rl in _deleted(root): _deleted(root, drop=rl)
            return J(200, {'ok': True})
        if act == '/files/delete' and method == 'POST': return J(200, cats_delete(rel))
        return J(404, {'error': 'нет такой команды'})
    except FileNotFoundError as e: return J(404, {'error': str(e)})
    except ValueError as e: return J(400, {'error': str(e)})
    except Exception as e: p('Облако — ошибка:', act, e); return J(500, {'error': str(e)})

def subject_mod():
    global _subj
    if _subj is None:
        import importlib.util
        spec = importlib.util.spec_from_file_location('proyavka_subject', os.path.join(HERE, 'birefnet', 'subject.py'))
        _subj = importlib.util.module_from_spec(spec); spec.loader.exec_module(_subj)
    return _subj
def aiedit_matte(body, q):
    """10.12: AI Edit «PNG без фона» — мягкая альфа (BiRefNet matting) для ответа модели. На входе PNG/JPEG, на выходе сырые байты
    серого W×H (без PNG, чтобы плагину в Фотошопе не распаковывать). Зовут из Фотошопа (127.0.0.1:7862) и из Проявки (через /net/proxy)."""
    if not body: raise ValueError('пустая картинка')
    import io as _io
    from PIL import Image
    kind = (q.get('kind') or ['matting'])[0]
    png = subject_mod().run(MODEL_DIR, body, None, p, kind if kind in ('matting', 'general') else 'matting')
    return Image.open(_io.BytesIO(png)).convert('L').tobytes()
def subject_state(kind='general'):
    try: return subject_mod().status(MODEL_DIR, kind)
    except Exception as e: return {'status': 'error', 'note': str(e)}

REMOTE_ADDR = ''
TOKEN = token()
PREFIX = '/k/' + TOKEN

# ---------- 03.12 видеопамять: кто сколько занял (журнал), простаивающие нейросети отдают память ----------
VRAM = {'t': 0, 'used': 0, 'total': 0, 'apps': ''}
IDLE_UNLOAD = 10 * 60  # нейросеть моста, которую не трогали 10 мин, выгружается (снова грузится за ~1 с)
VRAM_TIGHT_MB = 4096   # 14.12: свободно меньше 4 ГБ — тесно (Стейблу нужен запас на генерацию)
IDLE_TIGHT = 60        # …тогда своё отдаю через минуту простоя
# 11.12: любой питон на видеокарте раньше подписывался «Stable/питон». Теперь по командной строке процесса — чей он (один раз на процесс).
_PY_WHO = {}
PY_KINDS = (('proyavka-bridge', 'мост (второй?)'), ('ideogram', 'Ideogram'), ('forge', 'Forge'), ('comfyui', 'ComfyUI'), ('sd-inpaint', 'Stable'), ('webui', 'Stable'), ('launch.py', 'Stable'), ('sdpult', 'пульт'))
def _py_label(pid):
    if pid in _PY_WHO: return _PY_WHO[pid]
    who = 'питон'
    try:
        r = subprocess.run(['powershell', '-NoProfile', '-Command', f'(Get-CimInstance Win32_Process -Filter "ProcessId={int(pid)}").CommandLine'],
                           capture_output=True, text=True, timeout=15, creationflags=0x08000000 if os.name == 'nt' else 0, stdin=subprocess.DEVNULL)
        cmd = (r.stdout or '').lower()
        for k, v in PY_KINDS:
            if k in cmd: who = v; break
    except Exception: pass
    if len(_PY_WHO) > 200: _PY_WHO.clear()
    _PY_WHO[pid] = who; return who
def _smi():
    exe = 'nvidia-smi'
    for c in (r'C:\Windows\System32\nvidia-smi.exe', r'C:\Program Files\NVIDIA Corporation\NVSMI\nvidia-smi.exe'):
        if os.path.exists(c): exe = c; break
    fl = 0x08000000 if os.name == 'nt' else 0
    r = subprocess.run([exe, '--query-gpu=memory.used,memory.total', '--format=csv,noheader,nounits'], capture_output=True, text=True, timeout=10, creationflags=fl)
    used, total = [int(x) for x in r.stdout.strip().splitlines()[0].split(',')]
    apps = ''
    try:
        r2 = subprocess.run([exe, '--query-compute-apps=pid,process_name,used_memory', '--format=csv,noheader,nounits'], capture_output=True, text=True, timeout=10, creationflags=fl)
        parts = []
        for ln in r2.stdout.strip().splitlines():
            pid, nm, mb = [x.strip() for x in ln.split(',', 2)]
            who = 'мост' if pid == str(os.getpid()) else __import__('ntpath').basename(nm).replace('.exe', '')
            py = who.lower() in ('python', 'pythonw')
            if py: who = _py_label(pid)
            key = who.lower()
            if not (mb.isdigit() or py or who == 'мост' or key.startswith(('proyavka', 'photoshop'))): continue  # Windows перечисляет всё подряд без цифр — оставляю важных
            who = {'proyavka': 'Проявка', 'photoshop': 'Фотошоп'}.get(key, who)
            item = who + (' ' + f'{int(mb) / 1024:.1f}' if mb.isdigit() else '')
            if item not in parts: parts.append(item)
        apps = ', '.join(parts)
    except Exception: pass
    return used, total, apps
def vram_line():
    if not VRAM['total']: return 'видеопамять: нет данных'
    return f"видеопамять: занято {VRAM['used'] / 1024:.1f} из {VRAM['total'] / 1024:.1f} ГБ" + (f" · {VRAM['apps']}" if VRAM['apps'] else '') + (f" · нейросети моста: {', '.join(sorted(_sessions))}" if _sessions else '')
def vram_watch():
    last_logged = 0; last_t = 0; was_low = False; fails = 0
    while True:
        try:
            u, t, a = _smi(); VRAM.update(t=time.time(), used=u, total=t, apps=a); fails = 0
            now = time.time(); low = t - u < 1536 or (was_low and t - u < 2560)  # «освободилась» — только когда свободно больше 2,5 ГБ, без дребезга
            # 11.12: «мало видеопамяти» — один раз, когда стало тесно, и «освободилась», когда отпустило (раньше — каждые 5 мин часами)
            if not last_t or abs(u - last_logged) >= 1536 or now - last_t > 1800 or low != was_low:
                p(time.strftime('%H:%M:%S'), ('⚠ мало видеопамяти — ' if low else ('видеопамять освободилась — ' if was_low else '')) + vram_line())
                last_logged = u; last_t = now; was_low = low
        except Exception as e:
            fails += 1
            if fails == 1: p(time.strftime('%H:%M:%S'), 'видеопамять: nvidia-smi не ответил —', e)
        try:  # idle networks give their memory back
            now = time.time()
            # 14.12: видеокарта почти полна (Стейбл + Фотошоп для заливки + Проявка) — свои нейросети отдаю через минуту простоя, а не через 10
            tight = bool(VRAM['total']) and VRAM['total'] - VRAM['used'] < VRAM_TIGHT_MB
            idle = IDLE_TIGHT if tight else IDLE_UNLOAD; why = 'видеокарта почти полна' if tight else 'простаивала'
            for nm in [n for n in list(_sessions) if now - _used.get(n, now) > idle]:
                with _lock:
                    if now - _used.get(nm, now) > idle and nm in _sessions:
                        del _sessions[nm]; __import__('gc').collect(); p(time.strftime('%H:%M:%S'), 'нейросеть', nm, 'выгружена —', why)
            if _subj is not None and hasattr(_subj, 'unload_idle'): _subj.unload_idle(idle, p)
        except Exception as e: p('выгрузка нейросетей:', e)
        try:
            with PSF['cv']: _psf_gc()
        except Exception: pass
        time.sleep(30)

# ---------- 10.12: Ideogram 4.6 на этом ПК — Проявка → мост → сервер Ideogram (127.0.0.1:7870, включается тумблером в пульте) ----------
# Правка словами по всему кадру ~1 мин; мост держит задание, Проявка спрашивает о нём раз в пару секунд (айпад через туннель не ждёт минуту на одном запросе).
IDEO_PORT = 7870
IDEO = {'jobs': {}, 'lock': __import__('threading').Lock()}
def _ideo_call(method, path, body=None, timeout=10):
    c = http.client.HTTPConnection('127.0.0.1', IDEO_PORT, timeout=timeout)  # напрямую, мимо туннеля
    try:
        c.request(method, path, body=body, headers={'Content-Type': 'application/json'} if body is not None else {})
        r = c.getresponse(); d = r.read()
        try: j = json.loads(d.decode('utf-8') or '{}')
        except Exception: j = {'error': d[:200].decode('utf-8', 'replace')}
        return r.status, j
    finally: c.close()
def ideo_ping():
    try: code, j = _ideo_call('GET', '/alive', timeout=4)
    except Exception: return {'up': False, 'state': 'off'}
    j = dict(j or {}); j['up'] = code == 200; return j
def _ideo_run(job):
    t0 = time.time()
    try:
        body = json.dumps({'image': job['img'], 'prompt': job['prompt'], 'snapback': job['snapback'], 'seed': job['seed']}).encode()
        job['img'] = None; job['state'] = 'run'; job['msg'] = 'Ideogram рисует…'
        code, j = _ideo_call('POST', '/edit', body, timeout=620)
        if job['state'] == 'cancel': return
        if code != 200 or not j.get('image'): raise RuntimeError(j.get('error') or f'сервер Ideogram ответил {code}')
        job['out'] = 'data:image/png;base64,' + j['image'].split(',', 1)[-1]; job['seconds'] = j.get('seconds'); job['seed'] = j.get('seed', job['seed'])
        job['state'] = 'done'; job['msg'] = 'готово'
        p(time.strftime('%H:%M:%S'), f'Ideogram: готово за {time.time() - t0:.0f} с', '«' + job['prompt'][:50] + '»', '·', job['who'])
    except Exception as e:
        if job['state'] != 'cancel': job['state'] = 'error'; job['msg'] = str(e)[:300]
        p(time.strftime('%H:%M:%S'), 'Ideogram — ошибка:', e)
def ideo_new(body, who):
    j = json.loads(body.decode('utf-8') or '{}')
    st = ideo_ping()
    if not st.get('up'): return 503, {'error': 'Ideogram выключен: включи его тумблером в пульте Stable Diffusion', 'state': 'off'}
    if st.get('state') == 'loading': return 503, {'error': 'Ideogram ещё загружается (около 2 минут после включения) — попробуй чуть позже', 'state': 'loading'}
    if st.get('state') == 'error': return 503, {'error': 'Ideogram не загрузился: ' + str(st.get('error') or '')[:200], 'state': 'error'}
    if not j.get('img') or not str(j.get('prompt') or '').strip(): return 400, {'error': 'нужны картинка и текст правки'}
    jid = secrets.token_hex(6); seed = j.get('seed')
    job = {'id': jid, 't': time.time(), 'img': j['img'], 'prompt': str(j['prompt'])[:2000], 'snapback': bool(j.get('snapback', True)),
           'seed': int(seed) if isinstance(seed, (int, float)) else None, 'state': 'wait', 'msg': 'в очереди…', 'out': None, 'who': who}
    with IDEO['lock']:
        now = time.time()
        for k in [k for k, x in IDEO['jobs'].items() if now - x['t'] > 1800]: IDEO['jobs'].pop(k, None)
        IDEO['jobs'][jid] = job
    __import__('threading').Thread(target=_ideo_run, args=(job,), daemon=True).start()
    p(time.strftime('%H:%M:%S'), 'Ideogram: задание', '«' + job['prompt'][:50] + '»', '· snapback' if job['snapback'] else '· без snapback', '·', who)
    return 200, {'id': jid}
def ideo_status(jid):
    j = IDEO['jobs'].get(jid)
    if not j: return 404, {'error': 'задание не найдено (мост перезапускался?)'}
    r = {'state': j['state'], 'msg': j['msg'], 'sec': round(time.time() - j['t'])}
    if j['state'] == 'done': r.update(img=j['out'], seconds=j.get('seconds'), seed=j.get('seed'))
    return 200, r

# ---------- 06.12: гензаливка Фотошопа — Проявка → мост → плагин «Заливка для Проявки» в Фотошопе → обратно ----------
# Проявка (iPad или ПК) кладёт задание через HTTPS-мост с ключом; плагин в Фотошопе забирает его по http://127.0.0.1:7862
# (только этот компьютер, без CORS — страницы в браузере ответы не прочитают), делает родную генеративную заливку
# и отдаёт варианты обратно. Картинки между мостом и плагином — сырые байты RGB (PNG разбирает Pillow, не плагин).
PS_PORT = 7862
PSF = {'jobs': {}, 'queue': [], 'seen': 0.0, 'ver': '', 'cv': __import__('threading').Condition()}
def _psf_alive(): return time.time() - PSF['seen'] < 30
def _psf_png2raw(data_url, mode):
    from PIL import Image
    import base64, io
    b = base64.b64decode(data_url.split(',', 1)[-1]); im = Image.open(io.BytesIO(b))
    if mode == 'L':  # маска: белое = залить; прозрачность (альфа) тоже считается
        if 'A' in im.getbands(): im = im.getchannel('A')
        im = im.convert('L')
    else: im = im.convert('RGB')
    return im.size, im.tobytes()
def _psf_raw2png(raw, w, h, comp):
    from PIL import Image
    import io
    im = Image.frombytes({3: 'RGB', 4: 'RGBA', 1: 'L'}[comp], (w, h), raw)
    if comp == 4: im = im.convert('RGB')
    o = io.BytesIO(); im.save(o, 'PNG', compress_level=1); return o.getvalue()
def _psf_gc():
    now = time.time()
    for k in [k for k, j in list(PSF['jobs'].items()) if now - j['t'] > 1800]: PSF['jobs'].pop(k, None)
    for j in list(PSF['jobs'].values()):  # 10.12: задание кончилось — исходный кадр (до 70 МБ на 3333×5000) больше не нужен
        if j['state'] in ('done', 'error', 'cancel') and j.get('rgb') and now - j.get('t_end', now) > 120: j['rgb'] = j['mask'] = b''
def psf_new(body):
    j = json.loads(body.decode('utf-8') or '{}')
    if not _psf_alive():
        return 503, {'error': 'Фотошоп не на связи: открой Фотошоп (в нём плагин «Заливка для Проявки»)', 'ps': False}
    (w, h), rgb = _psf_png2raw(j['img'], 'RGB'); (mw, mh), m = _psf_png2raw(j['mask'], 'L')
    if (mw, mh) != (w, h): return 400, {'error': 'маска и картинка разного размера'}
    jid = secrets.token_hex(6)
    r = [int(v) for v in (j.get('rect') or [0, 0, w, h])]; r[0] = max(0, min(w - 1, r[0])); r[1] = max(0, min(h - 1, r[1]))
    r[2] = max(1, min(w - r[0], r[2])); r[3] = max(1, min(h - r[1], r[3]))
    job = {'id': jid, 't': time.time(), 'prompt': str(j.get('prompt') or '')[:1000], 'w': w, 'h': h, 'rgb': rgb, 'mask': m, 'rect': r,
           'state': 'wait', 'msg': 'жду Фотошоп…', 'out': [], 'want': int(j.get('n') or 3), 'who': j.get('who', '')}
    with PSF['cv']:
        _psf_gc(); PSF['jobs'][jid] = job; PSF['queue'].append(jid); PSF['cv'].notify_all()
    p(time.strftime('%H:%M:%S'), f'Заливка Фотошопа: задание {w}×{h}', ('«' + job['prompt'][:40] + '»') if job['prompt'] else '(без слов)')
    return 200, {'id': jid}
def _psf_add(j, raw, x, y, w, h, comp, tw=0, th=0):
    """07.12: вариант (весь кадр или кусок со своим местом x,y) кладётся поверх исходного кадра и обрезается по рамке задания."""
    from PIL import Image
    import io
    base = Image.frombytes('RGB', (j['w'], j['h']), j['rgb'])
    v = Image.frombytes({3: 'RGB', 4: 'RGBA', 1: 'L'}[comp], (w, h), raw)
    if tw and th and (tw, th) != (w, h): v = v.resize((tw, th), Image.LANCZOS)
    if v.mode == 'RGBA': base.paste(v.convert('RGB'), (x, y), v.getchannel('A'))
    else: base.paste(v.convert('RGB'), (x, y))
    rx, ry, rw, rh = j['rect']; o = io.BytesIO(); base.crop((rx, ry, rx + rw, ry + rh)).save(o, 'PNG', compress_level=1)
    j['out'].append(o.getvalue())

# ---------- 11.12: пульт Стейбла с айпада — лампочки и тумблеры (Стейбл / Фотошоп для заливки / Ideogram) ----------
# Мост сам ничего не включает: он только передаёт нажатие тумблера в Проявке пульту на этом ПК (её рука, как щелчок в пульте).
PULT_DIR = os.path.join(os.path.dirname(HERE), 'sd-pult')
PULT_PORT = 7867
PREFS_DIR = os.path.join(HERE, 'prefs')
def prefs_api(name, method, body):  # 12.12: one JSON per name; the newer write (by its t) wins as a whole
    if not _re.fullmatch(r'[a-z0-9_-]{1,40}', name or ''): return 400, {'error': 'bad name'}
    fp = os.path.join(PREFS_DIR, name + '.json'); cur = {'v': None, 't': 0}
    try:
        with open(fp, encoding='utf-8') as fh: cur = json.load(fh)
    except Exception: pass
    if method == 'POST':
        try:
            j = json.loads(body.decode('utf-8') or '{}'); t = float(j.get('t') or 0)
            if t > float(cur.get('t') or 0):
                cur = {'v': j.get('v'), 't': t}; os.makedirs(PREFS_DIR, exist_ok=True)
                with open(fp + '.part', 'w', encoding='utf-8') as fh: json.dump(cur, fh, ensure_ascii=False)
                os.replace(fp + '.part', fp)
        except Exception as e:
            p('prefs:', e); return 500, {'error': str(e)}
    return 200, cur

GENLOG_DIR = os.path.join(HERE, 'genlog')
GENLOG_LOCK = __import__('threading').Lock()
def genlog_api(kind, body, who):  # 13.12 №236: журнал гензаливки — каждый прогон и что с ним стало, только на этом ПК (кадры под NDA)
    if kind not in ('start', 'run', 'end', 'check'): return 404, {'error': 'нет такого'}
    j = json.loads(body.decode('utf-8') or '{}'); sid = str(j.get('id') or '')
    if not _re.fullmatch(r'\d{8}-\d{6}-[0-9a-z]{1,8}', sid): return 400, {'error': 'bad id'}
    files = j.pop('files', None) or {}
    d = os.path.join(GENLOG_DIR, sid[:4] + '-' + sid[4:6], sid); os.makedirs(d, exist_ok=True); saved = []
    for name, url in files.items():
        if not _re.fullmatch(r'[a-z0-9_-]{1,40}\.(jpg|png)', name or '') or not isinstance(url, str) or ',' not in url: continue
        try:
            with open(os.path.join(d, name), 'wb') as fh: fh.write(__import__('base64').b64decode(url.split(',', 1)[1]))
            saved.append(name)
        except Exception as e: p('genlog file:', e)
    rec = {'kind': kind, 'at': time.strftime('%Y-%m-%d %H:%M:%S'), 'from': who, **j}
    if saved: rec['files'] = saved
    line = json.dumps(rec, ensure_ascii=False) + '\n'
    with GENLOG_LOCK:
        with open(os.path.join(d, 'events.jsonl'), 'a', encoding='utf-8') as fh: fh.write(line)
        with open(os.path.join(GENLOG_DIR, 'журнал.jsonl'), 'a', encoding='utf-8') as fh: fh.write(line)
    return 200, {'ok': True}

PULT_ACT = {('sd', '1'): '/api/on', ('sd', '0'): '/api/off', ('ps', '1'): '/api/ps/on', ('ps', '0'): '/api/ps/off',
            ('ideo', '1'): '/api/ideo/on', ('ideo', '0'): '/api/ideo/off',
            ('krea', '1'): '/api/krea/on', ('krea', '0'): '/api/krea/off', ('krea', 'win'): '/api/krea/studio'}
def pult_call(path, post=False, timeout=4):
    try: tok = open(os.path.join(PULT_DIR, 'pult.token'), encoding='utf-8').read().strip()
    except Exception: return None
    req = urllib.request.Request(f'http://127.0.0.1:{PULT_PORT}{path}', data=b'{}' if post else None, method='POST' if post else 'GET',
                                 headers={'X-Token': tok, 'Content-Type': 'application/json'})
    try: return json.loads(urllib.request.build_opener(urllib.request.ProxyHandler({})).open(req, timeout=timeout).read() or b'{}')  # мимо туннеля
    except Exception: return None
def pult_state():
    s = pult_call('/api/state')
    r = {'pult': s is not None, 'installed': os.path.isfile(os.path.join(PULT_DIR, 'sdpult.py')), 'vram': {'used': VRAM['used'], 'total': VRAM['total']}}
    if s:
        r.update(sd={'state': s.get('state'), 'model': s.get('model', ''), 'error': s.get('error', '')}, ps=s.get('ps'), ideo=s.get('ideo'), krea=s.get('krea'))
        if s.get('vram_total'): r['vram'] = {'used': s.get('vram_used'), 'total': s.get('vram_total')}
    else:  # пульт закрыт — лампочки всё равно горят по факту, только тумблеры не работают
        i = ideo_ping()
        r.update(sd={'state': 'on' if sd_running() else 'off'}, ps={'state': 'on' if _psf_alive() else 'off'},
                 ideo={'state': {'ready': 'on', 'busy': 'on', 'loading': 'starting'}.get(i.get('state'), 'off') if i.get('up') else 'off'})
        if krea_engine(): r['krea'] = {'state': 'on' if krea_up() else 'off'}
    return r
def pult_act(what, on, who):
    path = PULT_ACT.get((what, on))
    if not path: return 400, {'error': 'нет такого тумблера'}
    if pult_call(path, post=True, timeout=8) is None: return 503, {'error': 'пульт на ПК закрыт — открой его (кнопка «Открыть пульт»)'}
    p(time.strftime('%H:%M:%S'), 'Пульт:', {'sd': 'Стейбл', 'ps': 'Фотошоп для заливки', 'ideo': 'Ideogram', 'krea': 'Krea'}[what], {'1': 'включить', '0': 'выключить'}.get(on, 'открыть окно'), '· с', who)
    return 200, pult_state()
def pult_open(who):
    """Открыть окно пульта на ПК (сам пульт ничего не включает — Стейбл и остальное включаются только тумблерами)."""
    if pult_call('/api/state') is not None: return 200, {'ok': True, 'already': True}
    py = os.path.join(PULT_DIR, 'venv', 'Scripts', 'pythonw.exe'); src = os.path.join(PULT_DIR, 'sdpult.py')
    if not (os.path.isfile(py) and os.path.isfile(src)): return 404, {'error': 'пульт не найден рядом с мостом'}
    env = {k: v for k, v in os.environ.items() if k.upper() not in ('HTTPS_PROXY', 'HTTP_PROXY', 'NO_PROXY', 'ALL_PROXY')}
    subprocess.Popen([py, src], cwd=PULT_DIR, env=env, creationflags=0x00000008 | 0x00000200 | 0x08000000)
    p(time.strftime('%H:%M:%S'), 'Пульт: открываю окно пульта · с', who)
    return 200, {'ok': True}

# ---------- 11.12: айпад ↔ ПК вживую — кто где работает (в памяти моста) ----------
# Каждая Проявка раз в несколько секунд говорит: что открыто, давно ли трогали, есть ли неотправленное.
# Другая видит это и, если хозяйка перешла к ней, — та досылает правки, а эта подтягивает свежий файл.
PRES = {'devs': {}, 'lock': __import__('threading').Lock()}
def presence(body, who):
    try: j = json.loads((body or b'{}').decode('utf-8') or '{}')
    except Exception: j = {}
    now = time.time() * 1000; dev = str(j.get('dev') or '')[:40]
    with PRES['lock']:
        D = PRES['devs']
        for k in [k for k, v in D.items() if now - v['seen'] > 6 * 3600 * 1000]: D.pop(k, None)
        if dev:
            d = D.setdefault(dev, {'asks': []})
            for k in ('label', 'path', 'name', 'dirty', 'local', 'layer', 'view', 'mtime', 'size', 'home'): d[k] = j.get(k)
            d['seen'] = now; d['input'] = now - max(0, float(j.get('idle') or 0)); d['who'] = who
            ask, to = j.get('ask'), str(j.get('to') or '')
            if ask in ('save', 'flush') and to in D and to != dev:
                D[to]['asks'].append({'what': ask, 'from': dev, 'label': d.get('label') or who, 't': now})
                p(time.strftime('%H:%M:%S'), 'Связка:', d.get('label') or who, 'просит', D[to].get('label') or to, '— сохранить в облачную папку' if ask == 'save' else '— дослать правки')
            asks = [a for a in d['asks'] if now - a['t'] < 120000]; d['asks'] = []
        else: asks = []
        others = [dict({k: v for k, v in o.items() if k != 'asks'}, dev=k, seen_ago=int(now - o['seen']), input_ago=int(now - o['input']))
                  for k, o in D.items() if k != dev and now - o['seen'] < 10 * 60 * 1000]
    return {'others': others, 'asks': asks}

# 07.12: Фотошоп во время заливки разворачивался поверх Проявки. Был свёрнут — держим свёрнутым; забрал фокус — отдаём обратно.
def _ps_windows():
    import ctypes, ctypes.wintypes as wt
    u = ctypes.windll.user32; k = ctypes.windll.kernel32; res = []
    @ctypes.WINFUNCTYPE(ctypes.c_bool, wt.HWND, wt.LPARAM)
    def cb(hw, _l):
        if not u.IsWindowVisible(hw) or u.GetWindow(hw, 4): return True  # видимые и не «чьи-то» (диалоги)
        pid = wt.DWORD(); u.GetWindowThreadProcessId(hw, ctypes.byref(pid))
        hp = k.OpenProcess(0x1000, False, pid.value)
        if hp:
            buf = ctypes.create_unicode_buffer(520); n = wt.DWORD(520)
            if k.QueryFullProcessImageNameW(hp, 0, buf, ctypes.byref(n)) and buf.value.lower().endswith('photoshop.exe'): res.append(hw)
            k.CloseHandle(hp)
        return True
    u.EnumWindows(cb, 0); return res
def psf_guard(j):
    """07.12 (2): не сворачивать насильно (свёрнутый Фотошоп заливал очень долго, и его нельзя было открыть).
    Фотошоп выскочил поверх твоей программы — он уходит назад, под неё, без сворачивания, фокус — обратно.
    Не больше 3 раз за задание и только пока ты сама не открыла Фотошоп (тогда мост его не трогает)."""
    if os.name != 'nt': return
    try:
        import ctypes; u = ctypes.windll.user32
        u.GetForegroundWindow.restype = ctypes.c_void_p
        ws = [int(w or 0) for w in _ps_windows()]
        if not ws: return
        fg = u.GetForegroundWindow() or 0
        if fg in ws: return  # работаешь в самом Фотошопе — не мешаем
        moves = 0; end = None; n = 0; last = 0
        while moves < 3:
            if j['state'] != 'work' and end is None: end = time.time() + 2.5
            if (end and time.time() > end) or time.time() - j['t'] > 400: break
            if n % 10 == 0: ws = [int(w or 0) for w in _ps_windows()]
            n += 1
            cur = u.GetForegroundWindow() or 0
            if cur in ws and moves and (u.GetAsyncKeyState(0x01) & 0x8001): break  # ты сама щёлкнула по Фотошопу — оставляю его тебе
            if cur in ws:
                time.sleep(0.25)  # дать Фотошопу дорисовать, потом убрать назад
                for w in ws: u.SetWindowPos(ctypes.c_void_p(w), ctypes.c_void_p(1), 0, 0, 0, 0, 0x0001 | 0x0002 | 0x0010)  # HWND_BOTTOM, без размера/места/активации
                try: u.SetForegroundWindow(ctypes.c_void_p(fg))
                except Exception: pass
                moves += 1; j['hid'] = moves; last = time.time()
            time.sleep(0.12)
        if j.get('hid'): p(time.strftime('%H:%M:%S'), f'Заливка Фотошопа: Фотошоп выскакивал — убрала назад ({j["hid"]})')
    except Exception as e: p('Заливка Фотошопа: окно —', e)

def psf_status(jid, since):
    j = PSF['jobs'].get(jid)
    if not j: return 404, {'error': 'задание потерялось (мост перезапускался?)'}
    import base64
    out = ['data:image/png;base64,' + base64.b64encode(b).decode() for b in j['out'][since:]]
    return 200, {'state': j['state'], 'msg': j['msg'], 'n': len(j['out']), 'new': out, 'ps': _psf_alive(), 'info': j.get('info')}
def psf_cancel(jid):
    j = PSF['jobs'].get(jid)
    if j and j['state'] in ('wait', 'work'):
        j['state'] = 'cancel'; j['msg'] = 'остановлено'; j['t_end'] = time.time()
        with PSF['cv']:
            if jid in PSF['queue']: PSF['queue'].remove(jid)
    return 200, {'ok': True}

class PSH(BaseHTTPRequestHandler):  # только для плагина в Фотошопе на этом же ПК
    protocol_version = 'HTTP/1.1'
    timeout = 120  # 10.12: молчащее соединение закрывается, поток не висит вечно
    def log_message(self, fmt, *a): pass
    def reply(self, code, body=b'', ctype='application/json'):
        if isinstance(body, (dict, list)): body = json.dumps(body, ensure_ascii=False).encode()
        self.send_response(code); self.send_header('Content-Type', ctype); self.send_header('Content-Length', str(len(body))); self.end_headers()
        if body: self.wfile.write(body)
    def do_GET(self): self.go()
    def do_POST(self): self.go()
    def go(self):
        if self.headers.get('Origin', '').startswith('http'):  # страницы браузера сюда не пускаем
            return self.reply(403, {'error': 'только для плагина'})
        u = urllib.parse.urlsplit(self.path); path = u.path; q = urllib.parse.parse_qs(u.query)
        n = int(self.headers.get('Content-Length') or 0); body = self.rfile.read(n) if n else b''
        if path == '/aiedit/matte':  # 10.12: AI Edit в Фотошопе — «PNG без фона»
            try: return self.reply(200, aiedit_matte(body, q), 'application/octet-stream')
            except Exception as e: p('AI Edit, PNG без фона — ошибка:', e); return self.reply(500, {'error': str(e)})
        if path == '/psfill/alive':  # 07.12: для пульта — только смотрит, плагином не считается
            return self.reply(200, {'ps': _psf_alive(), 'ver': PSF['ver'], 'busy': bool(PSF['queue'])})
        if path == '/psfill/closeall':  # 07.12: перед выключением Фотошопа — плагин закрывает все документы без сохранения
            with PSF['cv']: PSF['closeall'] = time.time(); PSF['cv'].notify_all()
            return self.reply(200, {'ok': True, 'ps': _psf_alive()})
        if not _psf_alive(): p('Заливка Фотошопа: плагин на связи (' + path.rsplit('/', 1)[-1] + ')')
        PSF['seen'] = time.time()
        if path == '/psfill/hello':
            PSF['ver'] = (q.get('v') or [''])[0]; return self.reply(200, {'ok': True, 'bridge': True})
        if path == '/psfill/next':  # долгий опрос: задание или 204 через ~20 с
            t_end = time.time() + min(25, float((q.get('wait') or ['20'])[0]))
            with PSF['cv']:
                while not PSF['queue'] and not PSF.get('closeall') and time.time() < t_end:
                    PSF['cv'].wait(max(0.1, t_end - time.time())); PSF['seen'] = time.time()
                ca = PSF.get('closeall'); PSF['closeall'] = 0
                jid = None if ca else (PSF['queue'].pop(0) if PSF['queue'] else None)
            if ca and time.time() - ca < 60: return self.reply(200, {'closeAll': True})
            PSF['seen'] = time.time()
            j = jid and PSF['jobs'].get(jid)
            if not j: return self.reply(204)
            j['state'] = 'work'; j['msg'] = 'Фотошоп взял задание…'
            __import__('threading').Thread(target=psf_guard, args=(j,), daemon=True).start()
            return self.reply(200, {'id': j['id'], 'prompt': j['prompt'], 'w': j['w'], 'h': j['h'], 'want': j['want'], 'rect': j['rect']})
        parts = path.strip('/').split('/')
        if len(parts) != 3 or parts[0] != 'psfill': return self.reply(404, {})
        act, jid = parts[1], parts[2]
        if act == 'spy':  # запись событий Фотошопа для настройки (какой запрос шлёт ручная заливка, переключение вариантов)
            try:
                with open(os.path.join(HERE, 'psfill-spy.jsonl'), 'ab') as f: f.write(body[:400000].rstrip() + b'\n')
            except Exception as e: p('psfill spy:', e)
            return self.reply(200, {'ok': True})
        j = PSF['jobs'].get(jid)
        if not j: return self.reply(404, {'error': 'нет такого задания'})
        if act in ('img', 'mask', 'put') and not j.get('rgb'): return self.reply(410, {'error': 'задание уже закрыто'})
        if act == 'img': return self.reply(200, j['rgb'], 'application/octet-stream')
        if act == 'mask': return self.reply(200, j['mask'], 'application/octet-stream')
        if act == 'state':  # ход работы и отмена: плагин спрашивает, не остановили ли
            try: m = json.loads(body.decode('utf-8') or '{}')
            except Exception: m = {}
            if j['state'] == 'work' and m.get('msg'): j['msg'] = str(m['msg'])[:200]
            if m.get('info'): j['info'] = m['info']
            return self.reply(200, {'state': j['state']})
        if act == 'put':  # один вариант: сырые байты RGB(A) w×h
            try:
                g = lambda k, d=0: int(float((q.get(k) or [d])[0]))
                w = g('w'); h = g('h'); comp = g('c', 3)
                if len(body) != w * h * comp: raise ValueError(f'пришло {len(body)} байт вместо {w * h * comp}')
                _psf_add(j, body, g('x'), g('y'), w, h, comp, g('tw'), g('th'))
                if j['state'] == 'work': j['msg'] = f'готово вариантов: {len(j["out"])}'
                return self.reply(200, {'ok': True, 'state': j['state']})
            except Exception as e: return self.reply(400, {'error': str(e)})
        if act == 'done':
            if j['state'] == 'work':
                j['state'] = 'done' if j['out'] else 'error'; j['msg'] = 'готово' if j['out'] else 'Фотошоп не вернул картинку'
            j['t_end'] = time.time()
            p(time.strftime('%H:%M:%S'), f'Заливка Фотошопа: готово, вариантов {len(j["out"])}, {time.time() - j["t"]:.0f} с')
            return self.reply(200, {'ok': True})
        if act == 'fail':
            try: m = json.loads(body.decode('utf-8') or '{}')
            except Exception: m = {}
            if j['state'] != 'cancel': j['state'] = 'error'; j['msg'] = str(m.get('error') or 'ошибка в Фотошопе')[:400]
            j['t_end'] = time.time()
            p(time.strftime('%H:%M:%S'), 'Заливка Фотошопа: ошибка —', j['msg'])
            return self.reply(200, {'ok': True})
        return self.reply(404, {})

def psf_serve():
    for i in range(30):  # старый мост при перезапуске может ещё держать порт
        try:
            s = Server(('127.0.0.1', PS_PORT), PSH)
            p(time.strftime('%H:%M:%S'), f'Заливка Фотошопа: жду плагин на 127.0.0.1:{PS_PORT}')
            s.serve_forever(); return
        except OSError as e:
            if i == 29: p('Заливка Фотошопа: порт', PS_PORT, 'занят —', e); return
            time.sleep(1)

# ---------- 31.12: Krea-студия на айпаде — окно открывается там, рисует этот ПК ----------
# ComfyUI со студией слушает только сам ПК (127.0.0.1:8188). Мост отдаёт её айпаду своим защищённым адресом: …/k/<ключ>/krea/.
# Студия зовёт свои адреса от корня (/krea/…, /view, /ws), ключа в них нет — поэтому страница студии ставит печеньку,
# и дальше эти адреса пускаются по ней. Наружу видны только адреса, нужные студии, остальное в ComfyUI закрыто.
KREA_PORT = 8188
KREA_COOKIE = __import__('hmac').new(TOKEN.encode(), b'krea-studio', 'sha256').hexdigest()
KREA_PATHS = _re.compile(r'/krea(-pc)?/|/(view|upload/image|ws|queue|interrupt|free)$|/history/[\w-]+$')
KREA_RUN = {'t': 0, 'want': '', 'err': ''}
def krea_up():
    try: socket.create_connection(('127.0.0.1', KREA_PORT), timeout=0.6).close(); return True
    except OSError: return False
def krea_engine():
    """krea-engine.ps1 — путь записан в настройках пульта; нет его — Krea на этом ПК не стоит."""
    try: f = json.load(open(os.path.join(PULT_DIR, 'pult-config.json'), encoding='utf-8-sig')).get('krea') or ''
    except Exception: f = ''
    return f if f and os.path.isfile(f) else ''
def krea_state():
    up = krea_up(); k = (pult_call('/api/state') or {}).get('krea') or {}; st = 'on' if up else 'off'; err = ''
    if k.get('state') in ('starting', 'stopping'): st = k['state']
    elif KREA_RUN['want'] == 'on' and not up:
        if time.time() - KREA_RUN['t'] < 180: st = 'starting' if k.get('state') != 'error' else 'error'
        else: st, err = 'error', 'Не запустилась за 3 минуты.'
    elif KREA_RUN['want'] == 'off' and up and time.time() - KREA_RUN['t'] < 60: st = 'stopping'
    if k.get('state') == 'error' and not up: st, err = 'error', k.get('error') or err
    if st == 'on' and KREA_RUN['want'] == 'on': KREA_RUN['want'] = ''
    if st == 'off': KREA_RUN['want'] = ''
    return {'state': st, 'error': err, 'installed': bool(k) or up or bool(krea_engine()), 'vram': {'used': VRAM['used'], 'total': VRAM['total']}}
def krea_power(on, who):
    """Только по её нажатию. Пульт открыт — через него (его лампочка идёт в ногу), закрыт — тем же krea-engine.ps1 напрямую."""
    KREA_RUN.update(t=time.time(), want='on' if on else 'off')
    p(time.strftime('%H:%M:%S'), 'Krea:', 'включить' if on else 'выключить', '· с', who)
    if (pult_call('/api/state') or {}).get('krea') and pult_call('/api/krea/' + ('on' if on else 'off'), post=True, timeout=8) is not None: return 200, krea_state()
    f = krea_engine()
    if not f: KREA_RUN['want'] = ''; return 404, {'error': 'Krea на этом ПК не нашлась'}
    env = {k: v for k, v in os.environ.items() if k.upper() not in ('HTTPS_PROXY', 'HTTP_PROXY', 'NO_PROXY', 'ALL_PROXY')}
    subprocess.Popen(['powershell.exe', '-NoProfile', '-ExecutionPolicy', 'Bypass', '-WindowStyle', 'Hidden', '-File', f, '-Quiet'] + ([] if on else ['-Stop']),
                     cwd=os.path.dirname(f), env=env, creationflags=0x00000200 | 0x08000000)
    return 200, krea_state()

KREA_PAGE = """<!doctype html><html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Krea студия</title><meta name="apple-mobile-web-app-capable" content="yes"><meta name="apple-mobile-web-app-title" content="Krea"><meta name="theme-color" content="#1c1c1f">
<style>html,body{height:100%;margin:0}body{background:#171719;color:#f1f0f2;font:17px/1.5 system-ui,sans-serif;display:grid;place-items:center}
.c{text-align:center;max-width:440px;padding:24px}.l{width:72px;height:72px;border-radius:20px;margin:0 auto 20px;background:#ff78b6;color:#34091e;font-weight:800;font-size:36px;display:grid;place-items:center}
.w .l{animation:p 1.6s ease-in-out infinite}@keyframes p{50%{opacity:.55}}h1{font-size:22px;margin:0 0 6px}p{color:#b3b1b8;margin:0 0 22px}
button{font:inherit;font-weight:600;min-height:52px;padding:0 34px;border:0;border-radius:14px;background:#ff78b6;color:#34091e}[hidden]{display:none!important}</style></head>
<body><div class="c" id="c"><div class="l">K</div><h1 id="t">Спрашиваю у компьютера…</h1><p id="s"></p><button id="b" hidden>Включить Krea</button></div><script>
const $=i=>document.getElementById(i);let miss=0;
function show(w,t,s,b){$('c').className='c'+(w?' w':'');$('t').textContent=t;$('s').textContent=s;$('b').hidden=!b;}
async function tick(){try{const r=await fetch('/krea-pc/state',{cache:'no-store'});if(!r.ok)throw 0;const j=await r.json();miss=0;
if(j.state==='on'){const i=await fetch('/krea/api/info',{cache:'no-store'});if(i.ok){location.reload();return;}show(1,'Включаю Krea…','Ещё немного, загружаются узлы.');}
else if(j.state==='starting')show(1,'Включаю Krea…','Обычно до минуты. Студия откроется сама.');
else if(j.state==='stopping')show(1,'Выключаю Krea…','');
else if(!j.installed)show(0,'Krea не нашлась','На этом компьютере её нет.');
else{const v=j.vram||{},hot=v.total&&v.total-v.used<14000;show(0,j.state==='error'?'Krea не запустилась':'Krea выключена',(j.error?j.error+' ':'')+(hot?'Видеокарта сейчас занята: '+(v.used/1024).toFixed(0)+' из '+(v.total/1024).toFixed(0)+' ГБ. Стейбл и Ideogram лучше сначала выключить.':'Рисовать будет видеокарта компьютера.'),1);}
}catch(e){if(++miss>2)show(0,'Компьютер не отвечает','Он включён? Если VPN перехватил связь, выключи его на айпаде.');}
setTimeout(tick,2000);}
$('b').onclick=async()=>{show(1,'Включаю Krea…','Обычно до минуты. Студия откроется сама.');try{await fetch('/krea-pc/on',{method:'POST'});}catch(e){}};tick();
</script></body></html>"""

def _krea_reply(h, code, body, ctype='application/json', extra=()):  # без CORS: чужим страницам отсюда ничего не видно
    h.send_response(code); h.send_header('Content-Type', ctype); h.send_header('Content-Length', str(len(body)))
    for k, v in extra: h.send_header(k, v)
    h.end_headers()
    if h.command != 'HEAD': h.wfile.write(body)
def krea_http(h, path, keyed):
    """path — без ключа. Вернёт False, если это не адрес студии или нет ни ключа, ни печеньки."""
    u = urllib.parse.urlsplit(path)
    if not (KREA_PATHS.match(u.path) or (keyed and u.path == '/krea')): return False
    if not keyed:
        c = _re.search(r'(?:^|;\s*)krea_key=(\w+)', h.headers.get('Cookie') or '')
        if not c or not secrets.compare_digest(c.group(1), KREA_COOKIE): return False
    who = 'этот ПК' if h.client_address[0] in ('127.0.0.1', '::1') else 'iPad'
    page = u.path in ('/krea', '/krea/')
    ck = [('Set-Cookie', f'krea_key={KREA_COOKIE}; Path=/; Max-Age=31536000; Secure; HttpOnly; SameSite=Strict'), ('Cache-Control', 'no-store'), ('Referrer-Policy', 'no-referrer')] if page else []
    if u.path == '/ws' and (h.headers.get('Upgrade') or '').lower() == 'websocket': krea_ws(h, path); return True
    n = int(h.headers.get('Content-Length') or 0)
    if n > 120000000: h.close_connection = True; _krea_reply(h, 413, b'{"error":"too big"}'); return True
    body = h.rfile.read(n) if n else None
    if u.path.startswith('/krea-pc/'):
        act = u.path[9:]
        if act == 'state': code, r = 200, krea_state()
        elif act in ('on', 'off') and h.command == 'POST': code, r = krea_power(act == 'on', who)
        else: code, r = 404, {'error': 'нет такого'}
        _krea_reply(h, code, json.dumps(r, ensure_ascii=False).encode(), extra=[('Cache-Control', 'no-store')]); return True
    try:
        c = http.client.HTTPConnection('127.0.0.1', KREA_PORT, timeout=900)
        hd = {k: h.headers[k] for k in ('Content-Type', 'Range', 'If-None-Match', 'If-Modified-Since') if h.headers.get(k)}
        c.request(h.command, '/krea/' if page else path, body=body, headers=hd)
        r = c.getresponse(); data = r.read(); c.close()
        _krea_reply(h, r.status, data, r.getheader('Content-Type') or 'application/json',
                    ck or [(k, r.getheader(k)) for k in ('Cache-Control', 'ETag', 'Last-Modified', 'Content-Range') if r.getheader(k)])
    except (ConnectionError, socket.timeout, http.client.HTTPException) as e:
        if isinstance(e, (BrokenPipeError, ssl.SSLError)): raise
        if page: _krea_reply(h, 200, KREA_PAGE.encode(), 'text/html; charset=utf-8', ck)
        else: _krea_reply(h, 502, json.dumps({'error': 'Krea выключена'}, ensure_ascii=False).encode(), extra=[('X-Krea', 'off')])
    return True
def krea_ws(h, path):
    """Живой ход рисования: рукопожатие и дальше байты туда-сюда. Всё в одном потоке — TLS-сокет не любит чтение и запись из двух."""
    import select
    h.close_connection = True; c = h.connection
    try: up = socket.create_connection(('127.0.0.1', KREA_PORT), timeout=10)
    except OSError: _krea_reply(h, 502, b'{"error":"off"}'); return
    try:
        up.sendall((f'GET {path} HTTP/1.1\r\nHost: 127.0.0.1:{KREA_PORT}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n' + ''.join(
            f'{k}: {h.headers[k]}\r\n' for k in ('Sec-WebSocket-Key', 'Sec-WebSocket-Version', 'Sec-WebSocket-Extensions', 'Sec-WebSocket-Protocol') if h.headers.get(k)) + '\r\n').encode('latin-1'))
        # айпад уснул или ушёл из сети — система заметит сама за минуту, соединение закроется
        c.setsockopt(socket.SOL_SOCKET, socket.SO_KEEPALIVE, 1)
        if hasattr(socket, 'SIO_KEEPALIVE_VALS'):
            try: c.ioctl(socket.SIO_KEEPALIVE_VALS, (1, 30000, 5000))
            except (OSError, AttributeError): pass
        c.settimeout(30); up.settimeout(30)
        while True:
            pend = getattr(c, 'pending', lambda: 0)()
            r = [c] if pend else select.select([c, up], [], [], 60)[0]
            if c in r:
                d = c.recv(65536)
                if not d: return
                up.sendall(d)
            if up in r:
                d = up.recv(65536)
                if not d: return
                c.sendall(d)
    except (OSError, ValueError): pass
    finally:
        try: up.close()
        except OSError: pass

class H(BaseHTTPRequestHandler):
    protocol_version = 'HTTP/1.1'
    timeout = 300  # 10.12: молчащее соединение (iPad ушёл из сети) закрывается; на время генерации не влияет — это ожидание только от клиента
    def log_message(self, fmt, *a): pass
    def cors(self):
        o = self.headers.get('Origin') or '*'
        self.send_header('Access-Control-Allow-Origin', o); self.send_header('Vary', 'Origin')
        self.send_header('Access-Control-Allow-Methods', 'GET, POST, OPTIONS')
        self.send_header('Access-Control-Allow-Headers', self.headers.get('Access-Control-Request-Headers') or 'Content-Type')
        self.send_header('Access-Control-Allow-Private-Network', 'true'); self.send_header('Access-Control-Max-Age', '600')
    def reply(self, code, body=b'', ctype='application/json'):
        if code >= 400 and '/files/' in self.path:  # 29.11: ошибки «Катов» видны в логе (без ключа)
            try: p(time.strftime('%H:%M:%S'), 'Облако:', self.command, self.path.replace(TOKEN, '…').split('?')[0][-30:], '→', code, body[:120].decode('utf-8', 'replace'), '· с', self.client_address[0])
            except Exception: pass
        self.send_response(code); self.cors(); self.send_header('Content-Type', ctype); self.send_header('Content-Length', str(len(body))); self.end_headers()
        if body: self.wfile.write(body)
    def do_OPTIONS(self):
        self.send_response(204); self.cors(); self.send_header('Content-Length', '0'); self.end_headers()
    def do_GET(self): self.forward()
    def do_POST(self): self.forward()
    def forward(self):
        if self.path.startswith('/local/config'):  # the PC version of «Проявка» on this same computer learns the bridge address
            if self.client_address[0] in ('127.0.0.1', '::1'):
                return self.reply(200, json.dumps({'base': f'https://127.0.0.1:{PORT}{PREFIX}'}).encode())
            return self.reply(403, b'{}')
        keyed = self.path.startswith(PREFIX + '/')
        if krea_http(self, self.path[len(PREFIX):] if keyed else self.path, keyed): return  # 31.12: Krea-студия на айпаде
        if not keyed:
            return self.reply(403, json.dumps({'error': 'нужен адрес с ключом моста'}, ensure_ascii=False).encode())
        path = self.path[len(PREFIX):]
        if path == '/bridge/ping':
            return self.reply(200, json.dumps({'ok': True, 'host': socket.gethostname(), 'ml': True, 'remote': REMOTE_ADDR, 'vram': {'used': VRAM['used'], 'total': VRAM['total']}, 'net': bool(os.environ.get('HTTPS_PROXY') or os.environ.get('https_proxy')), 'subject': subject_state(), 'matting': subject_state('matting'), 'cats': 3, 'lama': direct_state('lama'), 'psfill': _psf_alive(), 'pult': 1, 'presence': 1, 'prefs': 1, 'genlog': 1, 'krea': 1}, ensure_ascii=False).encode())
        if path == '/proyavka/note':  # 03.12: Проявка сообщает о сбое видеочасти — в журнал вместе с видеопамятью
            n = int(self.headers.get('Content-Length') or 0); body = self.rfile.read(min(n, 4000)) if n else b''
            try:
                j = json.loads(body.decode('utf-8', 'replace') or '{}'); txt = str(j.get('what', ''))[:600]
                who = 'этот ПК' if self.client_address[0] in ('127.0.0.1', '::1') else 'iPad'
                try: u, t, a = _smi(); VRAM.update(t=time.time(), used=u, total=t, apps=a)
                except Exception: pass
                p(time.strftime('%H:%M:%S'), f'Проявка ({who}) сообщает: {txt} · {vram_line()}')
            except Exception as e: p('note:', e)
            return self.reply(200, b'{"ok":true}')
        if path == '/proyavka/sdstart':
            try: st = sd_start(); return self.reply(200, json.dumps({'state': st}).encode())
            except Exception as e: return self.reply(500, json.dumps({'error': str(e)}, ensure_ascii=False).encode())
        if path == '/proyavka/sdpreset':
            try: r = sd_preset()
            except Exception as e: p('Промпт SD Inpaint — ошибка:', e); r = None
            return self.reply(200 if r else 404, json.dumps(r or {'error': 'не нашла настройки плагина SD Inpaint'}, ensure_ascii=False).encode())
        if path.startswith('/psfill/'):  # 06.12: гензаливка Фотошопа (см. PSF выше)
            n = int(self.headers.get('Content-Length') or 0); body = self.rfile.read(n) if n else b''
            try:
                pp = urllib.parse.urlsplit(path); seg = pp.path.strip('/').split('/'); qq = urllib.parse.parse_qs(pp.query)
                if seg[1:2] == ['ping']: code, r = 200, {'ps': _psf_alive(), 'ver': PSF['ver']}
                elif seg[1:2] == ['job'] and len(seg) == 2 and self.command == 'POST': code, r = psf_new(body)
                elif seg[1:2] == ['job'] and len(seg) == 3: code, r = psf_status(seg[2], int((qq.get('since') or ['0'])[0]))
                elif seg[1:2] == ['cancel'] and len(seg) == 3: code, r = psf_cancel(seg[2])
                else: code, r = 404, {'error': 'нет такого'}
            except Exception as e:
                p('Заливка Фотошопа — ошибка:', e); code, r = 500, {'error': str(e)}
            return self.reply(code, json.dumps(r, ensure_ascii=False).encode())
        if path.startswith('/ideo/'):  # 10.12: Ideogram на этом ПК (см. IDEO выше)
            n = int(self.headers.get('Content-Length') or 0); body = self.rfile.read(n) if n else b''
            try:
                seg = urllib.parse.urlsplit(path).path.strip('/').split('/')
                who = 'этот ПК' if self.client_address[0] in ('127.0.0.1', '::1') else 'iPad'
                if seg[1:2] == ['ping']: code, r = 200, ideo_ping()
                elif seg[1:2] == ['job'] and len(seg) == 2 and self.command == 'POST': code, r = ideo_new(body, who)
                elif seg[1:2] == ['job'] and len(seg) == 3: code, r = ideo_status(seg[2])
                elif seg[1:2] == ['cancel'] and len(seg) == 3:
                    j = IDEO['jobs'].get(seg[2])
                    if j and j['state'] in ('wait', 'run'): j['state'] = 'cancel'; j['msg'] = 'отменено'
                    code, r = 200, {'ok': True}
                else: code, r = 404, {'error': 'нет такого'}
            except Exception as e:
                p('Ideogram — ошибка:', e); code, r = 500, {'error': str(e)}
            return self.reply(code, json.dumps(r, ensure_ascii=False).encode())
        if path.startswith('/genlog/'):  # 13.12 №236: журнал гензаливки (см. GENLOG_DIR)
            n = int(self.headers.get('Content-Length') or 0)
            if n > 60000000: return self.reply(413, b'{"error":"too big"}')
            body = self.rfile.read(n) if n else b''
            who = 'этот ПК' if self.client_address[0] in ('127.0.0.1', '::1') else 'iPad'
            try: code, r = genlog_api(urllib.parse.urlsplit(path).path[len('/genlog/'):], body, who)
            except Exception as e: p('Журнал гензаливки — ошибка:', e); code, r = 500, {'error': str(e)}
            return self.reply(code, json.dumps(r, ensure_ascii=False).encode())
        if path.startswith('/prefs/'):  # 12.12: общие настройки Проявки для айпада и ПК (пресеты Софт-фокуса)
            n = int(self.headers.get('Content-Length') or 0)
            if n > 200000: return self.reply(413, b'{"error":"too big"}')
            body = self.rfile.read(n) if n else b''
            code, r = prefs_api(urllib.parse.urlsplit(path).path[len('/prefs/'):], self.command, body)
            return self.reply(code, json.dumps(r, ensure_ascii=False).encode())
        if path.startswith('/pult/') or path == '/presence':  # 11.12: лампочки и тумблеры пульта; айпад ↔ ПК вживую
            n = int(self.headers.get('Content-Length') or 0); body = self.rfile.read(min(n, 20000)) if n else b''
            who = 'этот ПК' if self.client_address[0] in ('127.0.0.1', '::1') else 'iPad'
            try:
                u = urllib.parse.urlsplit(path); qq = urllib.parse.parse_qs(u.query)
                if u.path == '/presence': code, r = 200, presence(body, who)
                elif u.path == '/pult/state': code, r = 200, pult_state()
                elif u.path == '/pult/act' and self.command == 'POST': code, r = pult_act((qq.get('what') or [''])[0], (qq.get('on') or [''])[0], who)
                elif u.path == '/pult/open' and self.command == 'POST': code, r = pult_open(who)
                else: code, r = 404, {'error': 'нет такого'}
            except Exception as e:
                p('Пульт/связка — ошибка:', e); code, r = 500, {'error': str(e)}
            return self.reply(code, json.dumps(r, ensure_ascii=False).encode())
        if path.startswith('/proyavka/subject'):
            n = int(self.headers.get('Content-Length') or 0); body = self.rfile.read(n) if n else b''
            try:
                q = urllib.parse.parse_qs(urllib.parse.urlsplit(path).query); size = int((q.get('size') or ['0'])[0]) or None
                return self.reply(200, subject_mod().run(MODEL_DIR, body, size, p, (q.get('kind') or ['general'])[0]), 'image/png')
            except Exception as e:
                p('Выделение объекта — ошибка:', e); return self.reply(500, json.dumps({'error': str(e)}, ensure_ascii=False).encode())
        n = int(self.headers.get('Content-Length') or 0); body = self.rfile.read(n) if n else None
        if path.startswith('/files/'):  # «Облако» — рабочая папка на ПК
            u = urllib.parse.urlsplit(path)
            code, data, ctype, hd = cats_api(u.path, urllib.parse.parse_qs(u.query), body, self.command, 'этого ПК' if self.client_address[0] in ('127.0.0.1', '::1') else 'iPad')
            if not hd: return self.reply(code, data, ctype)
            self.send_response(code); self.cors(); self.send_header('Content-Type', ctype); self.send_header('Content-Length', str(len(data)))
            for k, v in hd.items(): self.send_header(k, v)
            self.end_headers(); self.wfile.write(data); return
        if path.startswith('/plugin/'):
            parts = [urllib.parse.unquote(x) for x in path.split('?')[0].split('/')[2:]]
            pid = parts[0] if parts else ''
            if pid not in PLUGIN_IDS: return self.reply(404, b'{}')
            if len(parts) == 2 and parts[1] == 'manifest':
                m = plugin_manifest(pid)
                return self.reply(200 if m else 404, json.dumps(m or {'error': 'плагин не установлен'}, ensure_ascii=False).encode())
            if len(parts) == 3 and parts[1] == 'file' and parts[2] in PLUGIN_FILES:
                d = plugin_dir(pid); f = d and os.path.join(d, parts[2])
                if not f or not os.path.isfile(f): return self.reply(404, b'{}')
                ct = {'html': 'text/html', 'js': 'text/javascript', 'json': 'application/json'}[parts[2].rsplit('.', 1)[1]]
                return self.reply(200, open(f, 'rb').read(), ct + '; charset=utf-8')
            if len(parts) == 3 and parts[1] == 'storage' and parts[2] in UXP_STORE_KEYS.get(pid, ()):
                try: r = uxp_storage(pid, parts[2])
                except Exception as e: p('Хранилище плагина — ошибка:', e); r = None
                return self.reply(200 if r else 404, json.dumps(r or {'error': 'нет такой записи у плагина'}, ensure_ascii=False).encode())
            if len(parts) == 3 and parts[1] == 'data' and _re.fullmatch(r'[\w.-]+\.(json|jsonl|txt)', parts[2]):
                f = os.path.join(plugin_data_dir(pid), parts[2])
                if self.command == 'POST':
                    open(f + '.part', 'wb').write(body or b''); os.replace(f + '.part', f); return self.reply(200, b'{"ok":true}')
                if not os.path.isfile(f): return self.reply(404, b'{}')
                return self.reply(200, open(f, 'rb').read(), 'text/plain; charset=utf-8')
            return self.reply(404, b'{}')
        if path == '/net/proxy':
            code, data, ct, final = net_proxy(self, body)
            self.send_response(code); self.cors(); self.send_header('Content-Type', ct); self.send_header('Content-Length', str(len(data)))
            if code == 599: self.send_header('X-Proxy-Error', '1')
            self.send_header('Access-Control-Expose-Headers', 'X-Proxy-Error'); self.end_headers(); self.wfile.write(data); return
        if path.startswith('/proyavka/meta/'):
            name = path.rsplit('/', 1)[-1]
            try:
                ss = ort_session(name)
                return self.reply(200, json.dumps({'inputs': [i.name for i in ss.get_inputs()], 'outputs': [o.name for o in ss.get_outputs()], 'ep': ss.get_providers()[0]}).encode())
            except Exception as e:
                return self.reply(500, json.dumps({'error': str(e)}, ensure_ascii=False).encode())
        if path.startswith('/proyavka/ort/'):
            name = path.rsplit('/', 1)[-1]
            try: return self.reply(200, ort_run(name, body or b''), 'application/octet-stream')
            except Exception as e:
                p('Нейросеть', name, '— ошибка:', e); return self.reply(500, json.dumps({'error': str(e)}, ensure_ascii=False).encode())
        t0 = time.time()
        try:
            c = http.client.HTTPConnection(*UPSTREAM, timeout=900)
            c.request(self.command, path, body=body, headers={'Content-Type': self.headers.get('Content-Type', 'application/json')})
            r = c.getresponse(); data = r.read()
            self.reply(r.status, data, r.getheader('Content-Type') or 'application/json')
            if path.startswith('/sdapi/v1/img2img') or path.startswith('/sdapi/v1/txt2img'):
                dt = time.time() - t0
                p(time.strftime('%H:%M:%S'), 'генерация', path.split('/')[-1], f'{dt:.1f} с', r.status, ('· медленно, ' + vram_line()) if dt > 15 else '')
        except ConnectionRefusedError:
            self.reply(502, json.dumps({'error': 'Automatic1111 не запущен на компьютере'}, ensure_ascii=False).encode())
        except Exception as e:
            self.reply(502, json.dumps({'error': str(e)}, ensure_ascii=False).encode())

class Server(ThreadingHTTPServer):
    daemon_threads = True
    warned = False
    # 10.12: на Windows «reuse» разрешал ВТОРОМУ мосту слушать тот же порт — запросы делились между двумя мостами
    # (задание заливки в одном, плагин спрашивает другой; модели в видеопамяти дважды). Теперь порт только у одного.
    allow_reuse_address = False
    def server_bind(self):
        if os.name == 'nt' and hasattr(socket, 'SO_EXCLUSIVEADDRUSE'):
            self.socket.setsockopt(socket.SOL_SOCKET, socket.SO_EXCLUSIVEADDRUSE, 1)
        super().server_bind()
    def handle_error(self, request, client_address):
        e = sys.exc_info()[1]
        if isinstance(e, ssl.SSLError) and 'CERTIFICATE_UNKNOWN' in str(e):
            if not Server.warned:
                p('Устройство', client_address[0], 'не доверяет сертификату моста — установи «Проявка-сертификат-для-iPad.crt» на iPad и включи доверие.')
                Server.warned = True
            return
        if isinstance(e, (ConnectionResetError, BrokenPipeError, ssl.SSLError, TimeoutError)): return
        p('Сбой соединения с', client_address[0], '—', e)

# ---------- обновление моста без участия человека: файл поменялся — мост перезапускается сам ----------
RESTART = {'on': False}  # the old process closes its socket on purpose — its serving loop then fails, which is not an error
WATCH = [os.path.abspath(__file__), os.path.join(HERE, 'birefnet', 'subject.py')]
def _stamp(): return tuple(os.path.getmtime(f) if os.path.exists(f) else 0 for f in WATCH)
def watch_self(srv):
    st = _stamp(); rip0 = remote_ip(); n = 0
    while True:
        time.sleep(4); n += 1
        why = ''
        try:
            if _stamp() != st: why = 'Мост обновлён'
        except Exception: continue
        if n % 15 == 0:  # once a minute: a mark that the bridge is alive (if it dies silently, the time shows when)
            try: open(os.path.join(HERE, 'bridge.alive'), 'w').write(time.strftime('%Y-%m-%d %H:%M:%S') + ' pid ' + str(os.getpid()) + '\n')
            except Exception: pass
        try:
            if not why and n % 15 == 0 and remote_ip() != rip0: why = 'Адрес Tailscale изменился'
        except Exception: pass  # Tailscale installed / turned on after the bridge started
        if not why: continue
        time.sleep(2)  # let the copy finish
        p(time.strftime('%H:%M:%S'), why + ' — перезапускаюсь…'); RESTART['on'] = True
        try: srv.socket.close()  # free the port for the new process (shutdown() would wait on the serving loop)
        except Exception: pass
        log = open(os.path.join(HERE, 'bridge.log'), 'a', encoding='utf-8')
        flags = (0x00000008 | 0x08000000) if os.name == 'nt' else 0  # DETACHED_PROCESS | CREATE_NO_WINDOW
        pyw = os.path.join(os.path.dirname(sys.executable), 'pythonw.exe')  # 27.11: pythonw — без чёрного окна
        subprocess.Popen([pyw if os.path.exists(pyw) else sys.executable, os.path.abspath(__file__)], cwd=HERE, stdout=log, stderr=log, stdin=subprocess.DEVNULL, creationflags=flags, close_fds=True)
        os._exit(0)

def death_log():
    """Why the bridge ended: normal exit, a signal, an error in a thread, or a hard crash (faulthandler) — all to bridge.log / bridge.err.log."""
    import atexit, threading, faulthandler, signal
    try: faulthandler.enable(open(os.path.join(HERE, 'bridge.err.log'), 'a'), all_threads=True)
    except Exception: pass
    def bye():
        if not RESTART['on']:
            try: p(time.strftime('%H:%M:%S'), 'мост завершается (pid', os.getpid(), ')')
            except Exception: pass
    atexit.register(bye)
    def th(a):
        try: p(time.strftime('%H:%M:%S'), 'ошибка в потоке', getattr(a.thread, 'name', ''), ':', repr(a.exc_value))
        except Exception: pass
    threading.excepthook = th
    for nm in ('SIGTERM', 'SIGBREAK', 'SIGINT'):
        sg = getattr(signal, nm, None)
        if sg is None: continue
        def h(num, frm, nm=nm):
            try: p(time.strftime('%H:%M:%S'), 'мост остановлен сигналом', nm)
            except Exception: pass
            os._exit(0)
        try: signal.signal(sg, h)
        except Exception: pass

def main():
    death_log(); p(time.strftime('%H:%M:%S'), 'мост стартует (pid', os.getpid(), ')')
    ip = lan_ip(); rip = remote_ip(); ensure_certs(ip, rip)
    ctx = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER); ctx.load_cert_chain(os.path.join(HERE, 'server.crt'), os.path.join(HERE, 'server.key'))
    for i in range(30):  # 10.12: при самоперезапуске старый мост отпускает порт за секунду; занят дольше — значит, мост уже работает
        try: srv = Server(('0.0.0.0', PORT), H); break
        except OSError as e:
            if i == 29:
                p(time.strftime('%H:%M:%S'), 'порт', PORT, 'занят — мост уже работает, второй не нужен (pid', os.getpid(), ')'); RESTART['on'] = True; os._exit(0)
            time.sleep(1)
    srv.socket = ctx.wrap_socket(srv.socket, server_side=True, do_handshake_on_connect=False)  # handshake in the worker thread, a slow client can't stall the rest
    addr = f'https://{ip}:{PORT}{PREFIX}'
    global REMOTE_ADDR; REMOTE_ADDR = f'https://{rip}:{PORT}{PREFIX}' if rip else ''
    try: open(os.path.join(DESKTOP, 'Проявка-адрес-моста.txt'), 'w', encoding='utf-8').write(addr + '\n' + (REMOTE_ADDR + '  (из любой сети, через Tailscale)\n' if REMOTE_ADDR else ''))
    except Exception: pass
    p(''); p('Мост «Проявки» работает.'); p('Адрес для «Проявки» на iPad (⚙ → Свой ПК):'); p('   ' + addr)
    if REMOTE_ADDR: p('Из любой сети (Tailscale): ' + REMOTE_ADDR + '  — iPad узнает его сам, когда хоть раз подключится дома')
    p('')
    p('Это окно не закрывай, пока работаешь с iPad. Automatic1111 тоже должен быть запущен.')
    try:  # the selection model downloads in the background once, so the first «Выделить объект» does not wait for it
        sm = subject_mod()
        __import__('threading').Thread(target=sm.download_all, args=(MODEL_DIR, p), daemon=True).start()
    except Exception as e: p('Модель выделения недоступна:', e)
    __import__('threading').Thread(target=watch_self, args=(srv,), daemon=True).start()
    __import__('threading').Thread(target=vram_watch, daemon=True, name='vram').start()
    __import__('threading').Thread(target=psf_serve, daemon=True, name='psfill').start()
    srv.serve_forever()

if __name__ == '__main__':
    try: main()
    except Exception as e:
        if RESTART['on']: time.sleep(5); os._exit(0)
        p(time.strftime('%H:%M:%S'), 'Ошибка:', e)
        try: input('Нажми Enter, чтобы закрыть…')
        except EOFError: pass
