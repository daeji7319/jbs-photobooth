#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
JBS 포토부스 · DSLR 셔터 브릿지 (bridge.py)
============================================================
크롬에서 버튼(또는 5초 타이머)을 누르면  →  실제 카메라 셔터가 '찰칵'
                                              →  1800만 화소 원본이 크롬 4컷 슬롯에 바로 들어갑니다.

[왜 필요한가요]
  크롬(웹 브라우저)은 보안상 USB로 연결된 카메라의 물리 셔터를 직접 누를 수 없습니다.
  그래서 노트북에서 이 작은 도우미 프로그램을 켜 두면,
  브릿지가 「EOS Utility 원격 촬영 창」에 스페이스바 신호를 보내 셔터를 터뜨리고,
  EOS Utility가 저장한 원본 사진을 읽어서 크롬으로 넘겨 줍니다.

[준비물]
  1) 파이썬 3 (python.org 에서 설치, 설치 시 "Add python.exe to PATH" 체크)
  2) 캐논 EOS Utility — 카메라 USB 연결 후 [원격 촬영] 창을 열어 두기
     · EOS Utility 설정에서 사진 저장 위치를 확인해 두세요 (기본: 내 사진\\EOS Utility)
     · 캐논 설명서에도 "Space 바를 눌러도 촬영할 수 있습니다" 라고 적혀 있습니다.
  3) 이 파일(bridge.py) + run_bridge.bat 을 같은 폴더에 두고 bat 더블클릭

