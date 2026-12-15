/* ============================================================
   JBS 포토부스 — 진양고 방송부 4컷 포토부스
   EOS Utility(캐논 60D) 저장 폴더 실시간 감시 → 4컷 자동 합성 → 인쇄/PNG/QR
   ============================================================ */
(function () {
  'use strict';

  /* ---------------- helpers ---------------- */
  var $ = function (s, r) { return (r || document).querySelector(s); };
  var $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); };

  function toast(msg, kind) {
    var box = $('#toasts');
    var d = document.createElement('div');
    d.className = 'toast' + (kind ? ' ' + kind : '');
    d.textContent = msg;
    box.appendChild(d);
    setTimeout(function () { d.style.opacity = '0'; d.style.transition = 'opacity .3s'; }, 2400);
    setTimeout(function () { d.remove(); }, 2850);
  }

  var FONT = '"Pretendard","Apple SD Gothic Neo","Malgun Gothic","맑은 고딕",system-ui,sans-serif';
  var IMGRE = /\.(jpe?g|png)$/i;
  var SB = 'https://etgliarqjycklufspmve.supabase.co';
  var SB_KEY = 'sb_publishable_0XJMvXWklNfKZVHJwyCbqg_N0tiSvXB';
  var BASE = location.origin + location.pathname.replace(/index\.html?$/i, '');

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

  /* tiny IndexedDB kv for folder handle */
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
    layout: 'strip', frame: 'black', filter: 'none', mirror: false,
    topText: '2026 JINYANG FESTIVAL', bottomText: 'JBS · 진양고 방송부',
    dateText: '', showDate: true, cutline: true,
    newOnly: true, autoCompose: true, beep: true, skipPrintGuide: false,
    timer: false
  };
  function loadSettings() {
    var s = {};
    try { s = JSON.parse(localStorage.getItem('pb:settings:v1') || '{}') || {}; } catch (e) { s = {}; }
    var out = {};
    for (var k in DEFAULTS) out[k] = (k in s) ? s[k] : DEFAULTS[k];
    return out;
  }
  var S = loadSettings();
  function saveSettings() {
    try { localStorage.setItem('pb:settings:v1', JSON.stringify(S)); } catch (e) { }
  }

  var FRAMES = {
    black: { name: '클래식 블랙', bg: '#101114', ink: '#FFFFFF', sub: '#C9D2DE' },
    ivory: { name: '웜 아이보리', bg: '#F4ECDD', ink: '#2A2118', sub: '#6B5B45' },
    navy: { name: '진양 네이비', bg: '#0F2444', ink: '#F2F7FF', sub: '#A9C2E6' },
    green: { name: '딥그린', bg: '#0C3427', ink: '#F0FBF4', sub: '#A8CFB6' },
    sky: { name: '스카이블루', bg: '#DCEAF9', ink: '#102A45', sub: '#3F6489' },
    rose: { name: '블러시 핑크', bg: '#F7DDE4', ink: '#45202C', sub: '#8A5A68' }
  };
  var FILTERS = {
    none: { name: '원본', css: '' },
    mono: { name: '흑백', css: 'grayscale(1) contrast(1.06)' },
    film: { name: '필름', css: 'sepia(.22) saturate(.92) contrast(1.12) brightness(1.03)' },
    clear: { name: '맑음', css: 'saturate(1.14) brightness(1.07) contrast(1.02)' }
  };
  var LAYOUTS = {
    strip: { name: '2×6 세로 4컷', sub: '표준 스트립', w: 1200, h: 3600, pw: 2, ph: 6 },
    dual: { name: '4×6 두 장', sub: '2×6 스트립 2장 나란히', w: 2400, h: 3600, pw: 4, ph: 6 },
    grid: { name: '4×6 2×2 격자', sub: '가로 4컷 판', w: 2700, h: 1800, pw: 6, ph: 4 }
  };

  /* ---------------- state ---------------- */
  var ST = {
    mode: 'camera',
    camState: 'idle',   // idle | starting | live | error
    camStarting: false,
    counting: false,
    cdTimer: null,
    still: false,       // 방금 찍은 컷을 화면에 잠깐 보여 주는 중
    stillTimer: null,
    lastPhoto: null,
    photos: [],       // {id,name,file,url,at}
    selected: [],     // ids, in order
    seq: 0,
    known: null,      // Set of file names already handled
    pending: null,    // Map name -> size
    dir: null,
    poll: null,
    imgs: {},         // url -> HTMLImageElement
    cam: null,
    camStream: null,
    camDeviceId: null,
    composing: false,
    share: null,      // {sig, url, id}
    lastUrl: null,
    autoJumped: false
  };

  /* ---------------- elements ---------------- */
  var el = {};
  function cacheEls() {
    ['stage', 'stageImg', 'stageEmpty', 'stageTag', 'countNum', 'slots', 'thumbs',
      'btnCompose', 'btnClearSel', 'btnNewSession', 'paneFolder', 'paneUpload', 'paneCamera',
      'camVideo', 'btnCapture', 'camSelect', 'fileInput', 'btnPickFiles', 'btnConnect', 'btnReconnect',
      'stageTitle', 'stageState', 'stageDot', 'emptyTitle', 'emptySub',
      'camFail', 'camFailTitle', 'camFailMsg', 'btnCamRetry', 'btnCamToUpload', 'countdown', 'timerToggle',
      'stepCapture', 'stepCompose', 'canvas', 'layoutSeg', 'swatches',
      'filterSeg', 'mirror', 'topText', 'bottomText', 'showDate', 'dateText', 'cutline',
      'btnPrint', 'btnPng', 'btnQr', 'btnBack', 'btnNext', 'modal', 'modalBody', 'btnSettings',
      'viewer', 'viewerImg', 'btnSave', 'viewerInfo', 'appRoot', 'printImg', 'pageStyle',
      'queueHint'].forEach(function (id) { el[id] = document.getElementById(id); });
  }

  /* ============================================================
     사진 큐
     ============================================================ */
  function addPhotos(items) {
    if (!items || !items.length) return;
    var added = 0;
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
    // 자동 선택: 아직 4컷이 안 골라졌으면 차례대로 채운다
    if (ST.selected.length < 4) {
      ST.photos.slice(-added).forEach(function (p) {
        if (ST.selected.length < 4) ST.selected.push(p.id);
      });
    }
    flashStage(ST.photos[ST.photos.length - 1]);
    beep();
    renderQueue(true);
    if (!ST.composing) maybeAutoCompose();
  }

  function pickIds() {
    if (ST.selected.length) return ST.selected.slice();
    return ST.photos.slice(0, 4).map(function (p) { return p.id; });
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
  }

  function renderQueue(flash) {
    var ids = pickIds();
    el.countNum.textContent = (ST.photos.length ? Math.min(ST.photos.length, 4) : 0);
    // 4칸 미리보기
    var slotsHtml = '';
    for (var i = 0; i < 4; i++) {
      var p = ids[i] ? photoById(ids[i]) : null;
      if (p) {
        slotsHtml += '<div class="slot filled"><img src="' + p.url + '" alt="">' +
          '<div class="num">' + (i + 1) + '</div></div>';
      } else {
        slotsHtml += '<div class="slot"><span>' + (i + 1) + '컷</span></div>';
      }
    }
    el.slots.innerHTML = slotsHtml;

    // 전체 사진 (4장 넘으면 여기서 골라 순서 바꾸기)
    var th = '';
    ST.photos.forEach(function (p) {
      var idx = ST.selected.indexOf(p.id);
      th += '<div class="thumb' + (idx >= 0 ? ' sel' : '') + '" data-pick="' + p.id + '">' +
        '<img src="' + p.url + '" alt="">' +
        (idx >= 0 ? '<div class="num">' + (idx + 1) + '</div>' : '') +
        '<div class="name">' + p.name.replace(/</g, '&lt;') + '</div></div>';
    });
    el.thumbs.innerHTML = th;
    $$('[data-pick]', el.thumbs).forEach(function (n) {
      n.addEventListener('click', function () { togglePick(n.getAttribute('data-pick')); });
    });

    var n = pickIds().length;
    el.btnCompose.disabled = n < 4;
    el.btnCompose.textContent = n < 4 ? ('4컷을 고르면 합성 (' + n + '/4)') : '이 4컷으로 합성 →';
    el.queueHint.textContent = ST.photos.length > 4
      ? '사진이 ' + ST.photos.length + '장 있어요. 아래에서 눌러 순서대로 4컷을 고르세요.'
      : '사진을 4장 찍으면 자동으로 넘어가요.';
    el.thumbs.classList.toggle('hidden', ST.photos.length === 0);
  }

  /* 촬영 화면(#stage)은 세 모드가 함께 쓴다.
     카메라 = 라이브 영상, 폴더/파일 = 방금 들어온 컷 미리보기 */
  function renderStage() {
    var cam = ST.mode === 'camera';
    var live = cam && !!ST.camStream && ST.camState === 'live';
    var failed = cam && ST.camState === 'error';
    var still = cam && ST.still && !!ST.lastPhoto;
    var showImg = still || (!cam && !!ST.lastPhoto);
    var showEmpty = !live && !failed && !showImg;

    el.camVideo.classList.toggle('hidden', !live);
    el.camFail.classList.toggle('hidden', !failed);
    el.stageEmpty.classList.toggle('hidden', !showEmpty);
    el.stageImg.classList.toggle('hidden', !showImg);
    if (showImg && el.stageImg.getAttribute('src') !== ST.lastPhoto.url) el.stageImg.src = ST.lastPhoto.url;
    if (!showImg) el.stageImg.removeAttribute('src');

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

    // 화면 위 작은 상태 태그
    if (still) el.stageTag.textContent = '방금 찍은 컷';
    else if (cam) el.stageTag.textContent = live ? '● 라이브' : (failed ? '카메라 꺼짐' : '연결 중');
    else el.stageTag.textContent = ST.lastPhoto ? ST.lastPhoto.name : '대기 중';

    // 헤더 상태 (제목 + 점 + 문구)
    el.stageTitle.textContent = cam ? '📷 촬영' : (ST.mode === 'folder' ? '📁 폴더 감시' : '📤 파일 올리기');
    var text, on = false;
    if (cam) {
      text = live ? '카메라 켜짐 · 라이브' : (failed ? '카메라 연결 안 됨' : '카메라를 켜는 중…');
      on = live;
    } else if (ST.mode === 'folder') {
      text = ST.dir
        ? ('감시 중 · ' + (ST.dir.name || '폴더') + ' · 새 사진을 기다리는 중')
        : '폴더가 연결되지 않았어요';
      on = !!ST.dir;
    } else {
      text = '사진 파일을 고르세요';
    }
    el.stageState.textContent = text;
    el.stageDot.classList.toggle('live', on);
  }

  function flashStage(p) {
    if (!p) return;
    ST.lastPhoto = p;
    el.stage.classList.remove('flash');
    void el.stage.offsetWidth;
    el.stage.classList.add('flash');
    // 카메라로 찍었을 때는 방금 찍은 컷을 1초쯤 크게 보여 주고 라이브로 돌아간다
    if (ST.mode === 'camera' && ST.camStream) {
      ST.still = true;
      clearTimeout(ST.stillTimer);
      ST.stillTimer = setTimeout(function () { ST.still = false; renderStage(); }, 1000);
    }
    renderStage();
  }

  var AC = null;
  function beep() {
    if (!S.beep) return;
    try {
      AC = AC || new (window.AudioContext || window.webkitAudioContext)();
      if (AC.state === 'suspended') AC.resume();
      var o = AC.createOscillator(), g = AC.createGain();
      o.type = 'sine'; o.frequency.value = 880;
      g.gain.setValueAtTime(0.001, AC.currentTime);
      g.gain.exponentialRampToValueAtTime(0.22, AC.currentTime + 0.012);
      g.gain.exponentialRampToValueAtTime(0.001, AC.currentTime + 0.16);
      o.connect(g); g.connect(AC.destination);
      o.start(); o.stop(AC.currentTime + 0.18);
    } catch (e) { }
  }

  function maybeAutoCompose() {
    if (!S.autoCompose) return;
    if (ST.photos.length < 4) { ST.autoJumped = false; return; }
    if (ST.autoJumped) return;
    ST.autoJumped = true;
    // 가장 최근 4컷을 순서대로
    ST.selected = ST.photos.slice(-4).map(function (p) { return p.id; });
    renderQueue();
    toast('4컷이 모였어요! 합성 화면으로 넘어갑니다', 'ok');
    setTimeout(function () { if (!ST.composing) openCompose(); }, 900);
  }

  /* ============================================================
     모드: 폴더 감시 / 파일 올리기 / 카메라
     ============================================================ */
  function setMode(m) {
    if (ST.mode !== m) { ST.still = false; clearTimeout(ST.stillTimer); }
    ST.mode = m;
    $$('#modeBtns button').forEach(function (b) { b.classList.toggle('on', b.getAttribute('data-mode') === m); });
    el.paneFolder.classList.toggle('hidden', m !== 'folder');
    el.paneUpload.classList.toggle('hidden', m !== 'upload');
    el.paneCamera.classList.toggle('hidden', m !== 'camera');
    if (m === 'camera') { startCam(); updateCaptureBtn(); } else { stopCam(); }
    renderStage();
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
      // 기존 사진 불러오기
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
      if (prev === undefined) { ST.pending.set(name, f.size); continue; }   // 다 쓰일 때까지 한 박자 대기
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
      camError('카메라를 찾지 못했어요', '웹캠·캡처보드가 연결돼 있는지 확인하고 다시 시도해 주세요. 60D는 📁 폴더 감시로 찍어 주세요.');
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
      el.camSelect.innerHTML = cams.map(function (d, i) {
        var label = d.label || ('카메라 ' + (i + 1));
        return '<option value="' + d.deviceId + '"' + (d.deviceId === cur ? ' selected' : '') + '>' + label.replace(/</g, '&lt;') + '</option>';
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

  function captureCam() {
    var v = el.camVideo;
    if (!v || !v.videoWidth) {
      toast('카메라 화면이 아직 준비되지 않았어요', 'bad');
      if (ST.camState !== 'live') startCam();
      return;
    }
    var c = document.createElement('canvas');
    c.width = v.videoWidth; c.height = v.videoHeight;
    c.getContext('2d').drawImage(v, 0, 0);
    c.toBlob(function (b) {
      if (!b) return;
      var f = new File([b], 'cam_' + stamp() + '.jpg', { type: 'image/jpeg' });
      addPhotos([{ name: f.name, file: f }]);
    }, 'image/jpeg', 0.94);
  }

  /* --- 타이머 촬영 --- */
  function updateCaptureBtn() {
    if (!el.btnCapture) return;
    if (ST.counting) {
      el.btnCapture.textContent = '⏹ 취소';
      el.btnCapture.classList.add('counting');
      return;
    }
    el.btnCapture.classList.remove('counting');
    el.btnCapture.textContent = S.timer ? '⏱️ 3초 뒤 촬영' : '📷 바로 촬영';
  }

  function tick() {
    try {
      AC = AC || new (window.AudioContext || window.webkitAudioContext)();
      if (AC.state === 'suspended') AC.resume();
      var o = AC.createOscillator(), g = AC.createGain();
      o.type = 'square'; o.frequency.value = 1046;
      g.gain.setValueAtTime(0.0001, AC.currentTime);
      g.gain.exponentialRampToValueAtTime(0.09, AC.currentTime + 0.008);
      g.gain.exponentialRampToValueAtTime(0.0001, AC.currentTime + 0.09);
      o.connect(g); g.connect(AC.destination);
      o.start(); o.stop(AC.currentTime + 0.1);
    } catch (e) { }
  }

  function startCountdown(sec) {
    if (ST.counting) return;
    ST.counting = true;
    var n = sec;
    el.countdown.textContent = String(n);
    el.countdown.classList.remove('hidden', 'pop');
    void el.countdown.offsetWidth;
    el.countdown.classList.add('pop');
    updateCaptureBtn();
    tick();
    ST.cdTimer = setInterval(function () {
      n -= 1;
      if (n > 0) {
        el.countdown.textContent = String(n);
        el.countdown.classList.remove('pop');
        void el.countdown.offsetWidth;
        el.countdown.classList.add('pop');
        tick();
      } else {
        finishCountdown();
        captureCam();
      }
    }, 1000);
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

  function cancelCountdown() {
    if (!ST.counting) return;
    finishCountdown();
    toast('촬영을 취소했어요');
  }

  function shoot() {
    if (ST.mode !== 'camera') return;
    if (ST.counting) { cancelCountdown(); return; }
    if (!ST.camStream || ST.camState !== 'live') { startCam(); return; }
    if (!el.camVideo.videoWidth) { toast('카메라 화면이 아직 준비되지 않았어요', 'bad'); return; }
    if (!S.timer) { captureCam(); return; }
    startCountdown(3);
  }

  /* ============================================================
     합성
     ============================================================ */
  function loadImg(url) {
    if (ST.imgs[url]) return Promise.resolve(ST.imgs[url]);
    return new Promise(function (res, rej) {
      var im = new Image();
      im.onload = function () { ST.imgs[url] = im; res(im); };
      im.onerror = rej;
      im.src = url;
    });
  }

  function fitText(ctx, text, cx, cy, maxW, size, weight, color) {
    if (!text) return;
    var px = size;
    ctx.save();
    ctx.fillStyle = color;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (; px > 10; px -= 2) {
      ctx.font = weight + ' ' + px + 'px ' + FONT;
      if (ctx.measureText(text).width <= maxW) break;
    }
    ctx.fillText(text, cx, cy);
    ctx.restore();
  }

  function drawPhoto(ctx, img, x, y, w, h, opt) {
    if (!img) { ctx.fillStyle = 'rgba(0,0,0,.08)'; ctx.fillRect(x, y, w, h); return; }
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
    // 컷 테두리 (프레임이 어두울 때 사진 경계를 만들어 준다)
    ctx.save();
    ctx.strokeStyle = 'rgba(255,255,255,.10)';
    ctx.lineWidth = Math.max(1, Math.round(w * 0.0015));
    ctx.strokeRect(x + .5, y + .5, w - 1, h - 1);
    ctx.restore();
  }

  /* 2×6 스트립 하나를 (x,y,w,h) 안에 그린다 */
  function drawStrip(ctx, x, y, w, h, imgs, opt) {
    var s = w / 1200;
    var side = Math.round(38 * s);
    var topB = Math.round(120 * s);
    var footB = Math.round(230 * s);
    var gap = Math.round(22 * s);
    var F = FRAMES[opt.frame];
    var pw = w - side * 2;
    var ph = (h - topB - footB - gap * 3) / 4;

    ctx.fillStyle = F.bg;
    ctx.fillRect(x, y, w, h);

    if (opt.topText) fitText(ctx, opt.topText, x + w / 2, y + topB * 0.56, pw * 0.96, Math.round(46 * s), 700, F.ink);

    for (var i = 0; i < 4; i++) {
      var py = y + topB + i * (ph + gap);
      drawPhoto(ctx, imgs[i], x + side, py, pw, ph, opt);
    }

    if (opt.bottomText) fitText(ctx, opt.bottomText, x + w / 2, y + h - footB * 0.62, pw * 0.96, Math.round(58 * s), 800, F.ink);
    if (opt.showDate) fitText(ctx, opt.dateText || todayStr(), x + w / 2, y + h - footB * 0.24, pw * 0.96, Math.round(38 * s), 600, F.sub);
  }

  /* 4×6 가로 2×2 격자 */
  function drawGrid(ctx, w, h, imgs, opt) {
    var F = FRAMES[opt.frame];
    var side = Math.round(w * 0.0355), topB = Math.round(h * 0.05), botB = Math.round(h * 0.062), gap = Math.round(w * 0.0126);
    var cw = (w - side * 2 - gap) / 2;
    var ch = (h - topB - botB - gap) / 2;
    ctx.fillStyle = F.bg;
    ctx.fillRect(0, 0, w, h);
    if (opt.topText) fitText(ctx, opt.topText, w / 2, topB * 0.55, w - side * 2, Math.round(40 * (w / 2700)), 700, F.ink);
    var k = 0;
    for (var r = 0; r < 2; r++) {
      for (var c = 0; c < 2; c++) {
        drawPhoto(ctx, imgs[k++], side + c * (cw + gap), topB + r * (ch + gap), cw, ch, opt);
      }
    }
    if (opt.bottomText) fitText(ctx, opt.bottomText, w / 2, h - botB * 0.52, w - side * 2, Math.round(38 * (w / 2700)), 800, F.ink);
    if (opt.showDate) {
      ctx.save();
      ctx.textAlign = 'right'; ctx.textBaseline = 'middle';
      ctx.fillStyle = F.sub;
      ctx.font = '600 ' + Math.round(30 * (w / 2700)) + 'px ' + FONT;
      ctx.fillText(opt.dateText || todayStr(), w - side, h - botB * 0.5);
      ctx.restore();
    }
  }

  async function render() {
    var L = LAYOUTS[S.layout];
    var cv = el.canvas;
    cv.width = L.w; cv.height = L.h;
    var ctx = cv.getContext('2d');
    ctx.clearRect(0, 0, L.w, L.h);
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, L.w, L.h);

    var ids = pickIds().slice(0, 4);
    var imgs = [];
    for (var i = 0; i < ids.length; i++) {
      var p = photoById(ids[i]);
      if (p) { try { imgs.push(await loadImg(p.url)); } catch (e) { imgs.push(null); } }
      else imgs.push(null);
    }
    var opt = {
      frame: S.frame, filter: S.filter, mirror: S.mirror,
      topText: S.topText, bottomText: S.bottomText,
      showDate: S.showDate, dateText: S.dateText || todayStr()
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
    ST.sig = JSON.stringify([S.layout, S.frame, S.filter, S.mirror, S.topText, S.bottomText, S.showDate, opt.dateText, S.cutline, ids]);
  }

  var renderTimer = null;
  function scheduleRender() {
    clearTimeout(renderTimer);
    renderTimer = setTimeout(function () { render().catch(function (e) { console.error(e); }); }, 40);
  }

  async function openCompose() {
    var ids = pickIds();
    if (ids.length < 4) { toast('4컷을 먼저 골라 주세요', 'bad'); return; }
    if (ST.selected.length !== 4) ST.selected = ids.slice(0, 4);
    ST.composing = true;
    el.stepCapture.classList.add('hidden');
    el.stepCompose.classList.remove('hidden');
    window.scrollTo(0, 0);
    await render();
  }
  function closeCompose() {
    ST.composing = false;
    el.stepCompose.classList.add('hidden');
    el.stepCapture.classList.remove('hidden');
    renderQueue();
  }
  function newSession() {
    ST.photos.forEach(function (p) { URL.revokeObjectURL(p.url); });
    ST.photos = []; ST.selected = []; ST.seq = 0; ST.autoJumped = false;
    ST.imgs = {};
    ST.lastPhoto = null;
    ST.still = false;
    clearTimeout(ST.stillTimer);
    renderStage();
    renderQueue();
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
    var d = (S.dateText || todayStr()).replace(/[^\d]/g, '') || 'photo';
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
        label: ((S.topText || '') + ' ' + (S.dateText || todayStr())).trim()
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
    return BASE + '?p=' + id;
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
        '<b>QR 사진을 올리지 못했어요.</b><br>' + String(e.message || e).replace(/</g, '&lt;') +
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
     설정 시트
     ============================================================ */
  function openSettings() {
    openModal(
      '<h2>⚙️ 설정</h2>' +
      '<p class="muted small" style="margin:0 0 16px">촬영 방식과 동작을 바꿉니다.</p>' +
      '<div class="stack">' +
      '<label class="toggle"><input type="checkbox" id="setNewOnly" ' + (S.newOnly ? 'checked' : '') + '> 새로 들어온 사진만 잡기 (세션 시작 이후)</label>' +
      '<label class="toggle"><input type="checkbox" id="setAuto" ' + (S.autoCompose ? 'checked' : '') + '> 4컷이 모이면 자동으로 합성 화면으로</label>' +
      '<label class="toggle"><input type="checkbox" id="setBeep" ' + (S.beep ? 'checked' : '') + '> 새 사진이 들어오면 알림음</label>' +
      '</div>' +
      '<div class="tipbox mt"><b>QR 공유 사진 정리</b><br>QR로 폰에 보낸 사진은 서버(공유 저장소)에 쌓입니다. 오래된 것부터 정리할 수 있어요.' +
      '<div class="row mt"><button class="btn ghost sm" id="btnPurge">7일 지난 공유 사진 삭제</button>' +
      '<span class="muted tiny" id="purgeMsg"></span></div></div>' +
      '<div class="row mt"><button class="btn primary" id="btnCloseSet" style="width:100%">닫기</button></div>'
    );
    $('#btnCloseSet').addEventListener('click', closeModal);
    $('#setNewOnly').addEventListener('change', function () { S.newOnly = this.checked; saveSettings(); });
    $('#setAuto').addEventListener('change', function () { S.autoCompose = this.checked; saveSettings(); });
    $('#setBeep').addEventListener('change', function () { S.beep = this.checked; saveSettings(); });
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
     컨트롤 바인딩
     ============================================================ */
  function bindTools() {
    // 레이아웃
    $$('#layoutSeg button').forEach(function (b) {
      b.classList.toggle('on', b.getAttribute('data-layout') === S.layout);
      b.addEventListener('click', function () {
        S.layout = b.getAttribute('data-layout');
        $$('#layoutSeg button').forEach(function (x) { x.classList.toggle('on', x === b); });
        saveSettings(); scheduleRender();
      });
    });
    // 프레임 색
    el.swatches.innerHTML = Object.keys(FRAMES).map(function (k) {
      var f = FRAMES[k];
      return '<button class="sw" data-frame="' + k + '" title="' + f.name + '" style="background:' + f.bg + '"><span>' + f.name + '</span></button>';
    }).join('');
    $$('[data-frame]', el.swatches).forEach(function (b) {
      b.classList.toggle('on', b.getAttribute('data-frame') === S.frame);
      b.addEventListener('click', function () {
        S.frame = b.getAttribute('data-frame');
        $$('[data-frame]', el.swatches).forEach(function (x) { x.classList.toggle('on', x === b); });
        $('#frameName').textContent = FRAMES[S.frame].name;
        saveSettings(); scheduleRender();
      });
    });
    $('#frameName').textContent = FRAMES[S.frame].name;

    // 필터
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

    // 좌우 반전
    el.mirror.checked = !!S.mirror;
    el.mirror.addEventListener('change', function () { S.mirror = el.mirror.checked; saveSettings(); scheduleRender(); });

    // 문구
    el.topText.value = S.topText;
    el.bottomText.value = S.bottomText;
    el.dateText.value = S.dateText;
    el.dateText.placeholder = todayStr();
    el.showDate.checked = !!S.showDate;
    el.cutline.checked = !!S.cutline;
    el.topText.addEventListener('input', function () { S.topText = el.topText.value; saveSettings(); scheduleRender(); });
    el.bottomText.addEventListener('input', function () { S.bottomText = el.bottomText.value; saveSettings(); scheduleRender(); });
    el.dateText.addEventListener('input', function () { S.dateText = el.dateText.value; saveSettings(); scheduleRender(); });
    el.showDate.addEventListener('change', function () { S.showDate = el.showDate.checked; saveSettings(); scheduleRender(); });
    el.cutline.addEventListener('change', function () { S.cutline = el.cutline.checked; saveSettings(); scheduleRender(); });

    el.btnPrint.addEventListener('click', printGuide);
    el.btnPng.addEventListener('click', downloadPng);
    el.btnQr.addEventListener('click', function () { openQr(); });
    el.btnBack.addEventListener('click', closeCompose);
    el.btnNext.addEventListener('click', function () {
      closeCompose();
      newSession();
      toast('새 세션 준비 완료 · 다음 팀을 찍어 주세요', 'ok');
    });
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
      el.viewerInfo.textContent = (d.label ? d.label : 'JBS 포토부스');
      document.title = 'JBS 포토부스 사진';
      el.btnSave.addEventListener('click', function () {
        saveBlob(blob, 'JBS포토부스_' + (d.at || '').slice(0, 10).replace(/-/g, '') + '.jpg');
        toast('저장을 시작했어요. 안 되면 사진을 길게 눌러 저장하세요', 'ok');
      });
      el.btnSave.classList.remove('hidden');
    } catch (e) {
      console.error(e);
      el.viewerInfo.innerHTML = '<b>사진을 열지 못했어요.</b><br>' + String(e.message || e).replace(/</g, '&lt;') +
        '<br><br>인터넷 연결을 확인한 뒤 새로고침해 주세요.';
    }
  }

  /* ============================================================
     초기화
     ============================================================ */
  function init() {
    cacheEls();

    var p = new URLSearchParams(location.search).get('p');
    if (p) { viewerMode(p); return; }

    // 모드
    $$('#modeBtns button').forEach(function (b) {
      b.addEventListener('click', function () { setMode(b.getAttribute('data-mode')); });
    });
    setMode(['camera', 'folder', 'upload'].indexOf(new URLSearchParams(location.search).get('mode')) >= 0
      ? new URLSearchParams(location.search).get('mode')
      : 'camera');
    el.timerToggle.checked = !!S.timer;
    updateCaptureBtn();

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

    // 카메라
    el.btnCapture.addEventListener('click', shoot);
    el.btnCamRetry.addEventListener('click', function () { startCam(ST.camDeviceId || undefined); });
    el.btnCamToUpload.addEventListener('click', function () {
      setMode('upload');
      toast('찍어 둔 사진으로도 4컷을 만들 수 있어요');
    });
    el.timerToggle.addEventListener('change', function () {
      S.timer = el.timerToggle.checked;
      saveSettings();
      updateCaptureBtn();
      if (S.timer) toast('⏱️ 3초 타이머로 찍어요');
    });
    el.camSelect.addEventListener('change', function () { startCam(el.camSelect.value); });
    document.addEventListener('keydown', function (e) {
      if (e.code !== 'Space' && e.key !== ' ') return;
      var t = e.target;
      if (t && /^(INPUT|TEXTAREA|SELECT|BUTTON)$/.test(t.tagName)) return;
      if (ST.mode !== 'camera' || ST.composing) return;
      if (el.modal.classList.contains('on')) return;
      if (el.stepCapture.classList.contains('hidden')) return;
      e.preventDefault();
      shoot();
    });

    // 큐
    el.btnCompose.addEventListener('click', openCompose);
    el.btnClearSel.addEventListener('click', function () {
      ST.selected = [];
      renderQueue();
    });
    el.btnNewSession.addEventListener('click', newSession);

    // 도구
    bindTools();

    // 설정
    el.btnSettings.addEventListener('click', openSettings);
    applyHashLayout();
    renderQueue();

    // 이어쓰기 버튼
    idbGet('dir').then(function (h) {
      if (h) { ST.savedHandle = h; folderUI(); }
    }).catch(function () { });

    // 모달 배경 클릭 닫기
    el.modal.addEventListener('click', function (e) { if (e.target === el.modal) closeModal(); });
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && el.modal.classList.contains('on')) closeModal();
    });

    window.PB = {
      S: S, ST: ST, addPhotos: addPhotos, render: render, openCompose: openCompose, scheduleRender: scheduleRender,
      _scan: scan, _startPoll: startPoll, setMode: setMode, shoot: shoot, startCam: startCam, captureCam: captureCam, renderStage: renderStage
    };
  }

  function applyHashLayout() {
    var h = (location.hash || '').replace('#', '');
    if (['strip', 'dual', 'grid'].indexOf(h) >= 0) {
      S.layout = h;
      $$('#layoutSeg button').forEach(function (x) { x.classList.toggle('on', x.getAttribute('data-layout') === h); });
      saveSettings();
    }
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
