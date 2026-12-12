/* AI 비서실 — 공개 웹 앱 (프레임워크 없음)
 *
 * - Google 로그인 → 세션 토큰은 sessionStorage 에만 저장
 * - API 가 401 이면 즉시 로그아웃 화면으로 전환
 * - 탭 1 비서실 지시: 대상 선택 → 1회 질문, 25초 폴링, 화면에 띄우면 즉시 ack
 * - 탭 2 에이전트 채팅방: 28초마다 피드 동기화, 3인 말풍선, 정리·되돌리기는 화면에서만
 */
(function () {
  'use strict';

  var CFG = window.AI_OFFICE_CONFIG || {};
  var RELAY = String(CFG.RELAY_BASE_URL || '').replace(/\/+$/, '');
  var CLIENT_ID = String(CFG.GOOGLE_CLIENT_ID || '');
  var POLL_OFFICE_MS = Number(CFG.POLL_OFFICE_MS) || 25000;
  var POLL_ROOM_MS = Number(CFG.POLL_ROOM_MS) || 28000;

  var SESSION_KEY = 'ai_office_session';
  var TURNS_KEY = 'ai_office_meeting_turns';
  var MODE_KEY = 'ai_office_room_mode';

  var ROLES = {
    me: { key: 'me', name: '나', emoji: '🙂', cls: 'me' },
    pickle: { key: 'pickle', name: '피클AI', emoji: '🥒', cls: 'pickle' },
    muse: { key: 'muse', name: '메타 뮤즈', emoji: '🎼', cls: 'muse' }
  };

  var HEADER_RE = /^\s*\[자동 회의\s*(\d+)\s*\/\s*(\d+)\]\s*([^\n]*)/;

  var state = {
    tab: 'office',
    session: null,
    officeTarget: 'muse',
    officeItems: [],
    roomItems: [],
    roomMode: 'single',
    meetingTurns: 4,
    tidy: false,
    timers: { office: null, room: null },
    sending: { office: false, room: false },
    ackInFlight: false
  };

  /* ───────────────────────────── 작은 도우미 ───────────────────────────── */
  function $(id) { return document.getElementById(id); }

  function el(tag, cls, text) {
    var node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
  }

  function pad(n) { return n < 10 ? '0' + n : String(n); }

  function fmtTime(iso) {
    if (!iso) return '';
    var date = new Date(iso);
    if (isNaN(date.getTime())) return '';
    return pad(date.getHours()) + ':' + pad(date.getMinutes());
  }

  function readStore(key) {
    try { return window.sessionStorage.getItem(key); } catch (e) { return null; }
  }

  function writeStore(key, value) {
    try { window.sessionStorage.setItem(key, value); } catch (e) { /* 무시 */ }
  }

  function removeStore(key) {
    try { window.sessionStorage.removeItem(key); } catch (e) { /* 무시 */ }
  }

  function toast(message) {
    var node = $('toast');
    if (!node) return;
    node.textContent = message;
    node.hidden = false;
    window.clearTimeout(toast._timer);
    toast._timer = window.setTimeout(function () { node.hidden = true; }, 4200);
  }

  /* ───────────────────────────── 세션 ───────────────────────────── */
  function readSession() {
    var raw = readStore(SESSION_KEY);
    if (!raw) return null;
    try {
      var parsed = JSON.parse(raw);
      if (!parsed || !parsed.token) return null;
      if (parsed.exp && Number(parsed.exp) * 1000 <= Date.now()) return null;
      return parsed;
    } catch (e) {
      return null;
    }
  }

  function saveSession(payload) {
    var session = {
      token: payload.token,
      email: payload.email || '',
      exp: payload.expires_at || Math.floor(Date.now() / 1000) + 24 * 3600
    };
    state.session = session;
    writeStore(SESSION_KEY, JSON.stringify(session));
  }

  function clearSession() {
    state.session = null;
    removeStore(SESSION_KEY);
  }

  /* ───────────────────────────── API ───────────────────────────── */
  function detailOf(data) {
    if (!data) return '';
    var detail = data.detail;
    if (typeof detail === 'string') return detail;
    if (Array.isArray(detail)) {
      return detail.map(function (entry) {
        if (entry && entry.msg) return entry.msg;
        return String(entry);
      }).join(' / ');
    }
    if (detail && detail.message) return String(detail.message);
    if (data.message) return String(data.message);
    return '';
  }

  function api(path, opts) {
    opts = opts || {};
    var headers = { Accept: 'application/json' };
    if (opts.body) headers['Content-Type'] = 'application/json';
    if (state.session && state.session.token) headers.Authorization = 'Bearer ' + state.session.token;

    return window.fetch(RELAY + path, {
      method: opts.method || 'GET',
      headers: headers,
      body: opts.body ? JSON.stringify(opts.body) : undefined,
      cache: 'no-store'
    }).then(function (response) {
      return response.text().then(function (text) {
        var data = null;
        try { data = text ? JSON.parse(text) : null; } catch (e) { data = null; }
        if (response.status === 401) {
          handleUnauthorized();
          var err401 = new Error('unauthorized');
          err401.isAuth = true;
          throw err401;
        }
        if (!response.ok) {
          throw new Error(detailOf(data) || ('요청 실패 (' + response.status + ')'));
        }
        return data || {};
      });
    });
  }

  function handleUnauthorized() {
    stopPolling();
    clearSession();
    showGate('세션이 만료됐어요. 다시 로그인해 주세요.');
  }

  /* ───────────────────────────── 화면 전환 ───────────────────────────── */
  function showGate(message) {
    var gate = $('login-gate');
    var view = $('app-view');
    if (view) view.hidden = true;
    if (gate) gate.hidden = false;
    if (message) setLoginError(message);
    else setLoginError('');
  }

  function setLoginError(message) {
    var node = $('login-error');
    if (!node) return;
    if (message) {
      node.textContent = message;
      node.hidden = false;
    } else {
      node.textContent = '';
      node.hidden = true;
    }
  }

  function enterApp() {
    var gate = $('login-gate');
    var view = $('app-view');
    if (gate) gate.hidden = true;
    if (view) view.hidden = false;
    var email = $('user-email');
    if (email) email.textContent = (state.session && state.session.email) || '';
    applyMode();
    switchTab(state.tab || 'office');
  }

  /* ───────────────────────────── 구글 로그인 ───────────────────────────── */
  function initGoogle() {
    var tries = 0;
    (function wait() {
      if (window.google && window.google.accounts && window.google.accounts.id) {
        renderGoogleButton();
        return;
      }
      tries += 1;
      if (tries > 40) {
        setLoginError('Google 로그인 스크립트를 불러오지 못했어요. 네트워크를 확인해 주세요.');
        return;
      }
      window.setTimeout(wait, 200);
    })();
  }

  function renderGoogleButton() {
    try {
      window.google.accounts.id.initialize({
        client_id: CLIENT_ID,
        callback: onCredential,
        auto_select: false,
        cancel_on_tap_outside: true,
        ux_mode: 'popup'
      });
      window.google.accounts.id.renderButton($('google-button'), {
        type: 'standard',
        theme: 'filled_black',
        size: 'large',
        shape: 'pill',
        text: 'signin_with',
        locale: 'ko',
        width: 288
      });
    } catch (e) {
      setLoginError('Google 로그인을 초기화하지 못했어요. 클라이언트 ID를 확인해 주세요.');
    }
  }

  function onCredential(response) {
    if (!response || !response.credential) return;
    setLoginError('');
    api('/api/auth/google', { method: 'POST', body: { credential: response.credential } })
      .then(function (data) {
        saveSession(data);
        enterApp();
      })
      .catch(function (err) {
        setLoginError(err && err.message ? err.message : '로그인에 실패했어요.');
      });
  }

  /* ───────────────────────────── 부팅 ───────────────────────────── */
  function boot() {
    var missing = [];
    if (!RELAY || RELAY.indexOf('YOUR-RELAY') !== -1) missing.push('RELAY_BASE_URL');
    if (!CLIENT_ID || CLIENT_ID.indexOf('YOUR_GOOGLE_CLIENT_ID') !== -1) missing.push('GOOGLE_CLIENT_ID');
    if (missing.length) {
      setLoginError('config.js 의 ' + missing.join(' · ') + ' 값을 채운 뒤 다시 열어 주세요.');
      return;
    }

    state.roomMode = readStore(MODE_KEY) === 'meeting' ? 'meeting' : 'single';
    var savedTurns = Number(readStore(TURNS_KEY));
    if (savedTurns === 4 || savedTurns === 6 || savedTurns === 8) state.meetingTurns = savedTurns;

    state.session = readSession();
    initGoogle();

    if (!state.session) {
      showGate();
      return;
    }

    api('/api/auth/me')
      .then(function () { enterApp(); })
      .catch(function (err) {
        if (err && err.isAuth) return; // 401 → 이미 게이트로 전환됨
        // 네트워크 문제일 수 있으니 화면은 열어 두고 알림만
        enterApp();
        toast('서버에 연결하지 못했어요. 잠시 뒤 다시 시도해 주세요.');
      });
  }

  /* ───────────────────────────── 폴링 ───────────────────────────── */
  function stopPolling() {
    if (state.timers.office) { window.clearInterval(state.timers.office); state.timers.office = null; }
    if (state.timers.room) { window.clearInterval(state.timers.room); state.timers.room = null; }
  }

  function switchTab(name) {
    state.tab = name === 'room' ? 'room' : 'office';
    var tabs = document.querySelectorAll('.tab');
    Array.prototype.forEach.call(tabs, function (tab) {
      var active = tab.getAttribute('data-tab') === state.tab;
      tab.classList.toggle('is-active', active);
      tab.setAttribute('aria-selected', active ? 'true' : 'false');
    });
    $('tab-office').hidden = state.tab !== 'office';
    $('tab-room').hidden = state.tab !== 'room';

    stopPolling();
    if (state.tab === 'office') {
      pollOffice();
      state.timers.office = window.setInterval(pollOffice, POLL_OFFICE_MS);
    } else {
      pollRoom();
      state.timers.room = window.setInterval(pollRoom, POLL_ROOM_MS);
    }
  }

  function pollOffice() {
    if (document.hidden || !state.session) return Promise.resolve();
    return api('/api/muse-chat/feed?channel=office&limit=60')
      .then(function (data) {
        state.officeItems = data.items || [];
        renderOffice();
        return ackItems(state.officeItems).then(function () { renderOffice(); });
      })
      .catch(function (err) {
        if (err && !err.isAuth) toast(err.message || '비서실 응답을 불러오지 못했어요.');
      });
  }

  function pollRoom() {
    if (document.hidden || !state.session) return Promise.resolve();
    return api('/api/agent-chat/feed?limit=100')
      .then(function (data) {
        state.roomItems = data.items || [];
        renderRoom();
        return ackItems(state.roomItems);
      })
      .catch(function (err) {
        if (err && !err.isAuth) toast(err.message || '채팅방을 불러오지 못했어요.');
      });
  }

  function ackItems(items) {
    if (state.ackInFlight) return Promise.resolve();
    var ids = items
      .filter(function (item) { return item.status === 'done' && !item.acked; })
      .map(function (item) { return item.id; });
    if (!ids.length) return Promise.resolve();

    state.ackInFlight = true;
    return api('/api/muse-chat/ack', { method: 'POST', body: { ids: ids } })
      .then(function () {
        items.forEach(function (item) {
          if (ids.indexOf(item.id) !== -1) item.acked = true;
        });
      })
      .catch(function () { /* 확인 처리는 다음 폴링에서 다시 시도 */ })
      .then(function () { state.ackInFlight = false; });
  }

  /* ───────────────────────────── 말풍선 ───────────────────────────── */
  function bubble(roleKey, text, opts) {
    opts = opts || {};
    var role = ROLES[roleKey] || ROLES.muse;
    var wrap = el('div', 'msg ' + role.cls);

    var avatar = el('div', 'avatar', role.emoji);
    avatar.setAttribute('aria-hidden', 'true');

    var col = el('div', 'col');
    var nameRow = el('div', 'name');
    nameRow.appendChild(el('span', 'name-text', role.name));
    if (opts.tag) nameRow.appendChild(el('span', 'turn-tag', opts.tag));
    col.appendChild(nameRow);

    col.appendChild(el('div', 'bubble', text || ''));

    if (opts.meta) col.appendChild(el('div', 'meta', opts.meta));

    wrap.appendChild(avatar);
    wrap.appendChild(col);
    return wrap;
  }

  function relayBadge(item) {
    var turn = Number(item.turn_index) || 1;
    var max = Number(item.max_turns) || 1;
    var who = (ROLES[item.answerer] || ROLES.muse).name;
    var tail = item.status === 'done' ? ' 답변' : '에게 전달 중';
    return el('div', 'relay-badge', '🤝 회의 ' + turn + '/' + max + ' · ' + who + tail);
  }

  function pendingRow(label) {
    var row = el('div', 'pending-row');
    var dots = el('span', 'dots');
    dots.appendChild(el('i'));
    dots.appendChild(el('i'));
    dots.appendChild(el('i'));
    row.appendChild(dots);
    row.appendChild(el('span', '', label));
    return row;
  }

  function emptyNote(lines) {
    var node = el('p', 'empty');
    node.textContent = lines;
    return node;
  }

  function scrollToBottom(thread) {
    if (!thread) return;
    thread.scrollTop = thread.scrollHeight;
  }

  function parseHeader(text) {
    var match = HEADER_RE.exec(String(text || ''));
    if (!match) return null;
    return { turn: Number(match[1]), max: Number(match[2]), topic: String(match[3] || '').trim() };
  }

  function stripHeader(text) {
    var value = String(text || '');
    var match = HEADER_RE.exec(value);
    if (!match) return value.trim();
    var rest = value.slice(match[0].length).trim();
    return rest || match[3].trim();
  }

  /* ───────────────────────────── 비서실 지시 렌더 ───────────────────────────── */
  function renderOffice() {
    var thread = $('office-thread');
    if (!thread) return;
    thread.textContent = '';

    if (!state.officeItems.length) {
      thread.appendChild(emptyNote('아직 지시가 없어요.\n아래에 한 번만 물어볼 내용을 적어 주세요.'));
      return;
    }

    state.officeItems.forEach(function (item) {
      var answerer = ROLES[item.answerer] || ROLES.muse;
      var asked = '→ ' + answerer.name + ' · ' + fmtTime(item.created_at);
      thread.appendChild(bubble('me', stripHeader(item.message), { meta: asked }));

      if (item.reply) {
        var meta = fmtTime(item.replied_at) + (item.acked ? ' · 확인함' : ' · 확인 대기');
        thread.appendChild(bubble(answerer.key, item.reply, { meta: meta }));
      } else {
        thread.appendChild(pendingRow(answerer.name + '가 답하는 중'));
      }
    });

    scrollToBottom(thread);
  }

  /* ───────────────────────────── 채팅방 렌더 ───────────────────────────── */
  function tidyItems(items) {
    // 화면에서만 정리: 가장 최근 회의(없으면 마지막 4개)만 남긴다.
    var lastMeeting = '';
    for (var i = items.length - 1; i >= 0; i -= 1) {
      if (items[i].meeting_id) { lastMeeting = items[i].meeting_id; break; }
    }
    if (!lastMeeting) return items.slice(-4);
    return items.filter(function (item) { return item.meeting_id === lastMeeting; });
  }

  function renderRoom() {
    var thread = $('room-thread');
    if (!thread) return;
    thread.textContent = '';

    var items = state.roomItems;
    if (!items.length) {
      thread.appendChild(emptyNote('아직 대화가 없어요.\n아래에서 1회 질문 또는 자동 회의를 골라 시작하세요.'));
      renderRoomStatus(items);
      return;
    }

    var visible = state.tidy ? tidyItems(items) : items;
    var pendingShown = false;

    visible.forEach(function (item) {
      var isMeeting = !!item.meeting_id;
      var turn = Number(item.turn_index) || 1;
      var max = Number(item.max_turns) || 1;
      var tag = isMeeting ? '회의 ' + turn + '/' + max : '';

      if (isMeeting && turn >= 2 && !state.tidy) {
        // 2턴 이후 중계문은 노란 말풍선 대신 가운데 한 줄 배지로 접는다.
        thread.appendChild(relayBadge(item));
      } else if (isMeeting && turn >= 2 && state.tidy) {
        // 정리 모드에서도 흐름은 배지 한 줄로만 남긴다.
        thread.appendChild(relayBadge(item));
      } else {
        thread.appendChild(
          bubble('me', stripHeader(item.message), {
            tag: tag,
            meta: fmtTime(item.created_at)
          })
        );
      }

      if (item.reply) {
        thread.appendChild(
          bubble(item.answerer, item.reply, {
            tag: tag,
            meta: fmtTime(item.replied_at)
          })
        );
      } else if (!pendingShown) {
        pendingShown = true;
        thread.appendChild(pendingRow('답변을 기다리는 중'));
      }
    });

    renderRoomStatus(items);
    scrollToBottom(thread);
  }

  function renderRoomStatus(items) {
    var textNode = $('room-status-text');
    var wrap = $('room-status');
    if (!textNode || !wrap) return;

    if (!items.length) {
      textNode.textContent = '대기 중인 답변이 없어요.';
      wrap.classList.remove('is-waiting');
      return;
    }

    var pending = items.filter(function (item) { return item.status === 'pending'; });
    var last = items[items.length - 1];

    if (pending.length) {
      var who = (ROLES[pending[pending.length - 1].answerer] || ROLES.muse).name;
      textNode.textContent = '다음 답변을 기다려요 · ' + who;
      wrap.classList.add('is-waiting');
      return;
    }

    wrap.classList.remove('is-waiting');
    if (last.meeting_id && Number(last.turn_index) >= Number(last.max_turns)) {
      textNode.textContent = '회의가 끝났어요 · ' + last.max_turns + '턴 완료';
    } else if (last.meeting_id) {
      textNode.textContent = '회의 ' + last.turn_index + '/' + last.max_turns + ' 진행 중';
    } else {
      textNode.textContent = '모두 답변받았어요.';
    }
  }

  /* ───────────────────────────── 입력창 ───────────────────────────── */
  function autoGrow(textarea) {
    if (!textarea) return;
    textarea.style.height = 'auto';
    textarea.style.height = Math.min(128, Math.max(44, textarea.scrollHeight)) + 'px';
  }

  function bindComposer(formId, inputId, handler) {
    var form = $(formId);
    var input = $(inputId);
    if (!form || !input) return;

    input.addEventListener('input', function () { autoGrow(input); });
    input.addEventListener('keydown', function (event) {
      if (event.key !== 'Enter' || event.shiftKey || event.isComposing) return;
      event.preventDefault();
      submit();
    });
    form.addEventListener('submit', function (event) {
      event.preventDefault();
      submit();
    });

    function submit() {
      handler(input.value, function clear() {
        input.value = '';
        autoGrow(input);
      });
    }
  }

  function sendOffice(text, clear) {
    text = String(text || '').trim();
    if (!text || state.sending.office) return;
    state.sending.office = true;
    setSending('office', true);

    api('/api/muse-chat/send', {
      method: 'POST',
      body: { message: text, target: state.officeTarget, channel: 'office', meeting_turns: 1 }
    })
      .then(function (data) {
        clear();
        upsert(state.officeItems, data.item);
        renderOffice();
        return pollOffice();
      })
      .catch(function (err) {
        if (err && !err.isAuth) toast(err.message || '지시를 보내지 못했어요.');
      })
      .then(function () {
        state.sending.office = false;
        setSending('office', false);
      });
  }

  function sendRoom(text, clear) {
    text = String(text || '').trim();
    if (!text || state.sending.room) return;

    var turns = state.roomMode === 'meeting' ? state.meetingTurns : 1;
    state.sending.room = true;
    setSending('room', true);

    api('/api/muse-chat/send', {
      method: 'POST',
      body: { message: text, source: 'web', channel: 'room', meeting_turns: turns }
    })
      .then(function (data) {
        clear();
        upsert(state.roomItems, data.item);
        renderRoom();
        return pollRoom();
      })
      .catch(function (err) {
        if (err && !err.isAuth) toast(err.message || '메시지를 보내지 못했어요.');
      })
      .then(function () {
        state.sending.room = false;
        setSending('room', false);
      });
  }

  function upsert(list, item) {
    if (!item || !item.id) return;
    for (var i = 0; i < list.length; i += 1) {
      if (list[i].id === item.id) { list[i] = item; return; }
    }
    list.push(item);
    list.sort(function (a, b) { return (a.seq || 0) - (b.seq || 0); });
  }

  function setSending(which, busy) {
    var form = which === 'office' ? $('office-form') : $('room-form');
    if (!form) return;
    var button = form.querySelector('.send');
    if (button) button.disabled = busy;
  }

  /* ───────────────────────────── 모드·정리 ───────────────────────────── */
  function applyMode() {
    var single = state.roomMode === 'single';
    var toggles = document.querySelectorAll('.mode-toggle button');
    Array.prototype.forEach.call(toggles, function (button) {
      button.classList.toggle('is-active', button.getAttribute('data-mode') === state.roomMode);
    });

    var pills = $('turn-pills');
    if (pills) {
      pills.hidden = single;
      Array.prototype.forEach.call(pills.querySelectorAll('button'), function (button) {
        button.classList.toggle('is-active', Number(button.getAttribute('data-turns')) === state.meetingTurns);
      });
    }

    var hint = $('room-hint');
    if (hint) {
      hint.textContent = single
        ? '한 번만 묻고 답을 받아요.'
        : state.meetingTurns + '턴 회의를 시작해요. 뮤즈와 피클AI가 번갈아 답하고 마지막 턴에서 정리합니다. (예: 신제품 아이디어)';
    }

    var input = $('room-input');
    if (input) {
      input.placeholder = single ? '질문을 입력하세요' : '회의 주제를 입력하세요';
    }
  }

  function applyTidy() {
    var button = $('tidy');
    if (!button) return;
    button.textContent = state.tidy ? '되돌리기' : '정리';
    button.setAttribute('aria-pressed', state.tidy ? 'true' : 'false');
    renderRoom();
  }

  /* ───────────────────────────── 이벤트 연결 ───────────────────────────── */
  function bindEvents() {
    Array.prototype.forEach.call(document.querySelectorAll('.tab'), function (tab) {
      tab.addEventListener('click', function () { switchTab(tab.getAttribute('data-tab')); });
    });

    Array.prototype.forEach.call(document.querySelectorAll('#target-chips .chip'), function (chip) {
      chip.addEventListener('click', function () {
        state.officeTarget = chip.getAttribute('data-target') === 'pickle' ? 'pickle' : 'muse';
        Array.prototype.forEach.call(document.querySelectorAll('#target-chips .chip'), function (other) {
          other.classList.toggle('is-active', other === chip);
        });
        var input = $('office-input');
        if (input) {
          input.placeholder = (state.officeTarget === 'pickle' ? '피클AI에게' : '메타 뮤즈에게') + ' 한 번만 물어볼 내용';
        }
      });
    });

    Array.prototype.forEach.call(document.querySelectorAll('.mode-toggle button'), function (button) {
      button.addEventListener('click', function () {
        state.roomMode = button.getAttribute('data-mode') === 'meeting' ? 'meeting' : 'single';
        writeStore(MODE_KEY, state.roomMode);
        applyMode();
      });
    });

    Array.prototype.forEach.call(document.querySelectorAll('#turn-pills button'), function (button) {
      button.addEventListener('click', function () {
        var turns = Number(button.getAttribute('data-turns'));
        if (turns !== 4 && turns !== 6 && turns !== 8) return;
        state.meetingTurns = turns;
        writeStore(TURNS_KEY, String(turns));
        applyMode();
      });
    });

    var tidyButton = $('tidy');
    if (tidyButton) {
      tidyButton.addEventListener('click', function () {
        state.tidy = !state.tidy;
        applyTidy();
      });
    }

    var logout = $('logout');
    if (logout) {
      logout.addEventListener('click', function () {
        stopPolling();
        clearSession();
        state.officeItems = [];
        state.roomItems = [];
        showGate('');
      });
    }

    bindComposer('office-form', 'office-input', sendOffice);
    bindComposer('room-form', 'room-input', sendRoom);

    document.addEventListener('visibilitychange', function () {
      if (document.hidden) { stopPolling(); return; }
      if (!state.session) return;
      switchTab(state.tab);
    });
  }

  /* ───────────────────────────── 시작 ───────────────────────────── */
  function start() {
    bindEvents();
    boot();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', start);
  } else {
    start();
  }

  // 테스트·디버깅용 얇은 노출(공개 정보만 담긴 정적 페이지이므로 비밀값 없음)
  window.AIOffice = {
    state: state,
    boot: boot,
    switchTab: switchTab,
    pollOffice: pollOffice,
    pollRoom: pollRoom,
    renderRoom: renderRoom,
    renderOffice: renderOffice,
    applyMode: applyMode,
    sendRoom: function (text) { sendRoom(text, function () {}); },
    sendOffice: function (text) { sendOffice(text, function () {}); },
    parseHeader: parseHeader,
    stripHeader: stripHeader
  };
})();
