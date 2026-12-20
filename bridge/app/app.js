/* ============================================================
   JBS 포토부스 — 진양고 방송부 4컷 포토부스
   1) 촬영: 카메라(웹캠·캡처보드) 또는 DSLR 브릿지(실제 셔터 + 18MP 원본)
   2) 사진 고르기: 7장 중 마음에 드는 4컷을 누른 순서대로
   3) 합성: 레이아웃·프레임·색감·문구 → 인쇄 / PNG / QR
   ============================================================ */
(function () {
  'use strict';

  /* ---------------- helpers ---------------- */
  var $ = function (s, r) { return (r || document).querySelector(s); };
  var $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); };
  var CIRC = '①②③④';

  function esc(s) {
    return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  function toast(msg, kind) {
    var box = $('#toasts');
    var d = document.createElement('div');
    d.className = 'toast' + (kind ? ' ' + kind : '');
    d.textContent = msg;
    box.appendChild(d);
    setTimeout(function () { d.style.opacity = '0'; d.style.transition = 'opacity .3s'; }, 2400);
    setTimeout(function () { d.remove(); }, 2850);
  }

  /* 서체 — fonts/*.woff2 를 style.css 에 인라인해 두어 현장(오프라인)에서도 같게 나온다
     · PB Serif = 고운바탕(Gowun Batang)  · PB Sans = 프리텐다드(Pretendard) */
  var FONT = '"PB Sans","Pretendard","Apple SD Gothic Neo","Malgun Gothic","맑은 고딕","Noto Sans CJK KR",system-ui,sans-serif';
  var FONT_TITLE = '"PB Serif","Nanum Myeongjo","Noto Serif KR","Noto Serif CJK KR","AppleMyungjo","Batang","바탕",serif';
  /* 현장(키오스크)에서 절대 바꿀 수 없는 고정 문구 */
  var FIXED = { title: '월아한마당', brand: '진양고 방송부' };

  /* 웹폰트 준비 — 캔버스는 폰트가 늦게 오면 대체 서체로 한 번 그려 버리므로
     필요한 글자만 먼저 load() 하고 document.fonts.ready 까지 기다린 뒤 그린다. */
  var FONTS_OK = false, FONTS_P = null;
  function ensureFonts() {
    if (FONTS_OK) return Promise.resolve();
    if (FONTS_P) return FONTS_P;
    if (!(document.fonts && document.fonts.load)) { FONTS_OK = true; return Promise.resolve(); }
    var probe = FIXED.title + FIXED.brand + ' 0123456789.SJBFILMONRECXP';
    var jobs = [
      document.fonts.load('400 48px "PB Serif"', FIXED.title),
      document.fonts.load('700 32px "PB Serif"', FIXED.title),
      document.fonts.load('500 24px "PB Sans"', probe),
      document.fonts.load('800 24px "PB Sans"', probe)
    ];
    var all = Promise.all(jobs.map(function (p) { return p.catch(function () { }); }))
      .then(function () { return document.fonts.ready; });
    var stop = new Promise(function (res) { setTimeout(res, 4000); });
    FONTS_P = Promise.race([all, stop]).then(function () { FONTS_OK = true; }, function () { FONTS_OK = true; });
    return FONTS_P;
  }
  var IMGRE = /\.(jpe?g|png)$/i;
  var SB = 'https://etgliarqjycklufspmve.supabase.co';
  var SB_KEY = 'sb_publishable_0XJMvXWklNfKZVHJwyCbqg_N0tiSvXB';
  var PUBLIC_SITE = 'https://jbs-photobooth.vercel.app/';
  // 브릿지가 직접 내보내는 화면(http://127.0.0.1:8765/ 등)이면 같은 주소를 쓴다
  //  → 브라우저 권한 창이 필요 없고, 주소가 달라져도(포트 변경) 첫 확인에서 자동으로 잡는다
  var IS_LOCAL = /^http:\/\/(127\.0\.0\.1|localhost):8765$/i.test(location.origin);
  var BRIDGE = 'http://127.0.0.1:8765';
  if (IS_LOCAL) BRIDGE = location.origin;
  var TRIED_SAME_ORIGIN = IS_LOCAL;

  function pad2(n) { return (n < 10 ? '0' : '') + n; }
  function todayStr() {
    var d = new Date();
    return d.getFullYear() + '.' + pad2(d.getMonth() + 1) + '.' + pad2(d.getDate());
  }
  function stamp() {
    var d = new Date();
    return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()) + '_' + pad2(d.getHours()) + pad2(d.getMinutes()) + pad2(d.getSeconds());
  }
  function randId(n) {
    var s = '', c = 'abcdefghijkmnpqrstuvwxyz23456789';
    for (var i = 0; i < n; i++) s += c[Math.floor(Math.random() * c.length)];
    return s;
  }
  function blobToDataURL(b) {
    return new Promise(function (res, rej) {
      var r = new FileReader();
      r.onload = function () { res(r.result); };
      r.onerror = rej;
      r.readAsDataURL(b);
    });
  }
  function saveBlob(blob, name) {
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name;
    document.body.appendChild(a);
    a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 4000);
  }
  function dataURLtoBlob(d) {
    var parts = String(d).split(',');
    var mime = (parts[0].match(/data:([^;]+)/) || [, 'image/jpeg'])[1];
    var bin = atob(parts[1] || '');
    var arr = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
    return new Blob([arr], { type: mime });
  }

  /* tiny IndexedDB kv (폴더 핸들 · 내 프레임 PNG) */
  function idb() {
    return new Promise(function (res, rej) {
      var r = indexedDB.open('jbs-photobooth', 1);
      r.onupgradeneeded = function () { r.result.createObjectStore('kv'); };
      r.onsuccess = function () { res(r.result); };
      r.onerror = function () { rej(r.error); };
    });
  }
  function idbSet(k, v) {
    return idb().then(function (db) {
      return new Promise(function (res, rej) {
        var t = db.transaction('kv', 'readwrite');
        t.objectStore('kv').put(v, k);
        t.oncomplete = res; t.onerror = function () { rej(t.error); };
      });
    });
  }
  function idbGet(k) {
    return idb().then(function (db) {
      return new Promise(function (res, rej) {
        var t = db.transaction('kv', 'readonly');
        var q = t.objectStore('kv').get(k);
        q.onsuccess = function () { res(q.result); };
        q.onerror = function () { rej(q.error); };
      });
    });
  }

  /* ---------------- settings ---------------- */
  var DEFAULTS = {
    layout: 'strip', frame: 'xmas', filter: 'none', beauty: 'natural', mirror: true,
    showDate: true, cutline: true,
    newOnly: true, autoSelect: true, target: 7, beep: true, skipPrintGuide: false,
    timer: false
  };
  var TARGET_CHOICES = [4, 6, 7, 8, 10, 12];   // 기본 7장 = 7장 중 4장 고르기
  var SET_KEY = 'pb:settings:v4';   // v4: 좌우반전(거울 모드) 기본 켜짐 (v3→v4 다른 설정은 이월, mirror만 새 기본값 true)
  var OLD_KEYS = ['pb:settings:v3', 'pb:settings:v2'];
  function loadSettings() {
    var s = {};
    var fresh = false;
    try { s = JSON.parse(localStorage.getItem(SET_KEY) || '{}') || {}; } catch (e) { s = {}; }
    if (!localStorage.getItem(SET_KEY)) {
      fresh = true;
      // v2에 저장해 둔 값(프레임·문구·보정 등)은 그대로 이어받는다
      for (var i = 0; i < OLD_KEYS.length; i++) {
        try {
          var old = JSON.parse(localStorage.getItem(OLD_KEYS[i]) || 'null');
          if (old && typeof old === 'object') {
            // v3까지 저장된 mirror 값(false 포함)은 이월하지 않고 새 기본값(true)을 쓴다
            for (var k in DEFAULTS) if (k !== 'mirror' && (k in old) && !(k in s)) s[k] = old[k];
            if (OLD_KEYS[i] === 'pb:settings:v2' && Number(s.target) === 10) s.target = 7;   // 예전 기본값(10장)만 새 기본 7장으로
            break;
          }
        } catch (e) { }
      }
    }
    var out = {};
    for (var d in DEFAULTS) out[d] = (d in s) ? s[d] : DEFAULTS[d];
    if (TARGET_CHOICES.indexOf(Number(out.target)) < 0) out.target = DEFAULTS.target;
    out.target = Number(out.target);
    if (fresh) { try { localStorage.setItem(SET_KEY, JSON.stringify(out)); } catch (e) { } }
    return out;
  }
  var S = loadSettings();
  function saveSettings() {
    try { localStorage.setItem(SET_KEY, JSON.stringify(S)); } catch (e) { }
  }
  /* 좌우반전(거울 모드) 표시 일괄 반영 — 라이브 뷰·방금 찍은 컷·썸네일·선택 미리보기 */
  function syncMirror() {
    if (document.body) document.body.classList.toggle('mirror-on', !!S.mirror);
  }

  /* ---------------- 프레임 (단색 6 + 디자인 5 + 내 PNG) ---------------- */
  var FRAMES = {
    black: { name: '클래식 블랙', bg: '#101114', ink: '#FFFFFF', sub: '#C9D2DE' },
    ivory: { name: '웜 아이보리', bg: '#F4ECDD', ink: '#2A2118', sub: '#6B5B45' },
    navy: { name: '진양 네이비', bg: '#0F2444', ink: '#F2F7FF', sub: '#A9C2E6' },
    green: { name: '딥그린', bg: '#0C3427', ink: '#F0FBF4', sub: '#A8CFB6' },
    sky: { name: '스카이블루', bg: '#DCEAF9', ink: '#102A45', sub: '#3F6489' },
    rose: { name: '블러시 핑크', bg: '#F7DDE4', ink: '#45202C', sub: '#8A5A68' },

    xmas: {
      name: '🎄 크리스마스', design: 'xmas', bg: '#0B3B2E', ink: '#FBF4E6', sub: 'rgba(233,203,139,.82)',
      sideK: 1.12, topK: 1.45, footK: 1.02,
      /* 타이포 — 리본 없이 여백에 바로 앉는 담백한 세리프 */
      titleWeight: 400, titleSp: 0.17, titleY: 0.455, titleK: 1.45,
      titleShadow: true, titleShadowA: 0.30, titleShadowBlur: 0.10, titleRule: true,
      brandWeight: 500, brandSp: 0.10, brandScale: 1.02, brandInk: 'rgba(251,244,230,.9)',
      dateWeight: 500, dateSp: 0.04
    },
    film: { name: '🎞️ 레트로 필름', design: 'film', bg: '#141414', ink: '#FCE9C8', sub: '#C8A268', sideK: 2.7 },
    check: { name: '🩵 파스텔 체크', design: 'check', bg: '#FDF4F7', ink: '#4E2E3C', sub: '#8A6572' },
    onair: { name: '🎙️ JBS ON AIR', design: 'onair', bg: '#0B1B36', ink: '#EAF2FF', sub: '#8FB4E8' },
    hearts: { name: '✨ 하트·스파클', design: 'hearts', bg: '#FFF7FC', ink: '#A93268', sub: '#CF7CA0' },
    custom: { name: '🖼️ 내 프레임 PNG', custom: true, bg: '#1A1F2B', ink: '#FFFFFF', sub: '#C9D2DE' }
  };
  var SOLID_FRAMES = ['black', 'ivory', 'navy', 'green', 'sky', 'rose'];
  var DESIGN_FRAMES = ['xmas', 'film', 'check', 'onair', 'hearts'];
  var CUSTOM_IMG = null;

  var FILTERS = {
    none: { name: '원본', css: '' },
    mono: { name: '흑백', css: 'grayscale(1) contrast(1.06)' },
    film: { name: '필름', css: 'sepia(.22) saturate(.92) contrast(1.12) brightness(1.03)' },
    clear: { name: '맑음', css: 'saturate(1.14) brightness(1.07) contrast(1.02)' }
  };

  /* ============================================================
     ✨ 뷰티 보정 — 틱톡·인생네컷 느낌 (색감과 별도로 조합)
       · 피부결 : 피부 크로마 마스크 + 경계(눈·눈썹·머리카락) 보존 스무딩
       · 톤업   : 그림자·중간톤을 부드럽게 들어올리는 톤 커브(뽀얀 느낌)
       · 글로우 : 넓게 퍼진 밝기를 스크린 블렌드 (링라이트 켠 느낌)
       · 생기   : 피부 영역만 살짝 따뜻하게 + 채도 미세 보정
       · 18MP 원본은 장변 1600px 작업본으로 줄여 처리, (사진ID|강도) 단위 캐시
     ============================================================ */
  var BEAUTY = {
    order: ['off', 'natural', 'glow'],
    levels: {
      off: { name: '끄기' },
      natural: {
        name: '자연스럽게', smooth: 0.78, radius: 3.4, edgeLo: 16, edgeHi: 58,
        lift: 1.13, glow: 0.048, glowR: 0.030, sat: 1.050, warm: 0.030
      },
      glow: {
        name: '화사하게', smooth: 0.95, radius: 5.0, edgeLo: 14, edgeHi: 52,
        lift: 1.21, glow: 0.082, glowR: 0.024, sat: 1.075, warm: 0.035
      }
    },
    cache: new Map(),   // 'ph3|natural' -> canvas
    pending: {},        // 계산 중인 작업
    limit: 16,
    LONG: 1600         // 작업 해상도 (장변)
  };

  function clamp01(v) { return v < 0 ? 0 : v > 1 ? 1 : v; }
  function smoothstep(a, b, x) { var t = clamp01((x - a) / (b - a)); return t * t * (3 - 2 * t); }

  /* 원본 → 작업 해상도 캔버스 (절반씩 줄여 계단·무아레 방지) */
  function beautyBase(im) {
    var sw = im.naturalWidth || im.width, sh = im.naturalHeight || im.height;
    var long = Math.max(sw, sh);
    var k = long > BEAUTY.LONG ? BEAUTY.LONG / long : 1;
    var w = Math.max(1, Math.round(sw * k)), h = Math.max(1, Math.round(sh * k));
    var cur = im, cw = sw, ch = sh;
    while (cw > w * 2 && ch > h * 2) {
      var half = document.createElement('canvas');
      half.width = Math.max(1, Math.round(cw / 2));
      half.height = Math.max(1, Math.round(ch / 2));
      var hg = half.getContext('2d');
      hg.imageSmoothingEnabled = true; hg.imageSmoothingQuality = 'high';
      hg.drawImage(cur, 0, 0, half.width, half.height);
      cur = half; cw = half.width; ch = half.height;
    }
    var cv = document.createElement('canvas');
    cv.width = w; cv.height = h;
    var g = cv.getContext('2d', { willReadFrequently: true });
    g.imageSmoothingEnabled = true; g.imageSmoothingQuality = 'high';
    g.drawImage(cur, 0, 0, w, h);
    return cv;
  }

  /* 박스 블러 (running sum) — 두 번 돌려 가우시안 근사 */
  function boxBlur(src, w, h, r) {
    var n = w * h, tmp = new Float32Array(n), out = new Uint8Array(n);
    var win = r * 2 + 1, inv = 1 / win;
    var x, y, k, sum, row, xa, xb, ya, yb, v;
    for (y = 0; y < h; y++) {
      row = y * w; sum = 0;
      for (k = -r; k <= r; k++) sum += src[row + (k < 0 ? 0 : k > w - 1 ? w - 1 : k)];
      for (x = 0; x < w; x++) {
        tmp[row + x] = sum * inv;
        xa = x - r; xb = x + r + 1;
        sum += src[row + (xb > w - 1 ? w - 1 : xb)] - src[row + (xa < 0 ? 0 : xa)];
      }
    }
    for (x = 0; x < w; x++) {
      sum = 0;
      for (k = -r; k <= r; k++) sum += tmp[(k < 0 ? 0 : k > h - 1 ? h - 1 : k) * w + x];
      for (y = 0; y < h; y++) {
        v = sum * inv;
        out[y * w + x] = v < 0 ? 0 : v > 255 ? 255 : v;
        ya = y - r; yb = y + r + 1;
        sum += tmp[(yb > h - 1 ? h - 1 : yb) * w + x] - tmp[(ya < 0 ? 0 : ya) * w + x];
      }
    }
    return out;
  }
  function blur2(src, w, h, r) { return boxBlur(boxBlur(src, w, h, r), w, h, r); }

  /* 실제 보정 — 작업 해상도 캔버스를 돌려준다 */
  function beautyApply(im, cfg) {
    var cv = beautyBase(im);
    var w = cv.width, h = cv.height, n = w * h;
    var g = cv.getContext('2d', { willReadFrequently: true });
    var id = g.getImageData(0, 0, w, h);
    var d = id.data;
    var Y = new Uint8Array(n), MR = new Uint8Array(n), MG = new Uint8Array(n), MB = new Uint8Array(n);
    var skin = new Uint8Array(n);
    var i, p, r, gr, b, yv, cb, cr, dx, dy, e, sk, ch, mx, mn;

    /* 1) 채널·휘도·피부 마스크 */
    for (i = 0, p = 0; i < n; i++, p += 4) {
      r = d[p]; gr = d[p + 1]; b = d[p + 2];
      MR[i] = r; MG[i] = gr; MB[i] = b;
      yv = 0.299 * r + 0.587 * gr + 0.114 * b;
      Y[i] = yv;
      cb = 128 - 0.168736 * r - 0.331264 * gr + 0.5 * b;
      cr = 128 + 0.5 * r - 0.418688 * gr - 0.081312 * b;
      dx = (cb - 107) / 26; dy = (cr - 152) / 24;
      e = dx * dx + dy * dy;
      sk = 1 - smoothstep(0.55, 1.5, e);
      if (sk > 0) {
        mx = r > gr ? (r > b ? r : b) : (gr > b ? gr : b);
        mn = r < gr ? (r < b ? r : b) : (gr < b ? gr : b);
        ch = mx - mn;
        sk *= smoothstep(9, 24, ch);            // 회색 벽·옷 제외
        sk *= smoothstep(0.06, 0.16, yv / 255); // 머리카락·눈썹(어두움) 제외
        sk *= 1 - smoothstep(0.96, 1.0, yv / 255);
      }
      skin[i] = sk <= 0 ? 0 : sk >= 1 ? 255 : (sk * 255) | 0;
    }

    /* 2) 경계 맵 — 눈·입·머리카락·옷 경계는 스무딩에서 뺀다 (초점 유지) */
    var grad = new Uint8Array(n);
    var x1, y1, xm, xp, ym, yp, gx, gy, gm;
    for (y1 = 0; y1 < h; y1++) {
      ym = y1 > 0 ? y1 - 1 : 0; yp = y1 < h - 1 ? y1 + 1 : h - 1;
      for (x1 = 0; x1 < w; x1++) {
        xm = x1 > 0 ? x1 - 1 : 0; xp = x1 < w - 1 ? x1 + 1 : w - 1;
        gx = (Y[ym * w + xp] + 2 * Y[y1 * w + xp] + Y[yp * w + xp]) -
             (Y[ym * w + xm] + 2 * Y[y1 * w + xm] + Y[yp * w + xm]);
        gy = (Y[yp * w + xm] + 2 * Y[yp * w + x1] + Y[yp * w + xp]) -
             (Y[ym * w + xm] + 2 * Y[ym * w + x1] + Y[ym * w + xp]);
        gm = Math.sqrt(gx * gx + gy * gy) * 0.25;
        grad[y1 * w + x1] = gm > 255 ? 255 : gm;
      }
    }

    /* 3) 피부 스무딩 알파 (마스크 × 경계 보존 × 강도) — 알파 자체를 살짝 부드럽게 */
    var alpha = new Uint8Array(n);
    for (i = 0; i < n; i++) {
      if (!skin[i]) continue;
      var keep = 1 - smoothstep(cfg.edgeLo, cfg.edgeHi, grad[i]);
      if (keep <= 0) continue;
      alpha[i] = ((skin[i] / 255) * keep * cfg.smooth * 255) | 0;
    }
    alpha = blur2(alpha, w, h, 2);

    var rad = Math.max(1, Math.round(cfg.radius * (w / 1200)));
    var sR = blur2(MR, w, h, rad), sG = blur2(MG, w, h, rad), sB = blur2(MB, w, h, rad);
    var wideR = Math.max(4, Math.round(w * cfg.glowR));
    var gY = blur2(Y, w, h, wideR);

    /* 4) 톤 커브 (그림자·중간톤 리프트) */
    var lut = new Uint8Array(256);
    for (var v = 0; v < 256; v++) {
      lut[v] = Math.round(clamp01(1 - Math.pow(1 - v / 255, cfg.lift)) * 255);
    }

    /* 5) 합성 — 스무딩 → 톤업 → 글로우 → 생기 → 채도 */
    for (i = 0, p = 0; i < n; i++, p += 4) {
      r = MR[i]; gr = MG[i]; b = MB[i];
      var a = alpha[i] / 255;
      if (a > 0.002) {
        r += (sR[i] - r) * a; gr += (sG[i] - gr) * a; b += (sB[i] - b) * a;
      }
      yv = 0.299 * r + 0.587 * gr + 0.114 * b;
      var ty = lut[yv < 0 ? 0 : yv > 255 ? 255 : (yv | 0)];
      if (ty > yv) {
        var kk = ty / (yv + 1);
        r *= kk; gr *= kk; b *= kk;
      }
      var gv = gY[i] * cfg.glow;
      if (gv > 0.5) {
        r = 255 - (255 - r) * (255 - gv) / 255;
        gr = 255 - (255 - gr) * (255 - gv) / 255;
        b = 255 - (255 - b) * (255 - gv) / 255;
      }
      var sw2 = (skin[i] / 255) * cfg.warm;
      if (sw2 > 0.002) { r += sw2 * 16; b -= sw2 * 14; }
      yv = 0.299 * r + 0.587 * gr + 0.114 * b;
      r = yv + (r - yv) * cfg.sat; gr = yv + (gr - yv) * cfg.sat; b = yv + (b - yv) * cfg.sat;
      /* 하이라이트는 부드럽게 눌러 하얗게 날리는 느낌을 줄인다 */
      if (r > 236) r = 236 + (r - 236) * 0.55;
      if (gr > 236) gr = 236 + (gr - 236) * 0.55;
      if (b > 236) b = 236 + (b - 236) * 0.55;
      d[p] = r; d[p + 1] = gr; d[p + 2] = b; d[p + 3] = 255;
    }
    g.putImageData(id, 0, 0);
    return cv;
  }

  function beautyRemember(key, cv) {
    BEAUTY.cache.set(key, cv);
    while (BEAUTY.cache.size > BEAUTY.limit) {
      var first = BEAUTY.cache.keys().next().value;
      BEAUTY.cache.delete(first);
    }
  }

  /* 사진 + 강도 → 보정 캔버스. 아직 계산 전이면 원본(im)을 바로 주고,
     계산이 끝나면 onReady()로 다시 그리게 한다 (첫 화면이 멈추지 않게) */
  function beautySource(p, im, level, onReady) {
    var cfg = BEAUTY.levels[level];
    if (!cfg || level === 'off') return im;
    var key = p.id + '|' + level;
    if (BEAUTY.cache.has(key)) {
      var hit = BEAUTY.cache.get(key);
      BEAUTY.cache.delete(key); BEAUTY.cache.set(key, hit);   // 최근 사용으로 올림
      return hit;
    }
    if (!BEAUTY.pending[key]) {
      BEAUTY.pending[key] = new Promise(function (res, rej) {
        setTimeout(function () {
          try { res(beautyApply(im, cfg)); } catch (e) { rej(e); }
        }, 16);
      }).then(function (cv) {
        delete BEAUTY.pending[key];
        beautyRemember(key, cv);
        if (onReady) onReady();
        return cv;
      }, function (e) {
        delete BEAUTY.pending[key];
        console.warn('뷰티 보정을 건너뜁니다', e);
        if (onReady) onReady();
        return im;
      });
    }
    return im;
  }

  function beautyClear() { BEAUTY.cache.clear(); BEAUTY.pending = {}; }

  var LAYOUTS = {
    strip: { name: '2×6 세로 4컷', sub: '표준 스트립', w: 1200, h: 3600, pw: 2, ph: 6 },
    dual: { name: '4×6 두 장', sub: '2×6 스트립 2장 나란히', w: 2400, h: 3600, pw: 4, ph: 6 },
    grid: { name: '4×6 2×2 격자', sub: '가로 4컷 판', w: 2700, h: 1800, pw: 6, ph: 4 }
  };

  /* ---------------- state ---------------- */
  var ST = {
    step: 'capture',    // capture | select | compose
    mode: 'camera',
    camState: 'idle',   // idle | starting | live | error
    camStarting: false,
    counting: false,
    cdTimer: null,
    still: false,
    stillTimer: null,
    lastPhoto: null,
    photos: [],       // {id,name,file,url,at}
    selected: [],     // ids, in order
    seq: 0,
    known: null,
    pending: null,
    dir: null,
    savedHandle: null,
    poll: null,
    imgs: {},
    camStream: null,
    camDeviceId: null,
    composing: false,
    share: null,
    sig: null,
    autoJumped: false,
    admin: false,     // 관리자 모드 (새로고침하면 꺼짐) — 켜야 폴더 감시·파일 올리기 탭이 보인다
    pickerOpen: false, // 🖼️ 프레임 크게 고르기 전체 화면 열림
    auto: { on: false, token: 0, timer: null, res: null },   // 연속 촬영
    review: { on: false, n: 0, total: 0 },                   // 컷 사이 2초 — 방금 찍은 컷 보여 주는 중
    bridge: {
      on: false, info: null, busy: false, checking: false,
      shots: 0, lastErr: null, timer: null, failCount: 0
    }
  };

  /* ---------------- elements ---------------- */
  var el = {};
  function cacheEls() {
    ['stage', 'stageImg', 'stageEmpty', 'stageTag', 'stageBridge', 'stageBridgeFolder', 'stageBusy', 'stageBusyText',
      'shotProgress', 'btnToSelect', 'countNum', 'pickTotal', 'slots', 'thumbs',
      'btnCompose', 'btnClearSel', 'btnNewSession', 'btnRetake', 'paneFolder', 'paneUpload', 'paneCamera',
      'camVideo', 'btnCapture', 'camSelect', 'fileInput', 'btnPickFiles', 'btnConnect', 'btnReconnect',
      'stageState', 'stageDot', 'emptyTitle', 'emptySub', 'camTip',
      'camFail', 'camFailTitle', 'camFailMsg', 'btnCamRetry', 'btnCamToUpload', 'countdown', 'timerToggle',
      'stepCapture', 'stepSelect', 'stepCompose', 'canvas', 'layoutSeg', 'framegrid', 'frameName',
      'filterSeg', 'beautySeg', 'mirror', 'cutline',
      'btnPrint', 'btnPng', 'btnQr', 'btnBack', 'btnNext', 'modal', 'modalBody', 'btnSettings',
      'viewer', 'viewerImg', 'btnSave', 'viewerInfo', 'appRoot', 'printImg', 'pageStyle',
      'queueHint', 'bridgeBadge', 'customFrameInput', 'modeBtns', 'btnCapture1', 'autoPill',
      'stageReview', 'restBar',
      'btnFrameBig', 'frameCurCanvas', 'framePicker', 'fpName', 'fpLayout', 'fpCanvas', 'fpPvBox', 'fpDone'
    ].forEach(function (id) { el[id] = document.getElementById(id); });
  }

  /* ============================================================
     사진 큐
     ============================================================ */
  function addPhotos(items) {
    if (!items || !items.length) return;
    var added = 0, lastSeq = ST.seq;
    items.forEach(function (it) {
      ST.seq += 1;
      ST.photos.push({
        id: 'ph' + ST.seq,
        name: it.name,
        file: it.file,
        url: URL.createObjectURL(it.file),
        at: Date.now()
      });
      added++;
    });
    if (!added) return;
    flashStage(ST.photos[ST.photos.length - 1]);
    beep();
    updateProgress();
    renderPickGrid();
    renderQueue();
    maybeAutoSelect();
  }

  function photoById(id) {
    for (var i = 0; i < ST.photos.length; i++) if (ST.photos[i].id === id) return ST.photos[i];
    return null;
  }

  function togglePick(id) {
    var i = ST.selected.indexOf(id);
    if (i >= 0) { ST.selected.splice(i, 1); }
    else if (ST.selected.length < 4) { ST.selected.push(id); }
    else {
      ST.selected.shift();
      ST.selected.push(id);
      toast('가장 먼저 고른 컷을 새 컷으로 바꿨어요');
    }
    renderQueue();
    refreshPickStates();
  }

  /* 2단계: 찍은 사진 그리드 (사진 목록이 바뀔 때만 다시 그리고, 선택 표시만 갱신) */
  function renderPickGrid(force) {
    if (!el.thumbs) return;
    var sig = ST.photos.map(function (p) { return p.id; }).join(',');
    if (!force && sig === ST.gridSig) { refreshPickStates(); return; }
    ST.gridSig = sig;
    var html = '';
    ST.photos.forEach(function (p, i) {
      html += '<div class="thumb" data-pick="' + p.id + '">' +
        '<img src="' + p.url + '" alt="" draggable="false">' +
        '<div class="tonum">' + (i + 1) + '</div>' +
        '</div>';
    });
    el.thumbs.innerHTML = html;
    $$('[data-pick]', el.thumbs).forEach(function (n) {
      n.addEventListener('click', function () { togglePick(n.getAttribute('data-pick')); });
    });
    refreshPickStates();
  }

  /* 선택 상태만 갱신 — 그리드가 흔들리지 않게 */
  function refreshPickStates() {
    if (!el.thumbs) return;
    $$('[data-pick]', el.thumbs).forEach(function (node) {
      var idx = ST.selected.indexOf(node.getAttribute('data-pick'));
      node.classList.toggle('sel', idx >= 0);
      var b = node.querySelector('.pickno');
      if (idx >= 0) {
        if (!b) { b = document.createElement('div'); b.className = 'pickno'; node.appendChild(b); }
        b.textContent = CIRC.charAt(idx);
      } else if (b) {
        b.remove();
      }
    });
  }

  /* 2단계: 4컷 미리보기 + 계속 버튼 */
  function renderQueue() {
    if (el.countNum) el.countNum.textContent = ST.selected.length;
    if (el.pickTotal) el.pickTotal.textContent = ST.photos.length;
    var ids = ST.selected;
    var slotsHtml = '';
    for (var i = 0; i < 4; i++) {
      var p = ids[i] ? photoById(ids[i]) : null;
      if (p) {
        slotsHtml += '<div class="slot filled"><img src="' + p.url + '" alt="">' +
          '<div class="num">' + (i + 1) + '</div></div>';
      } else {
        slotsHtml += '<div class="slot"><span>' + CIRC.charAt(i) + ' ' + (i + 1) + '컷</span></div>';
      }
    }
    if (el.slots) el.slots.innerHTML = slotsHtml;

    var n = ST.selected.length;
    if (el.btnCompose) {
      el.btnCompose.disabled = n < 4;
      el.btnCompose.textContent = n < 4 ? ('4장을 고르면 계속 (' + n + '/4)') : '계속 (합성하기) →';
    }
    if (el.queueHint) {
      el.queueHint.textContent = ST.photos.length > 4
        ? (ST.photos.length + '장 중 마음에 드는 4장을 누른 순서대로 골라 주세요.')
        : '마음에 드는 사진 4장을 누른 순서대로 골라 주세요.';
    }
  }

  /* 1단계: 촬영 진행 표시 */
  function updateProgress() {
    var target = autoTarget();
    if (el.shotProgress) el.shotProgress.textContent = ST.photos.length + ' / ' + target;
    if (el.btnToSelect) {
      el.btnToSelect.disabled = ST.photos.length < 4;
      el.btnToSelect.textContent = ST.photos.length >= 4
        ? ('찍은 사진 고르기 (' + ST.photos.length + ') →')
        : '찍은 사진 고르기 →';
    }
    if (el.camTip) {
      el.camTip.textContent = ST.review.on
        ? '📸 방금 찍은 컷을 2초 동안 보여 주고 있어요 — 끝나면 다시 라이브 화면으로 돌아가 다음 카운트다운이 시작됩니다.'
        : (ST.auto.on
          ? '🎬 5초 카운트다운 → 찍기 → 2초 쉬기로 ' + target + '장을 찍고 있어요 — ⏹️ 촬영 중단을 누르면 멈춥니다.'
          : (ST.bridge.on
            ? '🎬 연속 촬영을 누르면 5초 카운트다운으로 ' + target + '장을 찍어요 · 컷마다 방금 찍은 사진을 2초 보여 줍니다 (DSLR 실제 셔터).'
            : '🎬 연속 촬영을 누르면 5초 카운트다운으로 ' + target + '장을 찍어요 · 컷마다 방금 찍은 사진을 2초 보여 줍니다. 📷 1장 촬영(또는 스페이스바)으로 한 장씩도 찍을 수 있어요.'));
    }
    if (el.autoPill && ST.auto.on) el.autoPill.textContent = '🎬 자동 촬영 ' + Math.min(ST.photos.length, target) + ' / ' + target;
  }

  /* 촬영 화면(#stage)은 세 모드가 함께 쓴다 */
  function renderStage() {
    if (!el.stage) return;
    var cam = ST.mode === 'camera';
    var live = cam && !!ST.camStream && ST.camState === 'live';
    var failed = cam && ST.camState === 'error';
    var bridgeOnly = cam && ST.bridge.on && !live;
    var still = cam && ST.still && !!ST.lastPhoto;
    var showImg = still || (!cam && !!ST.lastPhoto);
    var showEmpty = !live && !failed && !showImg && !bridgeOnly;

    el.camVideo.classList.toggle('hidden', !live);
    el.camFail.classList.toggle('hidden', !(failed && !ST.bridge.on));
    el.stageEmpty.classList.toggle('hidden', !showEmpty);
    el.stageImg.classList.toggle('hidden', !showImg);
    if (el.stageBridge) el.stageBridge.classList.toggle('hidden', !bridgeOnly);
    if (showImg) { if (el.stageImg.getAttribute('src') !== ST.lastPhoto.url) el.stageImg.src = ST.lastPhoto.url; }
    else el.stageImg.removeAttribute('src');

    if (el.stageBridgeFolder) {
      var f = (ST.bridge.info && ST.bridge.info.watch_folder) || '';
      el.stageBridgeFolder.textContent = f ? ('감시 폴더 · ' + f) : '감시 폴더 확인 중…';
    }

    // 빈 화면 안내 문구
    if (cam) {
      el.emptyTitle.textContent = '카메라를 켜는 중…';
      el.emptySub.textContent = '주소창에 뜨는 카메라 허용을 눌러 주세요';
    } else if (ST.mode === 'folder') {
      el.emptyTitle.textContent = '찍은 사진이 여기에 바로 보여요';
      el.emptySub.textContent = '아래 📁 사진 폴더 연결을 누르면 새 사진이 자동으로 들어와요';
    } else {
      el.emptyTitle.textContent = '찍은 사진이 여기에 바로 보여요';
      el.emptySub.textContent = '아래 📤 사진 파일 고르기로 사진을 넣어 주세요';
    }

    if (ST.auto.on) el.stageTag.textContent = still ? (ST.review.on ? '🎬 자동 촬영 · 2초 쉬는 중' : '🎬 자동 촬영 · 방금 찍은 컷') : '🎬 자동 촬영 중';
    else if (still) el.stageTag.textContent = '방금 찍은 컷';
    else if (cam) el.stageTag.textContent = live ? (ST.bridge.on ? '● 라이브 · DSLR 원본' : '● 라이브') : (ST.bridge.on ? 'DSLR 연동' : (failed ? '카메라 꺼짐' : '연결 중'));
    else el.stageTag.textContent = ST.lastPhoto ? ST.lastPhoto.name : '대기 중';

    var text, on = false;
    if (cam) {
      if (live) { text = ST.bridge.on ? '카메라 켜짐 · DSLR 원본으로 촬영' : '카메라 켜짐 · 라이브'; on = true; }
      else if (bridgeOnly) { text = 'DSLR 셔터 연동됨 · 원본으로 촬영'; on = true; }
      else if (failed) { text = '카메라 연결 안 됨'; }
      else { text = '카메라를 켜는 중…'; }
    } else if (ST.mode === 'folder') {
      text = ST.dir ? ('감시 중 · ' + (ST.dir.name || '폴더') + ' · 새 사진을 기다리는 중') : '폴더가 연결되지 않았어요';
      on = !!ST.dir;
    } else {
      text = '사진 파일을 고르세요';
    }
    el.stageState.textContent = text;
    el.stageDot.classList.toggle('live', on);
  }

  /* 방금 찍은 컷을 stage 에 잠깐 띄운다 (ms 동안 유지) */
  function holdStill(ms) {
    if (!ST.lastPhoto) return;
    ST.still = true;
    clearTimeout(ST.stillTimer);
    ST.stillTimer = setTimeout(function () { ST.still = false; renderStage(); }, ms);
    renderStage();
  }

  function flashStage(p) {
    if (!p) return;
    ST.lastPhoto = p;
    el.stage.classList.remove('flash');
    void el.stage.offsetWidth;
    el.stage.classList.add('flash');
    if (ST.mode === 'camera') holdStill(ST.auto.on ? 900 : 1100);
    else renderStage();
  }

  var AC = null;
  function audioCtx() {
    AC = AC || new (window.AudioContext || window.webkitAudioContext)();
    if (AC.state === 'suspended') AC.resume();
    return AC;
  }
  function beep() {
    if (!S.beep) return;
    try {
      var ac = audioCtx();
      var o = ac.createOscillator(), g = ac.createGain();
      o.type = 'sine'; o.frequency.value = 880;
      g.gain.setValueAtTime(0.001, ac.currentTime);
      g.gain.exponentialRampToValueAtTime(0.22, ac.currentTime + 0.012);
      g.gain.exponentialRampToValueAtTime(0.001, ac.currentTime + 0.16);
      o.connect(g); g.connect(ac.destination);
      o.start(); o.stop(ac.currentTime + 0.18);
    } catch (e) { }
  }
  /* DSLR 기계 셔터 '찰칵' 소리 (미러 + 셔터 두 번) */
  function shutterSound() {
    if (!S.beep) return;
    try {
      var ac = audioCtx();
      var dur = 0.12, n = Math.floor(ac.sampleRate * dur);
      var buf = ac.createBuffer(1, n, ac.sampleRate);
      var d = buf.getChannelData(0);
      for (var i = 0; i < n; i++) {
        var t = i / n;
        d[i] = (Math.random() * 2 - 1) * Math.pow(1 - t, 3) * 0.9;
      }
      [0, 0.105].forEach(function (offset, k) {
        var src = ac.createBufferSource();
        src.buffer = buf;
        var bp = ac.createBiquadFilter();
        bp.type = 'bandpass'; bp.frequency.value = k ? 1900 : 3000; bp.Q.value = 0.9;
        var g = ac.createGain(); g.gain.value = k ? 0.34 : 0.5;
        src.connect(bp); bp.connect(g); g.connect(ac.destination);
        src.start(ac.currentTime + offset);
      });
    } catch (e) { }
  }

  function maybeAutoSelect() {
    if (ST.step !== 'capture' || !S.autoSelect) return;
    if (ST.auto.on) return;   // 연속 촬영 중에는 마지막 컷을 2초 보여 준 뒤 autoDone 이 넘긴다
    var need = ST.mode === 'camera' ? autoTarget() : 4;
    if (ST.photos.length < need) { return; }
    if (ST.autoJumped) return;
    ST.autoJumped = true;
    if (ST.auto.on) stopAuto(false);
    toast(ST.photos.length + '장 찼어요! 마음에 드는 4컷을 골라 주세요', 'ok');
    setTimeout(function () { if (ST.step === 'capture') enterSelect(); }, 900);
  }

  /* ============================================================
     3단계 화면 전환
     ============================================================ */
  function goStep(step) {
    if (step !== 'capture' && ST.auto.on) stopAuto(false);
    ST.step = step;
    el.stepCapture.classList.toggle('hidden', step !== 'capture');
    el.stepSelect.classList.toggle('hidden', step !== 'select');
    el.stepCompose.classList.toggle('hidden', step !== 'compose');
    applyAdmin();
    document.body.classList.toggle('focus-mode', step !== 'capture');
    window.scrollTo(0, 0);
    if (step === 'capture') { renderStage(); updateProgress(); }
    if (step === 'select') { renderPickGrid(); renderQueue(); }
  }

  function enterSelect() {
    if (ST.photos.length < 4) { toast('4장을 찍어야 고를 수 있어요', 'bad'); return; }
    if (ST.selected.length === 0 && ST.photos.length === 4) {
      ST.photos.forEach(function (p) { ST.selected.push(p.id); });
    }
    goStep('select');
  }

  /* ============================================================
     모드: 카메라 / 폴더 감시 / 파일 올리기
       · 기본은 카메라만 — 상단 탭은 관리자 모드에서만 보인다
     ============================================================ */
  function applyAdmin() {
    var show = !!ST.admin && ST.step === 'capture';
    if (el.modeBtns) el.modeBtns.classList.toggle('hidden', !show);
    document.body.classList.toggle('admin-mode', !!ST.admin && ST.step === 'capture');
  }

  function setMode(m, force) {
    if (ST.auto.on) stopAuto(false);
    if (!ST.admin && !force && m !== 'camera') m = 'camera';   // 학생 키오스크: 카메라 화면만
    if (ST.mode !== m) { ST.still = false; clearTimeout(ST.stillTimer); }
    ST.mode = m;
    $$('#modeBtns button').forEach(function (b) { b.classList.toggle('on', b.getAttribute('data-mode') === m); });
    el.paneFolder.classList.toggle('hidden', m !== 'folder');
    el.paneUpload.classList.toggle('hidden', m !== 'upload');
    if (el.paneCamera) el.paneCamera.classList.toggle('hidden', m !== 'camera');
    if (m === 'camera') { startCam(); updateCaptureBtn(); } else { stopCam(); }
    renderStage();
    updateProgress();
  }

  /* --- 폴더 감시 --- */
  function folderUI() {
    var on = !!ST.dir;
    el.btnConnect.textContent = on ? '📁 다른 폴더 연결' : '📁 사진 폴더 연결';
    el.btnReconnect.classList.toggle('hidden', on || !ST.savedHandle);
    renderStage();
  }

  async function connectFolder() {
    if (!('showDirectoryPicker' in window)) {
      toast('폴더 감시는 크롬·엣지에서만 됩니다. 「파일 올리기」를 써 주세요', 'bad');
      return;
    }
    var h;
    try {
      h = await window.showDirectoryPicker({ id: 'eosphoto', mode: 'read' });
    } catch (e) {
      if (e && e.name === 'AbortError') return;
      toast('폴더를 열지 못했어요: ' + (e && e.message ? e.message : e), 'bad');
      return;
    }
    await useDir(h);
  }

  async function useDir(h) {
    ST.dir = h;
    ST.savedHandle = h;
    try { await idbSet('dir', h); } catch (e) { }
    ST.known = new Set();
    ST.pending = new Map();
    var existing = [];
    try {
      for await (var e of h.values()) {
        if (e.kind === 'file' && IMGRE.test(e.name)) {
          ST.known.add(e.name);
          existing.push(e);
        }
      }
    } catch (err) {
      toast('폴더를 읽지 못했어요. 권한을 다시 허용해 주세요', 'bad');
      ST.dir = null; folderUI(); return;
    }
    existing.sort(function (a, b) { return a.name.localeCompare(b.name, undefined, { numeric: true }); });
    folderUI();
    startPoll();
    if (!S.newOnly && existing.length) {
      var items = [];
      for (var i = 0; i < existing.length && i < 40; i++) {
        try { items.push({ name: existing[i].name, file: await existing[i].getFile() }); } catch (_) { }
      }
      if (items.length) { addPhotos(items); toast('기존 사진 ' + items.length + '장을 불러왔어요'); }
    } else {
      toast('연결됐어요. 이제 새로 찍히는 사진만 자동으로 들어옵니다', 'ok');
    }
  }

  function startPoll() {
    stopPoll();
    ST.poll = setInterval(scan, 1000);
    scan();
  }
  function stopPoll() { if (ST.poll) { clearInterval(ST.poll); ST.poll = null; } }

  async function scan() {
    if (!ST.dir) return;
    var fresh = [];
    try {
      for await (var e of ST.dir.values()) {
        if (e.kind === 'file' && IMGRE.test(e.name) && !ST.known.has(e.name)) fresh.push(e);
      }
    } catch (err) {
      stopPoll();
      ST.dir = null;
      folderUI();
      toast('폴더 접근이 끊겼어요. 「다시 연결」을 눌러 주세요', 'bad');
      return;
    }
    if (!fresh.length) return;
    fresh.sort(function (a, b) { return a.name.localeCompare(b.name, undefined, { numeric: true }); });
    var ready = [];
    for (var i = 0; i < fresh.length; i++) {
      var name = fresh[i].name, f;
      try { f = await fresh[i].getFile(); } catch (_) { continue; }
      if (!f.size) continue;
      var prev = ST.pending.get(name);
      if (prev === undefined) { ST.pending.set(name, f.size); continue; }
      if (prev !== f.size) { ST.pending.set(name, f.size); continue; }
      ST.pending.delete(name);
      ST.known.add(name);
      ready.push({ name: name, file: f });
    }
    if (ready.length) addPhotos(ready);
  }

  /* --- 파일 올리기 --- */
  function onFilesPicked(files) {
    var arr = Array.prototype.slice.call(files).filter(function (f) { return f.type.indexOf('image/') === 0 || IMGRE.test(f.name); });
    if (!arr.length) return;
    arr.sort(function (a, b) { return (a.lastModified || 0) - (b.lastModified || 0); });
    addPhotos(arr.map(function (f) { return { name: f.name, file: f }; }));
    toast(arr.length + '장을 추가했어요');
  }

  /* --- 카메라 / 캡처보드 --- */
  function camError(title, msg) {
    ST.camState = 'error';
    if (el.camFailTitle) { el.camFailTitle.textContent = title; el.camFailMsg.textContent = msg; }
    renderStage();
  }

  function describeCamError(e) {
    var name = (e && e.name) || '';
    if (name === 'NotAllowedError' || name === 'SecurityError') {
      camError('카메라 권한이 꺼져 있어요', '주소창 오른쪽의 카메라 아이콘 → 「허용」으로 바꾸고 다시 시도해 주세요. (시크릿 창은 권한이 기억되지 않아요)');
    } else if (name === 'NotFoundError' || name === 'DevicesNotFoundError' || name === 'OverconstrainedError' || name === 'ConstraintNotSatisfiedError') {
      camError('카메라를 찾지 못했어요', '웹캠·캡처보드가 연결돼 있는지 확인하고 다시 시도해 주세요. DSLR은 🔌 DSLR 연동을 켜면 웹캠 없이도 찍을 수 있어요.');
    } else if (name === 'NotReadableError' || name === 'TrackStartError') {
      camError('카메라를 다른 프로그램이 쓰고 있어요', 'EOS Utility·줌·카메라 앱을 닫고 다시 시도해 주세요.');
    } else {
      camError('카메라를 열지 못했어요', (e && e.message ? e.message : '알 수 없는 오류') + ' — 다시 시도하거나 📤 파일 올리기로 찍어 둔 사진을 쓸 수 있어요.');
    }
  }

  async function startCam(deviceId) {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      camError('이 브라우저에서는 카메라를 쓸 수 없어요', '크롬·엣지로 열면 바로 쓸 수 있어요. 지금은 📤 파일 올리기로 4컷을 만들 수 있어요.');
      return;
    }
    if (ST.camStarting) return;
    if (!deviceId && ST.camStream && ST.camState === 'live') { renderStage(); return; }
    stopCam();
    ST.camState = 'starting';
    ST.camStarting = true;
    renderStage();
    var videoOpt = deviceId
      ? { deviceId: { exact: deviceId } }
      : { width: { ideal: 1920 }, height: { ideal: 1080 } };
    try {
      var st = await navigator.mediaDevices.getUserMedia({ video: videoOpt, audio: false });
      ST.camStarting = false;
      if (ST.mode !== 'camera') { st.getTracks().forEach(function (t) { t.stop(); }); ST.camState = 'idle'; return; }
      ST.camStream = st;
      el.camVideo.srcObject = st;
      try { await el.camVideo.play(); } catch (e) { }
      ST.camState = 'live';
      if (deviceId) ST.camDeviceId = deviceId;
      renderStage();
      updateCaptureBtn();
      await fillCamList();
    } catch (e) {
      ST.camStarting = false;
      describeCamError(e);
    }
  }

  async function fillCamList() {
    if (!navigator.mediaDevices || !navigator.mediaDevices.enumerateDevices) return;
    try {
      var devs = await navigator.mediaDevices.enumerateDevices();
      var cams = devs.filter(function (d) { return d.kind === 'videoinput'; });
      var cur = ST.camDeviceId;
      if (!cur && ST.camStream) {
        var tr = ST.camStream.getVideoTracks()[0];
        var s = tr && tr.getSettings ? tr.getSettings() : {};
        cur = s.deviceId || null;
        ST.camDeviceId = cur;
      }
      if (!el.camSelect) return;
      el.camSelect.innerHTML = cams.map(function (d, i) {
        var label = d.label || ('카메라 ' + (i + 1));
        return '<option value="' + d.deviceId + '"' + (d.deviceId === cur ? ' selected' : '') + '>' + esc(label) + '</option>';
      }).join('');
      el.camSelect.classList.toggle('hidden', cams.length <= 1);
    } catch (e) { }
  }

  function stopCam() {
    if (ST.counting) finishCountdown();
    if (ST.camStream) {
      ST.camStream.getTracks().forEach(function (t) { t.stop(); });
      ST.camStream = null;
      el.camVideo.srcObject = null;
    }
    ST.camState = 'idle';
  }

  /* --- 촬영: 브릿지(실제 셔터) or 화면 캡처 --- */
  function captureCam() {
    return new Promise(function (res) {
      var v = el.camVideo;
      if (!v || !v.videoWidth) {
        toast('카메라 화면이 아직 준비되지 않았어요', 'bad');
        if (ST.camState !== 'live') startCam();
        res(false); return;
      }
      // 화면에서 보이는 구도 = 최종 프레임 칸 구도 (WYSIWYG)
      //   라이브 뷰(object-fit:cover)와 똑같이 지금 레이아웃·프레임의 사진 칸 비율로 가운데 크롭해서 담는다
      var asp = slotAspect();
      var vw = v.videoWidth, vh = v.videoHeight;
      var sw = vw, sh = vh, sx = 0, sy = 0;
      if (vw / vh > asp) { sh = vh; sw = Math.max(1, Math.round(vh * asp)); sx = Math.round((vw - sw) / 2); }
      else { sw = vw; sh = Math.max(1, Math.round(vw / asp)); sy = Math.round((vh - sh) / 2); }
      var c = document.createElement('canvas');
      c.width = sw; c.height = sh;
      c.getContext('2d').drawImage(v, sx, sy, sw, sh, 0, 0, sw, sh);
      c.toBlob(function (b) {
        if (!b) { res(false); return; }
        var f = new File([b], 'cam_' + stamp() + '.jpg', { type: 'image/jpeg' });
        addPhotos([{ name: f.name, file: f }]);
        res(true);
      }, 'image/jpeg', 0.94);
    });
  }

  function setBusy(on, text) {
    if (!el.stageBusy) return;
    el.stageBusy.classList.toggle('hidden', !on);
    if (text && el.stageBusyText) el.stageBusyText.textContent = text;
  }

  async function snapBridge() {
    if (ST.bridge.busy) return;
    ST.bridge.busy = true;
    ST.still = false;
    clearTimeout(ST.stillTimer);
    shutterSound();
    el.stage.classList.remove('flash');
    void el.stage.offsetWidth;
    el.stage.classList.add('flash');
    setBusy(true, 'DSLR 셔터 · 원본 받는 중…');
    updateCaptureBtn();
    var ctl = new AbortController();
    var to = setTimeout(function () { ctl.abort(); }, 14000);
    try {
      var r = await fetch(BRIDGE + '/snap', { method: 'POST', signal: ctl.signal, cache: 'no-store' });
      var j = null;
      try { j = await r.json(); } catch (e) { j = null; }
      if (j && j.ok && j.image) {
        var blob = dataURLtoBlob(j.image);
        var name = j.filename || ('DSLR_' + stamp() + '.jpg');
        addPhotos([{ name: name, file: new File([blob], name, { type: blob.type || 'image/jpeg' }) }]);
        ST.bridge.shots++;
        ST.bridge.lastErr = null;
        toast('📸 DSLR 원본 ' + Math.round(blob.size / 1024) + 'KB 들어왔어요', 'ok');
        return true;
      }
      return bridgeFail(j && j.error, j && j.message);
    } catch (e) {
      return bridgeFail('network', e && e.message);
    } finally {
      clearTimeout(to);
      ST.bridge.busy = false;
      setBusy(false);
      updateCaptureBtn();
    }
  }

  function bridgeFail(code, msg) {
    ST.bridge.lastErr = code || 'error';
    var text = {
      shutter_timeout: '셔터는 터졌는데 사진이 폴더에 안 들어왔어요 (EOS Utility 저장 폴더 확인)',
      no_window: 'EOS Utility 「원격 촬영」 창을 찾지 못했어요',
      folder_missing: '감시 폴더를 찾지 못했어요',
      busy: '앞 컷을 아직 받는 중이에요',
      network: 'DSLR 브릿지가 꺼진 것 같아요'
    }[code] || (msg || 'DSLR 촬영에 실패했어요');
    if (el.camVideo && el.camVideo.videoWidth) {
      toast(text + ' · 화면 캡처로 대신 찍습니다', 'bad');
      bridgeProbe(true);
      return captureCam();
    }
    toast(text, 'bad');
    bridgeProbe(true);
    return Promise.resolve(false);
  }

  /* --- DSLR 브릿지 연결 확인 --- */
  /* 크롬 「로컬 네트워크 접근」 권한 상태 (공개 https 페이지 → 127.0.0.1 요청에 필요) */
  async function lnaState() {
    // 브릿지 화면이거나 이미 로컬 주소로 열린 페이지면 권한 자체가 필요 없다
    if (IS_LOCAL || /^(127\.0\.0\.1|localhost)$/i.test(location.hostname)) return 'granted';
    try {
      if (navigator.permissions && navigator.permissions.query) {
        var st = await navigator.permissions.query({ name: 'local-network-access' });
        return st.state || 'unknown';
      }
    } catch (e) { }
    return 'unsupported';
  }

  async function bridgeProbe(force) {
    if (!window.fetch || !location.protocol.startsWith('http')) return;
    if (ST.bridge.checking && !force) return;
    ST.bridge.checking = true;
    var ctl = new AbortController();
    var to = setTimeout(function () { ctl.abort(); }, 2000);
    try {
      var base = BRIDGE;
      var probe = async function (b) {
        var r = await fetch(b + '/status?t=' + Date.now(), { signal: ctl.signal, cache: 'no-store' });
        var j = await r.json();
        if (!j || !j.ok) throw new Error('bad status');
        return j;
      };
      var j;
      try {
        j = await probe(base);
      } catch (err) {
        // http 로 열린 로컬 서버(브릿지가 내보낸 화면)라면 같은 주소로 한 번 더 시도
        if (location.protocol === 'http:' && location.port && location.origin !== base && !TRIED_SAME_ORIGIN) {
          TRIED_SAME_ORIGIN = true;
          j = await probe(location.origin);
          BRIDGE = location.origin;
          IS_LOCAL = true;
        } else {
          throw err;
        }
      }
      var wasOff = !ST.bridge.on;
      ST.bridge.on = true;
      ST.bridge.info = j;
      ST.bridge.failCount = 0;
      updateBridgeUI();
      if (wasOff) {
        toast('🟢 DSLR 셔터 연동됨 · 촬영하면 실제 셔터가 터져요', 'ok');
      }
    } catch (e) {
      if (ST.bridge.on) {
        ST.bridge.failCount++;
        if (ST.bridge.failCount >= 2) {
          ST.bridge.on = false;
          ST.bridge.info = null;
          updateBridgeUI();
          toast('DSLR 브릿지 연결이 끊겼어요 · 화면 캡처로 찍습니다', 'bad');
        }
      }
    } finally {
      clearTimeout(to);
      ST.bridge.checking = false;
      lnaState().then(function (v) {
        ST.bridge.lna = v;
        updateBridgeUI();
      }).catch(function () { });
      renderStage();
      updateProgress();
    }
  }

  function updateBridgeUI() {
    if (el.bridgeBadge) {
      el.bridgeBadge.classList.toggle('on', ST.bridge.on);
      el.bridgeBadge.classList.toggle('off', !ST.bridge.on);
      var needPerm = !ST.bridge.on && (ST.bridge.lna === 'prompt' || ST.bridge.lna === 'denied');
      el.bridgeBadge.textContent = ST.bridge.on ? '🟢 DSLR 원본 연동'
        : (needPerm ? '🔌 DSLR 연동 (권한)' : '🔌 DSLR 연동');
      el.bridgeBadge.title = ST.bridge.on
        ? 'DSLR 셔터 연동됨 (고화질 원본) · 눌러서 설정 확인'
        : (needPerm ? '크롬의 「로컬 네트워크 접근」 허용이 필요할 수 있어요 · 눌러서 안내'
                    : 'DSLR 실제 셔터와 연동하기 (도우미 프로그램 안내)');
    }
    updateCaptureBtn();
    updateProgress();
  }

  /* --- 촬영 조작: 1장 / 연속 자동 --- */
  function autoTarget() { return Math.max(4, Number(S.target) || DEFAULTS.target); }

  function updateCaptureBtn() {
    if (!el.btnCapture) return;
    if (ST.auto.on) {
      el.btnCapture.textContent = '⏹️ 촬영 중단';
      el.btnCapture.classList.add('counting');
    } else if (ST.counting) {
      el.btnCapture.textContent = '⏹ 취소';
      el.btnCapture.classList.add('counting');
    } else {
      el.btnCapture.classList.remove('counting');
      if (ST.bridge.busy) el.btnCapture.textContent = '📷 원본 받는 중…';
      else el.btnCapture.textContent = '🎬 연속 촬영 시작 (5초·' + autoTarget() + '장)';
    }
    if (el.btnCapture1) el.btnCapture1.classList.toggle('hidden', !!ST.auto.on);
    if (el.autoPill) {
      el.autoPill.classList.toggle('hidden', !ST.auto.on);
      el.autoPill.textContent = '🎬 자동 촬영 ' + Math.min(ST.photos.length, autoTarget()) + ' / ' + autoTarget();
    }
  }

  function tick() {
    try {
      var ac = audioCtx();
      var o = ac.createOscillator(), g = ac.createGain();
      o.type = 'square'; o.frequency.value = 1046;
      g.gain.setValueAtTime(0.0001, ac.currentTime);
      g.gain.exponentialRampToValueAtTime(0.09, ac.currentTime + 0.008);
      g.gain.exponentialRampToValueAtTime(0.0001, ac.currentTime + 0.09);
      o.connect(g); g.connect(ac.destination);
      o.start(); o.stop(ac.currentTime + 0.1);
    } catch (e) { }
  }

  var CD = { done: null, n: 0 };
  function showCd(n) {
    if (!el.countdown) return;
    el.countdown.textContent = String(n);
    el.countdown.classList.remove('hidden', 'pop');
    void el.countdown.offsetWidth;
    el.countdown.classList.add('pop');
    tick();
  }

  /* 카운트다운 시작. done(ok) 이 있으면 숫자가 다 떨어진 뒤 takePhoto 대신 그것을 부른다 */
  function startCountdown(sec, done) {
    if (ST.counting) return false;
    ST.counting = true;
    CD.n = sec; CD.done = done || null;
    showCd(sec);
    updateCaptureBtn();
    ST.cdTimer = setInterval(function () {
      CD.n -= 1;
      if (CD.n > 0) { showCd(CD.n); return; }
      var fin = CD.done; CD.done = null;
      finishCountdown();
      if (fin) fin(true);
      else takePhoto();
    }, 1000);
    return true;
  }

  function finishCountdown() {
    clearInterval(ST.cdTimer);
    ST.cdTimer = null;
    ST.counting = false;
    if (el.countdown) {
      el.countdown.classList.add('hidden');
      el.countdown.classList.remove('pop');
      el.countdown.textContent = '';
    }
    updateCaptureBtn();
  }

  function cancelCountdown(silent) {
    if (!ST.counting) return;
    var fin = CD.done; CD.done = null;
    finishCountdown();
    if (fin) fin(false);
    if (!silent && !ST.auto.on) toast('촬영을 취소했어요');
  }

  function takePhoto() {
    if (ST.bridge.on) { snapBridge(); return; }
    captureCam();
  }

  /* 한 장 촬영 (보조 버튼·스페이스바) */
  function shoot() {
    if (ST.mode !== 'camera' || ST.step !== 'capture') return;
    if (ST.auto.on) { stopAuto(true); return; }
    if (ST.counting) { cancelCountdown(); return; }
    if (ST.bridge.busy) { toast('앞 컷 원본을 받는 중이에요'); return; }
    if (!ST.bridge.on) {
      if (!ST.camStream || ST.camState !== 'live') { startCam(); return; }
      if (!el.camVideo.videoWidth) { toast('카메라 화면이 아직 준비되지 않았어요', 'bad'); return; }
    }
    if (!S.timer) { takePhoto(); return; }
    startCountdown(CD_SEC);
  }

  /* --- 🎬 연속 자동 촬영: 5초 카운트다운 → 촬영 → 방금 찍은 컷 2초 확인 → 다시 5초 --- */
  var CD_SEC = 5;       // 카운트다운 길이(초) — 5 → 4 → 3 → 2 → 1 → 찰칵
  var REST_MS = 2000;   // 컷 사이에 방금 찍은 사진을 화면에 보여 주는 시간

  function sleepMs(ms) {
    return new Promise(function (res) {
      ST.auto.res = res;
      ST.auto.timer = setTimeout(function () { ST.auto.res = null; res(); }, ms);
    });
  }
  /* 중단·새 세션 때 잠자던 autoLoop 를 바로 깨낸다 (안 깨우면 토큰 확인까지 멈춰 있다) */
  function wakeSleep() {
    if (!ST.auto.res) return;
    var r = ST.auto.res;
    ST.auto.res = null;
    clearTimeout(ST.auto.timer);
    r();
  }
  function countdownP(sec) {
    return new Promise(function (res) {
      if (!startCountdown(sec, function (ok) { res(!!ok); })) res(false);
    });
  }
  async function captureOnce() {
    if (ST.bridge.on) return await snapBridge();
    return await captureCam();
  }

  /* 컷 사이 2초 — 방금 찍은 사진을 메인 화면에 그대로 크게 보여 준다 */
  function showReview(n, total) {
    ST.review.on = true; ST.review.n = n; ST.review.total = total;
    if (el.stageReview) {
      var last = n >= total;
      el.stageReview.innerHTML =
        '<b>📸 방금 찍은 컷 ' + n + ' / ' + total + '</b>' +
        '<span class="rs">' + (last ? '마지막 컷이에요 · 곧 사진 고르기로 넘어갑니다' : '잠시 쉬는 중… 다음 컷 준비') + '</span>';
      el.stageReview.classList.remove('hidden');
    }
    if (el.restBar) {
      el.restBar.classList.remove('hidden', 'go');
      void el.restBar.offsetWidth;
      el.restBar.classList.add('go');
    }
    holdStill(REST_MS + 150);   // 2초가 지나도 사진이 바로 깜빡 꺼지지 않게 살짝 더 유지
    updateProgress();
  }

  function clearReview() {
    ST.review.on = false; ST.review.n = 0; ST.review.total = 0;
    if (el.stageReview) { el.stageReview.classList.add('hidden'); el.stageReview.innerHTML = ''; }
    if (el.restBar) { el.restBar.classList.add('hidden'); el.restBar.classList.remove('go'); }
  }

  async function autoRest(token) {
    if (!ST.photos.length) return;
    var n = ST.photos.length, total = autoTarget();
    showReview(n, total);
    renderStage();
    await sleepMs(REST_MS);
    if (token !== ST.auto.token) return;   // 중단 · 새 세션 · 다음 단계
    clearReview();
    ST.still = false;
    clearTimeout(ST.stillTimer);
    renderStage(); updateProgress();
  }

  function startAuto() {
    if (ST.mode !== 'camera' || ST.step !== 'capture') return;
    if (ST.auto.on) { stopAuto(true); return; }
    if (ST.counting) cancelCountdown(true);   // 1장 촬영 타이머가 돌고 있으면 정리하고 시작
    if (!ST.bridge.on) {
      if (!ST.camStream || ST.camState !== 'live') {
        startCam();
        toast('카메라를 켜는 중이에요 — 잠시 뒤 다시 눌러 주세요');
        return;
      }
      if (!el.camVideo.videoWidth) { toast('카메라 화면이 아직 준비되지 않았어요', 'bad'); return; }
    }
    ST.auto.on = true;
    ST.auto.token += 1;
    ST.autoJumped = false;
    clearTimeout(ST.auto.timer);
    updateCaptureBtn(); renderStage();
    toast('🎬 5초 간격으로 ' + autoTarget() + '장을 찍어요 · 컷마다 방금 찍은 사진을 2초 보여 줍니다', 'ok');
    autoLoop(ST.auto.token);
  }

  async function autoLoop(token) {
    var fails = 0;
    while (ST.auto.on && token === ST.auto.token) {
      if (ST.photos.length >= autoTarget()) { autoDone(); return; }
      if (ST.step !== 'capture' || ST.mode !== 'camera') { stopAuto(false); return; }
      var ok = await countdownP(CD_SEC);
      if (!ST.auto.on || token !== ST.auto.token) return;
      if (!ok) { stopAuto(false); return; }   // 카운트다운이 시작되지 못했으면 멈춘 채로 남지 않게
      var got = await captureOnce();
      if (!ST.auto.on || token !== ST.auto.token) return;
      updateCaptureBtn();
      // 촬영이 계속 실패하면(카메라 분리 등) 무한 반복하지 않고 멈춘다
      fails = got ? 0 : fails + 1;
      if (fails >= 3) {
        toast('촬영이 계속 안 돼 연속 촬영을 멈췄어요 · 카메라를 확인해 주세요', 'bad');
        stopAuto(false); return;
      }
      if (!got) { await sleepMs(250); continue; }
      // 찍힌 컷을 2초 보여 주고(쉬는 시간) 다시 5초 카운트다운
      var last = ST.photos.length >= autoTarget();
      await autoRest(token);
      if (!ST.auto.on || token !== ST.auto.token) return;
      if (last) { autoDone(); return; }
    }
  }

  function autoDone() {
    if (!ST.auto.on) return;
    ST.auto.on = false;
    ST.auto.token += 1;
    clearTimeout(ST.auto.timer);
    wakeSleep();
    clearReview();
    updateCaptureBtn(); renderStage(); updateProgress();
    toast('🎬 ' + ST.photos.length + '장 다 찍었어요! 마음에 드는 4컷을 골라 주세요', 'ok');
    if (S.autoSelect && ST.photos.length >= autoTarget()) {
      ST.autoJumped = true;
      setTimeout(function () {
        if (ST.step === 'capture' && !ST.auto.on && !ST.counting) enterSelect();
      }, 700);
    }
  }

  function stopAuto(byUser) {
    if (!ST.auto.on) return;
    ST.auto.on = false;
    ST.auto.token += 1;
    clearTimeout(ST.auto.timer);
    wakeSleep();
    if (ST.counting) cancelCountdown(true);
    var wasReview = ST.review.on;
    clearReview();
    if (wasReview && ST.still) holdStill(900);   // 쉬는 중이었다면 마지막 컷을 잠깐만 더 보여 주고 라이브로
    updateCaptureBtn(); renderStage(); updateProgress();
    if (byUser) toast('연속 촬영을 멈췄어요 · ' + ST.photos.length + '장 찍음');
  }

  /* ============================================================
     프레임 그리기 — 단색 6 + 디자인 5 (+ 내 PNG)
     ============================================================ */
  function hexRgb(h) {
    h = String(h).replace('#', '');
    if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
    var n = parseInt(h, 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }
  function rgba(hex, a) {
    var c = hexRgb(hex);
    return 'rgba(' + c[0] + ',' + c[1] + ',' + c[2] + ',' + a + ')';
  }
  function mix(hexA, hexB, t) {
    var a = hexRgb(hexA), b = hexRgb(hexB);
    return 'rgb(' + Math.round(a[0] + (b[0] - a[0]) * t) + ',' +
      Math.round(a[1] + (b[1] - a[1]) * t) + ',' +
      Math.round(a[2] + (b[2] - a[2]) * t) + ')';
  }

  /* --- 도형 도우미 --- */
  function roundRect(ctx, x, y, w, h, r) {
    r = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.lineTo(x + w - r, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + r);
    ctx.lineTo(x + w, y + h - r);
    ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
    ctx.lineTo(x + r, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - r);
    ctx.lineTo(x, y + r);
    ctx.quadraticCurveTo(x, y, x + r, y);
    ctx.closePath();
  }
  function snowflake(ctx, cx, cy, r, color, lw) {
    ctx.save();
    ctx.translate(cx, cy);
    ctx.strokeStyle = color; ctx.lineWidth = lw; ctx.lineCap = 'round';
    for (var i = 0; i < 6; i++) {
      ctx.save();
      ctx.rotate(i * Math.PI / 3);
      ctx.beginPath();
      ctx.moveTo(0, 0); ctx.lineTo(0, -r);
      ctx.moveTo(0, -r * 0.62); ctx.lineTo(-r * 0.26, -r * 0.82);
      ctx.moveTo(0, -r * 0.62); ctx.lineTo(r * 0.26, -r * 0.82);
      ctx.stroke();
      ctx.restore();
    }
    ctx.restore();
  }
  function sparkle(ctx, cx, cy, r, color) {
    ctx.save();
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(cx, cy - r);
    ctx.quadraticCurveTo(cx + r * 0.16, cy - r * 0.16, cx + r, cy);
    ctx.quadraticCurveTo(cx + r * 0.16, cy + r * 0.16, cx, cy + r);
    ctx.quadraticCurveTo(cx - r * 0.16, cy + r * 0.16, cx - r, cy);
    ctx.quadraticCurveTo(cx - r * 0.16, cy - r * 0.16, cx, cy - r);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }
  function heart(ctx, cx, cy, r, color) {
    ctx.save();
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(cx, cy + r * 0.72);
    ctx.bezierCurveTo(cx - r * 1.15, cy - r * 0.25, cx - r * 0.5, cy - r * 1.05, cx, cy - r * 0.36);
    ctx.bezierCurveTo(cx + r * 0.5, cy - r * 1.05, cx + r * 1.15, cy - r * 0.25, cx, cy + r * 0.72);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  /* ============================================================
     🎄 크리스마스 장식 도우미 (모두 캔버스 벡터)
     ============================================================ */
  function xmasRnd(seed) {
    var s = seed % 2147483647;
    if (s <= 0) s += 2147483646;
    return function () { s = (s * 16807) % 2147483647; return (s - 1) / 2147483646; };
  }
  /* 부드러운 금빛 보케 */
  function bokeh(ctx, x, y, r, rgb, alpha) {
    r = Math.max(1, r);
    var g2 = ctx.createRadialGradient(x, y, 0, x, y, r);
    g2.addColorStop(0, 'rgba(' + rgb + ',' + alpha + ')');
    g2.addColorStop(0.55, 'rgba(' + rgb + ',' + (alpha * 0.32).toFixed(3) + ')');
    g2.addColorStop(1, 'rgba(' + rgb + ',0)');
    ctx.fillStyle = g2;
    ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
  }
  /* 유칼립투스 가지 — 가는 줄기 + 작은 타원잎 (x,y 에서 rot 방향으로 len 만큼) */
  function eucalyptus(ctx, x, y, len, rot, opt) {
    opt = opt || {};
    if (len < 16) return;
    var alpha = opt.alpha == null ? 0.9 : opt.alpha;
    var leafR = len * (opt.leaf || 0.105);
    ctx.save();
    ctx.translate(x, y);
    if (opt.mirror) ctx.scale(-1, 1);
    ctx.rotate(rot);
    /* 줄기 */
    ctx.strokeStyle = 'rgba(226,240,228,' + (0.34 * alpha).toFixed(3) + ')';
    ctx.lineWidth = Math.max(0.55, len * 0.012);
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.quadraticCurveTo(len * 0.52, -len * 0.18, len, -len * 0.06);
    ctx.stroke();
    /* 잎 — 줄기에 붙은 작은 타원잎을 좌우로 번갈아, 성글고 가볍게 */
    var n = 5;
    for (var i = 0; i < n; i++) {
      var u = 0.22 + (i / (n - 1)) * 0.74;
      var py = 2 * (1 - u) * u * (-len * 0.18) + u * u * (-len * 0.06);
      var sgn = (i % 2) ? 1 : -1;
      var r = leafR * (0.86 + Math.sin(u * Math.PI) * 0.30);
      ctx.save();
      ctx.translate(len * u, py);
      ctx.rotate(sgn * 0.62);
      ctx.beginPath();
      ctx.ellipse(r * 0.92, 0, r, r * 0.80, 0, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(124,161,137,' + (0.96 * alpha).toFixed(3) + ')';
      ctx.fill();
      ctx.strokeStyle = 'rgba(190,220,198,' + (0.34 * alpha).toFixed(3) + ')';
      ctx.lineWidth = Math.max(0.4, r * 0.075);
      ctx.stroke();
      ctx.restore();
    }
    ctx.restore();
  }

  /* 사진 칸 사이 빈 띠(가로/세로) 계산 — 장식을 사진 밖에만 두기 위해 */
  function cutSeparators(g) {
    var out = { h: [], v: [] };
    var c = g.cuts;
    for (var i = 0; i < c.length; i++) {
      for (var j = i + 1; j < c.length; j++) {
        var A = c[i], B = c[j];
        if (Math.abs(A.x - B.x) < 1 && Math.abs(A.w - B.w) < 1) {
          var top = A.y < B.y ? A : B, bot = A.y < B.y ? B : A;
          if (bot.y - (top.y + top.h) > 2) {
            out.h.push({ y: (top.y + top.h + bot.y) / 2, x0: A.x, x1: A.x + A.w });
          }
        } else if (Math.abs(A.y - B.y) < 1 && Math.abs(A.h - B.h) < 1) {
          var lft = A.x < B.x ? A : B, rgt = A.x < B.x ? B : A;
          if (rgt.x - (lft.x + lft.w) > 2) {
            out.v.push({ x: (lft.x + lft.w + rgt.x) / 2, y0: A.y, y1: A.y + A.h });
          }
        }
      }
    }
    return out;
  }

  function goldDiamond(ctx, cx, cy, r, alpha) {
    if (r < 0.8) return;
    ctx.save();
    ctx.fillStyle = 'rgba(240,214,150,' + alpha + ')';
    ctx.beginPath();
    ctx.moveTo(cx, cy - r); ctx.lineTo(cx + r, cy);
    ctx.lineTo(cx, cy + r); ctx.lineTo(cx - r, cy);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  /* 디자인 프레임 장식: back(사진 뒤) / front(사진 위) */
  var DECOR = {
    /* 🎄 크리스마스 홀리데이 에디션 — 딥 포레스트 + 얇은 금선 + 유칼립투스 (미니멀) */
    xmas: {
      back: function (ctx, a, g, F) {
        var t = g.s, W = a.w, H = a.h;
        var rnd = xmasRnd(20261224);
        var cuts = g.cuts;
        var GOLD = 'rgba(233,196,106,';

        /* 1) 바탕 — 소리 없이 깊어지는 딥 그린 */
        var grd = ctx.createLinearGradient(a.x, a.y, a.x + W * 0.10, a.y + H);
        grd.addColorStop(0, '#17594A');
        grd.addColorStop(0.28, '#0F4335');
        grd.addColorStop(0.70, '#0A3227');
        grd.addColorStop(1, '#062119');
        ctx.fillStyle = grd;
        ctx.fillRect(a.x, a.y, W, H);

        /* 2) 아주 은은한 빛 — 타이틀 뒤 · 위 모서리 · 아래 */
        bokeh(ctx, a.x + W * 0.5, a.y + g.topB * 0.52, Math.max(W * 0.30, 40 * t), '255,240,214', 0.070);
        bokeh(ctx, a.x + W * 0.13, a.y, Math.max(W * 0.24, 30 * t), '255,214,150', 0.085);
        bokeh(ctx, a.x + W * 0.88, a.y + g.topB * 0.14, Math.max(W * 0.20, 26 * t), '255,208,150', 0.055);
        bokeh(ctx, a.x + W * 0.5, a.y + H, Math.max(W * 0.40, 40 * t), '255,196,140', 0.055);

        /* 3) 눈가루 — 성기고 작게 (사진 칸은 비켜 간다) */
        function inCut(x, y, pad) {
          for (var i = 0; i < cuts.length; i++) {
            var c = cuts[i];
            if (x > c.x - pad && x < c.x + c.w + pad && y > c.y - pad && y < c.y + c.h + pad) return true;
          }
          return false;
        }
        var dust = Math.round(130 * Math.min(1.4, Math.max(0.6, W / 1200)));
        for (var i = 0; i < dust; i++) {
          var sx = a.x + rnd() * W, sy = a.y + rnd() * H;
          if (inCut(sx, sy, 7 * t)) continue;
          ctx.fillStyle = 'rgba(255,252,244,' + (0.05 + rnd() * 0.16).toFixed(3) + ')';
          ctx.beginPath();
          ctx.arc(sx, sy, (0.5 + rnd() * 1.2) * Math.max(0.45, t), 0, Math.PI * 2);
          ctx.fill();
        }
        for (var j = 0; j < Math.round(dust * 0.10); j++) {
          var gx = a.x + rnd() * W, gy = a.y + rnd() * H;
          if (inCut(gx, gy, 10 * t)) continue;
          bokeh(ctx, gx, gy, (2.0 + rnd() * 4.5) * Math.max(0.5, t), '255,216,152', 0.24);
        }

        /* 4) 얇은 금선 프레임 한 줄 */
        ctx.save();
        ctx.strokeStyle = GOLD + '.28)';
        ctx.lineWidth = Math.max(0.6, 1.05 * t);
        ctx.strokeRect(a.x + 15 * t, a.y + 15 * t, W - 30 * t, H - 30 * t);
        ctx.restore();

        /* 5) 위쪽 좌우 — 유칼립투스 가지 하나씩 + 작은 열매 두 알 */
        var sl = g.topB * 1.02;
        eucalyptus(ctx, a.x + g.side * 0.70, a.y + g.topB * 1.00, sl, -0.34, { alpha: 0.95 });
        eucalyptus(ctx, a.x + W - g.side * 0.70, a.y + g.topB * 1.00, sl, -0.34, { alpha: 0.95, mirror: true });
        sparkle(ctx, a.x + g.side * 3.0, a.y + g.topB * 0.26, Math.max(1.6, 5 * t), 'rgba(255,242,206,.5)');
        sparkle(ctx, a.x + W - g.side * 3.0, a.y + g.topB * 0.26, Math.max(1.6, 5 * t), 'rgba(255,242,206,.5)');

        /* 5-1) 좌우 여백 — 사진 밖에 아주 작은 눈꽃 하나씩 */
        for (var q = 0; q < cuts.length; q++) {
          var cq = cuts[q];
          var cyq = cq.y + cq.h * 0.5;
          var rr = Math.min(g.side * 0.20, cq.h * 0.035);
          if (rr > 2) {
            snowflake(ctx, a.x + g.side * 0.48, cyq, rr, 'rgba(255,255,255,.20)', Math.max(0.5, 0.8 * t));
            snowflake(ctx, a.x + W - g.side * 0.48, cyq, rr, 'rgba(255,255,255,.20)', Math.max(0.5, 0.8 * t));
          }
        }

        /* 6) 컷 사이 — 가는 금선 + 작은 다이아몬드 (사진 위로는 넘어가지 않는다) */
        var seps = cutSeparators(g);
        for (var h1 = 0; h1 < seps.h.length; h1++) {
          var s1 = seps.h[h1];
          var hg = ctx.createLinearGradient(s1.x0, s1.y, s1.x1, s1.y);
          hg.addColorStop(0, GOLD + '.02)');
          hg.addColorStop(0.5, GOLD + '.26)');
          hg.addColorStop(1, GOLD + '.02)');
          ctx.save();
          ctx.strokeStyle = hg;
          ctx.lineWidth = Math.max(0.5, 0.9 * t);
          var hp = Math.max(0, Math.min((s1.x1 - s1.x0) * 0.5, (s1.x1 - s1.x0) * 0.5));
          ctx.beginPath();
          ctx.moveTo(s1.x0 + 10 * t, s1.y); ctx.lineTo(s1.x1 - 10 * t, s1.y);
          ctx.stroke();
          ctx.restore();
          goldDiamond(ctx, (s1.x0 + s1.x1) / 2, s1.y, Math.min(g.gap * 0.28, 4.6 * t), '.72');
        }
        for (var v1 = 0; v1 < seps.v.length; v1++) {
          var s2 = seps.v[v1];
          var vg = ctx.createLinearGradient(s2.x, s2.y0, s2.x, s2.y1);
          vg.addColorStop(0, GOLD + '.02)');
          vg.addColorStop(0.5, GOLD + '.26)');
          vg.addColorStop(1, GOLD + '.02)');
          ctx.save();
          ctx.strokeStyle = vg;
          ctx.lineWidth = Math.max(0.5, 0.9 * t);
          ctx.beginPath();
          ctx.moveTo(s2.x, s2.y0 + 10 * t); ctx.lineTo(s2.x, s2.y1 - 10 * t);
          ctx.stroke();
          ctx.restore();
          goldDiamond(ctx, s2.x, (s2.y0 + s2.y1) / 2, Math.min(g.gap * 0.28, 4.6 * t), '.72');
        }

        /* 7) 아래 — 금선 한 줄 + 가운데 작은 가지 두 개 */
        var fy = a.y + H - g.footB;
        var ly = fy + g.footB * 0.15;
        var lx0 = a.x + g.side + 10 * t, lx1 = a.x + W - g.side - 10 * t;
        var lg2 = ctx.createLinearGradient(lx0, ly, lx1, ly);
        lg2.addColorStop(0, GOLD + '.03)');
        lg2.addColorStop(0.5, GOLD + '.24)');
        lg2.addColorStop(1, GOLD + '.03)');
        ctx.save();
        ctx.strokeStyle = lg2;
        ctx.lineWidth = Math.max(0.5, 0.9 * t);
        ctx.beginPath();
        ctx.moveTo(lx0, ly); ctx.lineTo(a.x + W / 2 - 30 * t, ly);
        ctx.moveTo(a.x + W / 2 + 30 * t, ly); ctx.lineTo(lx1, ly);
        ctx.stroke();
        ctx.restore();
        goldDiamond(ctx, a.x + W / 2, ly, Math.max(1.4, 3.2 * t), '.7');

      },

      front: function (ctx, a, g, F) {
        var t = g.s;
        /* 사진마다 얇은 금색 매트선 — 사진 바깥에만 */
        ctx.save();
        ctx.strokeStyle = 'rgba(233,196,106,.30)';
        ctx.lineWidth = Math.max(0.5, 1.0 * t);
        var o = Math.max(2.6 * t, 1.4);
        for (var i = 0; i < g.cuts.length; i++) {
          var c = g.cuts[i];
          ctx.strokeRect(c.x - o, c.y - o, c.w + o * 2, c.h + o * 2);
        }
        ctx.restore();
      }
    },

    /* 🎞️ 레트로 필름 */
    film: {
      back: function (ctx, a, g, F, s) {
        ctx.fillStyle = F.bg;
        ctx.fillRect(a.x, a.y, a.w, a.h);
        // 아주 옅은 세로 결
        ctx.save();
        ctx.globalAlpha = 0.05;
        for (var i = 0; i < 26; i++) {
          ctx.fillStyle = i % 2 ? '#ffffff' : '#000000';
          ctx.fillRect(a.x + (i / 26) * a.w, a.y, 2, a.h);
        }
        ctx.restore();
      },
      front: function (ctx, a, g, F, s) {
        // 퍼포레이션 구멍 (좌우 여백)
        var holeW = Math.max(8, g.side * 0.46);
        var holeH = holeW * 0.68;
        var step = holeH * 2.05;
        var pad = g.side * 0.27;
        ctx.save();
        ctx.fillStyle = '#F5F0E6';
        for (var side = 0; side < 2; side++) {
          var hx = side ? (a.x + a.w - pad - holeW) : (a.x + pad);
          for (var y = a.y + holeH * 0.8; y < a.y + a.h - holeH; y += step) {
            roundRect(ctx, hx, y, holeW, holeH, holeH * 0.24);
            ctx.fill();
          }
        }
        ctx.restore();

        // 컷 번호 01A ~ 04A (컷마다 왼쪽 여백에)
        ctx.save();
        ctx.fillStyle = 'rgba(252,233,200,.92)';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.font = '700 ' + Math.max(9, Math.round(g.side * 0.23)) + 'px ' + FONT;
        for (var i = 0; i < g.cuts.length; i++) {
          var c = g.cuts[i];
          ctx.save();
          ctx.translate(a.x + g.side * 0.5, a.y + c.y + c.h * 0.5);
          ctx.rotate(-Math.PI / 2);
          ctx.fillText('0' + (i + 1) + 'A', 0, 0);
          ctx.restore();
        }
        ctx.restore();

        // 아래 여백 필름 표기
        ctx.save();
        ctx.fillStyle = 'rgba(200,162,104,.95)';
        ctx.font = '700 ' + Math.max(8, Math.round(g.s * 20)) + 'px ' + FONT;
        ctx.textBaseline = 'middle';
        ctx.textAlign = 'left';
        ctx.fillText('JBS FILM 400', a.x + g.side * 1.05, a.y + a.h - g.footB * 0.86);
        ctx.textAlign = 'right';
        ctx.fillText('36 EXP', a.x + a.w - g.side * 1.05, a.y + a.h - g.footB * 0.86);
        ctx.restore();
        // 전체 테두리
        ctx.save();
        ctx.strokeStyle = 'rgba(252,233,200,.22)';
        ctx.lineWidth = Math.max(1, g.s * 4);
        ctx.strokeRect(a.x + 2, a.y + 2, a.w - 4, a.h - 4);
        ctx.restore();
      }
    },

    /* 🩵 파스텔 체크 (잔잔한 깅엄) */
    check: {
      back: function (ctx, a, g, F, s) {
        var t = s;
        ctx.fillStyle = F.bg;
        ctx.fillRect(a.x, a.y, a.w, a.h);
        var band = Math.max(3, Math.round(a.w * 0.0125));
        var period = band * 2;
        ctx.save();
        for (var x = a.x - period; x < a.x + a.w + period; x += period) {
          ctx.fillStyle = 'rgba(247,168,196,.34)';
          ctx.fillRect(x, a.y, band, a.h);
          ctx.fillStyle = 'rgba(150,208,228,.28)';
          ctx.fillRect(x + band, a.y, band, a.h);
        }
        for (var y = a.y - period; y < a.y + a.h + period; y += period) {
          ctx.fillStyle = 'rgba(247,168,196,.34)';
          ctx.fillRect(a.x, y, a.w, band);
          ctx.fillStyle = 'rgba(150,208,228,.28)';
          ctx.fillRect(a.x, y + band, a.w, band);
        }
        // 위·아래 여백은 살짝 밝게 (리본 자리)
        var top = ctx.createLinearGradient(a.x, a.y, a.x, a.y + g.topB * 1.6);
        top.addColorStop(0, 'rgba(255,255,255,.72)');
        top.addColorStop(1, 'rgba(255,255,255,0)');
        ctx.fillStyle = top;
        ctx.fillRect(a.x, a.y, a.w, g.topB * 1.6);
        var bot = ctx.createLinearGradient(a.x, a.y + a.h - g.footB * 1.5, a.x, a.y + a.h);
        bot.addColorStop(0, 'rgba(255,255,255,0)');
        bot.addColorStop(1, 'rgba(255,255,255,.75)');
        ctx.fillStyle = bot;
        ctx.fillRect(a.x, a.y + a.h - g.footB * 1.5, a.w, g.footB * 1.5);
        ctx.restore();
      },
      front: function (ctx, a, g, F, s) {
        var t = s;
        ctx.save();
        ctx.strokeStyle = 'rgba(228,138,172,.9)';
        ctx.lineWidth = Math.max(1, 2 * t);
        ctx.strokeRect(a.x + 11 * t, a.y + 11 * t, a.w - 22 * t, a.h - 22 * t);
        var n = 9;
        for (var i = 0; i < n; i++) {
          var x = a.x + a.w * (0.12 + i * 0.095);
          // 위쪽 가운데는 고정 타이틀이 들어가므로 비워 둔다
          if (x < a.x + a.w * 0.31 || x > a.x + a.w * 0.69) {
            heart(ctx, x, a.y + g.topB * 0.16, 6.5 * t, 'rgba(226,120,166,.85)');
          }
          heart(ctx, x, a.y + a.h - g.footB * 0.08, 6 * t, 'rgba(226,120,166,.7)');
        }
        ctx.restore();
      }
    },

    /* 🎙️ JBS ON AIR — 방송부 스튜디오 */
    onair: {
      back: function (ctx, a, g, F, s) {
        var t = s;
        var grd = ctx.createLinearGradient(a.x, a.y, a.x + a.w, a.y + a.h);
        grd.addColorStop(0, '#0E2144');
        grd.addColorStop(0.5, F.bg);
        grd.addColorStop(1, '#050D1E');
        ctx.fillStyle = grd;
        ctx.fillRect(a.x, a.y, a.w, a.h);
        // 위쪽 스튜디오 조명
        var rg = ctx.createRadialGradient(a.x + a.w * 0.5, a.y, 0, a.x + a.w * 0.5, a.y, a.w * 0.6);
        rg.addColorStop(0, 'rgba(80,140,230,.20)');
        rg.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.fillStyle = rg;
        ctx.fillRect(a.x, a.y, a.w, g.topB * 1.4);
        // 아래쪽 붉은 ON AIR 라인
        ctx.fillStyle = 'rgba(215,38,61,.55)';
        ctx.fillRect(a.x + g.side, a.y + g.topB * 0.94, g.pw, Math.max(1, 1.6 * t));
      },
      front: function (ctx, a, g, F, s) {
        var t = s;
        // ON AIR 배지 (위 왼쪽)
        var bw = Math.max(48, 150 * t), bh = Math.max(16, 46 * t);
        var bx = a.x + g.side * 0.9, by = a.y + g.topB * 0.18;
        ctx.save();
        ctx.fillStyle = '#D7263D';
        roundRect(ctx, bx, by, bw, bh, bh * 0.26); ctx.fill();
        ctx.fillStyle = '#FFF3F3';
        ctx.font = '800 ' + Math.round(bh * 0.5) + 'px ' + FONT;
        ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillText('ON AIR', bx + bw / 2, by + bh / 2 + 1);
        ctx.fillStyle = '#FF6B6B';
        ctx.beginPath();
        ctx.arc(bx + bw + bh * 0.5, by + bh / 2, bh * 0.15, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();

        // 타임코드 (위 오른쪽)
        ctx.save();
        ctx.fillStyle = 'rgba(143,180,232,.95)';
        ctx.font = '700 ' + Math.max(8, Math.round(23 * t)) + 'px ui-monospace,Menlo,monospace';
        ctx.textAlign = 'right'; ctx.textBaseline = 'middle';
        ctx.fillText('REC ● 00:00:12', a.x + a.w - g.side * 0.9, a.y + g.topB * 0.36);
        ctx.restore();

        // 좌우 레벨 미터 눈금
        ctx.save();
        ctx.fillStyle = 'rgba(120,180,255,.55)';
        var lw = Math.max(2, g.side * 0.22);
        var lx = a.x + g.side * 0.34;
        var step = Math.max(5, 13 * t);
        for (var y = a.y + g.topB; y < a.y + a.h - g.footB; y += step) {
          ctx.fillRect(lx, y, lw, Math.max(2, 5 * t));
          ctx.fillRect(a.x + a.w - lx - lw, y, lw, Math.max(2, 5 * t));
        }
        ctx.restore();

        // 아래 여백에 가는 웨이브폼 (날짜 아래)
        var wy = a.y + a.h - Math.max(9, 20 * t);
        var left = a.x + g.side * 1.2, right = a.x + a.w - g.side * 1.2;
        ctx.save();
        ctx.strokeStyle = 'rgba(120,180,255,.6)';
        ctx.lineWidth = Math.max(1, 1.4 * t);
        ctx.beginPath();
        var steps = 60;
        for (var i = 0; i <= steps; i++) {
          var xx = left + (right - left) * (i / steps);
          var hh = (Math.sin(i * 0.85) * 0.5 + Math.sin(i * 2.4) * 0.3 + Math.sin(i * 0.3) * 0.2);
          var yy = wy - Math.abs(hh) * 5 * t;
          if (i === 0) ctx.moveTo(xx, yy); else ctx.lineTo(xx, yy);
        }
        ctx.stroke();
        ctx.restore();
      }
    },

    /* ✨ 하트·스파클 */
    hearts: {
      back: function (ctx, a, g, F, s) {
        var t = s;
        ctx.fillStyle = F.bg;
        ctx.fillRect(a.x, a.y, a.w, a.h);
        var rg = ctx.createRadialGradient(a.x + a.w * 0.2, a.y + a.h * 0.12, 0, a.x + a.w * 0.2, a.y + a.h * 0.12, a.w * 0.75);
        rg.addColorStop(0, 'rgba(255,200,222,.9)');
        rg.addColorStop(1, 'rgba(255,247,252,0)');
        ctx.fillStyle = rg;
        ctx.fillRect(a.x, a.y, a.w, a.h);
        var rg2 = ctx.createRadialGradient(a.x + a.w * 0.85, a.y + a.h * 0.88, 0, a.x + a.w * 0.85, a.y + a.h * 0.88, a.w * 0.7);
        rg2.addColorStop(0, 'rgba(200,222,255,.85)');
        rg2.addColorStop(1, 'rgba(255,247,252,0)');
        ctx.fillStyle = rg2;
        ctx.fillRect(a.x, a.y, a.w, a.h);

        var top = a.y + g.topB, bot = a.y + a.h - g.footB;
        for (var i = 0; i < 5; i++) {
          // 가운데는 고정 타이틀 자리라 비워 둔다
          if (i !== 2) heart(ctx, a.x + (0.13 + i * 0.185) * a.w, a.y + g.topB * (i % 2 ? 0.28 : 0.62), 11 * t, 'rgba(224,110,158,.55)');
          if (i !== 2) heart(ctx, a.x + (0.1 + i * 0.2) * a.w, a.y + a.h - g.footB * (i % 2 ? 0.2 : 0.44), 10 * t, 'rgba(224,110,158,.45)');
        }
        for (var k = 0; k < 3; k++) {
          heart(ctx, a.x + g.side * 0.46, top + (k + 0.5) * (bot - top) / 3, 7.5 * t, 'rgba(224,110,158,.4)');
          heart(ctx, a.x + a.w - g.side * 0.46, top + (k + 0.5) * (bot - top) / 3, 7.5 * t, 'rgba(224,110,158,.4)');
        }
      },
      front: function (ctx, a, g, F, s) {
        var t = s;
        ctx.save();
        ctx.strokeStyle = 'rgba(232,132,176,.95)';
        ctx.lineWidth = Math.max(1, 2.2 * t);
        ctx.strokeRect(a.x + 11 * t, a.y + 11 * t, a.w - 22 * t, a.h - 22 * t);
        ctx.restore();
        for (var i = 0; i < 3; i++) {
          var c = g.cuts[i], n = g.cuts[i + 1];
          if (!n) break;
          heart(ctx, a.x + c.x + c.w / 2, a.y + (c.y + c.h + n.y) / 2, Math.max(3, g.gap * 0.36), 'rgba(224,110,158,.75)');
        }
        sparkle(ctx, a.x + a.w * 0.14, a.y + g.topB * 0.42, 9 * t, 'rgba(255,182,214,.95)');
        sparkle(ctx, a.x + a.w * 0.86, a.y + a.h - g.footB * 0.28, 8 * t, 'rgba(255,182,214,.9)');
        sparkle(ctx, a.x + a.w * 0.5, a.y + g.topB * 0.78, 5.5 * t, 'rgba(255,255,255,.95)');
      }
    }
  };

  /* --- 기하 계산 --- */
  function stripGeom(w, h, frameKey) {
    var s = w / 1200;
    var F = FRAMES[frameKey] || FRAMES.black;
    var side = Math.round(38 * s * (F.sideK || 1));
    var topB = Math.round(120 * s * (F.topK || 1));
    var footB = Math.round(230 * s * (F.footK || 1));
    var gap = Math.round(22 * s);
    var pw = w - side * 2;
    var ph = (h - topB - footB - gap * 3) / 4;
    var cuts = [];
    for (var i = 0; i < 4; i++) cuts.push({ x: side, y: topB + i * (ph + gap), w: pw, h: ph });
    return { s: s, side: side, topB: topB, footB: footB, gap: gap, pw: pw, ph: ph, cuts: cuts, mode: 'strip' };
  }
  function gridGeom(w, h) {
    var s = w / 2700;
    var side = Math.round(w * 0.0355), topB = Math.round(h * 0.085), botB = Math.round(h * 0.075), gap = Math.round(w * 0.0126);
    var cw = (w - side * 2 - gap) / 2;
    var ch = (h - topB - botB - gap) / 2;
    var cuts = [];
    for (var r = 0; r < 2; r++) for (var c = 0; c < 2; c++) {
      cuts.push({ x: side + c * (cw + gap), y: topB + r * (ch + gap), w: cw, h: ch });
    }
    return { s: s, side: side, topB: topB, footB: botB, gap: gap, pw: cw, ph: ch, cuts: cuts, mode: 'grid' };
  }

  function drawPhoto(ctx, img, x, y, w, h, opt) {
    if (!img) {
      var gd = ctx.createLinearGradient(x, y, x + w, y + h);
      gd.addColorStop(0, 'rgba(148,163,184,.55)');
      gd.addColorStop(1, 'rgba(100,116,139,.45)');
      ctx.fillStyle = gd;
      ctx.fillRect(x, y, w, h);
      return;
    }
    ctx.save();
    ctx.beginPath(); ctx.rect(x, y, w, h); ctx.clip();
    var f = FILTERS[opt.filter] ? FILTERS[opt.filter].css : '';
    if (f && 'filter' in ctx) ctx.filter = f;
    var scale = Math.max(w / img.width, h / img.height);
    var dw = img.width * scale, dh = img.height * scale;
    var dx = x + (w - dw) / 2, dy = y + (h - dh) / 2;
    if (opt.mirror) {
      ctx.translate(2 * x + w, 0);
      ctx.scale(-1, 1);
    }
    ctx.drawImage(img, dx, dy, dw, dh);
    ctx.restore();
    ctx.save();
    ctx.strokeStyle = 'rgba(255,255,255,.10)';
    ctx.lineWidth = Math.max(1, Math.round(w * 0.0015));
    ctx.strokeRect(x + .5, y + .5, w - 1, h - 1);
    ctx.restore();
  }

  function paintBack(ctx, a, g, F) {
    if (F.design && DECOR[F.design]) { DECOR[F.design].back(ctx, a, g, F, g.s); return; }
    ctx.fillStyle = F.bg;
    ctx.fillRect(a.x, a.y, a.w, a.h);
  }
  function paintFront(ctx, a, g, F) {
    if (F.custom) {
      if (CUSTOM_IMG) {
        ctx.save();
        ctx.drawImage(CUSTOM_IMG, a.x, a.y, a.w, a.h);
        ctx.restore();
      }
      ctx.save();
      ctx.strokeStyle = 'rgba(255,255,255,.18)';
      ctx.lineWidth = Math.max(1, g.s * 2);
      ctx.strokeRect(a.x + 2, a.y + 2, a.w - 4, a.h - 4);
      ctx.restore();
      return;
    }
    if (F.design && DECOR[F.design] && DECOR[F.design].front) DECOR[F.design].front(ctx, a, g, F, g.s);
  }

  /* ============================================================
     고정 문구 레이어 — 모든 프레임/레이아웃 공통
       · 위쪽 가운데 : 월아한마당 (프레임 위쪽 여백에 자연스럽게)
       · 아래 왼쪽  : 날짜
       · 아래 오른쪽: 진양고 방송부 (작게)
     자간은 직접 계산해 한 글자씩 그린다 (크롬·사파리 모두 같은 결과)
     ============================================================ */
  function measureTracked(ctx, font, text, sp) {
    ctx.font = font;
    var w = 0;
    for (var i = 0; i < text.length; i++) {
      w += ctx.measureText(text.charAt(i)).width;
      if (i < text.length - 1) w += sp;
    }
    return w;
  }
  function fillTracked(ctx, font, text, x, y, sp, align) {
    ctx.save();
    ctx.font = font;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    var total = measureTracked(ctx, font, text, sp);
    var cx = align === 'right' ? x - total : (align === 'center' ? x - total / 2 : x);
    for (var i = 0; i < text.length; i++) {
      var ch = text.charAt(i);
      ctx.fillText(ch, cx, y);
      cx += ctx.measureText(ch).width + sp;
    }
    ctx.restore();
    return total;
  }

  /* 타이틀 자리 — 프레임 위쪽 여백 가운데 */
  function titleBox(ctx, a, g, F, W) {
    var big = (g.mode === 'grid');
    var spRat = (F.titleSp != null ? F.titleSp : 0.06);
    var weight = F.titleWeight || 700;
    var base = W * (big ? 0.058 : 0.079);
    var room = Math.min(g.topB * (big ? 0.86 : 0.66) * 0.64 * (F.titleK || 1), g.topB * (big ? 0.56 : 0.66));
    var size = Math.max(8, Math.min(base, room));
    var font = '', sp = 0, tw = 0;
    function measure(sz) {
      sp = Math.round(sz * spRat);
      font = weight + ' ' + Math.round(sz) + 'px ' + FONT_TITLE;
      return measureTracked(ctx, font, FIXED.title, sp);
    }
    tw = measure(size);
    var maxW = W - 2 * g.side - 4 * g.s;
    if (tw > maxW) { size = Math.max(8, size * maxW / tw); tw = measure(size); }
    return { cx: a.x + W / 2, cy: a.y + g.topB * (F.titleY || 0.47), tw: tw, size: size, font: font, sp: sp };
  }

  /* 위쪽 가운데 고정 타이틀 */
  function drawTitle(ctx, a, g, F, W) {
    var b = titleBox(ctx, a, g, F, W);
    if (b.size < 7) return;
    ctx.save();
    if (F.titleShadow) {
      ctx.shadowColor = 'rgba(0,0,0,' + (F.titleShadowA || 0.40) + ')';
      ctx.shadowBlur = Math.max(2, b.size * (F.titleShadowBlur || 0.18));
      ctx.shadowOffsetY = Math.max(1, b.size * 0.04);
    }
    ctx.fillStyle = F.ink;
    fillTracked(ctx, b.font, FIXED.title, b.cx, b.cy, b.sp, 'center');
    ctx.restore();

    /* 크리스마스 — 타이틀 아래 얇은 금선 + 작은 다이아몬드 (리본 대신) */
    if (!F.titleRule) return;
    var y = b.cy + b.size * 0.68;
    var w = Math.min(b.tw * 0.46, W * 0.22);
    var gap = b.size * 0.22;
    ctx.save();
    var lg = ctx.createLinearGradient(b.cx - w, y, b.cx + w, y);
    lg.addColorStop(0, 'rgba(233,196,106,0)');
    lg.addColorStop(0.16, 'rgba(233,196,106,.55)');
    lg.addColorStop(0.84, 'rgba(233,196,106,.55)');
    lg.addColorStop(1, 'rgba(233,196,106,0)');
    ctx.strokeStyle = lg;
    ctx.lineWidth = Math.max(0.5, 1.0 * g.s);
    ctx.beginPath();
    ctx.moveTo(b.cx - w, y); ctx.lineTo(b.cx - gap, y);
    ctx.moveTo(b.cx + gap, y); ctx.lineTo(b.cx + w, y);
    ctx.stroke();
    ctx.restore();
    goldDiamond(ctx, b.cx, y, Math.max(1.5, b.size * 0.05), '.9');
  }

  /* 아래 왼쪽 날짜 · 오른쪽 진양고 방송부 */
  function drawFooterText(ctx, a, g, F, W, H, dateText) {
    var t = g.s;
    var size = Math.round(W * (g.mode === 'grid' ? 0.0126 : 0.0245));
    if (size < 5) return;
    var y = a.y + H - Math.max(g.footB * 0.30, size * 1.7);
    var pad = g.side + 6 * t;
    ctx.save();
    ctx.textBaseline = 'middle';
    if (dateText) {
      ctx.fillStyle = F.sub;
      fillTracked(ctx, (F.dateWeight || 600) + ' ' + size + 'px ' + FONT, dateText,
        a.x + pad, y, Math.round(size * (F.dateSp || 0.02)), 'left');
    }
    var bs = Math.round(size * (F.brandScale || 1.12));
    if (F.titleShadow) {
      ctx.shadowColor = 'rgba(0,0,0,.34)';
      ctx.shadowBlur = Math.max(1, bs * 0.16);
    }
    ctx.fillStyle = F.brandInk || F.ink;
    fillTracked(ctx, (F.brandWeight || 800) + ' ' + bs + 'px ' + FONT, FIXED.brand,
      a.x + W - pad, y, Math.max(0, Math.round(bs * (F.brandSp || 0.05))), 'right');
    ctx.restore();
  }

  /* 2×6 스트립 하나를 (x,y,w,h) 안에 그린다 */
  function drawStrip(ctx, x, y, w, h, imgs, opt) {
    var g = stripGeom(w, h, opt.frame);
    var F = FRAMES[opt.frame] || FRAMES.black;
    ctx.save();
    ctx.translate(x, y);
    var a = { x: 0, y: 0, w: w, h: h };
    paintBack(ctx, a, g, F);
    for (var i = 0; i < 4; i++) {
      var c = g.cuts[i];
      drawPhoto(ctx, imgs[i], c.x, c.y, c.w, c.h, opt);
    }
    paintFront(ctx, a, g, F);
    drawTitle(ctx, a, g, F, w);
    drawFooterText(ctx, a, g, F, w, h, opt.showDate ? opt.dateText : '');
    ctx.restore();
  }

  /* 4×6 가로 2×2 격자 */
  function drawGrid(ctx, w, h, imgs, opt) {
    var g = gridGeom(w, h);
    var F = FRAMES[opt.frame] || FRAMES.black;
    var a = { x: 0, y: 0, w: w, h: h };
    paintBack(ctx, a, g, F);
    for (var k = 0; k < 4; k++) {
      var c = g.cuts[k];
      drawPhoto(ctx, imgs[k], c.x, c.y, c.w, c.h, opt);
    }
    paintFront(ctx, a, g, F);
    drawTitle(ctx, a, g, F, w);
    drawFooterText(ctx, a, g, F, w, h, opt.showDate ? opt.dateText : '');
  }

  function loadImg(url) {
    if (ST.imgs[url]) return Promise.resolve(ST.imgs[url]);
    return new Promise(function (res, rej) {
      var im = new Image();
      im.onload = function () { ST.imgs[url] = im; res(im); };
      im.onerror = rej;
      im.src = url;
    });
  }

  async function render() {
    if (!FONTS_OK) { try { await ensureFonts(); } catch (e) { } }
    var L = LAYOUTS[S.layout];
    var cv = el.canvas;
    cv.width = L.w; cv.height = L.h;
    var ctx = cv.getContext('2d');
    ctx.clearRect(0, 0, L.w, L.h);
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, L.w, L.h);

    var ids = ST.selected.slice(0, 4);
    var imgs = [];
    for (var i = 0; i < 4; i++) {
      var p = ids[i] ? photoById(ids[i]) : null;
      if (p) {
        try {
          var im = await loadImg(p.url);
          // ✨ 뷰티 보정 — 아직 계산 전이면 원본으로 바로 그리고, 끝나면 다시 그린다
          imgs.push(beautySource(p, im, S.beauty, scheduleRender));
        } catch (e) { imgs.push(null); }
      }
      else imgs.push(null);
    }
    var opt = {
      frame: S.frame, filter: S.filter, mirror: S.mirror, beauty: S.beauty,
      showDate: S.showDate, dateText: todayStr()
    };
    if (S.layout === 'grid') {
      drawGrid(ctx, L.w, L.h, imgs, opt);
    } else if (S.layout === 'dual') {
      drawStrip(ctx, 0, 0, L.w / 2, L.h, imgs, opt);
      drawStrip(ctx, L.w / 2, 0, L.w / 2, L.h, imgs, opt);
      if (S.cutline) {
        ctx.save();
        ctx.strokeStyle = 'rgba(255,255,255,.22)';
        ctx.setLineDash([14, 14]);
        ctx.lineWidth = 3;
        ctx.beginPath(); ctx.moveTo(L.w / 2, 0); ctx.lineTo(L.w / 2, L.h); ctx.stroke();
        ctx.restore();
      }
    } else {
      drawStrip(ctx, 0, 0, L.w, L.h, imgs, opt);
    }
    ST.sig = JSON.stringify([S.layout, S.frame, S.filter, S.beauty, S.mirror, FIXED.title, FIXED.brand, S.showDate, opt.dateText, S.cutline, ids]);
    if (ST.pickerOpen) drawPickerPreview();
  }

  var renderTimer = null;
  function scheduleRender() {
    clearTimeout(renderTimer);
    renderTimer = setTimeout(function () { render().catch(function (e) { console.error(e); }); }, 40);
  }

  async function openCompose() {
    if (ST.selected.length < 4) { toast('4컷을 먼저 골라 주세요', 'bad'); return; }
    ST.composing = true;
    goStep('compose');
    syncFrameLabels();
    drawFrameCurrent();
    await render();
  }
  function closeCompose() {
    ST.composing = false;
    goStep('select');
  }
  function newSession() {
    if (ST.auto.on) stopAuto(false);
    clearReview();
    ST.admin = false;               // 다음 팀은 다시 일반(키오스크) 모드로
    ST.photos.forEach(function (p) { URL.revokeObjectURL(p.url); });
    ST.photos = []; ST.selected = []; ST.seq = 0; ST.autoJumped = false;
    ST.imgs = {};
    beautyClear();
    ST.lastPhoto = null;
    ST.still = false;
    clearTimeout(ST.stillTimer);
    ST.composing = false;
    renderStage();
    renderPickGrid();
    renderQueue();
    updateProgress();
    goStep('capture');
    if (ST.dir) { // 지금 폴더에 있는 사진은 세션 시작 전 사진으로 취급
      ST.known = new Set(); ST.pending = new Map();
      scanBaseline();
    }
    toast('새 세션을 시작했어요');
  }
  async function scanBaseline() {
    if (!ST.dir) return;
    try {
      for await (var e of ST.dir.values()) if (e.kind === 'file' && IMGRE.test(e.name)) ST.known.add(e.name);
    } catch (_) { }
  }

  /* ============================================================
     출력: 인쇄 / PNG / QR
     ============================================================ */
  function fileName(ext) {
    var d = todayStr().replace(/[^\d]/g, '') || 'photo';
    return 'JBS포토부스_' + d + '_' + stamp().split('_')[1] + '.' + ext;
  }

  function doPrint() {
    var L = LAYOUTS[S.layout];
    el.printImg.src = el.canvas.toDataURL('image/png');
    el.pageStyle.textContent = '@page{size:' + L.pw + 'in ' + L.ph + 'in;margin:0}';
    setTimeout(function () { window.print(); }, 200);
  }

  function printGuide() {
    var L = LAYOUTS[S.layout];
    if (S.skipPrintGuide) { doPrint(); return; }
    var size = L.pw + '×' + L.ph + '인치';
    openModal(
      '<h2>🖨️ 인쇄 준비</h2>' +
      '<p class="muted small" style="margin:0 0 14px">' + L.name + ' — 용지 <b>' + size + '</b> 기준으로 인쇄됩니다.</p>' +
      '<div class="tipbox">' +
      '<b>인쇄 창에서 이렇게 골라 주세요</b><br>' +
      '· 용지 크기: <b>' + size + '</b> (없으면 4×6·엽서 크기)<br>' +
      '· 여백: <b>없음</b> · 배율: <b>실제 크기(100%)</b><br>' +
      '· 방향: ' + (S.layout === 'grid' ? '가로' : '세로') +
      '</div>' +
      '<label class="toggle mt"><input type="checkbox" id="skipGuide"> 다음부터 이 안내 없이 바로 인쇄</label>' +
      '<div class="row mt"><button class="btn primary" id="btnGoPrint" style="flex:1">인쇄 창 열기</button>' +
      '<button class="btn ghost" id="btnCancelPrint">취소</button></div>'
    );
    $('#btnCancelPrint').addEventListener('click', closeModal);
    $('#btnGoPrint').addEventListener('click', function () {
      S.skipPrintGuide = $('#skipGuide').checked;
      saveSettings();
      closeModal();
      setTimeout(doPrint, 150);
    });
  }

  function downloadPng() {
    el.canvas.toBlob(function (b) {
      if (!b) { toast('이미지를 만들지 못했어요', 'bad'); return; }
      saveBlob(b, fileName('png'));
      toast('PNG로 저장했어요', 'ok');
    }, 'image/png');
  }

  function shareCanvas() {
    var long = Math.max(el.canvas.width, el.canvas.height);
    var scale = Math.min(1, 2400 / long);
    var c = document.createElement('canvas');
    c.width = Math.round(el.canvas.width * scale);
    c.height = Math.round(el.canvas.height * scale);
    var g = c.getContext('2d');
    g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
    g.imageSmoothingQuality = 'high';
    g.drawImage(el.canvas, 0, 0, c.width, c.height);
    return new Promise(function (res) { c.toBlob(res, 'image/jpeg', 0.86); });
  }

  async function uploadComposite() {
    var blob = await shareCanvas();
    var dataUrl = await blobToDataURL(blob);
    var id = randId(9);
    var row = {
      room_id: 'pb-' + id,
      data: {
        v: 1, w: el.canvas.width, h: el.canvas.height,
        mime: 'image/jpeg', jpg: dataUrl.split(',')[1],
        at: new Date().toISOString(),
        label: (FIXED.title + ' ' + todayStr()).trim()
      },
      updated_at: new Date().toISOString()
    };
    var res = await fetch(SB + '/rest/v1/jbs_gear_state', {
      method: 'POST',
      headers: {
        'apikey': SB_KEY, 'Authorization': 'Bearer ' + SB_KEY,
        'Content-Type': 'application/json', 'Prefer': 'return=minimal'
      },
      body: JSON.stringify([row])
    });
    if (!res.ok) throw new Error('업로드 실패 (' + res.status + ') ' + (await res.text()).slice(0, 120));
    return PUBLIC_SITE + '?p=' + id;
  }

  function drawQr(url) {
    var cv = $('#qrCanvas');
    if (!cv) return;
    var qr = qrcode(0, 'M');
    qr.addData(url);
    qr.make();
    var n = qr.getModuleCount();
    var px = 560;
    cv.width = px; cv.height = px;
    var ctx = cv.getContext('2d');
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, px, px);
    var m = 24, cell = Math.floor((px - m * 2) / n);
    var off = Math.round((px - cell * n) / 2);
    ctx.fillStyle = '#000';
    for (var r = 0; r < n; r++) {
      for (var c = 0; c < n; c++) {
        if (qr.isDark(r, c)) ctx.fillRect(off + c * cell, off + r * cell, cell, cell);
      }
    }
  }

  async function openQr() {
    var sig = ST.sig || '';
    openModal(
      '<h2>📱 폰으로 사진 받기</h2>' +
      '<p class="muted small" style="margin:0 0 14px">QR을 폰 카메라로 찍으면 사진이 열리고, 길게 눌러 저장할 수 있어요.</p>' +
      '<div class="qrbox" id="qrSlot"><div class="muted">사진을 올리는 중…</div></div>' +
      '<div class="linkrow mt" id="qrLink" style="display:none">' +
      '<input class="inp" id="qrUrl" readonly>' +
      '<button class="btn ghost sm" id="btnCopy">복사</button></div>' +
      '<p class="muted tiny mt" id="qrHint" style="display:none">이 주소를 카톡으로 보내도 폰에서 바로 열려요.</p>' +
      '<div class="row mt"><button class="btn ghost" id="btnCloseQr" style="width:100%">닫기</button></div>'
    );
    $('#btnCloseQr').addEventListener('click', closeModal);

    var url = null;
    try {
      if (ST.share && ST.share.sig === sig) url = ST.share.url;
      else {
        url = await uploadComposite();
        ST.share = { sig: sig, url: url };
      }
      $('#qrSlot').innerHTML = '<canvas id="qrCanvas"></canvas>';
      drawQr(url);
      $('#qrLink').style.display = 'flex';
      $('#qrHint').style.display = 'block';
      $('#qrUrl').value = url;
      $('#btnCopy').addEventListener('click', function () {
        var i = $('#qrUrl'); i.select();
        try { navigator.clipboard.writeText(url); toast('주소를 복사했어요', 'ok'); }
        catch (e) { document.execCommand('copy'); toast('주소를 복사했어요', 'ok'); }
      });
    } catch (e) {
      console.error(e);
      $('#qrSlot').innerHTML =
        '<div class="tipbox" style="text-align:left">' +
        '<b>QR 사진을 올리지 못했어요.</b><br>' + esc(e.message || e) +
        '<br><br>인터넷 연결을 확인하고 다시 눌러 주세요. 지금은 「💾 PNG 저장」으로 사진을 바로 저장할 수 있어요.</div>';
    }
  }

  function openModal(html) {
    el.modalBody.innerHTML = html;
    el.modal.classList.add('on');
  }
  function closeModal() {
    el.modal.classList.remove('on');
    el.modalBody.innerHTML = '';
  }

  /* ============================================================
     DSLR 브릿지 안내 창
     ============================================================ */
  function lnaHint() {
    var v = ST.bridge.lna;
    if (IS_LOCAL) return '';
    if (v === 'denied') return '<b style="color:#B91C1C">지금 차단됨</b> — 주소줄 왼쪽 아이콘 → 「로컬 네트워크 접근」 → <b>허용</b> 으로 바꾼 뒤 새로고침';
    if (v === 'prompt') return '지금은 아직 여부를 물어본 적이 없습니다(촬영을 누르면 물어봅니다).';
    if (v === 'granted') return '권한은 <b>허용됨</b> 상태입니다.';
    return '';
  }

  function openBridgeGuide() {
    var b = ST.bridge, st = b.info || {};
    var folder = st.watch_folder || '';
    var html =
      '<h2>🔌 DSLR 셔터 연동</h2>' +
      '<p class="muted small" style="margin:0 0 14px">노트북에서 작은 도우미 프로그램을 켜 두면, 크롬에서 촬영 버튼을 누를 때 <b>실제 카메라 셔터가 찰칵</b> 터지고 <b>1800만 화소 원본</b>이 그대로 4컷에 들어옵니다.</p>' +
      (b.on
        ? '<div class="tipbox okbox"><b>🟢 연결됨</b> — ' + (st.mock ? '모의(테스트) 모드' : 'EOS Utility 연동 중') +
        (st.window ? ' · 창: <code>' + esc(st.window) + '</code>' : '') + '<br>' +
        '감시 폴더: <code>' + esc(folder) + '</code>' +
        (st.folder_images != null ? ' (사진 ' + st.folder_images + '장)' : '') +
        '<br>촬영 ' + (st.shots || 0) + '컷 전송' + (b.lastErr ? ' · 마지막 오류: ' + esc(b.lastErr) : '') + '</div>'
        : '<div class="tipbox badbox"><b>🔌 아직 꺼져 있어요</b><br>아래 순서대로 한 번만 준비하면 됩니다. 지금은 <b>화면 캡처</b>로 찍힙니다(그것도 정상 동작).</div>') +

      '<h3 class="sub3">준비 (한 번만)</h3>' +
      '<ol class="steps">' +
      '<li><b>내려받기</b> — 아래 <code>dslr-bridge.zip</code> (권장) 또는 <code>run_bridge.bat</code> + <code>bridge.py</code> 를 같은 폴더(예: 바탕화면 <code>DSLR브릿지</code>)에 저장</li>' +
      '<li><b>실행</b> — <code>run_bridge.bat</code> 더블 클릭 → 검은 창이 뜨면 <b>그대로 두기</b>. (파이썬이 없으면 설치 안내가 뜹니다)</li>' +
      '<li><b>카메라 연결</b> — DSLR을 USB로 연결하고 EOS Utility 실행 → <b>[원격 촬영]</b> 창을 열어 두기</li>' +
      '</ol>' +
      '<div class="dlrow">' +
      '<a class="btn ghost sm" href="bridge/run_bridge.bat" download="run_bridge.bat">⬇️ run_bridge.bat</a>' +
      '<a class="btn ghost sm" href="bridge/bridge.py" download="bridge.py">⬇️ bridge.py</a>' +
      '<a class="btn soft sm" href="bridge/dslr-bridge.zip" download="dslr-bridge.zip">⬇️ zip 한 번에 (권장)</a>' +
      '</div>' +

      '<h3 class="sub3">쓰는 방법 2가지</h3>' +
      '<div class="tipbox okbox"><b>① 브릿지 화면에서 촬영 (가장 확실 · 권장)</b><br>' +
      '브릿지가 켜지면 브라우저가 <code>http://127.0.0.1:8765/</code> 를 <b>자동으로</b> 열어 줍니다. ' +
      '그 화면에서 촬영하면 <b>크롬 권한 창이 전혀 없고</b>, 인터넷이 끊겨도 그대로 동작합니다. 북마크해 두세요.' +
      '</div>' +
      (IS_LOCAL
        ? '<div class="tipbox mt okbox"><b>지금 이 화면이 바로 ①번입니다.</b> 이대로 쓰시면 됩니다 🎉</div>'
        : '<div class="tipbox mt"><b>② 이 페이지(' + esc(location.host) + ')에서 그대로 쓰려면</b><br>' +
        '크롬이 <b>「로컬 네트워크 접근」</b> 을 물어보면 <b>[허용]</b> 을 눌러 주세요(한 번만). ' + lnaHint() + '</div>') +

      '<div class="tipbox mt"><b>알아두면 좋아요</b><br>' +
      '· EOS Utility 「원격 촬영」 창이 열려 있어야 셔터가 터집니다(캐논 설명서에도 <b>Space 바 촬영</b> 지원).<br>' +
      '· 셔터 후 원본 저장까지 1~2초 걸려요. 그동안 화면에 「원본 받는 중」 이 표시됩니다.<br>' +
      '· 브릿지 창을 닫으면 자동으로 <b>화면 캡처</b>로 돌아갑니다(멈추지 않음).<br>' +
      '· EOS Utility → 환경설정 → 연결 프로그램에서 DPP 자동 실행을 끄면 촬영이 더 빨라져요.' +
      '</div>' +

      '<h3 class="sub3">감시 폴더 (EOS Utility 저장 위치)</h3>' +
      '<div class="linkrow"><input class="inp" id="bridgeFolderInput" value="' + esc(folder) + '" placeholder="예: C:\\Users\\me\\Pictures\\EOS Utility">' +
      '<button class="btn ghost sm" id="btnBridgeFolderSave">저장</button></div>' +
      '<p class="tiny muted" id="bridgeFolderMsg" style="margin:6px 0 0">EOS Utility의 「이미지 저장 위치」와 같아야 합니다.</p>' +

      '<div class="row mt">' +
      '<button class="btn primary" id="btnBridgeRecheck" style="flex:1">🔄 연결 다시 확인</button>' +
      '<button class="btn ghost" id="btnBridgeClose">닫기</button>' +
      '</div>';
    openModal(html);

    $('#btnBridgeClose').addEventListener('click', closeModal);
    $('#btnBridgeRecheck').addEventListener('click', async function () {
      this.textContent = '확인 중…';
      await bridgeProbe(true);
      openBridgeGuide();
    });
    $('#btnBridgeFolderSave').addEventListener('click', async function () {
      var v = ($('#bridgeFolderInput').value || '').trim();
      var msg = $('#bridgeFolderMsg');
      if (!v) { msg.textContent = '폴더 경로를 입력해 주세요'; return; }
      msg.textContent = '저장 중…';
      try {
        var r = await fetch(BRIDGE + '/set_folder', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ folder: v })
        });
        var j = await r.json();
        if (j && j.ok) {
          msg.textContent = '저장했어요 · 사진 ' + (j.folder_images != null ? j.folder_images : '?') + '장';
          await bridgeProbe(true);
        } else {
          msg.textContent = (j && (j.message || j.error)) || '저장하지 못했어요';
        }
      } catch (e) {
        msg.textContent = '브릿지에 연결하지 못했어요 (도우미 프로그램이 켜져 있는지 확인)';
      }
    });
  }

  /* ============================================================
     설정 시트
     ============================================================ */
  function openSettings() {
    openModal(
      '<h2>⚙️ 설정</h2>' +
      '<p class="muted small" style="margin:0 0 16px">촬영 방식과 동작을 바꿉니다.</p>' +
      '<div class="field"><label>한 세션에 찍을 매수</label><div class="seg" id="setTargetSeg" style="grid-template-columns:repeat(3,1fr)">' +
      TARGET_CHOICES.map(function (n) {
        return '<button data-target="' + n + '" class="' + (Number(S.target) === n ? 'on' : '') + '">' + n + '장' + (n === 7 ? ' <small>기본</small>' : '') + '</button>';
      }).join('') +
      '</div><p class="tiny muted" style="margin:6px 0 0">이 매수를 채우면 4컷 고르기 화면으로 넘어갑니다. 기본은 <b>7장 중 4장 고르기</b>입니다.</p></div>' +
      '<div class="tipbox mt"><b>🔐 관리자 모드</b><br>켜면 위쪽에 <b>📷 사진 촬영 · 📁 폴더 감시 · 📤 파일 올리기</b> 탭이 나타납니다. 기본은 꺼짐(학생 키오스크 화면).' +
      '<label class="toggle" style="margin-top:10px"><input type="checkbox" id="setAdmin" ' + (ST.admin ? 'checked' : '') + '> 관리자 모드 켜기</label></div>' +
      '<div class="stack">' +
      '<label class="toggle"><input type="checkbox" id="setAuto" ' + (S.autoSelect ? 'checked' : '') + '> 다 찍으면 자동으로 사진 고르기 화면으로</label>' +
      '<label class="toggle"><input type="checkbox" id="setNewOnly" ' + (S.newOnly ? 'checked' : '') + '> 폴더 감시: 새로 들어온 사진만 잡기</label>' +
      '<label class="toggle"><input type="checkbox" id="setBeep" ' + (S.beep ? 'checked' : '') + '> 촬영·도착 알림음 (셔터 소리)</label>' +
      '</div>' +
      '<div class="tipbox mt"><b>🔌 DSLR 셔터 연동</b><br>' +
      (ST.bridge.on ? '지금 <b>연결됨</b> — 실제 카메라 셔터 + 1800만 화소 원본으로 찍습니다.' : '도우미 프로그램을 켜면 실제 카메라 셔터로 찍을 수 있어요.') +
      '<div class="row mt"><button class="btn ghost sm" id="btnGoBridge">연동 안내 · 다운로드</button></div></div>' +
      '<div class="tipbox mt"><b>QR 공유 사진 정리</b><br>QR로 폰에 보낸 사진은 서버(공유 저장소)에 쌓입니다.' +
      '<div class="row mt"><button class="btn ghost sm" id="btnPurge">7일 지난 공유 사진 삭제</button>' +
      '<span class="muted tiny" id="purgeMsg"></span></div></div>' +
      '<div class="row mt"><button class="btn primary" id="btnCloseSet" style="width:100%">닫기</button></div>'
    );
    $('#btnCloseSet').addEventListener('click', closeModal);
    $('#setAuto').addEventListener('change', function () { S.autoSelect = this.checked; saveSettings(); });
    $('#setAdmin').addEventListener('change', function () {
      ST.admin = this.checked;
      applyAdmin();
      if (ST.admin) {
        toast('🔐 관리자 모드 — 위쪽 탭에서 폴더 감시 · 파일 올리기를 고를 수 있어요', 'ok');
      } else {
        setMode('camera');
        toast('일반 모드로 돌아왔어요 · 카메라 촬영 화면만 보입니다');
      }
    });
    $('#setNewOnly').addEventListener('change', function () { S.newOnly = this.checked; saveSettings(); });
    $('#setBeep').addEventListener('change', function () { S.beep = this.checked; saveSettings(); });
    $$('#setTargetSeg button').forEach(function (btn) {
      btn.addEventListener('click', function () {
        S.target = Number(btn.getAttribute('data-target'));
        saveSettings();
        $$('#setTargetSeg button').forEach(function (x) { x.classList.toggle('on', x === btn); });
        updateProgress();
      });
    });
    $('#btnGoBridge').addEventListener('click', function () { bridgeProbe(true).then(openBridgeGuide); });
    $('#btnPurge').addEventListener('click', purgeOld);
  }

  async function purgeOld() {
    var msg = $('#purgeMsg');
    msg.textContent = '정리 중…';
    try {
      var cutoff = new Date(Date.now() - 7 * 24 * 3600 * 1000).toISOString();
      var r = await fetch(SB + '/rest/v1/jbs_gear_state?select=room_id,updated_at&room_id=like.pb-*', {
        headers: { 'apikey': SB_KEY, 'Authorization': 'Bearer ' + SB_KEY }
      });
      if (!r.ok) throw new Error('목록을 읽지 못했어요 (' + r.status + ')');
      var rows = await r.json();
      var old = rows.filter(function (x) { return x.updated_at < cutoff; });
      if (!old.length) { msg.textContent = '지울 사진이 없어요 (총 ' + rows.length + '장 보관 중)'; return; }
      var ids = old.map(function (x) { return '"' + x.room_id + '"'; }).join(',');
      var d = await fetch(SB + '/rest/v1/jbs_gear_state?room_id=in.(' + encodeURIComponent(ids) + ')', {
        method: 'DELETE',
        headers: { 'apikey': SB_KEY, 'Authorization': 'Bearer ' + SB_KEY }
      });
      if (!d.ok) throw new Error('삭제하지 못했어요 (' + d.status + ')');
      msg.textContent = old.length + '장을 지웠어요';
    } catch (e) {
      msg.textContent = '실패: ' + (e.message || e);
    }
  }

  /* ============================================================
     프레임 타일 / 컨트롤 바인딩
     ============================================================ */
  function frameKeys() { return ['xmas'].concat(SOLID_FRAMES, DESIGN_FRAMES.filter(function (k) { return k !== 'xmas'; }), ['custom']); }

  /* 프레임 타일은 지금 고른 레이아웃(2×6 / 4×6 두 장 / 2×2 격자) 모양 그대로 그린다 */
  function tileSizeFor(layout) {
    if (layout === 'grid') return [660, 440];   // 3:2 가로 판
    if (layout === 'dual') return [480, 720];   // 2:3 두 장
    return [360, 1080];                         // 1:3 스트립
  }

  function drawFrameTile(cv, key) {
    if (!cv) return;
    var lay = (S.layout === 'grid' || S.layout === 'dual') ? S.layout : 'strip';
    var d = tileSizeFor(lay), w = d[0], h = d[1];
    cv.width = w; cv.height = h;
    var ctx = cv.getContext('2d');
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, w, h);
    var opt = { frame: key, filter: 'none', mirror: false, showDate: false, dateText: '' };
    var blanks = [null, null, null, null];
    try {
      if (lay === 'grid') drawGrid(ctx, w, h, blanks, opt);
      else if (lay === 'dual') {
        drawStrip(ctx, 0, 0, w / 2, h, blanks, opt);
        drawStrip(ctx, w / 2, 0, w / 2, h, blanks, opt);
      } else drawStrip(ctx, 0, 0, w, h, blanks, opt);
    } catch (e) { console.error(e); }
    if (key === 'custom') {
      ctx.save();
      ctx.fillStyle = 'rgba(9,15,28,.72)';
      ctx.fillRect(0, 0, w, h);
      ctx.fillStyle = '#E7EEF9';
      var fs = Math.round(w * (lay === 'grid' ? 0.07 : 0.095));
      ctx.font = '700 ' + fs + 'px ' + FONT;
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText(CUSTOM_IMG ? '내 PNG' : '＋ PNG', w / 2, h / 2);
      ctx.restore();
    }
  }

  /* 현재 프레임 카드(도구 패널) · 라벨 · 타일을 한꺼번에 새로 그린다 */
  function refreshFrameTiles() {
    $$('[data-frame]', el.framegrid).forEach(function (b) {
      var cv = $('canvas', b);
      if (cv) drawFrameTile(cv, b.getAttribute('data-frame'));
    });
  }
  function drawFrameCurrent() {
    if (el.frameCurCanvas) drawFrameTile(el.frameCurCanvas, S.frame);
  }
  /* 지금 레이아웃·프레임에서 최종 출력에 실제로 들어가는 사진 한 칸의 가로/세로 비율
     (합성 drawPhoto 의 cover 중앙 크롭과 같은 칸 테두리 기준) */
  function slotAspect() {
    if (S.layout === 'grid') {
      var gg = gridGeom(2700, 1800);
      return gg.pw / gg.ph;
    }
    var sg = stripGeom(1200, 3600, S.frame);
    return sg.pw / sg.ph;
  }
  function syncSlotAspect() {
    if (el.stepCapture) el.stepCapture.style.setProperty('--slot-aspect', slotAspect().toFixed(5));
  }
  function syncFrameLabels() {
    var F = FRAMES[S.frame] || FRAMES.black;
    var L = LAYOUTS[S.layout] || LAYOUTS.strip;
    if (el.frameName) el.frameName.textContent = F.name;
    if (el.fpName) el.fpName.textContent = F.name;
    if (el.fpLayout) el.fpLayout.textContent = L.name + ' 기준';
    if (el.stepCompose) el.stepCompose.setAttribute('data-layout', S.layout);
    if (el.framePicker) el.framePicker.setAttribute('data-layout', S.layout);
    syncSlotAspect();
  }
  function refreshFramesUI() {
    syncFrameLabels();
    drawFrameCurrent();
    refreshFrameTiles();
  }

  function buildFrameGrid() {
    el.framegrid.innerHTML = frameKeys().map(function (k) {
      var F = FRAMES[k];
      return '<button type="button" class="ftile' + (S.frame === k ? ' on' : '') + '" data-frame="' + k + '" title="' + esc(F.name) + '">' +
        '<span class="ftile-cv"><canvas></canvas><em class="tick" aria-hidden="true">✓</em></span>' +
        '<span class="tname">' + esc(F.name) + '</span></button>';
    }).join('');
    $$('[data-frame]', el.framegrid).forEach(function (b) {
      b.addEventListener('click', function () { pickFrame(b.getAttribute('data-frame')); });
    });
    refreshFramesUI();
  }

  function pickFrame(key) {
    if (key === 'custom' && !CUSTOM_IMG) {
      el.customFrameInput.click();
      return;
    }
    S.frame = key;
    saveSettings();
    $$('[data-frame]', el.framegrid).forEach(function (x) { x.classList.toggle('on', x.getAttribute('data-frame') === key); });
    syncFrameLabels();
    drawFrameCurrent();
    scheduleRender();
    if (ST.pickerOpen) schedulePickerPreview();
  }

  /* ============================================================
     🖼️ 프레임 크게 고르기 (전체 화면)
     ============================================================ */
  var pickerTimer = null;
  function schedulePickerPreview() {
    clearTimeout(pickerTimer);
    pickerTimer = setTimeout(function () { drawPickerPreview(); }, 70);
  }
  function drawPickerPreview() {
    if (!ST.pickerOpen || !el.fpCanvas || !el.canvas) return;
    var box = el.fpPvBox ? el.fpPvBox.getBoundingClientRect() : null;
    if (!box || box.width < 20 || box.height < 20) return;   // 모바일: 미리보기 패널 숨김
    var cw = el.canvas.width || 1200, ch = el.canvas.height || 3600;
    var scale = Math.min((box.width - 2) / cw, (box.height - 2) / ch);
    var dw = Math.max(1, Math.floor(cw * scale)), dh = Math.max(1, Math.floor(ch * scale));
    var res = Math.min(1, 1400 / Math.max(cw, ch));
    var iw = Math.max(1, Math.round(cw * res)), ih = Math.max(1, Math.round(ch * res));
    if (el.fpCanvas.width !== iw || el.fpCanvas.height !== ih) { el.fpCanvas.width = iw; el.fpCanvas.height = ih; }
    el.fpCanvas.style.width = dw + 'px';
    el.fpCanvas.style.height = dh + 'px';
    var g = el.fpCanvas.getContext('2d');
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.clearRect(0, 0, iw, ih);
    g.fillStyle = '#ffffff'; g.fillRect(0, 0, iw, ih);
    g.imageSmoothingEnabled = true; g.imageSmoothingQuality = 'high';
    try { g.drawImage(el.canvas, 0, 0, iw, ih); } catch (e) { }
  }
  function openFramePicker() {
    if (ST.step !== 'compose' || !el.framePicker) return;
    ST.pickerOpen = true;
    syncFrameLabels();
    refreshFrameTiles();
    drawFrameCurrent();
    el.framePicker.classList.add('on');
    el.framePicker.setAttribute('aria-hidden', 'false');
    document.body.classList.add('fp-open');
    requestAnimationFrame(function () {
      el.framegrid.scrollTop = 0;
      drawPickerPreview();
      setTimeout(drawPickerPreview, 80);
    });
  }
  function closeFramePicker() {
    if (!ST.pickerOpen) return;
    ST.pickerOpen = false;
    clearTimeout(pickerTimer);
    el.framePicker.classList.remove('on');
    el.framePicker.setAttribute('aria-hidden', 'true');
    document.body.classList.remove('fp-open');
    if (el.btnFrameBig && el.btnFrameBig.focus) { try { el.btnFrameBig.focus(); } catch (e) { } }
  }

  function bindTools() {
    $$('#layoutSeg button').forEach(function (b) {
      b.classList.toggle('on', b.getAttribute('data-layout') === S.layout);
      b.addEventListener('click', function () {
        S.layout = b.getAttribute('data-layout');
        $$('#layoutSeg button').forEach(function (x) { x.classList.toggle('on', x === b); });
        saveSettings();
        syncFrameLabels();
        drawFrameCurrent();
        refreshFrameTiles();
        scheduleRender();
        if (ST.pickerOpen) schedulePickerPreview();
      });
    });

    buildFrameGrid();

    el.filterSeg.innerHTML = Object.keys(FILTERS).map(function (k) {
      return '<button data-filter="' + k + '" class="' + (k === S.filter ? 'on' : '') + '">' + FILTERS[k].name + '</button>';
    }).join('');
    $$('[data-filter]', el.filterSeg).forEach(function (b) {
      b.addEventListener('click', function () {
        S.filter = b.getAttribute('data-filter');
        $$('[data-filter]', el.filterSeg).forEach(function (x) { x.classList.toggle('on', x === b); });
        saveSettings(); scheduleRender();
      });
    });

    // ✨ 뷰티 보정 — 색감과 별도, 기본 '자연스럽게'
    if (el.beautySeg) {
      if (BEAUTY.order.indexOf(S.beauty) < 0) S.beauty = 'natural';
      el.beautySeg.innerHTML = BEAUTY.order.map(function (k) {
        return '<button data-beauty="' + k + '" class="' + (k === S.beauty ? 'on' : '') + '">' + BEAUTY.levels[k].name + '</button>';
      }).join('');
      $$('[data-beauty]', el.beautySeg).forEach(function (b) {
        b.addEventListener('click', function () {
          S.beauty = b.getAttribute('data-beauty');
          $$('[data-beauty]', el.beautySeg).forEach(function (x) { x.classList.toggle('on', x === b); });
          saveSettings(); scheduleRender();
        });
      });
    }

    el.mirror.checked = !!S.mirror;
    el.mirror.addEventListener('change', function () { S.mirror = el.mirror.checked; saveSettings(); syncMirror(); scheduleRender(); });

    // 문구는 고정(월아한마당 / 진양고 방송부) — 화면에서 바꿀 수 있는 입력칸 없음
    el.cutline.checked = !!S.cutline;
    el.cutline.addEventListener('change', function () { S.cutline = el.cutline.checked; saveSettings(); scheduleRender(); });

    el.btnPrint.addEventListener('click', printGuide);
    el.btnPng.addEventListener('click', downloadPng);
    el.btnQr.addEventListener('click', function () { openQr(); });
    el.btnBack.addEventListener('click', closeCompose);
    el.btnNext.addEventListener('click', function () {
      newSession();
      toast('새 세션 준비 완료 · 다음 팀을 찍어 주세요', 'ok');
    });
    if (el.btnFrameBig) el.btnFrameBig.addEventListener('click', openFramePicker);
    if (el.fpDone) el.fpDone.addEventListener('click', closeFramePicker);
  }

  /* ============================================================
     폰에서 열었을 때 (?p=아이디)
     ============================================================ */
  async function viewerMode(id) {
    el.appRoot.classList.add('hidden');
    $('#captureRoot').classList.add('hidden');
    el.viewer.classList.remove('hidden');
    el.viewerInfo.textContent = '사진을 불러오는 중…';
    try {
      var r = await fetch(SB + '/rest/v1/jbs_gear_state?select=data&room_id=eq.' + encodeURIComponent('pb-' + id), {
        headers: { 'apikey': SB_KEY, 'Authorization': 'Bearer ' + SB_KEY }
      });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      var rows = await r.json();
      if (!rows.length) throw new Error('사진을 찾을 수 없어요');
      var d = rows[0].data;
      var bin = atob(d.jpg);
      var arr = new Uint8Array(bin.length);
      for (var i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
      var blob = new Blob([arr], { type: d.mime || 'image/jpeg' });
      var url = URL.createObjectURL(blob);
      el.viewerImg.src = url;
      el.viewerInfo.textContent = (d.label ? d.label : FIXED.title);
      document.title = FIXED.title + ' 사진';
      el.btnSave.addEventListener('click', function () {
        saveBlob(blob, 'JBS포토부스_' + (d.at || '').slice(0, 10).replace(/-/g, '') + '.jpg');
        toast('저장을 시작했어요. 안 되면 사진을 길게 눌러 저장하세요', 'ok');
      });
      el.btnSave.classList.remove('hidden');
    } catch (e) {
      console.error(e);
      el.viewerInfo.innerHTML = '<b>사진을 열지 못했어요.</b><br>' + esc(e.message || e) +
        '<br><br>인터넷 연결을 확인한 뒤 새로고침해 주세요.';
    }
  }

  /* ============================================================
     초기화
     ============================================================ */
  function applyHashLayout() {
    var h = (location.hash || '').replace('#', '');
    if (['strip', 'dual', 'grid'].indexOf(h) >= 0) {
      S.layout = h;
      $$('#layoutSeg button').forEach(function (x) { x.classList.toggle('on', x.getAttribute('data-layout') === h); });
      saveSettings();
    }
  }

  function init() {
    cacheEls();
    syncMirror();

    var p = new URLSearchParams(location.search).get('p');
    if (p) { viewerMode(p); return; }

    $$('#modeBtns button').forEach(function (b) {
      b.addEventListener('click', function () { setMode(b.getAttribute('data-mode')); });
    });
    var qm = new URLSearchParams(location.search).get('mode');
    if (qm && qm !== 'camera' && ['camera', 'folder', 'upload'].indexOf(qm) >= 0) {
      ST.admin = true;                       // 주소로 폴더·업로드 모드를 열면 관리자 모드로
      setMode(qm, true);
    } else {
      setMode('camera');
    }
    applyAdmin();
    el.timerToggle.checked = !!S.timer;
    updateCaptureBtn();
    updateProgress();

    // 폴더
    el.btnConnect.addEventListener('click', connectFolder);
    el.btnReconnect.addEventListener('click', async function () {
      var h = ST.savedHandle || await idbGet('dir').catch(function () { return null; });
      if (!h) { connectFolder(); return; }
      try {
        var perm = await h.queryPermission({ mode: 'read' });
        if (perm !== 'granted') perm = await h.requestPermission({ mode: 'read' });
        if (perm !== 'granted') { toast('폴더 접근이 허용되지 않았어요', 'bad'); return; }
        await useDir(h);
      } catch (e) { connectFolder(); }
    });

    // 파일
    el.btnPickFiles.addEventListener('click', function () { el.fileInput.click(); });
    el.fileInput.addEventListener('change', function () {
      onFilesPicked(el.fileInput.files);
      el.fileInput.value = '';
    });

    // 카메라 — 메인 버튼은 연속 촬영, 보조 버튼은 1장
    el.btnCapture.addEventListener('click', startAuto);
    if (el.btnCapture1) el.btnCapture1.addEventListener('click', shoot);
    el.btnCamRetry.addEventListener('click', function () { startCam(ST.camDeviceId || undefined); });
    el.btnCamToUpload.addEventListener('click', function () {
      setMode('upload');
      toast('찍어 둔 사진으로도 4컷을 만들 수 있어요');
    });
    el.timerToggle.addEventListener('change', function () {
      S.timer = el.timerToggle.checked;
      saveSettings();
      updateCaptureBtn();
      if (S.timer) toast('⏱️ 5초 타이머로 찍어요');
    });
    document.addEventListener('keydown', function (e) {
      if (e.code !== 'Space' && e.key !== ' ') return;
      var t = e.target;
      if (t && /^(INPUT|TEXTAREA|SELECT|BUTTON)$/.test(t.tagName)) return;
      if (ST.mode !== 'camera' || ST.step !== 'capture') return;
      if (el.modal.classList.contains('on')) return;
      e.preventDefault();
      shoot();
    });

    // 2단계
    el.btnToSelect.addEventListener('click', enterSelect);
    el.btnCompose.addEventListener('click', openCompose);
    el.btnClearSel.addEventListener('click', function () {
      ST.selected = [];
      renderQueue(); refreshPickStates();
    });
    el.btnNewSession.addEventListener('click', newSession);
    el.btnRetake.addEventListener('click', function () {
      ST.autoJumped = true;
      goStep('capture');
      toast('이어서 찍고, 다 찍으면 「찍은 사진 고르기」를 눌러 주세요');
    });

    bindTools();

    // 설정·DSLR
    el.btnSettings.addEventListener('click', openSettings);
    el.bridgeBadge.addEventListener('click', function () { bridgeProbe(true).then(openBridgeGuide); });

    // 내 프레임 PNG
    el.customFrameInput.addEventListener('change', async function () {
      var f = el.customFrameInput.files && el.customFrameInput.files[0];
      el.customFrameInput.value = '';
      if (!f) return;
      if (f.size > 8 * 1024 * 1024) { toast('8MB 이하 PNG로 올려 주세요', 'bad'); return; }
      var d = await blobToDataURL(f);
      var im = new Image();
      var ok = await new Promise(function (res) {
        im.onload = function () { res(true); };
        im.onerror = function () { res(false); };
        im.src = d;
      });
      if (!ok) { toast('이미지를 읽지 못했어요', 'bad'); return; }
      CUSTOM_IMG = im;
      try { await idbSet('customFrame', d); } catch (e) { }
      S.frame = 'custom'; saveSettings();
      $$('[data-frame]', el.framegrid).forEach(function (b) {
        b.classList.toggle('on', b.getAttribute('data-frame') === 'custom');
        if (b.getAttribute('data-frame') === 'custom') drawFrameTile($('canvas', b), 'custom');
      });
      syncFrameLabels();
      drawFrameCurrent();
      scheduleRender();
      if (ST.pickerOpen) schedulePickerPreview();
      toast('내 프레임 PNG를 적용했어요 (투명 PNG면 테두리만 덮입니다)', 'ok');
    });

    ensureFonts().then(function () {
      if (ST.step === 'compose') scheduleRender();
      refreshFrameTiles();
      drawFrameCurrent();
      if (ST.pickerOpen) drawPickerPreview();
    });

    applyHashLayout();
    refreshFramesUI();
    goStep('capture');
    renderQueue();
    renderPickGrid();

    // 저장된 폴더 핸들 / 내 프레임
    idbGet('dir').then(function (h) {
      if (h) { ST.savedHandle = h; folderUI(); }
    }).catch(function () { });
    idbGet('customFrame').then(function (d) {
      if (!d) return;
      var im = new Image();
      im.onload = function () {
        CUSTOM_IMG = im;
        var b = $('[data-frame="custom"]', el.framegrid);
        if (b) drawFrameTile($('canvas', b), 'custom');
        if (S.frame === 'custom') { drawFrameCurrent(); if (ST.pickerOpen) schedulePickerPreview(); }
        if (S.frame === 'custom' && ST.step === 'compose') scheduleRender();
      };
      im.src = d;
    }).catch(function () { });

    // 모달 배경 클릭 닫기
    el.modal.addEventListener('click', function (e) { if (e.target === el.modal) closeModal(); });
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && ST.pickerOpen) { closeFramePicker(); return; }
      if (e.key === 'Escape' && el.modal.classList.contains('on')) closeModal();
    });
    window.addEventListener('resize', function () {
      if (ST.pickerOpen) drawPickerPreview();
    });

    // DSLR 브릿지 자동 감지
    bridgeProbe(true);
    (function loop() {
      clearTimeout(ST.bridge.timer);
      ST.bridge.timer = setTimeout(function () {
        bridgeProbe().then(loop).catch(loop);
      }, ST.bridge.on ? 12000 : 4000);
    })();
    window.addEventListener('focus', function () { bridgeProbe(true); });

    window.PB = {
      S: S, ST: ST, addPhotos: addPhotos, render: render, openCompose: openCompose, scheduleRender: scheduleRender,
      slotAspect: slotAspect, syncSlotAspect: syncSlotAspect, syncMirror: syncMirror,
      _scan: scan, _startPoll: startPoll, setMode: setMode, shoot: shoot, startCam: startCam, captureCam: captureCam,
      renderStage: renderStage, goStep: goStep, enterSelect: enterSelect, togglePick: togglePick,
      bridgeProbe: bridgeProbe, snapBridge: snapBridge, drawFrameTile: drawFrameTile, pickFrame: pickFrame,
      openFramePicker: openFramePicker, closeFramePicker: closeFramePicker, drawPickerPreview: drawPickerPreview,
      bridgeFail: bridgeFail,
      startAuto: startAuto, stopAuto: stopAuto, autoTarget: autoTarget, applyAdmin: applyAdmin,
      clearReview: clearReview, showReview: showReview, CD_SEC: CD_SEC, REST_MS: REST_MS,
      updateProgress: updateProgress,
      BEAUTY: BEAUTY, beautyApply: beautyApply, beautySource: beautySource
    };
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
