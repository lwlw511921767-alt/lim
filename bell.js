'use strict';

(() => {
  const $ = id => document.getElementById(id);
  const rooms = ['111', '333', '666', '777', '888', '999'];
  const tables = ['1', '2', '3', '5', '6', '7', '8'];
  const tableLabel = number => 'no' + number;
  const floorPicker = $('floor-picker'), floorWork = $('floor-work'), tableGrid = $('table-grid');
  const downstairsPath = '/downstairs';
  let floor = '', photoTable = '', tableVisits = [], tableDay = '', tableReady = false, tableRequest = 0;
  const diliDay = new Intl.DateTimeFormat('sv-SE', {timeZone:'Asia/Dili', year:'numeric', month:'2-digit', day:'2-digit'});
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
    plate_already_completed:'本桌已完成换碟。 / Penggantian piring meja ini sudah selesai.',
    plate_round_required:'请刷新页面后登记换碟人数及照片。 / Muat ulang halaman sebelum mencatat jumlah dan foto.',
    plate_count_required:'请输入实际换碟人数。 / Masukkan jumlah tamu yang piringnya diganti.',
    plate_photo_required:'请先现场拍换碟凭证。 / Ambil foto penggantian piring terlebih dahulu.',
    plate_draft:'本机无法保存草稿，保持此页打开，稍后重试。 / Draf tidak dapat disimpan. Biarkan halaman terbuka lalu coba lagi.',
    forbidden:'这个入口需要管理权限。 / Akses manajer diperlukan.',
    unavailable:'同步暂不可用，请重试。 / Sinkronisasi terganggu. Coba lagi.',
    session:'请登录员工账号，查看同步状态并操作。 / Masuk untuk melihat status dan melakukan tugas.',
    login:'账号或密码不正确。 / Akun atau kata sandi salah.',
    locked:'尝试次数过多，请稍后再试。 / Terlalu banyak percobaan. Coba lagi nanti.',
  };
  const grid = $('room-grid');
  const roomFilters = $('room-filters');
  const employee = $('room-employee');
  const reviewDate = $('room-review-day');
  const photoPanel = $('room-photo-form');
  const photoForm = photoPanel.querySelector('form');
  const cameraVideo = $('room-camera-video'), cameraStill = $('room-camera-still');
  const cameraCapture = $('room-camera-capture'), cameraRetry = $('room-camera-retry');
  const cameraUpload = $('room-camera-upload'), cameraStatus = $('room-camera-status');
  const dailyRecords = $('room-daily-records');
  const plateFields = $('room-plate-fields'), plateToday = $('room-plate-today');
  const plateCountInput = $('room-plate-count');
  const plateTodayURLs = new Set();
  let platePilot = false, plateDraft = null, plateTodayKey = '', plateDB;
  const historyPanel = $('room-manager');
  let cameraAttempt = 0, capturedPhoto = null, capturedUrl = '';
  let selected = '', roomFilter = 'all', visits = [], nowOffset = 0, fetchNumber = 0, ready = false, loaded = false;
  let pendingPhoto = null, saving = false, detailKey = '', gridKey = '', reviewKey = '';
  let workDay = '', reviewToday = '', reviewRequest = 0, reviewPending = '';
  let audio, lastAlarm = 0, wakeLock, wakePending = false, alarmRoom = 0;
  const api = document.documentElement.dataset.bellApi || 'https://judian-kitchen-soc.zanypoppy33.chatgpt.site/bell';
  const staffSessionKey = 'meet-room-bell-staff';
  const managerSessionKey = 'meet-room-bell-manager';
  const migratedManagerKey = 'meet-room-bell-manager-migrated';
  const login = $('bell-login'), tools = $('bell-tools'), photoURLs = new Set();
  let staffSession, managerSession, bookings = {}, onSelect = () => {}, onManager = () => {};
  let completedBookingsKey = '', onBookingStatus = () => {};
  const live = session => Boolean(session && session.expires * 1000 - Date.now() > 5000);

  function signedSession(value, role) {
    const match = typeof value?.token === 'string'
      ? /^bell\.(staff|manager)\.([1-9]\d{9})\.[\w-]{24}\.[\w-]{43}$/.exec(value.token) : null;
    if (!match || match[1] !== role || value.role !== role || value.expires !== Number(match[2])) return null;
    const {token, expires} = value;
    return role === 'manager' ? {token, expires, role, canBook:value.canBook === true} : {token, expires, role};
  }

  function parseSession(raw, role) {
    try { return signedSession(JSON.parse(raw), role); }
    catch { return null; }
  }

  function localValue(key) {
    try { return localStorage.getItem(key); }
    catch { return null; }
  }

  function persistedManager() {
    const primary = localValue(managerSessionKey);
    return parseSession(primary === null ? localValue(migratedManagerKey) : primary, 'manager');
  }

  function clearMigratedManager() {
    try { localStorage.removeItem(migratedManagerKey); } catch {}
  }

  function writeManager(session) {
    try { localStorage.setItem(managerSessionKey, JSON.stringify(session)); } catch {}
    clearMigratedManager();
  }

  function restoreManager() {
    let legacy;
    try { legacy = parseSession(sessionStorage.getItem(managerSessionKey), 'manager'); } catch {}
    try { sessionStorage.removeItem(managerSessionKey); } catch {}
    const primary = localValue(managerSessionKey);
    const saved = persistedManager();
    if (primary !== null) {
      clearMigratedManager();
      if (live(saved)) return saved;
      if (primary !== 'null' && localValue(managerSessionKey) === primary) writeManager(null);
      return null;
    }
    if (live(saved) && (!live(legacy) || saved.expires >= legacy.expires)) return saved;
    if (!live(legacy)) {
      if (saved && localValue(managerSessionKey) === null) writeManager(null);
      return null;
    }
    // Separate storage prevents a late migration in an old tab overwriting a new login or logout.
    try { localStorage.setItem(migratedManagerKey, JSON.stringify(legacy)); } catch {}
    if (localValue(managerSessionKey) !== null) {
      clearMigratedManager();
      const current = persistedManager();
      return live(current) ? current : null;
    }
    return legacy;
  }

  staffSession = parseSession(localValue(staffSessionKey), 'staff');
  managerSession = restoreManager();

  function staffAccess(session) {
    staffSession = session;
    try {
      if (session) localStorage.setItem(staffSessionKey, JSON.stringify(session));
      else localStorage.removeItem(staffSessionKey);
    } catch {}
  }

  const activeManager = () => live(managerSession);
  function showManagerSession(session) {
    if (managerSession?.token === session?.token) return false;
    managerSession = session;
    if (!session) {
      historyPanel.open = false;
      historyPanel.hidden = dailyRecords.hidden = true;
      resetHistory();
    }
    onManager();
    return true;
  }

  function forgetManager(session) {
    if (managerSession !== session) return;
    const stored = persistedManager();
    if (live(stored) && stored.token !== session.token) {
      showManagerSession(stored);
      return;
    }
    writeManager(null);
    showManagerSession(null);
  }

  window.addEventListener('storage', event => {
    if (event.storageArea && event.storageArea !== localStorage) return;
    let changed = false;
    if ([managerSessionKey, migratedManagerKey, null].includes(event.key)) {
      const stored = persistedManager();
      changed = showManagerSession(live(stored) ? stored : null);
    }
    if (event.key === staffSessionKey || event.key === null) {
      const stored = parseSession(localValue(staffSessionKey), 'staff');
      changed = changed || staffSession?.token !== stored?.token;
      staffSession = stored;
    }
    if (changed) void refresh();
  });
  const loginErrors = {401:'login',403:'forbidden',429:'locked'};
  async function sessionLogin(form) {
    const response = await fetch(api + '/session', {method:'POST',body:form});
    if (!response.ok) throw new Error(loginErrors[response.status] || 'unavailable');
    return response.json();
  }
  function bookingGuestLabel(count) {
    return Number.isInteger(count) && count > 0 ? count + ' 位 / ' + count + ' orang' : '人数待确认 / Menyusul';
  }
  window.meetBell = {
    bookingGuestLabel,
    selectedRoom: () => selected,
    onRoomSelected(callback) { onSelect = callback; },
    onBookingStatusChanged(callback) { onBookingStatus = callback; },
    bookingCompleted(room, reservation, day) {
      return loaded && day === workDay && isCurrentDay() &&
        completedBooking(todaysVisits(), room, reservation, day);
    },
    bookingState(rows) {
      if (JSON.stringify(bookings) === JSON.stringify(rows)) return;
      bookings = rows;
      renderRooms();
    },
    managerState() { return {active:Boolean(activeManager()),canBook:Boolean(activeManager() && managerSession.canBook)}; },
    onManagerChanged(callback) { onManager = callback; },
    async managerLogin(username,password) {
      if (username.trim().toLowerCase() !== 'meet01') throw new Error('login');
      const session = signedSession(await sessionLogin(new URLSearchParams({username,password})), 'manager');
      if (!live(session)) throw new Error('login');
      writeManager(session);
      showManagerSession(session);
      await refresh();
    },
    async managerLogout() {
      writeManager(null);
      showManagerSession(null);
      await refresh();
    },
    async saveReservation(reservation) {
      if (!activeManager()) throw new Error('session');
      const session = managerSession;
      const response = await fetch(api + '/reservations',{
        method:'POST',headers:{Authorization:'Bearer ' + session.token,'Content-Type':'application/json'},
        body:JSON.stringify(reservation),
      });
      if (response.status === 401) {
        if (managerSession === session) {
          forgetManager(session);
          void refresh();
        }
        throw new Error('session');
      }
      if (!response.ok) {
        const result = await response.json().catch(() => ({}));
        throw new Error(result.error || 'unavailable');
      }
    },
  };
  login.addEventListener('submit', async event => {
    event.preventDefault();
    const button = event.submitter;
    button.disabled = true;
    try {
      const session = signedSession(await sessionLogin(new URLSearchParams(new FormData(login))), 'staff');
      if (!live(session)) throw new Error('login');
      staffAccess(session);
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

  async function request(path = '', options, retryBoard = true) {
    const session = activeManager() ? managerSession : live(staffSession) ? staffSession : null;
    if (!session) throw new Error('session');
    const headers = new Headers(options?.headers);
    headers.set('Authorization', 'Bearer ' + session.token);
    const response = await fetch(api + '/rooms' + path, {...options, headers});
    if (response.status === 401) {
      if (session.role === 'manager') {
        forgetManager(session);
        if ((!path || path === downstairsPath) && !options?.method && retryBoard) return request(path, options, false);
      } else if (session === staffSession) {
        const stored = parseSession(localValue(staffSessionKey), 'staff');
        if (live(stored) && stored.token !== session.token) staffSession = stored;
        else staffAccess(null);
      }
      throw new Error('session');
    }
    if (response.ok && options?.photo) return response.blob();
    const result = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(result.error || 'unavailable');
    return result;
  }

  function isCurrentDay(now = Date.now() + nowOffset) {
    return workDay === diliDay.format(now);
  }

  function todaysVisits(now = Date.now() + nowOffset) {
    return isCurrentDay(now) ? visits.filter(visit => visit.day === workDay) : [];
  }

  function renderTables() {
    const available = tableAvailable();
    for (const tile of tableGrid.children) {
      const count = available ? tableVisits.filter(visit => visit.day === tableDay && visit.room === tile.dataset.table).length : 0;
      tile.disabled = !available || saving;
      tile.dataset.tone = count ? 'service' : 'free';
      tile.setAttribute('aria-pressed', String(photoTable === tile.dataset.table));
      tile.children[1].textContent = count ? `今日已拍 ${count} 次` : '点此拍照';
      tile.children[2].textContent = count ? `${count} foto hari ini` : 'Ketuk untuk foto';
    }
  }

  function tableAvailable(now = Date.now() + nowOffset) {
    return tableReady && tableDay === diliDay.format(now);
  }

  async function refreshTables() {
    if (floor !== 'downstairs') return;
    const number = ++tableRequest, connection = $('table-connection');
    try {
      const data = await request(downstairsPath);
      if (number !== tableRequest || floor !== 'downstairs') return;
      tableVisits = data.visits;
      tableDay = data.today;
      tableReady = true;
      connection.textContent = `已同步 ${hour.format(data.now)} / Tersinkron`;
      connection.removeAttribute('data-error');
    } catch (error) {
      if (number !== tableRequest || floor !== 'downstairs') return;
      tableReady = false;
      connection.textContent = errors[error.message] || errors.unavailable;
      connection.setAttribute('data-error', '');
    }
    renderTables();
  }

  function completedBooking(workingVisits, room, reservation, day) {
    if (reservation?.is_reserved !== true) return false;
    const registeredAt = Date.parse(reservation.updated_at);
    if (!Number.isFinite(registeredAt)) return false;
    const arrival = /^(\d{2}:\d{2})/.exec(reservation.arrival_time || '')?.[1];
    const arrivalAt = arrival ? Date.parse(day + 'T' + arrival + ':00+09:00') : registeredAt;
    const earliestDeparture = Math.max(registeredAt, arrivalAt);
    return workingVisits.some(visit => visit.room === room && visit.day === day &&
      Number.isFinite(visit.photoAt) && Number.isFinite(visit.departedAt) &&
      visit.departedAt >= earliestDeparture);
  }

  function plateCompleteAt(visit) {
    return visit.changedAt ?? visit.plateRounds?.[0]?.at ?? null;
  }

  function plateDueAt(visit) {
    return visit.departedAt === null && plateCompleteAt(visit) === null ? visit.dueAt : null;
  }

  function describeState(room, workingVisits = todaysVisits(), now = Date.now() + nowOffset) {
    const current = workingVisits.find(v => v.room === room && v.departedAt === null);
    const photos = workingVisits.filter(v => v.room === room && v.departedAt !== null && v.photoAt === null);
    const dueAt = current ? plateDueAt(current) : null;
    const plates = Number.isFinite(dueAt) && dueAt <= now;
    const state = plates ? 'plates' : photos.length ? 'photo' : current ? plateCompleteAt(current) !== null ? 'changed' : 'service' : 'free';
    return {current, photos, plates, state, dueAt};
  }

  function matchesTasks(room, filter) {
    if (filter === 'plates') return Boolean(room.plates);
    if (filter === 'photo') return room.photos.length > 0;
    return true;
  }

  function actionButton(zh, id, action, visitId, primary = false) {
    const button = fixedLabel('button', zh, id);
    button.type = 'button';
    button.dataset.action = action;
    if (visitId) button.dataset.visit = visitId;
    button.className = primary ? 'room-primary-action' : 'light';
    return button;
  }

  function taskAge({photos, plates, dueAt}, now) {
    const minutesSince = time => Math.max(0, Math.floor((now - time) / 60_000));
    if (plates) {
      const minutes = minutesSince(dueAt);
      return `超时 ${minutes} 分钟 / Telat ${minutes} mnt`;
    }
    if (photos.length) {
      const minutes = minutesSince(Math.min(...photos.map(visit => visit.departedAt)));
      return `离场 ${minutes} 分钟 / Pergi ${minutes} mnt`;
    }
    return '';
  }

  function renderRooms() {
    const now = Date.now() + nowOffset;
    const workingVisits = todaysVisits(now), available = loaded && isCurrentDay(now);
    const states = rooms.map(room => {
      const tasks = describeState(room, workingVisits, now);
      return {room, ...tasks, age:taskAge(tasks, now)};
    });
    const completed = rooms.filter(room => completedBooking(workingVisits, room, bookings[room], workDay));
    const completionKey = completed.join(',');
    const nextGrid = JSON.stringify([selected, roomFilter, available, bookings, completionKey,
      states.map(({state,plates,photos,age}) => [state,Boolean(plates),photos.length,age])]);
    if (gridKey !== nextGrid) {
      gridKey = nextGrid;
      for (const filter of ['plates','photo']) {
        $('room-count-' + filter).textContent = available ? states.filter(state => matchesTasks(state, filter)).length : '—';
      }
      $('room-filter-empty').hidden = !available || states.some(state => matchesTasks(state, roomFilter));
      for (const filter of roomFilters.querySelectorAll('[data-filter]')) {
        filter.setAttribute('aria-pressed', String(filter.dataset.filter === roomFilter));
      }
      for (const status of states) {
        const {room, state, plates, photos, age} = status;
        const tile = grid.querySelector(`[data-room="${room}"]`);
        tile.hidden = !matchesTasks(status, roomFilter);
        const reservation = bookings[room];
        const reservationTime = /^\d{2}:\d{2}/.exec(reservation?.arrival_time || '')?.[0] || '';
        const hasBooking = reservation?.is_reserved === true && !completed.includes(room);
        const reserved = state === 'free' && hasBooking;
        tile.dataset.tone = reserved ? 'reserved' : state === 'changed' ? 'service' : state;
        const reservationLabel = tile.children[3];
        const [timeLabel, guestLabel] = reservationLabel.children;
        timeLabel.textContent = hasBooking
          ? (reserved ? reservationTime : '已预订 / Dipesan' + (reservationTime ? ' · ' + reservationTime : '')) : '';
        timeLabel.hidden = !timeLabel.textContent;
        guestLabel.textContent = hasBooking ? bookingGuestLabel(reservation.guest_count) : '';
        reservationLabel.hidden = !hasBooking;
        tile.children[4].textContent = age;
        tile.children[4].hidden = !age;
        tile.setAttribute('aria-pressed', String(selected === room));
        tile.children[1].textContent = reserved ? '已预订' : available ? labels[state][0] + (plates && photos.length ? ' · 待拍照' : '') : '—';
        tile.children[2].textContent = reserved ? 'Dipesan' : available ? labels[state][1] + (plates && photos.length ? ' · Perlu foto' : '') : '';
      }
    }

    if (completedBookingsKey !== completionKey) {
      completedBookingsKey = completionKey;
      onBookingStatus();
    }
    renderTodayPlateHistory(workingVisits);
    const detail = $('room-detail');
    detail.hidden = !selected;
    if (!selected) return;
    const state = states.find(item => item.room === selected);
    const minute = Math.floor(now / 60_000);
    const nextDetail = JSON.stringify([selected, roomFilter, state, ready && available, saving, minute]);
    if (detailKey === nextDetail) return;
    detailKey = nextDetail;
    $('room-heading').textContent = `包厢 ${selected} / Ruang VIP ${selected}`;
    const content = $('room-visits');
    const {current, photos, plates, dueAt} = state;
    const blocks = [], extras = [];
    const photoFirst = photos.length > 0 && (!plates || roomFilter === 'photo');
    const keepMoreOpen = content.querySelector('.room-more[open]')?.dataset.room === selected;

    for (const [index, visit] of photos.entries()) {
      const task = element('article');
      task.className = 'room-task';
      task.dataset.tone = 'photo';
      task.append(fixedLabel('h3', ...labels.photo),
        element('p', `离场时间 / Waktu tamu pergi ${visit.day} ${hour.format(visit.departedAt)}`),
        actionButton('拍桌面照片','Foto meja','photo',visit.id, photoFirst && index === 0));
      blocks.push(task);
    }
    if (current) {
      const section = element('article');
      section.className = 'room-task';
      section.dataset.tone = plates ? 'plates' : 'service';
      const label = plates ? labels.plates : plateCompleteAt(current) !== null ? labels.changed : labels.service;
      section.append(fixedLabel('h3', ...label));
      if (dueAt == null && plateCompleteAt(current) !== null) {
        section.append(element('p', `换碟时间 / Waktu ganti piring ${hour.format(plateCompleteAt(current))}`));
      } else if (Number.isFinite(dueAt)) {
        const mins = Math.ceil(Math.abs(dueAt - now) / 60_000);
        section.append(element('p', plates
          ? `应换 ${hour.format(dueAt)} · 已超时约 ${mins} 分钟 / Terlambat ${mins} menit`
          : `约 ${mins} 分钟后换碟 · ${hour.format(dueAt)} / Ganti piring dalam ${mins} menit`));
      }
      const actions = element('div');
      actions.className = 'actions';
      const depart = actionButton('离场并拍照','Tamu pergi, ambil foto','depart',current.id,!plates && !photoFirst);
      if (plates) {
        actions.append(platePilot
          ? actionButton('登记换碟','Catat hasil penggantian piring','plate-round',current.id,!photoFirst)
          : actionButton('确认已换碟','Sudah ganti piring','change',current.id,!photoFirst));
        extras.push(depart, actionButton('延后提醒 5 分钟','Tunda bunyi 5 menit','snooze',current.id));
      } else {
        if (photoFirst) extras.push(depart);
        else actions.append(depart);
        if (platePilot && Number.isFinite(dueAt)) {
          extras.push(actionButton('提前登记换碟','Catat penggantian piring lebih awal','plate-round',current.id));
        } else if (!platePilot && Number.isFinite(dueAt)) {
          extras.push(actionButton('提前确认已换碟','Piring sudah diganti lebih awal','change',current.id));
        }
      }
      if (actions.childElementCount) section.append(actions);
      if (photoFirst) blocks.push(section);
      else blocks.unshift(section);
    } else if (!photos.length && roomFilter !== 'photo') {
      const actions = element('div');
      actions.className = 'actions room-task';
      actions.append(actionButton('第一道菜上桌 · 开始计时','Hidangan pertama tersaji · Mulai','start',null,true));
      blocks.push(actions);
      extras.push(actionButton('补登记离场并拍照','Catat tamu pergi tanpa timer, lalu foto','depart-without-timer'));
    }
    if (extras.length) {
      const more = element('details');
      more.className = 'room-more';
      more.dataset.room = selected;
      more.open = keepMoreOpen;
      const actions = element('div');
      actions.className = 'actions';
      actions.append(...extras);
      more.append(element('summary','更多操作 / Tindakan lain'), actions);
      blocks.push(more);
    }
    content.replaceChildren(...blocks);
    for (const button of content.querySelectorAll('button')) button.disabled = !ready || !available || saving;
  }

  async function refresh() {
    const number = ++fetchNumber;
    const connection = $('room-connection');
    try {
      const data = await request();
      if (number !== fetchNumber) return;
      visits = data.visits;
      platePilot = data.plateRoundsVersion === 1;
      if (platePilot) prunePlateDrafts(data.today, visits);
      workDay = data.today;
      nowOffset = data.now - Date.now();
      login.hidden = true;
      tools.hidden = false;
      $('bell-logout').hidden = data.manager || !live(staffSession);
      if (!data.manager) historyPanel.open = false;
      loaded = true;
      ready = true;
      connection.textContent = `已同步 ${hour.format(data.now)} / Tersinkron`;
      connection.removeAttribute('data-error');
      historyPanel.hidden = dailyRecords.hidden = !data.manager;
      if (data.manager && data.today !== reviewToday) {
        const followsToday = !reviewDate.value || reviewDate.value === reviewToday;
        reviewToday = data.today;
        reviewDate.max = reviewToday;
        if (followsToday || reviewDate.value > reviewToday) {
          reviewDate.value = reviewToday;
          clearAudit();
        }
      }
      const currentPlate = plateDraft && todaysVisits().find(v => v.id === plateDraft.visit);
      if (plateDraft && (!currentPlate || currentPlate.departedAt !== null || plateCompleteAt(currentPlate) !== null)) {
        const draft = plateDraft;
        const confirmed = currentPlate?.plateRounds?.some(round => round.id === draft.id);
        closePhoto();
        if (confirmed) {
          void clearPlateDraft(draft);
          feedback('本桌换碟已同步。 / Catatan penggantian piring sudah tersinkron.');
        } else {
          feedback('本桌已完成换碟或已离场，请查看最新状态。 / Penggantian piring sudah selesai atau tamu telah pergi.');
        }
      }
      if (pendingPhoto && !plateDraft && !photoTable && !todaysVisits().some(v => v.id === pendingPhoto && v.photoAt === null)) {
        closePhoto();
      }
      renderRooms();
      await Promise.all([refreshTables(), data.manager && loadReview()]);
    } catch (error) {
      if (number !== fetchNumber) return;
      ready = false;
      if (error.message === 'session') {
        tools.hidden = true;
        login.hidden = false;
        loaded = false;
        visits = [];
        workDay = '';
        tableReady = false;
        historyPanel.open = false;
        historyPanel.hidden = dailyRecords.hidden = true;
        closePhoto();
        clearAudit();
      }
      connection.textContent = errors[error.message] || errors.unavailable;
      connection.setAttribute('data-error', '');
      renderRooms();
      if (floor === 'downstairs') await refreshTables();
    }
  }

  function pickRoom(room, focus = false) {
    selected = rooms.includes(room) ? room : '';
    if (pendingPhoto) closePhoto();
    renderRooms();
    onSelect(selected);
    if (selected && focus) {
      $('room-detail').scrollIntoView({block:'start'});
      $('room-heading').focus({preventScroll:true});
    }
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
    const guests = element('span');
    guests.className = 'bell-guest-count';
    reservation.append(element('span'), guests);
    reservation.hidden = true;
    const age = element('small');
    age.className = 'room-age';
    tile.append(element('strong', room), element('span'), id, reservation, age);
    grid.append(tile);
  }
  grid.addEventListener('click', event => {
    if (saving) return;
    const room = event.target.closest('[data-room]')?.dataset.room;
    if (!room) return;
    history.replaceState(null, '', '#' + room);
    pickRoom(room, true);
  });
  roomFilters.addEventListener('click', event => {
    const button = event.target.closest('[data-filter]');
    if (!button || saving) return;
    roomFilter = button.dataset.filter;
    if (selected && !pendingPhoto && !matchesTasks(describeState(selected), roomFilter)) {
      history.replaceState(null, '', location.pathname + location.search);
      pickRoom('');
    } else renderRooms();
  });
  function pickFloor(next) {
    if (saving || floor === next) return;
    closePhoto();
    floor = next;
    floorWork.dataset.floor = floor;
    floorWork.hidden = !floor;
    for (const button of floorPicker.querySelectorAll('button')) {
      button.setAttribute('aria-pressed', String(button.dataset.floor === floor));
    }
    feedback('');
    resetHistory();
    renderTables();
    if (floor === 'downstairs') void refreshTables();
    if (floor) void loadReview();
  }

  function applyLocation() {
    const target = location.hash.slice(1);
    if (target === 'downstairs') pickFloor('downstairs');
    else if (target === 'upstairs' || rooms.includes(target)) {
      pickFloor('upstairs');
      pickRoom(target);
    } else pickFloor('');
  }
  floorPicker.addEventListener('click', event => {
    const button = event.target.closest('[data-floor]');
    if (!button || saving) return;
    const next = button.dataset.floor;
    const hash = next === 'upstairs' && selected ? selected : next;
    history.replaceState(null, '', '#' + hash);
    pickFloor(next);
  });
  window.addEventListener('hashchange', applyLocation);
  for (const table of tables) {
    const tile = element('button');
    tile.type = 'button';
    tile.className = 'room-tile';
    tile.dataset.table = table;
    tile.disabled = true;
    const translation = element('small');
    translation.lang = 'id';
    tile.append(element('strong', tableLabel(table)), element('span'), translation);
    tableGrid.append(tile);
  }
  tableGrid.addEventListener('click', event => {
    const button = event.target.closest('button[data-table]');
    if (!button || button.disabled || saving || !requireEmployee()) return;
    showRoomCamera(crypto.randomUUID(), button.dataset.table, true);
    renderTables();
  });

  function requireEmployee() {
    const name = employee.value.trim();
    if (!name) {
      feedback(errors.name_required, true);
      employee.focus();
    }
    return name;
  }

  async function act(data, done, path = '') {
    if (saving) return false;
    saving = true;
    renderRooms();
    try {
      await request(path, {
        method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify(data),
      });
      feedback(done);
      return true;
    } catch (error) {
      feedback(errors[error.message] || errors.unavailable, true);
      return false;
    } finally {
      saving = false;
      await refresh();
      renderRooms();
    }
  }

  function showRoomCamera(visit, room, downstairs = false) {
    closePhoto();
    pendingPhoto = visit;
    photoTable = downstairs ? room : '';
    photoPanel.hidden = false;
    $('room-photo-title').textContent = downstairs
      ? `楼下 ${tableLabel(room)} · 离场拍照 / Foto meja ${tableLabel(room)} · Lantai bawah`
      : `包厢 ${room} · 离场拍照 / Foto meja VIP ${room}`;
    openCamera();
    photoPanel.scrollIntoView({block:'start'});
  }

  $('room-visits').addEventListener('click', async event => {
    const button = event.target.closest('button[data-action]');
    if (!button || saving || !ready || !isCurrentDay()) return;
    const name = requireEmployee();
    if (!name) return;
    const {action, visit} = button.dataset;
    if (action === 'photo') {
      showRoomCamera(visit, selected);
      return;
    }
    if (action === 'plate-round') {
      const current = todaysVisits().find(row => row.id === visit && row.departedAt === null);
      if (current) await showPlateForm(current, name);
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
    const room = selected;
    const saved = await act({action, id, room, employee:name}, messages[action]);
    if (saved && selected === room && (action === 'depart' || action === 'depart-without-timer')) {
      showRoomCamera(id, room);
    }
  });

  function plateDatabase() {
    if (!plateDB) plateDB = new Promise((resolve, reject) => {
      const open = indexedDB.open('meet-room-plate-drafts', 1);
      open.onupgradeneeded = () => open.result.createObjectStore('rounds', {keyPath:'key'});
      open.onsuccess = () => resolve(open.result);
      open.onerror = () => reject(open.error);
      open.onblocked = () => reject(new Error('plate_draft'));
    }).catch(error => { plateDB = null; throw error; });
    return plateDB;
  }

  async function plateTransaction(mode, operation) {
    const db = await plateDatabase();
    return new Promise((resolve, reject) => {
      const tx = db.transaction('rounds', mode);
      const result = operation(tx.objectStore('rounds'));
      tx.oncomplete = () => resolve(result?.result);
      tx.onabort = () => reject(tx.error);
    });
  }

  async function savePlateDraft(draft) {
    try {
      await plateTransaction('readwrite', store => store.put(draft));
      return true;
    } catch {
      if (draft === plateDraft) cameraMessage(errors.plate_draft, true);
      return false;
    }
  }

  async function clearPlateDraft(draft) {
    try {
      await plateTransaction('readwrite', store => {
        const item = store.get(draft.key);
        item.onsuccess = () => {
          if (item.result?.id === draft.id) store.delete(draft.key);
        };
      });
    } catch {}
  }

  let plateCleanupKey = '';
  function prunePlateDrafts(day, currentVisits) {
    const savedIds = new Set(currentVisits.flatMap(visit => visit.plateRounds?.map(round => round.id) || []));
    const key = day + ':' + [...savedIds].join(',');
    if (plateCleanupKey === key) return;
    plateCleanupKey = key;
    void plateTransaction('readwrite', store => {
      const rows = store.openCursor();
      rows.onsuccess = () => {
        const cursor = rows.result;
        if (!cursor) return;
        if (cursor.value.day < day || savedIds.has(cursor.value.id)) cursor.delete();
        cursor.continue();
      };
    }).catch(() => { if (plateCleanupKey === key) plateCleanupKey = ''; });
  }

  function validPlateCount(value) {
    return /^[0-9]+$/.test(value) && Number.isSafeInteger(Number(value)) && Number(value) > 0;
  }

  function updatePlateForm() {
    if (!plateDraft) return;
    cameraUpload.hidden = false;
    cameraUpload.textContent = plateDraft.attempted ? '重试提交 / Coba kirim lagi' : '保存换碟 / Simpan penggantian piring';
    cameraUpload.disabled = saving || !validPlateCount(plateDraft.counts[0]) || !plateDraft.photo;
    plateCountInput.readOnly = plateDraft.attempted || saving;
    cameraRetry.disabled = saving || plateDraft.attempted;
  }

  function loadStill(data) {
    if (capturedUrl) URL.revokeObjectURL(capturedUrl);
    capturedUrl = URL.createObjectURL(data);
    capturedPhoto = data;
    cameraStill.src = capturedUrl;
    cameraStill.hidden = cameraUpload.hidden = cameraRetry.hidden = false;
    cameraRetry.textContent = '重拍 / Ambil ulang';
  }

  async function showPlateForm(visit, name) {
    if (plateCompleteAt(visit) !== null || visit.departedAt !== null) return;
    closePhoto();
    pendingPhoto = visit.id;
    const round = 1;
    const key = visit.id + ':' + round;
    const day = visit.day;
    let stored;
    try { stored = await plateTransaction('readonly', store => store.get(key)); }
    catch { if (pendingPhoto === visit.id) feedback(errors.plate_draft, true); }
    if (pendingPhoto !== visit.id || selected !== visit.room || !isCurrentDay()) return;
    const latest = todaysVisits().find(row => row.id === visit.id);
    if (!latest || latest.departedAt !== null || plateCompleteAt(latest) !== null) {
      closePhoto();
      return;
    }
    const current = stored || {key, day, visit:visit.id, round, employee:name, id:crypto.randomUUID(), counts:['','0','0'], photo:null, attempted:false};
    if (current.attempted && (!validPlateCount(current.counts[0]) || !current.photo)) {
      // The retired workflow could send a zero-count round. Never send it again.
      current.id = crypto.randomUUID();
      current.attempted = false;
    }
    // The v101 retry fingerprint includes all three counts. Keep the exact
    // payload for already attempted exchange rounds; normalize unsent drafts.
    if (!current.attempted) current.counts = [validPlateCount(current.counts[0]) ? current.counts[0] : '', '0', '0'];
    plateDraft = current;
    plateFields.disabled = plateFields.hidden = false;
    $('room-departure-instruction').hidden = true;
    photoPanel.hidden = false;
    $('room-photo-title').textContent = `包厢 ${visit.room} · 换碟 / VIP ${visit.room} · Ganti piring`;
    plateCountInput.value = current.counts[0];
    if (current.photo) loadStill(current.photo);
    else {
      cameraRetry.hidden = false;
      cameraRetry.textContent = '打开相机拍换碟照 / Buka kamera untuk foto piring';
    }
    if (current.attempted) cameraMessage('待同步草稿已恢复，可用原记录重试。 / Draf belum tersinkron. Coba kirim catatan yang sama.');
    updatePlateForm();
    photoPanel.scrollIntoView({block:'start'});
    if (!current.attempted) plateCountInput.focus({preventScroll:true});
  }

  plateCountInput.addEventListener('input', () => {
    if (!plateDraft || plateDraft.attempted || saving) return;
    plateDraft.counts = [plateCountInput.value, '0', '0'];
    updatePlateForm();
    if (plateDraft.photo) void savePlateDraft(plateDraft);
  });

  async function submitPlate() {
    if (!plateDraft || saving || !isCurrentDay()) return;
    const draft = plateDraft;
    const visit = todaysVisits().find(row => row.id === draft.visit);
    if (!visit || visit.departedAt !== null || plateCompleteAt(visit) !== null) {
      closePhoto();
      feedback(errors.plate_already_completed, true);
      return;
    }
    if (!validPlateCount(draft.counts[0])) return;
    if (!draft.photo) {
      cameraMessage(errors.plate_photo_required, true);
      return;
    }
    saving = true;
    draft.attempted = true;
    stopCamera();
    updatePlateForm();
    renderRooms();
    try {
      // Persist the exact request before network I/O so a retry can reuse its ID and photo.
      if (!await savePlateDraft(draft)) {
        draft.attempted = false;
        return;
      }
      const body = new FormData();
      for (const field of ['id','visit','round','employee']) body.set(field, String(draft[field]));
      ['changedCount','servedCount','declinedCount'].forEach((field, index) => body.set(field, draft.counts[index]));
      body.set('photo', draft.photo, 'plates.jpg');
      await request('/plates', {method:'POST', body});
      await clearPlateDraft(draft);
      closePhoto();
      feedback('本轮换碟已同步。 / Catatan penggantian piring sudah tersinkron.');
    } catch (error) {
      if (error.message === 'conflict' || error.message === 'plate_already_completed') feedback(errors[error.message], true);
      else if (error.message === 'session') feedback(errors.session, true);
      if (draft === plateDraft) cameraMessage(error.message === 'conflict' ? errors.conflict
        : '草稿已保留，可以重试。 / Draf tersimpan. Coba kirim lagi.', true);
    } finally {
      saving = false;
      updatePlateForm();
      await refresh();
      renderRooms();
    }
  }

  function plateHistory(visit, urls) {
    const nodes = [];
    const legacyAt = visit.legacyPlateAt ?? (Array.isArray(visit.plateRounds) ? null : visit.changedAt);
    if (legacyAt !== null && legacyAt !== undefined) nodes.push(element('p',
      `旧换碟记录 ${hour.format(legacyAt)} · 实际换碟人数未知 / Catatan lama · Jumlah tidak diketahui`));
    if (!visit.plateRounds?.length) return nodes;
    const list = element('ol');
    list.className = 'room-plate-rounds';
    for (const round of visit.plateRounds) {
      const line = element('li');
      const staff = round.employee ? ' · ' + round.employee : '';
      line.append(element('strong', `第 ${round.round} 轮 / Putaran ${round.round} · ${hour.format(round.at)}${staff}`),
        fixedLabel('p', `实际换碟 ${round.changedCount} 位`, `Piring diganti untuk ${round.changedCount} orang`));
      const path = round.photoPath?.match(/^\/bell\/rooms(\/plates\/[0-9a-f-]+\/photo)$/)?.[1];
      if (path) {
        const details = element('details');
        const image = element('img');
        image.alt = '现场换碟照片 / Foto penggantian piring';
        details.append(element('summary', '查看换碟照片 / Lihat foto penggantian piring'), image);
        details.addEventListener('toggle', async () => {
          if (!details.open || image.src || image.dataset.loading) return;
          image.dataset.loading = '1';
          try {
            const blob = await request(path, {photo:true});
            if (!image.isConnected) return;
            image.src = URL.createObjectURL(blob);
            urls.add(image.src);
          } catch { feedback(errors.unavailable, true); }
          finally { delete image.dataset.loading; }
        });
        line.append(details);
      }
      list.append(line);
    }
    nodes.push(list);
    return nodes;
  }

  function renderTodayPlateHistory(workingVisits) {
    const notes = selected && floor === 'upstairs' && platePilot ? workingVisits.filter(
      visit => visit.room === selected && (visit.plateRounds?.length || visit.legacyPlateAt != null)) : [];
    const key = JSON.stringify(notes);
    plateToday.hidden = !notes.length;
    if (key === plateTodayKey) return;
    plateTodayKey = key;
    for (const url of plateTodayURLs) URL.revokeObjectURL(url);
    plateTodayURLs.clear();
    $('room-plate-today-list').replaceChildren(...notes.flatMap(visit => plateHistory(visit, plateTodayURLs)));
  }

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
    if (plateDraft) updatePlateForm();
  }

  function closePhoto() {
    pendingPhoto = null;
    photoTable = '';
    plateDraft = null;
    plateFields.disabled = plateFields.hidden = true;
    $('room-departure-instruction').hidden = false;
    cameraUpload.textContent = '上传照片 / Unggah foto';
    cameraUpload.disabled = cameraRetry.disabled = false;
    photoPanel.hidden = cameraRetry.hidden = true;
    stopCamera();
    discardStill();
    cameraMessage('');
    renderTables();
  }

  function cameraStopped(message, error = false) {
    stopCamera();
    cameraRetry.hidden = false;
    cameraRetry.textContent = '重新打开相机 / Buka kamera lagi';
    cameraMessage(message, error);
  }

  async function openCamera() {
    if (!pendingPhoto || saving || plateDraft?.attempted) return;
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
      loadStill(data);
      if (plateDraft) {
        const draft = plateDraft;
        draft.photo = data;
        updatePlateForm();
        if (!await savePlateDraft(draft) || draft !== plateDraft) return;
        cameraMessage('照片已保留，核对换碟人数后保存。 / Foto tersimpan. Periksa jumlah tamu sebelum menyimpan.');
      } else {
        cameraMessage('请核对照片后上传。 / Periksa foto sebelum diunggah.');
      }
    } catch {
      if (attempt === cameraAttempt) cameraStopped(errors.image, true);
    }
  });

  $('room-photo-cancel').addEventListener('click', () => { if (!saving) closePhoto(); });
  photoForm.addEventListener('submit', async event => {
    event.preventDefault();
    if (plateDraft) {
      await submitPlate();
      return;
    }
    if (!pendingPhoto || !capturedPhoto || saving || !(photoTable ? tableAvailable() : isCurrentDay())) return;
    const name = requireEmployee(), body = capturedPhoto, id = pendingPhoto, room = selected;
    const table = photoTable;
    if (!name) return;
    saving = true;
    cameraUpload.disabled = cameraRetry.disabled = true;
    renderRooms();
    renderTables();
    feedback('正在上传照片… / Mengunggah foto…');
    try {
      const headers = {'Content-Type':'image/jpeg','X-Room-Employee':encodeURIComponent(name)};
      if (table) headers['X-Room-Table'] = table;
      await request((table ? downstairsPath : '') + '/' + id + '/photo', {
        method:'PUT', headers, body,
      });
      closePhoto();
      feedback(table
        ? `楼下 ${tableLabel(table)} 照片已同步，可以清台。 / Foto meja ${tableLabel(table)} tersinkron. Meja boleh dibersihkan.`
        : `包厢 ${room} 照片已同步，可以清台。 / Foto VIP ${room} tersinkron. Meja boleh dibersihkan.`);
    } catch (error) {
      feedback(errors[error.message] || errors.unavailable, true);
      if (capturedPhoto) {
        cameraMessage('照片保留在本页，可以重试上传。 / Foto masih tersimpan di halaman ini. Coba unggah lagi.', true);
      }
    } finally {
      cameraUpload.disabled = cameraRetry.disabled = false;
      saving = false;
      await refresh();
      renderRooms();
      renderTables();
    }
  });

  function auditEntry(visit, downstairs) {
    const item = element('article');
    item.className = 'room-audit-item';
    const heading = element('div');
    heading.className = 'room-audit-heading';
    const title = downstairs ? `楼下 ${tableLabel(visit.room)} / Meja ${tableLabel(visit.room)}` : 'VIP ' + visit.room;
    heading.append(element('h3', title));
    if (!downstairs) {
      const plate = visit.plateRounds?.length ? `已登记 ${visit.plateRounds.length} 轮 / ${visit.plateRounds.length} putaran tercatat`
        : visit.changedAt
        ? (visit.changedAt <= visit.dueAt ? '通过 · 按时换碟 / Lulus · Tepat waktu' : '已换碟 · 超时 / Piring diganti · Terlambat')
        : !visit.startedAt ? '未启动计时 / Timer tidak dimulai'
          : visit.departedAt && visit.departedAt < visit.dueAt ? '未到换碟时间已离场 / Tamu pergi sebelum jadwal'
            : '未换碟 / Piring belum diganti';
      heading.append(element('strong', plate));
    }
    item.append(heading);
    if (visit.startedAt) item.append(element('p', `开计时 / Mulai ${hour.format(visit.startedAt)} · ${visit.startedBy} · 应换 / Jadwal ${hour.format(visit.dueAt)}`));
    if (!downstairs) item.append(...plateHistory(visit, photoURLs));
    if (!downstairs && visit.departedAt) item.append(element('p', `离场 / Tamu pergi ${hour.format(visit.departedAt)} · ${visit.departedBy}`));
    if (!downstairs && !visit.departedAt) item.append(element('p','未登记离场 / Kepergian belum tercatat'));
    if (!visit.photoAt) {
      item.append(element('p','未拍离场照 / Belum ada foto setelah tamu pergi'));
      return item;
    }
    const photoDetails = element('details');
    photoDetails.append(element('summary', `查看离场光盘照 / Lihat foto meja setelah tamu pergi ${hour.format(visit.photoAt)} · ${visit.photoBy}`));
    const image = element('img');
    photoDetails.addEventListener('toggle', async () => {
      if (!photoDetails.open || image.src || image.dataset.loading) return;
      image.dataset.loading = '1';
      try {
        const blob = await request((downstairs ? downstairsPath : '') + '/' + visit.id + '/photo', {photo:true});
        if (!image.isConnected) return;
        image.src = URL.createObjectURL(blob);
        photoURLs.add(image.src);
      } catch { feedback(errors.unavailable, true); }
      finally { delete image.dataset.loading; }
    });
    image.alt = title + ' · 桌面照片 / Foto meja';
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
    const day = reviewDate.value, viewing = floor, pending = viewing + ':' + day;
    if (!viewing || !day || !reviewDate.validity.valid || historyPanel.hidden || !historyPanel.open || reviewPending === pending) return;
    const requestId = ++reviewRequest;
    reviewPending = pending;
    const downstairs = viewing === 'downstairs';
    const stillVisible = () => requestId === reviewRequest && floor === viewing && reviewDate.value === day && !historyPanel.hidden && historyPanel.open;
    const audit = $('room-audit');
    const metrics = $('room-metrics');
    try {
      const data = await request((downstairs ? downstairsPath : '') + '?day=' + encodeURIComponent(day));
      if (!stillVisible()) return;
      const key = JSON.stringify([viewing, day, data.visits]);
      if (key === reviewKey) return;
      clearAudit();
      reviewKey = key;
      const rows = data.visits;
      const checked = rows.filter(v => v.review).length;
      const clear = rows.filter(v => v.review === 'clear').length;
      const missing = rows.filter(v => v.departedAt && !v.photoAt).length;
      const pending = rows.filter(v => v.photoAt && !v.review).length;
      const rate = checked ? Math.round(clear / checked * 100) + '%' : '—';
      metrics.textContent = `光盘率 / Tingkat tanpa sisa ${rate} · 已检查 / Diperiksa ${checked} · 待检查 / Belum diperiksa ${pending}`
        + (downstairs ? ` · 已拍照 / Sudah difoto ${rows.length}` : ` · 待拍照 / Perlu foto ${missing}`);
      audit.replaceChildren(...(rows.length ? rows.map(visit => auditEntry(visit, downstairs)) : [element('p','当天暂无记录 / Belum ada catatan.')]));
      for (const select of audit.querySelectorAll('select')) select.disabled = saving;
    } catch {
      if (!stillVisible()) return;
      clearAudit();
      metrics.textContent = errors.unavailable;
    } finally {
      if (requestId === reviewRequest) reviewPending = '';
    }
  }
  reviewDate.addEventListener('change', () => {
    resetHistory();
    loadReview();
  });
  historyPanel.addEventListener('toggle', () => {
    if (historyPanel.open) loadReview();
    else resetHistory();
  });
  function resetHistory() {
    reviewRequest++;
    reviewPending = '';
    clearAudit();
  }
  dailyRecords.addEventListener('click', () => {
    if (historyPanel.hidden) return;
    historyPanel.open = true;
    const heading = $('room-manager-heading');
    heading.scrollIntoView({block:'start'});
    heading.focus({preventScroll:true});
  });
  $('room-audit').addEventListener('change', event => {
    const select = event.target.closest('select[data-review]');
    if (!select || !select.value) return;
    reviewKey = '';
    act({action:'review', id:select.dataset.review, review:select.value}, '光盘检查结果已同步。 / Hasil pemeriksaan tersinkron.',
      floor === 'downstairs' ? downstairsPath : '');
  });

  const sound = $('room-sound');
  function renderSoundState() {
    const enabled = sound.getAttribute('aria-pressed') === 'true';
    sound.textContent = !enabled ? '铃声未开启 / Bunyi belum aktif'
      : audio?.state === 'running' ? '铃声已开启 / Bunyi aktif'
      : '铃声已暂停 · 点此恢复 / Bunyi dijeda · ketuk untuk lanjut';
  }
  sound.addEventListener('click', async () => {
    if (sound.getAttribute('aria-pressed') === 'true' && audio?.state === 'running') {
      sound.setAttribute('aria-pressed','false');
      renderSoundState();
      return;
    }
    try {
      if (!audio) {
        audio = new (window.AudioContext || window.webkitAudioContext)();
        audio.addEventListener('statechange', renderSoundState);
      }
      await audio.resume();
      sound.setAttribute('aria-pressed','true');
      renderSoundState();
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
    if (managerSession && !activeManager()) {
      forgetManager(managerSession);
      void refresh();
    }
    if (staffSession && !live(staffSession)) {
      const stored = parseSession(localValue(staffSessionKey), 'staff');
      if (live(stored) && stored.token !== staffSession.token) staffSession = stored;
      else staffAccess(null);
      if (!activeManager()) void refresh();
    }
    const local = Date.now(), now = local + nowOffset;
    if (pendingPhoto && !saving && (photoTable ? tableDay !== diliDay.format(now) : !isCurrentDay(now))) closePhoto();
    renderRooms();
    if (floor === 'downstairs') renderTables();
    const waiting = todaysVisits(now).filter(v => v.departedAt === null && Number.isFinite(plateDueAt(v)));
    if (ready && waiting.length && !document.hidden && navigator.wakeLock && !wakeLock && !wakePending) {
      wakePending = true;
      navigator.wakeLock.request('screen').then(lock => {
        wakeLock = lock;
        lock.addEventListener('release', () => { if (wakeLock === lock) wakeLock = null; });
      }).catch(() => {}).finally(() => { wakePending = false; });
    } else if ((!waiting.length || !ready) && wakeLock) {
      wakeLock.release().catch(() => {});
    }
    const due = waiting.filter(v => Math.max(plateDueAt(v), v.snoozedUntil || 0) <= now);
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
  applyLocation();
  refresh();
  window.setInterval(tick, 1000);
  window.setInterval(() => { if (!document.hidden) refresh(); }, 5000);
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) refresh();
    else if (cameraVideo.srcObject) cameraStopped('相机已暂停，请重新打开。 / Kamera dijeda. Buka lagi.');
  });
  window.addEventListener('pagehide', closePhoto);
})();
