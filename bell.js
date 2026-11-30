'use strict';

(() => {
  const $ = id => document.getElementById(id);
  const rooms = ['111', '333', '666', '777', '888', '999'];
  const hour = new Intl.DateTimeFormat('en-GB', {timeZone:'Asia/Dili', hour:'2-digit', minute:'2-digit', hourCycle:'h23'});
  const labels = {
    plates:['待换碟', 'Ganti piring'], photo:['待拍照', 'Perlu foto'],
    service:['服务中', 'Sedang dilayani'], changed:['已换碟', 'Piring diganti'],
    free:['空闲', 'Kosong'],
  };
  const errors = {
    conflict:'其他设备已更新，请查看最新状态。 / Data sudah diubah. Lihat status terbaru.',
    name_required:'请先选择姓名，第一次使用请选择新增员工。 / Pilih nama atau tambahkan staf baru.',
    image:'照片无法保存，请重拍。 / Foto tidak dapat disimpan. Ambil ulang.',
    forbidden:'这个入口需要管理权限。 / Akses manajer diperlukan.',
    unavailable:'同步暂不可用，请重试。 / Sinkronisasi terganggu. Coba lagi.',
    session:'请登录员工账号，查看同步状态并操作。 / Masuk untuk melihat status dan melakukan tugas.',
    login:'账号或密码不正确。 / Akun atau kata sandi salah.',
    locked:'尝试次数过多，请稍后再试。 / Terlalu banyak percobaan. Coba lagi nanti.',
  };
  const grid = $('room-grid');
  const employee = $('room-employee');
  const reviewDate = $('room-review-day');
  const photoPanel = $('room-photo-form');
  const photoForm = photoPanel.querySelector('form');
  const cameraVideo = $('room-camera-video'), cameraStill = $('room-camera-still');
  const cameraCapture = $('room-camera-capture'), cameraRetry = $('room-camera-retry');
  const cameraUpload = $('room-camera-upload'), cameraStatus = $('room-camera-status');
  const dailyRecords = $('room-daily-records');
  let cameraAttempt = 0, capturedPhoto = null, capturedUrl = '';
  let selected = '', visits = [], nowOffset = 0, fetchNumber = 0, ready = false, loaded = false;
  let pendingPhoto = null, saving = false, detailKey = '', gridKey = '', reviewKey = '';
  let audio, lastAlarm = 0, wakeLock, wakePending = false, alarmRoom = 0;
  const api = document.documentElement.dataset.bellApi || 'https://judian-kitchen-soc.zanypoppy33.chatgpt.site/bell';
  const staffSessionKey = 'meet-room-bell-staff';
  const login = $('bell-login'), tools = $('bell-tools'), photoURLs = new Set();
  let staffSession, managerSession, managerUpstream = '', exchange = null, bookings = {}, onSelect = () => {};
  try { staffSession = JSON.parse(localStorage.getItem(staffSessionKey)); } catch {}
  const live = session => session && session.expires * 1000 - Date.now() > 5000;
  function staffAccess(session) {
    staffSession = session;
    try {
      if (session) localStorage.setItem(staffSessionKey, JSON.stringify(session));
      else localStorage.removeItem(staffSessionKey);
    } catch {}
  }
  async function exchangeManager() {
    if (live(managerSession) || !managerUpstream) return;
    if (exchange) return exchange;
    const upstream = managerUpstream;
    exchange = fetch(api + '/session', {method:'POST', headers:{Authorization:'Bearer ' + upstream}})
      .then(async response => {
        if (upstream !== managerUpstream) return;
        if (response.ok) managerSession = await response.json();
        else if (response.status === 403) managerUpstream = '';
      }).catch(() => {}).finally(() => { exchange = null; });
    await exchange;
    if (managerUpstream && managerUpstream !== upstream) await exchangeManager();
  }
  window.meetBell = {
    selectedRoom: () => selected,
    onRoomSelected(callback) { onSelect = callback; },
    bookingState(rows) {
      if (JSON.stringify(bookings) === JSON.stringify(rows)) return;
      bookings = rows;
      renderRooms();
    },
    managerToken(token = '') {
      if (managerUpstream === token) return;
      managerUpstream = token;
      if (!token) managerSession = null;
      refresh();
    },
  };
  login.addEventListener('submit', async event => {
    event.preventDefault();
    const button = event.submitter;
    button.disabled = true;
    try {
      const response = await fetch(api + '/session', {method:'POST', body:new URLSearchParams(new FormData(login))});
      if (response.status === 429) throw new Error('locked');
      if (response.status === 401) throw new Error('login');
      if (!response.ok) throw new Error('unavailable');
      staffAccess(await response.json());
      login.elements.password.value = '';
      feedback('员工已登录 / Staf masuk');
      await refresh();
    } catch (error) {
      feedback(errors[error.message] || errors.unavailable, true);
    } finally {
      button.disabled = false;
    }
  });
  $('bell-logout').addEventListener('click', () => {
    staffAccess(null);
    refresh();
  });
  const employeeKey = 'meet-room-employee';
  const namesKey = 'meet-room-employee-names';
  const employeeForm = $('room-employee-form'), employeeName = $('room-employee-name');
  const addEmployee = $('room-employee-add');
  const cleanName = name => typeof name === 'string' ? name.trim().replace(/\s+/g, ' ').slice(0, 40) : '';
  let names = [];

  function mergeNames(values) {
    const known = new Map(names.map(name => [name.toLowerCase(), name]));
    for (const value of values) {
      const name = cleanName(value);
      if (name && !known.has(name.toLowerCase())) known.set(name.toLowerCase(), name);
    }
    names = [...known.values()];
  }

  function loadNames() {
    try {
      const stored = JSON.parse(localStorage.getItem(namesKey) || '[]');
      if (Array.isArray(stored)) mergeNames(stored);
      const last = cleanName(localStorage.getItem(employeeKey));
      mergeNames([last]);
      return last;
    } catch { return ''; }
  }

  function showNames(selectedName) {
    const placeholder = new Option('选择员工 / Pilih staf', '');
    placeholder.disabled = true;
    const choices = names.slice().sort((a, b) => a.localeCompare(b, undefined, {numeric:true}));
    employee.replaceChildren(placeholder, ...choices.map(name => new Option(name, name)));
    employee.value = choices.find(name => name.toLowerCase() === selectedName.toLowerCase()) || '';
  }

  function rememberEmployee() {
    try {
      localStorage.setItem(namesKey, JSON.stringify(names));
      localStorage.setItem(employeeKey, employee.value);
      return true;
    } catch { return false; }
  }

  function closeEmployeeForm() {
    employeeForm.hidden = true;
    addEmployee.setAttribute('aria-expanded', 'false');
    employeeForm.reset();
  }

  showNames(loadNames());
  employee.addEventListener('change', () => {
    const name = employee.value;
    loadNames();
    showNames(name);
    rememberEmployee();
  });
  addEmployee.addEventListener('click', () => {
    employeeForm.hidden = false;
    addEmployee.setAttribute('aria-expanded', 'true');
    employeeName.focus();
  });
  $('room-employee-cancel').addEventListener('click', () => {
    closeEmployeeForm();
    addEmployee.focus();
  });
  employeeForm.addEventListener('submit', event => {
    event.preventDefault();
    const name = cleanName(employeeName.value);
    if (!name) {
      feedback('请输入新员工姓名或工号。 / Masukkan nama atau nomor staf.', true);
      employeeName.focus();
      return;
    }
    loadNames();
    mergeNames([name]);
    showNames(name);
    const saved = rememberEmployee();
    closeEmployeeForm();
    employee.focus();
    feedback(saved ? '已保存并选用员工。 / Staf disimpan dan dipilih.'
      : '本次已选用员工，当前设备无法保存名单。 / Staf dipilih, tetapi perangkat tidak dapat menyimpan daftar.', !saved);
  });

  function element(tag, text) {
    const node = document.createElement(tag);
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function fixedLabel(tag, zh, id) {
    const node = element(tag, zh);
    const translation = element('small', id);
    translation.lang = 'id';
    node.append(translation);
    return node;
  }

  function feedback(text, error = false) {
    const node = $('room-message');
    node.textContent = text;
    node.toggleAttribute('data-error', error);
    if (error) node.focus();
  }

  async function request(path = '', options) {
    await exchangeManager();
    const session = live(managerSession) ? managerSession : live(staffSession) ? staffSession : null;
    if (!session) throw new Error('session');
    const headers = new Headers(options?.headers);
    headers.set('Authorization', 'Bearer ' + session.token);
    const response = await fetch(api + '/rooms' + path, {...options, headers});
    if (response.status === 401) {
      if (session === staffSession) staffAccess(null);
      if (session === managerSession) managerSession = null;
      throw new Error('session');
    }
    if (response.ok && options?.photo) return response.blob();
    const result = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(result.error || 'unavailable');
    return result;
  }

  function describeState(room) {
    const current = visits.find(v => v.room === room && v.departedAt === null);
    const photos = visits.filter(v => v.room === room && v.departedAt !== null && v.photoAt === null);
    const plates = current && current.changedAt === null && current.dueAt <= Date.now() + nowOffset;
    const state = plates ? 'plates' : photos.length ? 'photo' : current ? current.changedAt ? 'changed' : 'service' : 'free';
    return {current, photos, plates, state};
  }

  function actionButton(zh, id, action, visitId) {
    const button = fixedLabel('button', zh, id);
    button.type = 'button';
    button.dataset.action = action;
    if (visitId) button.dataset.visit = visitId;
    return button;
  }

  function renderRooms() {
    const states = rooms.map(room => ({room, ...describeState(room)}));
    const nextGrid = JSON.stringify([selected, loaded, bookings, states.map(({state,plates,photos}) => [state,Boolean(plates),photos.length])]);
    if (gridKey !== nextGrid) {
      gridKey = nextGrid;
      for (const {room, state, plates, photos} of states) {
        const tile = grid.querySelector(`[data-room="${room}"]`);
        const reservation = bookings[room];
        const reservationTime = /^\d{2}:\d{2}/.exec(reservation?.arrival_time || '')?.[0] || '';
        const reserved = state === 'free' && reservation?.is_reserved;
        tile.dataset.tone = reserved ? 'reserved' : state === 'changed' ? 'service' : state;
        tile.children[3].textContent = reservation?.is_reserved
          ? (reserved ? reservationTime : '已预订 / Dipesan' + (reservationTime ? ' · ' + reservationTime : '')) : '';
        tile.setAttribute('aria-pressed', String(selected === room));
        tile.children[1].textContent = reserved ? '已预订' : loaded ? labels[state][0] + (plates && photos.length ? ' · 待拍照' : '') : '—';
        tile.children[2].textContent = reserved ? 'Dipesan' : loaded ? labels[state][1] + (plates && photos.length ? ' · Perlu foto' : '') : '';
      }
    }

    const detail = $('room-detail');
    detail.hidden = !selected;
    if (!selected) return;
    const state = states.find(item => item.room === selected);
    const minute = Math.floor((Date.now() + nowOffset) / 60_000);
    const nextDetail = JSON.stringify([selected, state, ready, saving, minute]);
    if (detailKey === nextDetail) return;
    detailKey = nextDetail;
    $('room-heading').textContent = `包厢 ${selected} / Ruang VIP ${selected}`;
    const content = $('room-visits');
    const {current, photos, plates} = state;
    const blocks = [];
    if (current) {
      const section = element('article');
      section.className = 'room-task';
      section.dataset.tone = plates ? 'plates' : 'service';
      const label = current.changedAt ? labels.changed : plates ? labels.plates : labels.service;
      section.append(fixedLabel('h3', ...label));
      if (current.changedAt) {
        section.append(element('p', `换碟时间 / Waktu ganti piring ${hour.format(current.changedAt)}`));
      } else {
        const mins = Math.ceil(Math.abs(current.dueAt - Date.now() - nowOffset) / 60_000);
        section.append(element('p', plates
          ? `应换 ${hour.format(current.dueAt)} · 已超时约 ${mins} 分钟 / Terlambat ${mins} menit`
          : `约 ${mins} 分钟后换碟 · ${hour.format(current.dueAt)} / Ganti piring dalam ${mins} menit`));
      }
      const actions = element('div');
      actions.className = 'actions';
      if (!current.changedAt) actions.append(actionButton('确认已换碟','Sudah ganti piring','change',current.id));
      if (plates) actions.append(actionButton('延后提醒 5 分钟','Tunda bunyi 5 menit','snooze',current.id));
      actions.append(actionButton('标记离场','Tamu sudah pergi','depart',current.id));
      section.append(actions);
      blocks.push(section);
    }
    for (const visit of photos) {
      const task = element('article');
      task.className = 'room-task';
      task.dataset.tone = 'photo';
      task.append(fixedLabel('h3', ...labels.photo),
        element('p', `离场时间 / Waktu tamu pergi ${visit.day} ${hour.format(visit.departedAt)}`),
        actionButton('拍桌面照片','Foto meja','photo',visit.id));
      blocks.push(task);
    }
    if (!current) {
      const actions = element('div');
      actions.className = 'actions room-task';
      actions.append(actionButton('第一道菜上桌 · 开始计时','Hidangan pertama tersaji · Mulai','start'),
        actionButton('离场（无计时记录）','Tamu pergi (tanpa timer)','depart-without-timer'));
      blocks.push(actions);
    }
    content.replaceChildren(...blocks);
    for (const button of content.querySelectorAll('button')) button.disabled = !ready || saving;
  }

  async function refresh() {
    const number = ++fetchNumber;
    const connection = $('room-connection');
    try {
      const data = await request();
      if (number !== fetchNumber) return;
      visits = data.visits;
      nowOffset = data.now - Date.now();
      login.hidden = true;
      tools.hidden = false;
      $('bell-logout').hidden = data.manager || !live(staffSession);
      if (!data.manager) clearAudit();
      loaded = true;
      ready = true;
      connection.textContent = `已同步 ${hour.format(data.now)} / Tersinkron`;
      connection.removeAttribute('data-error');
      $('room-manager').hidden = dailyRecords.hidden = !data.manager;
      if (data.manager) {
        reviewDate.max = data.today;
        if (!reviewDate.value) reviewDate.value = data.today;
      }
      if (pendingPhoto && !visits.some(v => v.id === pendingPhoto && v.photoAt === null)) {
        closePhoto();
      }
      renderRooms();
      if (data.manager) await loadReview();
    } catch (error) {
      if (number !== fetchNumber) return;
      ready = false;
      if (error.message === 'session') {
        tools.hidden = true;
        login.hidden = false;
        loaded = false;
        visits = [];
        $('room-manager').hidden = dailyRecords.hidden = true;
        closePhoto();
        clearAudit();
      }
      connection.textContent = errors[error.message] || errors.unavailable;
      connection.setAttribute('data-error', '');
      renderRooms();
    }
  }

  function pickRoom(room, focus = false) {
    selected = rooms.includes(room) ? room : '';
    if (pendingPhoto) closePhoto();
    renderRooms();
    onSelect(selected);
    if (selected && focus) $('room-heading').focus();
  }

  for (const room of rooms) {
    const tile = element('button');
    tile.type = 'button';
    tile.className = 'room-tile';
    tile.dataset.room = room;
    const id = element('small');
    id.lang = 'id';
    const reservation = element('small');
    reservation.className = 'bell-reservation';
    tile.append(element('strong', room), element('span'), id, reservation);
    grid.append(tile);
  }
  grid.addEventListener('click', event => {
    if (saving) return;
    const room = event.target.closest('[data-room]')?.dataset.room;
    if (!room) return;
    history.replaceState(null, '', '#' + room);
    pickRoom(room, true);
  });
  window.addEventListener('hashchange', () => pickRoom(location.hash.slice(1)));

  function requireEmployee() {
    const name = employee.value.trim();
    if (!name) {
      feedback(errors.name_required, true);
      employee.focus();
    }
    return name;
  }

  async function act(data, done) {
    if (saving) return;
    saving = true;
    renderRooms();
    try {
      await request('', {
        method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify(data),
      });
      feedback(done);
    } catch (error) {
      feedback(errors[error.message] || errors.unavailable, true);
    } finally {
      saving = false;
      await refresh();
      renderRooms();
    }
  }

  $('room-visits').addEventListener('click', event => {
    const button = event.target.closest('button[data-action]');
    if (!button || saving || !ready) return;
    const name = requireEmployee();
    if (!name) return;
    const {action, visit} = button.dataset;
    if (action === 'photo') {
      closePhoto();
      pendingPhoto = visit;
      photoPanel.hidden = false;
      $('room-photo-title').textContent = `包厢 ${selected} · 离场拍照 / Foto meja VIP ${selected}`;
      openCamera();
      photoPanel.scrollIntoView({block:'nearest'});
      return;
    }
    const messages = {
      start:'计时已同步。 / Timer tersinkron.',
      change:'换碟时间和员工已记录。 / Penggantian piring tercatat.',
      depart:'已标记离场，请拍桌面照片。 / Tamu pergi. Foto meja.',
      'depart-without-timer':'已标记离场，请拍桌面照片。 / Tamu pergi. Foto meja.',
      snooze:'提醒延后 5 分钟，原应换时间保留。 / Bunyi ditunda 5 menit.',
    };
    const id = visit || crypto.randomUUID();
    act({action, id, room:selected, employee:name}, messages[action]);
  });

  function cameraMessage(text, error = false) {
    cameraStatus.textContent = text;
    cameraStatus.toggleAttribute('data-error', error);
  }

  function stopCamera() {
    cameraAttempt++;
    for (const track of cameraVideo.srcObject?.getTracks() || []) track.stop();
    cameraVideo.srcObject = null;
    cameraVideo.hidden = true;
    cameraCapture.hidden = cameraCapture.disabled = true;
  }

  function discardStill() {
    if (capturedUrl) URL.revokeObjectURL(capturedUrl);
    capturedUrl = '';
    capturedPhoto = null;
    cameraStill.removeAttribute('src');
    cameraStill.hidden = cameraUpload.hidden = true;
  }

  function closePhoto() {
    pendingPhoto = null;
    photoPanel.hidden = cameraRetry.hidden = true;
    stopCamera();
    discardStill();
    cameraMessage('');
  }

  function cameraStopped(message, error = false) {
    stopCamera();
    cameraRetry.hidden = false;
    cameraRetry.textContent = '重新打开相机 / Buka kamera lagi';
    cameraMessage(message, error);
  }

  async function openCamera() {
    if (!pendingPhoto || saving) return;
    stopCamera();
    discardStill();
    const attempt = cameraAttempt;
    cameraRetry.hidden = true;
    cameraMessage('正在打开相机… / Membuka kamera…');
    try {
      if (!navigator.mediaDevices?.getUserMedia) throw new DOMException('', 'NotSupportedError');
      const stream = await navigator.mediaDevices.getUserMedia({
        audio:false,
        video:{facingMode:{ideal:'environment'}, width:{ideal:1600}, height:{ideal:1200}},
      });
      if (attempt !== cameraAttempt || !pendingPhoto || document.hidden) {
        stream.getTracks().forEach(track => track.stop());
        if (attempt === cameraAttempt && pendingPhoto) cameraStopped('相机已暂停，请重新打开。 / Kamera dijeda. Buka lagi.');
        return;
      }
      cameraVideo.srcObject = stream;
      cameraVideo.hidden = false;
      const track = stream.getVideoTracks()[0];
      track?.addEventListener('ended', () => {
        if (cameraVideo.srcObject === stream) cameraStopped('相机已关闭，请重新打开。 / Kamera berhenti. Buka lagi.');
      }, {once:true});
      await cameraVideo.play();
      if (attempt !== cameraAttempt) return;
      cameraCapture.hidden = false;
      cameraCapture.disabled = cameraVideo.readyState < 2;
      cameraMessage('');
    } catch (error) {
      if (attempt !== cameraAttempt) return;
      const unavailable = error.name === 'NotFoundError' || error.name === 'NotSupportedError';
      const message = error.name === 'NotAllowedError'
        ? '请在浏览器里允许包厢铃访问相机，再重新打开。 / Izinkan akses kamera di browser, lalu buka lagi.'
        : unavailable
          ? '请用带相机的设备在浏览器中打开包厢铃。 / Gunakan perangkat dengan kamera.'
          : '相机暂时打不开，请重试。 / Kamera tidak dapat dibuka. Coba lagi.';
      cameraStopped(message, true);
    }
  }

  cameraVideo.addEventListener('loadeddata', () => {
    if (cameraVideo.srcObject) cameraCapture.disabled = false;
  });
  cameraRetry.addEventListener('click', openCamera);
  cameraCapture.addEventListener('click', async () => {
    const track = cameraVideo.srcObject?.getVideoTracks()[0];
    if (!pendingPhoto || !track || track.readyState !== 'live' || cameraCapture.disabled || saving) return;
    if (track.muted || cameraVideo.readyState < 2 || !cameraVideo.videoWidth) {
      cameraStopped('相机画面暂不可用，请重新打开。 / Video belum tersedia. Buka kamera lagi.', true);
      return;
    }
    const attempt = cameraAttempt;
    cameraCapture.disabled = true;
    try {
      const canvas = document.createElement('canvas');
      const scale = Math.min(1, 1600 / Math.max(cameraVideo.videoWidth, cameraVideo.videoHeight));
      canvas.width = Math.max(1, Math.round(cameraVideo.videoWidth * scale));
      canvas.height = Math.max(1, Math.round(cameraVideo.videoHeight * scale));
      canvas.getContext('2d').drawImage(cameraVideo, 0, 0, canvas.width, canvas.height);
      const data = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', .8));
      if (attempt !== cameraAttempt) return;
      if (!data || data.type !== 'image/jpeg' || data.size > 2 * 1024 * 1024) throw new Error('image');
      stopCamera();
      capturedUrl = URL.createObjectURL(data);
      capturedPhoto = data;
      cameraStill.src = capturedUrl;
      cameraStill.hidden = cameraUpload.hidden = cameraRetry.hidden = false;
      cameraRetry.textContent = '重拍 / Ambil ulang';
      cameraMessage('请核对照片后上传。 / Periksa foto sebelum diunggah.');
    } catch {
      if (attempt === cameraAttempt) cameraStopped(errors.image, true);
    }
  });

  $('room-photo-cancel').addEventListener('click', () => { if (!saving) closePhoto(); });
  photoForm.addEventListener('submit', async event => {
    event.preventDefault();
    if (!pendingPhoto || !capturedPhoto || saving) return;
    const name = requireEmployee(), body = capturedPhoto, id = pendingPhoto;
    if (!name) return;
    saving = true;
    cameraUpload.disabled = cameraRetry.disabled = true;
    renderRooms();
    feedback('正在上传照片… / Mengunggah foto…');
    try {
      await request('/' + id + '/photo', {
        method:'PUT', headers:{'Content-Type':'image/jpeg','X-Room-Employee':encodeURIComponent(name)}, body,
      });
      closePhoto();
      feedback('离场照片已同步。 / Foto meja tersinkron.');
    } catch (error) {
      feedback(errors[error.message] || errors.unavailable, true);
    } finally {
      cameraUpload.disabled = cameraRetry.disabled = false;
      saving = false;
      await refresh();
      renderRooms();
    }
  });

  function auditEntry(visit) {
    const item = element('article');
    item.className = 'room-audit-item';
    const heading = element('div');
    heading.className = 'room-audit-heading';
    heading.append(element('h3', 'VIP ' + visit.room));
    const plate = visit.changedAt
      ? (visit.changedAt <= visit.dueAt ? '按时换碟 / Tepat waktu' : '超时换碟 / Terlambat')
      : !visit.startedAt ? '未启动计时 / Timer tidak dimulai'
        : visit.departedAt ? (visit.departedAt >= visit.dueAt ? '离场未换碟 / Tamu pergi sebelum piring diganti' : '未到换碟时间已离场 / Tamu pergi sebelum jadwal')
          : '未完成 / Belum selesai';
    heading.append(element('strong', plate));
    item.append(heading);
    if (visit.startedAt) item.append(element('p', `开计时 / Mulai ${hour.format(visit.startedAt)} · ${visit.startedBy} · 应换 / Jadwal ${hour.format(visit.dueAt)}`));
    if (visit.changedAt) item.append(element('p', `换碟 / Ganti piring ${hour.format(visit.changedAt)} · ${visit.changedBy}`));
    if (visit.departedAt) item.append(element('p', `离场 / Tamu pergi ${hour.format(visit.departedAt)} · ${visit.departedBy}`));
    if (!visit.photoAt) {
      if (visit.departedAt) item.append(element('p','待拍照 / Perlu foto'));
      return item;
    }
    const photoDetails = element('details');
    photoDetails.append(element('summary', `桌面照片 / Foto meja ${hour.format(visit.photoAt)} · ${visit.photoBy}`));
    const image = element('img');
    photoDetails.addEventListener('toggle', async () => {
      if (!photoDetails.open || image.src || image.dataset.loading) return;
      image.dataset.loading = '1';
      try {
        const blob = await request('/' + visit.id + '/photo', {photo:true});
        if (!image.isConnected) return;
        image.src = URL.createObjectURL(blob);
        photoURLs.add(image.src);
      } catch { feedback(errors.unavailable, true); }
      finally { delete image.dataset.loading; }
    });
    image.alt = 'VIP ' + visit.room + ' 桌面照片 / Foto meja';
    image.loading = 'lazy';
    photoDetails.append(image);
    const label = element('label', '光盘检查 / Sisa makanan ');
    const review = element('select');
    review.dataset.review = visit.id;
    for (const [value,text] of [['','待检查 / Belum diperiksa'],['clear','光盘 / Tanpa sisa'],['leftovers','有剩菜 / Ada sisa']]) {
      const option = element('option',text);
      option.value = value;
      option.disabled = !value;
      option.selected = value === (visit.review || '');
      review.append(option);
    }
    label.append(review);
    item.append(photoDetails,label);
    return item;
  }

  function clearAudit() {
    reviewKey = '';
    for (const url of photoURLs) URL.revokeObjectURL(url);
    photoURLs.clear();
    $('room-audit').replaceChildren();
    $('room-metrics').textContent = '';
  }
  async function loadReview() {
    const day = reviewDate.value;
    if (!day) return;
    const audit = $('room-audit');
    const metrics = $('room-metrics');
    try {
      const data = await request('?day=' + encodeURIComponent(day));
      if (reviewDate.value !== day || $('room-manager').hidden) return;
      const key = JSON.stringify([day, data.visits]);
      if (key === reviewKey) return;
      clearAudit();
      reviewKey = key;
      const rows = data.visits;
      const checked = rows.filter(v => v.review).length;
      const clear = rows.filter(v => v.review === 'clear').length;
      const missing = rows.filter(v => v.departedAt && !v.photoAt).length;
      const pending = rows.filter(v => v.photoAt && !v.review).length;
      const rate = checked ? Math.round(clear / checked * 100) + '%' : '—';
      metrics.textContent = `光盘率 / Tingkat tanpa sisa ${rate} · 已检查 / Diperiksa ${checked} · 待检查 / Belum diperiksa ${pending} · 待拍照 / Perlu foto ${missing}`;
      audit.replaceChildren(...(rows.length ? rows.map(auditEntry) : [element('p','当天暂无记录 / Belum ada catatan.')]));
      for (const select of audit.querySelectorAll('select')) select.disabled = saving;
    } catch {
      if (reviewDate.value !== day || $('room-manager').hidden) return;
      clearAudit();
      metrics.textContent = errors.unavailable;
    }
  }
  reviewDate.addEventListener('change', loadReview);
  dailyRecords.addEventListener('click', () => {
    const heading = $('room-manager-heading');
    heading.scrollIntoView({block:'start'});
    heading.focus({preventScroll:true});
  });
  $('room-audit').addEventListener('change', event => {
    const select = event.target.closest('select[data-review]');
    if (!select || !select.value) return;
    reviewKey = '';
    act({action:'review', id:select.dataset.review, review:select.value}, '光盘检查结果已同步。 / Hasil pemeriksaan tersinkron.');
  });

  const sound = $('room-sound');
  sound.addEventListener('click', async () => {
    if (sound.getAttribute('aria-pressed') === 'true') {
      sound.setAttribute('aria-pressed','false');
      sound.textContent = '开启铃声 / Aktifkan bunyi';
      return;
    }
    try {
      audio ||= new (window.AudioContext || window.webkitAudioContext)();
      await audio.resume();
      sound.setAttribute('aria-pressed','true');
      sound.textContent = '关闭铃声 / Matikan bunyi';
      playChime();
      lastAlarm = Date.now();
    } catch { feedback('无法播放铃声。 / Bunyi tidak dapat diputar.', true); }
  });

  function playChime() {
    const start = audio.currentTime;
    for (const [index, pitch] of [880,1175,880,1175].entries()) {
      const tone = audio.createOscillator(), volume = audio.createGain();
      const at = start + index * .24;
      tone.frequency.value = pitch;
      volume.gain.setValueAtTime(.14,at);
      volume.gain.exponentialRampToValueAtTime(.001,at + .18);
      tone.connect(volume).connect(audio.destination);
      tone.start(at);
      tone.stop(at + .19);
    }
  }

  function tick() {
    renderRooms();
    const local = Date.now(), now = local + nowOffset;
    const waiting = visits.filter(v => v.departedAt === null && v.changedAt === null);
    if (ready && waiting.length && !document.hidden && navigator.wakeLock && !wakeLock && !wakePending) {
      wakePending = true;
      navigator.wakeLock.request('screen').then(lock => {
        wakeLock = lock;
        lock.addEventListener('release', () => { if (wakeLock === lock) wakeLock = null; });
      }).catch(() => {}).finally(() => { wakePending = false; });
    } else if ((!waiting.length || !ready) && wakeLock) {
      wakeLock.release().catch(() => {});
    }
    const due = waiting.filter(v => Math.max(v.dueAt, v.snoozedUntil || 0) <= now);
    if (ready && audio?.state === 'running' && sound.getAttribute('aria-pressed') === 'true' && local - lastAlarm >= 20_000 && due.length) {
      const visit = due[alarmRoom++ % due.length];
      playChime();
      if ('speechSynthesis' in window && !speechSynthesis.speaking && !speechSynthesis.pending) {
        const number = [...visit.room].map(d => ({1:'satu',3:'tiga',6:'enam',7:'tujuh',8:'delapan',9:'sembilan'})[d]).join(' ');
        const speech = new SpeechSynthesisUtterance('Ruang VIP ' + number + '. Waktunya mengganti piring.');
        speech.lang = 'id-ID';
        speechSynthesis.speak(speech);
      }
      lastAlarm = local;
    }
  }
  pickRoom(location.hash.slice(1));
  refresh();
  window.setInterval(tick, 1000);
  window.setInterval(() => { if (!document.hidden) refresh(); }, 5000);
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) refresh();
    else if (cameraVideo.srcObject) cameraStopped('相机已暂停，请重新打开。 / Kamera dijeda. Buka lagi.');
  });
  window.addEventListener('pagehide', closePhoto);
})();