[추가 설치(pip) 필요 없음] — 파이썬 표준 라이브러리만 씁니다.
============================================================
"""

import argparse
import base64
import json
import os
import shutil
import sys
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlparse, parse_qs

VERSION = '1.0'
DEFAULT_PORT = 8765
IMAGE_EXT_SET = {'.jpg', '.jpeg', '.png'}
HTTP_TIMEOUT_HINT = 12  # 크롬 쪽에서 기다리는 시간(초) 안내용

HERE = os.path.dirname(os.path.abspath(__file__))
CONFIG_PATH = os.path.join(HERE, 'bridge_config.json')
WEB_DIR = os.path.join(HERE, 'app')          # 브릿지가 함께 내보내는 포토부스 화면
REMOTE_SITE = 'https://jbs-photobooth.vercel.app/'
WEB_FILES = ('index.html', 'app.js', 'style.css', 'qrcode.js')

# ---------------------------------------------------------------- 설정
CFG = {
    'port': DEFAULT_PORT,
    'folder': None,          # 감시할 폴더 (EOS Utility 사진 저장 위치)
    'trigger': 'key',        # key | click | mock
    'key': 'space',          # EOS Utility 원격 촬영 창에서 셔터를 누르는 키
    'click': None,           # [x, y] 화면 좌표 (trigger=click 일 때)
    'timeout': 4.0,          # 셔터 후 사진이 폴더에 들어올 때까지 기다리는 시간(초)
    'interval': 0.2,         # 폴더 확인 간격(초)
    'mock_images': [],       # --mock 테스트용 이미지 경로들
    'mock_delay': 0.45,      # --mock 에서 사진이 '저장되는' 데 걸리는 시간 흉내
}

WINDOW_KEYWORDS = [
    'remote live', 'live view', '라이브 뷰', 'eos utility', 'eos utility 2',
    'eos utility 3', 'lumix tether', 'lumix', 'capture one', 'dcf', 'tether',
]

SNAP_LOCK = threading.Lock()
STATE = {
    'shots': 0,
    'last_error': None,
    'last_file': None,
    'window': None,
    'started': time.time(),
}


# ---------------------------------------------------------------- 출력 도우미
def log(msg, kind=''):
    mark = {'ok': '  ✔ ', 'bad': '  ✖ ', 'warn': '  ! ', 'in': '  → '}.get(kind, '  · ')
    line = time.strftime('%H:%M:%S') + mark + str(msg)
    try:
        print(line, flush=True)
    except Exception:
        pass


def banner(text):
    try:
        print(text, flush=True)
    except Exception:
        pass


# ---------------------------------------------------------------- 설정 파일
def load_config():
    if not os.path.isfile(CONFIG_PATH):
        return
    try:
        with open(CONFIG_PATH, 'r', encoding='utf-8') as f:
            data = json.load(f) or {}
    except Exception as e:
        log('설정 파일을 읽지 못했습니다 (%s) — 기본값으로 실행합니다' % e, 'warn')
        return
    for k in ('port', 'folder', 'trigger', 'key', 'click', 'timeout', 'interval'):
        if k in data and data[k] not in (None, ''):
            CFG[k] = data[k]
    try:
        CFG['port'] = int(CFG['port'])
    except Exception:
        CFG['port'] = DEFAULT_PORT


def save_config():
    data = {
        'folder': CFG['folder'],
        'trigger': CFG['trigger'],
        'key': CFG['key'],
        'click': CFG['click'],
        'port': CFG['port'],
        'timeout': CFG['timeout'],
    }
    try:
        with open(CONFIG_PATH, 'w', encoding='utf-8') as f:
            json.dump(data, f, ensure_ascii=False, indent=2)
    except Exception as e:
        log('설정을 저장하지 못했습니다: %s' % e, 'warn')


# ---------------------------------------------------------------- 함께 내보내는 포토부스 화면
def web_file_path(name):
    """브릿지가 내보내는 화면 파일 경로 (허용된 파일만)"""
    name = (name or '').strip('/')
    if name in ('', 'app', 'app/'):
        name = 'index.html'
    if name in WEB_FILES:
        return os.path.join(WEB_DIR, name)
    # 브릿지 파일 자체도 내려받을 수 있게 (로컬 화면의 다운로드 버튼)
    if name.startswith('bridge/'):
        inner = name.split('/', 1)[1]
        if inner in ('bridge.py', 'run_bridge.bat', 'dslr-bridge.zip'):
            return os.path.join(HERE, inner)
    return None


def sync_web(force=False):
    """인터넷이 있으면 배포본에서 최신 화면 파일을 받아 둔다(없을 때만/force)."""
    if not force and all(os.path.isfile(os.path.join(WEB_DIR, f)) for f in WEB_FILES):
        return 'skip'
    try:
        os.makedirs(WEB_DIR, exist_ok=True)
    except Exception:
        return 'fail'
    got = 0
    for f in WEB_FILES:
        dst = os.path.join(WEB_DIR, f)
        if not force and os.path.isfile(dst) and os.path.getsize(dst) > 0:
            continue
        try:
            import urllib.request
            req = urllib.request.Request(REMOTE_SITE + f, headers={'User-Agent': 'JBS-Photobooth-Bridge'})
            with urllib.request.urlopen(req, timeout=8) as r:
                data = r.read()
            if data:
                with open(dst, 'wb') as out:
                    out.write(data)
                got += 1
        except Exception:
            pass
    if got:
        log('포토부스 화면 %d개 파일을 내려받았습니다' % got, 'ok')
    return 'ok' if got else 'fail'


# ---------------------------------------------------------------- 폴더 찾기
def candidate_folders():
    """EOS Utility / LUMIX Tether 가 사진을 저장하는 만한 폴더 후보들."""
    home = os.path.expanduser('~')
    pics = os.path.join(home, 'Pictures')
    docs = os.path.join(home, 'Documents')
    out = []
    for base in (pics, docs, os.path.join(home, 'OneDrive', 'Pictures')):
        out += [
            os.path.join(base, 'EOS Utility'),
            os.path.join(base, 'Canon'),
            os.path.join(base, 'LUMIX'),
            os.path.join(base, 'LUMIX Tether'),
            os.path.join(base, 'CaptureOne'),
        ]
    out.append(os.path.join(os.getcwd()))
    return out


def resolve_folder(explicit=None):
    if explicit:
        return os.path.abspath(os.path.expanduser(explicit))
    if CFG.get('folder'):
        return os.path.abspath(CFG['folder'])
    for c in candidate_folders():
        try:
            if os.path.isdir(c):
                return os.path.abspath(c)
        except Exception:
            pass
    return os.path.abspath(os.getcwd())


def iter_images(folder, max_depth=4, limit=4000):
    """폴더(및 날짜별 하위 폴더) 안의 사진 파일 목록. EOS Utility는 날짜 폴더를 만들기도 합니다."""
    folder = os.path.abspath(folder)
    found = []
    if not os.path.isdir(folder):
        return found
    base_sep = folder.rstrip(os.sep).count(os.sep)
    try:
        for root, dirs, files in os.walk(folder):
            depth = root.rstrip(os.sep).count(os.sep) - base_sep
            if depth >= max_depth:
                dirs[:] = []
            dirs[:] = [d for d in dirs if not d.startswith('.')
                       and d.lower() not in ('$recycle.bin', 'system volume information', '.trashes')]
            for name in files:
                if os.path.splitext(name)[1].lower() in IMAGE_EXT_SET:
                    found.append(os.path.join(root, name))
                    if len(found) >= limit:
                        return found
    except Exception:
        pass
    return found


def snapshot_folder(folder):
    """지금 폴더 상태 {경로: (수정시각, 크기)} — 촬영 전 사진과 비교하기 위한 기준"""
    out = {}
    for p in iter_images(folder):
        try:
            st = os.stat(p)
            out[p] = (st.st_mtime, st.st_size)
        except OSError:
            pass
    return out


def wait_for_new_image(folder, baseline, timeout, interval):
    """셔터 직후 새로 생긴(또는 새로 덮어쓴) 사진 한 장을 기다린다.
    두 번 연속 크기가 같아지면 저장이 끝난 것으로 본다."""
    deadline = time.time() + timeout
    sizes = {}
    while True:
        for p in iter_images(folder):
            try:
                st = os.stat(p)
            except OSError:
                continue
            if st.st_size <= 0:
                continue
            base = baseline.get(p)
            if base is not None and not (st.st_mtime > base[0] + 0.001 or st.st_size != base[1]):
                continue          # 촬영 전부터 있던 그대로의 사진
            prev = sizes.get(p)
            if prev is not None and prev == st.st_size:
                return p          # 두 번 연속 같은 크기 = 저장 완료
            sizes[p] = st.st_size
        if time.time() >= deadline:
            return None
        time.sleep(interval)


# ---------------------------------------------------------------- 셔터 트리거 (Windows)
def _is_windows():
    return sys.platform.startswith('win')


_win32 = None


def win32():
    """ctypes 로 user32 접근 (지연 로딩)."""
    global _win32
    if _win32 is not None:
        return _win32
    import ctypes
    from ctypes import wintypes
    _win32 = {'ctypes': ctypes, 'wintypes': wintypes, 'user32': ctypes.windll.user32,
              'kernel32': ctypes.windll.kernel32}
    return _win32


def list_windows():
    """보이는 창 제목 목록 [(hwnd, title)]"""
    if not _is_windows():
        return []
    w = win32()
    ctypes, user32, wintypes = w['ctypes'], w['user32'], w['wintypes']
    out = []

    @ctypes.WINFUNCTYPE(ctypes.c_bool, wintypes.HWND, wintypes.LPARAM)
    def _cb(hwnd, lparam):
        try:
            if not user32.IsWindowVisible(hwnd):
                return True
            n = user32.GetWindowTextLengthW(hwnd)
            if n <= 0:
                return True
            buf = ctypes.create_unicode_buffer(n + 1)
            user32.GetWindowTextW(hwnd, buf, n + 1)
            title = buf.value.strip()
            if title:
                out.append((hwnd, title))
        except Exception:
            pass
        return True

    try:
        user32.EnumWindows(_cb, 0)
    except Exception:
        pass
    return out


def find_tether_window():
    """EOS Utility(원격 촬영) 창 찾기. 라이브 뷰 창을 우선."""
    wins = list_windows()
    if not wins:
        return None
    lowered = [(h, t, t.lower()) for h, t in wins]
    # 1) 라이브 뷰 계열 2) EOS Utility 3) 기타 테더링 프로그램
    for group in (['remote live', 'live view', '라이브 뷰'],
                  ['eos utility', 'eos utility 3', 'eos utility 2'],
                  ['lumix tether', 'lumix', 'capture one', 'tether']):
        for key in group:
            for h, t, tl in lowered:
                if key in tl:
                    return (h, t)
    return None


def focus_window(hwnd):
    """창을 앞으로 가져와 키 입력을 받을 수 있게 한다."""
    w = win32()
    user32, kernel32 = w['user32'], w['kernel32']
    try:
        user32.ShowWindow(hwnd, 9)          # SW_RESTORE
        user32.BringWindowToTop(hwnd)
        user32.SetForegroundWindow(hwnd)
        time.sleep(0.08)
        if user32.GetForegroundWindow() == hwnd:
            return True
        # 포커스 훔치기 제한 우회
        fg = user32.GetForegroundWindow()
        tid_fg = user32.GetWindowThreadProcessId(fg, None)
        tid_me = kernel32.GetCurrentThreadId()
        if tid_fg and tid_fg != tid_me:
            user32.AttachThreadInput(tid_me, tid_fg, True)
            user32.BringWindowToTop(hwnd)
            user32.SetForegroundWindow(hwnd)
            user32.SetFocus(hwnd)
            user32.AttachThreadInput(tid_me, tid_fg, False)
        time.sleep(0.08)
        return user32.GetForegroundWindow() == hwnd
    except Exception as e:
        log('창 전환 실패: %s' % e, 'warn')
        return False


VK_CODES = {
    'space': 0x20, 'enter': 0x0D, 'return': 0x0D, 'tab': 0x09,
    'f12': 0x7B, 'f11': 0x7A, 'f10': 0x79, 'f9': 0x78,
    'a': 0x41, 's': 0x53, 'c': 0x43, 'x': 0x58,
}


def send_key(key='space'):
    """눈에 보이는 키보드 입력을 보낸다 (EOS Utility 원격 촬영 창에서 Space = 셔터)."""
    if not _is_windows():
        return False
    w = win32()
    user32 = w['user32']
    vk = VK_CODES.get(str(key).lower())
    if vk is None:
        k = str(key).strip()
        vk = VK_CODES.get(k.lower(), 0x20)
    try:
        user32.keybd_event(vk, 0, 0, 0)          # key down
        time.sleep(0.06)
        user32.keybd_event(vk, 0, 2, 0)          # key up
        return True
    except Exception as e:
        log('키 입력 실패: %s' % e, 'warn')
        return False


def click_at(x, y):
    """화면 좌표를 마우스로 누른다 (키가 안 먹는 프로그램용 보조 수단)."""
    if not _is_windows():
        return False
    w = win32()
    user32 = w['user32']
    try:
        user32.SetCursorPos(int(x), int(y))
        time.sleep(0.05)
        user32.mouse_event(0x0002, 0, 0, 0, 0)   # LEFTDOWN
        time.sleep(0.05)
        user32.mouse_event(0x0004, 0, 0, 0, 0)   # LEFTUP
        return True
    except Exception as e:
        log('마우스 클릭 실패: %s' % e, 'warn')
        return False


def cursor_pos():
    if not _is_windows():
        return None
    w = win32()
    ctypes = w['ctypes']
    pt = ctypes.wintypes.POINT()
    try:
        w['user32'].GetCursorPos(ctypes.byref(pt))
        return (pt.x, pt.y)
    except Exception:
        return None


# ---------------------------------------------------------------- 테스트용 모의 카메라
_mock_seq = [0]


def mock_camera_shot(folder):
    """--mock: 카메라 + EOS Utility 가 사진을 저장하는 상황을 흉내 낸다."""
    imgs = CFG.get('mock_images') or []
    if not imgs:
        return False
    _mock_seq[0] += 1
    src = imgs[(_mock_seq[0] - 1) % len(imgs)]
    name = 'IMG_%04d.JPG' % (9000 + _mock_seq[0])
    dst = os.path.join(folder, name)

    def _work():
        try:
            time.sleep(float(CFG.get('mock_delay') or 0.4))
            os.makedirs(folder, exist_ok=True)
            # 저장 중인 것처럼 조금씩 쓰기
            with open(src, 'rb') as f:
                data = f.read()
            half = max(1, len(data) // 2)
            with open(dst, 'wb') as f:
                f.write(data[:half])
                f.flush()
                time.sleep(0.12)
                f.write(data[half:])
            log('(모의 카메라) %s 저장됨  %.0fKB' % (name, len(data) / 1024.0), 'ok')
        except Exception as e:
            log('(모의 카메라) 저장 실패: %s' % e, 'bad')

    threading.Thread(target=_work, daemon=True).start()
    return True


# ---------------------------------------------------------------- 셔터
def fire_shutter():
    """셔터를 터뜨린다. 반환: (ok, detail)"""
    folder = CFG['folder']
    if CFG['trigger'] == 'mock':
        if not mock_camera_shot(folder):
            return False, {'error': 'mock_no_image', 'message': '--mock-image 로 사진 파일을 지정해 주세요'}
        return True, {'via': 'mock'}

    if not _is_windows():
        return False, {'error': 'unsupported_os',
                       'message': '셔터는 윈도우에서만 동작합니다 (테스트는 --mock)'}

    win = find_tether_window()
    if not win:
        return False, {'error': 'no_window',
                       'message': 'EOS Utility(원격 촬영) 창을 찾지 못했습니다. EOS Utility를 켜고 [원격 촬영] 창을 열어 두세요.'}
    hwnd, title = win
    STATE['window'] = title
    if not focus_window(hwnd):
        return False, {'error': 'focus_failed',
                       'message': 'EOS Utility 창을 앞으로 가져오지 못했습니다. 창을 한 번 클릭한 뒤 다시 시도해 주세요.',
                       'window': title}
    time.sleep(0.06)
    if CFG['trigger'] == 'click' and CFG.get('click'):
        ok = click_at(CFG['click'][0], CFG['click'][1])
        return ok, ({'via': 'click', 'window': title, 'xy': CFG['click']} if ok
                    else {'error': 'click_failed', 'window': title})
    ok = send_key(CFG.get('key') or 'space')
    if not ok:
        return False, {'error': 'key_failed', 'window': title}
    return True, {'via': 'key', 'key': CFG.get('key'), 'window': title}


# ---------------------------------------------------------------- HTTP
class Handler(BaseHTTPRequestHandler):
    server_version = 'JBSPhotoBoothBridge/' + VERSION
    sys_version = ''
    protocol_version = 'HTTP/1.1'

    # --- 공통 ---
    def log_message(self, fmt, *args):
        pass  # 자체 로그 사용

    def _cors(self):
        self.send_header('Access-Control-Allow-Origin', '*')
        self.send_header('Access-Control-Allow-Methods', 'GET, POST, OPTIONS')
        self.send_header('Access-Control-Allow-Headers', '*')
        # 크롬(공개 https 사이트 → 127.0.0.1) 사설망 접근 허용에 필요
        self.send_header('Access-Control-Allow-Private-Network', 'true')
        self.send_header('Access-Control-Max-Age', '600')
        self.send_header('Cache-Control', 'no-store')
        self.send_header('Vary', 'Origin')

    def _send(self, status, body, ctype):
        if isinstance(body, str):
            body = body.encode('utf-8')
        self.send_response(status)
        self.send_header('Content-Type', ctype)
        self.send_header('Content-Length', str(len(body)))
        self._cors()
        self.end_headers()
        try:
            self.wfile.write(body)
        except (BrokenPipeError, ConnectionResetError):
            pass

    def _json(self, obj, status=200):
        self._send(status, json.dumps(obj, ensure_ascii=False), 'application/json; charset=utf-8')

    def _body_json(self):
        try:
            n = int(self.headers.get('Content-Length') or 0)
        except Exception:
            n = 0
        if n <= 0:
            return {}
        try:
            raw = self.rfile.read(n)
            return json.loads(raw.decode('utf-8') or '{}') or {}
        except Exception:
            return {}

    # --- OPTIONS(사전 확인) ---
    def do_OPTIONS(self):
        self.send_response(204)
        self.send_header('Content-Length', '0')
        self._cors()
        self.end_headers()

    # --- GET ---
    def do_GET(self):
        u = urlparse(self.path)
        p = u.path.rstrip('/') or '/'
        q = parse_qs(u.query)
        if p in ('/', '/app', '/index.html') or p in ('/app.js', '/style.css', '/qrcode.js') \
                or p.startswith('/bridge/'):
            return self.serve_web(p)
        if p == '/guide':
            return self._send(200, self._guide(), 'text/plain; charset=utf-8')
        if p == '/favicon.ico':
            return self._send(204, '', 'text/plain')
        if p == '/status':
            return self._json(self.status())
        if p == '/snap':
            return self.snap(q)
        if p == '/set_folder':
            return self.set_folder(q)
        if p == '/calibrate':
            return self.calibrate(q)
        return self._json({'ok': False, 'error': 'not_found', 'path': p}, 404)

    # --- POST ---
    def do_POST(self):
        u = urlparse(self.path)
        p = u.path.rstrip('/') or '/'
        q = parse_qs(u.query)
        if p == '/snap':
            return self.snap(q)
        if p == '/set_folder':
            body = self._body_json()
            if body.get('folder'):
                q = dict(q)
                q['folder'] = [body['folder']]
            return self.set_folder(q)
        if p == '/calibrate':
            body = self._body_json()
            if body.get('click'):
                CFG['click'] = [int(body['click'][0]), int(body['click'][1])]
                save_config()
                return self._json({'ok': True, 'click': CFG['click']})
            return self.calibrate(q)
        return self._json({'ok': False, 'error': 'not_found', 'path': p}, 404)

    # --- 라우트 ---
    def serve_web(self, p):
        """포토부스 화면(같은 주소에서 열리므로 브라우저 권한 창이 필요 없습니다)"""
        fp = web_file_path(p)
        if not fp or not os.path.isfile(fp):
            if not os.path.isdir(WEB_DIR):
                return self._send(404,
                    '포토부스 화면 파일이 없습니다.\n'
                    '인터넷이 되는 곳에서 브릿지를 한 번 실행하면 자동으로 받아 옵니다.\n'
                    '또는 https://jbs-photobooth.vercel.app/ 에서 화면을 열고 브릿지를 함께 쓰세요.\n',
                    'text/plain; charset=utf-8')
            return self._send(404, 'not found', 'text/plain; charset=utf-8')
        ext = os.path.splitext(fp)[1].lower()
        ctype = {'.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
                 '.css': 'text/css; charset=utf-8'}.get(ext, 'application/octet-stream')
        try:
            with open(fp, 'rb') as f:
                data = f.read()
        except Exception as e:
            return self._send(500, str(e), 'text/plain; charset=utf-8')
        self.send_response(200)
        self.send_header('Content-Type', ctype)
        self.send_header('Content-Length', str(len(data)))
        self.send_header('Cache-Control', 'no-cache')
        self._cors()
        self.end_headers()
        try:
            self.wfile.write(data)
        except (BrokenPipeError, ConnectionResetError):
            pass

    def status(self):
        folder = CFG['folder']
        exists = os.path.isdir(folder)
        info = {
            'ok': True,
            'version': VERSION,
            'watch_folder': folder,
            'folder_exists': exists,
            'os': sys.platform,
            'trigger': CFG['trigger'],
            'key': CFG.get('key'),
            'mock': CFG['trigger'] == 'mock',
            'shots': STATE['shots'],
            'last_file': STATE['last_file'],
            'last_error': STATE['last_error'],
            'window': STATE['window'],
            'timeout': CFG['timeout'],
            'hint': 'GET /snap (또는 POST /snap) 으로 셔터 + 원본 수신',
        }
        if exists:
            try:
                info['folder_images'] = len(iter_images(folder, limit=2000))
            except Exception:
                pass
        if CFG['trigger'] != 'mock' and _is_windows():
            w = find_tether_window()
            info['tether_window'] = w[1] if w else None
        return info

    def snap(self, q):
        t0 = time.time()
        if not SNAP_LOCK.acquire(False):
            return self._json({'ok': False, 'error': 'busy',
                               'message': '이미 촬영 중입니다. 잠시만 기다려 주세요.'}, 409)
        try:
            folder = CFG['folder']
            if not os.path.isdir(folder):
                # 폴더가 없으면 만들어 준다. (부모가 없거나 권한이 없으면 안내)
                try:
                    os.makedirs(folder, exist_ok=True)
                    log('감시 폴더가 없어 새로 만들었습니다: %s' % folder, 'warn')
                except Exception:
                    return self._json({'ok': False, 'error': 'folder_missing',
                                       'message': '감시 폴더를 찾지 못했습니다: ' + str(folder),
                                       'watch_folder': folder,
                                       'hint': 'EOS Utility 의 「이미지 저장 위치」와 같게 맞춰 주세요'}, 200)
            baseline = snapshot_folder(folder)
            log('촬영 요청 · 폴더 %s (사진 %d장)' % (folder, len(baseline)), 'in')

            ok, detail = fire_shutter()
            if not ok:
                STATE['last_error'] = detail.get('error')
                log('셔터 실패: %s' % (detail.get('message') or detail.get('error')), 'bad')
                return self._json({'ok': False, 'error': detail.get('error'),
                                   'message': detail.get('message'), 'detail': detail})

            path = wait_for_new_image(folder, baseline, float(CFG['timeout']), float(CFG['interval']))
            if not path:
                STATE['last_error'] = 'shutter_timeout'
                log('셔터는 눌렀지만 %.1f초 안에 새 사진이 없습니다' % float(CFG['timeout']), 'bad')
                return self._json({'ok': False, 'error': 'shutter_timeout',
                                   'message': '셔터는 눌렀는데 사진이 %.1f초 안에 폴더에 들어오지 않았습니다. '
                                              'EOS Utility 저장 폴더가 맞는지 확인해 주세요.' % float(CFG['timeout']),
                                   'watch_folder': folder,
                                   'hint': 'EOS Utility → 환경설정 → 이미지 저장 위치 확인 / /set_folder 로 폴더 변경'})
            try:
                with open(path, 'rb') as f:
                    data = f.read()
            except Exception as e:
                STATE['last_error'] = 'read_failed'
                return self._json({'ok': False, 'error': 'read_failed', 'message': str(e)})

            ext = os.path.splitext(path)[1].lower()
            mime = 'image/png' if ext == '.png' else 'image/jpeg'
            b64 = base64.b64encode(data).decode('ascii')
            took = round(time.time() - t0, 2)
            STATE['shots'] += 1
            STATE['last_file'] = os.path.basename(path)
            STATE['last_error'] = None
            log('원본 도착: %s  %.1fKB  %.2fs' % (os.path.basename(path), len(data) / 1024.0, took), 'ok')
            return self._json({
                'ok': True,
                'version': VERSION,
                'image': 'data:%s;base64,%s' % (mime, b64),
                'filename': os.path.basename(path),
                'rel': os.path.relpath(path, folder),
                'size': len(data),
                'took': took,
                'via': detail.get('via'),
                'window': detail.get('window'),
            })
        finally:
            try:
                SNAP_LOCK.release()
            except Exception:
                pass

    def set_folder(self, q):
        folder = None
        if q.get('folder'):
            folder = q['folder'][0]
        if not folder:
            return self._json({'ok': False, 'error': 'no_folder',
                               'message': '?folder=경로 또는 {"folder": "경로"} 로 지정해 주세요',
                               'watch_folder': CFG['folder']}, 400)
        folder = os.path.abspath(os.path.expanduser(str(folder).strip().strip('"')))
        if not os.path.isdir(folder):
            return self._json({'ok': False, 'error': 'folder_missing',
                               'message': '그 폴더가 없습니다: ' + folder}, 200)
        CFG['folder'] = folder
        save_config()
        n = len(iter_images(folder))
        log('감시 폴더 변경: %s (사진 %d장)' % (folder, n), 'ok')
        return self._json({'ok': True, 'watch_folder': folder, 'folder_images': n})

    def calibrate(self, q):
        """마우스 위치 보정: 몇 초 뒤 마우스가 있는 좌표를 셔터 버튼 위치로 저장."""
        if not _is_windows():
            return self._json({'ok': False, 'error': 'unsupported_os',
                               'message': '좌표 보정은 윈도우에서만 됩니다'})
        try:
            delay = float((q.get('delay') or ['5'])[0])
        except Exception:
            delay = 5.0
        banner('')
        banner('  ★ 지금부터 %.0f초 안에 마우스를 EOS Utility 원격 촬영 창의 [셔터 버튼] 위에 올려 두세요!' % delay)
        time.sleep(delay)
        xy = cursor_pos()
        if not xy:
            return self._json({'ok': False, 'error': 'cursor_failed'})
        CFG['click'] = [xy[0], xy[1]]
        CFG['trigger'] = 'click'
        save_config()
        log('셔터 버튼 위치 저장: %s (trigger=click)' % (xy,), 'ok')
        return self._json({'ok': True, 'click': list(xy), 'trigger': 'click'})

    def _guide(self):
        return (
            'JBS 포토부스 · DSLR 셔터 브릿지 v%s (실행 중)\n'
            '----------------------------------------------------\n'
            '포토부스 화면 : http://127.0.0.1:%d/   ← 이 주소로 열면 권한 창 없이 바로 동작\n'
            '안내          : http://127.0.0.1:%d/guide\n'
            '감시 폴더 : %s\n'
            '셔터 방식 : %s\n'
            '포트      : http://127.0.0.1:%d\n'
            '----------------------------------------------------\n'
            '/status   연결 확인\n'
            '/snap     셔터 + 원본 사진 받기 (크롬이 자동으로 부릅니다)\n'
            '/set_folder?folder=C:\\경로   감시 폴더 변경\n'
            '/calibrate?delay=5   마우스 위치를 셔터 버튼으로 저장(보조)\n'
            '----------------------------------------------------\n'
            '이 창은 켜 둔 채로 두세요. 닫으면 연동이 끊깁니다(촬영은 화면 캡처로 자동 전환).\n'
            % (VERSION, CFG['port'], CFG['port'], CFG['folder'], CFG['trigger'], CFG['port'])
        )


class Server(ThreadingHTTPServer):
    daemon_threads = True
    allow_reuse_address = True


# ---------------------------------------------------------------- 시작
def startup_banner(port):
    lines = [
        '',
        '============================================================',
        '  📸 JBS 포토부스 · DSLR 셔터 브릿지  v' + VERSION,
        '============================================================',
        '  감시 폴더 : ' + CFG['folder'],
        '  셔터 방식 : ' + CFG['trigger'] + (' (%s 키)' % CFG['key'] if CFG['trigger'] == 'key' else ''),
        '  포토부스 화면 : http://127.0.0.1:%d/   <-- 이 주소로 열면 바로 촬영' % port,
        '  촬영 페이지   : https://jbs-photobooth.vercel.app/ (크롬이 로컬 네트워크 허용을 물으면 [허용])',
        '------------------------------------------------------------',
        '  이제 크롬에서 https://jbs-photobooth.vercel.app/ 을 열면',
        '  상단에 「🟢 DSLR 셔터 연동됨」 배지가 뜹니다.',
        '',
        '  촬영 버튼(또는 5초 타이머)을 누르면',
        '  EOS Utility 원격 촬영 창의 셔터가 찰칵 터지고',
        '  원본 사진이 그대로 4컷 슬롯에 들어갑니다.',
        '------------------------------------------------------------',
        '  · EOS Utility 는 [원격 촬영] 창을 열어 둔 상태여야 합니다.',
        '  · 감시 폴더가 다르면 앱의 「DSLR 연동」 창에서 바꿀 수 있습니다.',
        '  · 이 창을 닫으면 연동이 끊깁니다. (촬영은 자동으로 화면 캡처)',
        '  · 끄기: Ctrl + C',
        '============================================================',
        '',
    ]
    banner('\n'.join(lines))


def main(argv=None):
    ap = argparse.ArgumentParser(description='JBS 포토부스 DSLR 셔터 브릿지')
    ap.add_argument('--port', type=int, help='포트 (기본 8765)')
    ap.add_argument('--folder', help='감시할 폴더 (EOS Utility 사진 저장 위치)')
    ap.add_argument('--trigger', choices=['key', 'click', 'mock'], help='셔터 방식 (기본 key)')
    ap.add_argument('--key', help='셔터 키 (기본 space)')
    ap.add_argument('--mock', action='store_true', help='테스트용: 카메라 없이 사진이 저장된 것처럼')
    ap.add_argument('--mock-image', action='append', default=[], help='--mock 에서 쓸 사진 파일')
    ap.add_argument('--mock-delay', type=float, default=None, help='--mock 저장 지연(초)')
    ap.add_argument('--timeout', type=float, default=None, help='사진 대기 시간(초, 기본 4)')
    ap.add_argument('--click', help='trigger=click 일 때 좌표 "x,y"')
    ap.add_argument('--update-web', action='store_true', help='포토부스 화면을 배포본에서 새로 받기')
    ap.add_argument('--no-open', action='store_true', help='시작할 때 브라우저를 자동으로 열지 않기')
    args = ap.parse_args(argv)

    try:  # 윈도우 콘솔 한글 깨짐 방지
        sys.stdout.reconfigure(encoding='utf-8', errors='replace')
    except Exception:
        pass

    load_config()
    if args.port:
        CFG['port'] = args.port
    if args.trigger:
        CFG['trigger'] = args.trigger
    if args.mock:
        CFG['trigger'] = 'mock'
    if args.key:
        CFG['key'] = args.key
    if args.timeout:
        CFG['timeout'] = args.timeout
    if args.mock_delay is not None:
        CFG['mock_delay'] = args.mock_delay
    if args.mock_image:
        imgs = [os.path.abspath(p) for p in args.mock_image]
        missing = [p for p in imgs if not os.path.isfile(p)]
        if missing:
            log('없는 모의 사진 파일은 건너뜁니다: %s' % ', '.join(os.path.basename(m) for m in missing), 'warn')
        CFG['mock_images'] = [p for p in imgs if os.path.isfile(p)]
    if args.click:
        try:
            x, y = str(args.click).split(',')
            CFG['click'] = [int(float(x)), int(float(y))]
            CFG['trigger'] = 'click'
        except Exception:
            log('--click 형식은 "x,y" 입니다', 'warn')

    CFG['folder'] = resolve_folder(args.folder)

    if CFG['trigger'] == 'mock' and not CFG.get('mock_images'):
        # 같은 폴더에 샘플이 있으면 자동 사용
        for cand in ('sample1.jpg', os.path.join('..', 'test', 'sample1.jpg')):
            p = os.path.abspath(os.path.join(HERE, cand))
            if os.path.isfile(p):
                CFG['mock_images'] = [p]
                break
        if not CFG['mock_images']:
            log('--mock 모드에는 --mock-image 사진파일 이 필요합니다', 'bad')
            return 2

    if CFG['trigger'] != 'mock' and not _is_windows():
        log('이 컴퓨터는 윈도우가 아닙니다 → 셔터는 --mock 으로만 테스트됩니다', 'warn')

    # 화면 파일이 없으면 내려받기 (인터넷 필요, 실패해도 브릿지는 정상 동작)
    if args.update_web or not os.path.isdir(WEB_DIR):
        try:
            sync_web(force=args.update_web)
        except Exception:
            pass

    startup_banner(CFG['port'])
    try:
        httpd = Server(('127.0.0.1', int(CFG['port'])), Handler)
    except OSError as e:
        log('포트 %s 를 열지 못했습니다 (%s)' % (CFG['port'], e), 'bad')
        log('이미 브릿지가 켜져 있거나 다른 프로그램이 쓰고 있습니다. 창을 닫고 다시 실행해 보세요.', 'warn')
        return 1
    log('브릿지 시작 — http://127.0.0.1:%d/status' % CFG['port'], 'ok')
    if not os.path.isfile(os.path.join(WEB_DIR, 'index.html')):
        log('포토부스 화면 파일이 아직 없습니다 (인터넷 되는 곳에서 한 번 실행하면 자동으로 받아 옵니다)', 'warn')
    else:
        log('포토부스 화면 준비됨 — http://127.0.0.1:%d/' % CFG['port'], 'ok')

    if not args.no_open:
        def _open():
            time.sleep(0.8)
            url = 'http://127.0.0.1:%d/' % CFG['port']
            try:
                if _is_windows() or sys.platform == 'darwin':
                    import webbrowser
                    webbrowser.open(url)
                    log('브라우저에서 포토부스 화면을 열었습니다: ' + url, 'ok')
            except Exception:
                pass
        threading.Thread(target=_open, daemon=True).start()
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        banner('')
        log('브릿지를 끕니다. (사진 %d장 전송)' % STATE['shots'], 'ok')
    finally:
        try:
            httpd.server_close()
        except Exception:
            pass
    return 0


if __name__ == '__main__':
    sys.exit(main())
