window.TC = window.TC || {};

// Голосовые и видеозвонки (WebRTC). Сигналинг (offer/answer/ICE/hangup)
// идёт через наш WebSocket: сервер пересылает пакеты собеседнику в чате.
// STUN — Google/Nextcloud; TURN — публичный демо-Metered (классический
// openrelayproject + staticauth с HMAC, см. _iceServers): нужен при
// CGNAT/строгом NAT у мобильных операторов, где одного STUN мало.
TC.Calls = {
  pc: null,
  localStream: null,
  remoteStream: null,
  currentChatId: null,
  callType: 'voice',
  incomingOffer: null,
  _timerInt: null,
  _ringTimer: null,
  _startedAt: 0,
  _pendingIce: [],
  _isCaller: false,
  _restartAttempts: 0,
  _restarting: false,
  _callSeq: 0,

  _supported() {
    return !!(window.RTCPeerConnection && navigator.mediaDevices && navigator.mediaDevices.getUserMedia);
  },

  _ensureAudio() {
    if (!this._actx) {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (!Ctx) return null;
      this._actx = new Ctx();
    }
    if (this._actx.state === 'suspended') this._actx.resume().catch(() => {});
    return this._actx;
  },

  _beep(freq, dur, delay, vol) {
    const ctx = this._ensureAudio();
    if (!ctx) return;
    const t = ctx.currentTime + (delay || 0);
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.value = freq;
    gain.gain.setValueAtTime(vol || 0.08, t);
    gain.gain.exponentialRampToValueAtTime(0.001, t + dur);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(t);
    osc.stop(t + dur + 0.02);
  },

  _startRinging(kind) {
    // Гудки: входящий — звонок (два тона), исходящий — длинные гудки 425 Гц
    this._stopRinging();
    const ringOnce = () => {
      if (kind === 'incoming') {
        this._beep(440, 0.45, 0);
        this._beep(480, 0.45, 0);
      } else {
        this._beep(425, 1.0, 0);
      }
    };
    ringOnce();
    this._ringInt = setInterval(ringOnce, kind === 'incoming' ? 2000 : 3000);
  },

  _stopRinging() {
    if (this._ringInt) {
      clearInterval(this._ringInt);
      this._ringInt = null;
    }
  },

  async _iceServers() {
    const servers = [
      { urls: 'stun:stun.l.google.com:19302' },
      { urls: 'stun:stun1.l.google.com:19302' },
      { urls: 'stun:stun.nextcloud.com:443' },
    ];
    // Классический домен openrelay.metered.ca больше не существует
    // (DNS по всему миру указывает в 192.0.2.1 — TEST-NET): его записи
    // только тормозили ICE таймаутами TCP, поэтому не используем.
    // Живой вариант Metered — staticauth с HMAC-доступом (секрет публичный,
    // так устроен их демо-доступ): username = "<unix-время+сутки>:tinsel",
    // credential = base64(HMAC-SHA1(secret, username)). Без WebCrypto
    // (не-secure контекст) этот блок пропускается.
    try {
      if (window.crypto && crypto.subtle) {
        const exp = Math.floor(Date.now() / 1000) + 24 * 3600;
        const username = exp + ':tinsel';
        const key = await crypto.subtle.importKey(
          'raw', new TextEncoder().encode('openrelayprojectsecret'),
          { name: 'HMAC', hash: 'SHA-1' }, false, ['sign']
        );
        const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(username));
        let bin = '';
        new Uint8Array(sig).forEach((b) => { bin += String.fromCharCode(b); });
        const sa = { username, credential: btoa(bin) };
        servers.push({ urls: 'turn:staticauth.openrelay.metered.ca:80', ...sa });
        servers.push({ urls: 'turn:staticauth.openrelay.metered.ca:3478', ...sa });
        servers.push({ urls: 'turn:staticauth.openrelay.metered.ca:443?transport=tcp', ...sa });
        servers.push({ urls: 'turns:staticauth.openrelay.metered.ca:443?transport=tcp', ...sa });
      }
    } catch {}
    return servers;
  },

  async _ensurePC() {
    this.pc = new RTCPeerConnection({
      iceServers: await this._iceServers(),
      iceTransportPolicy: 'all',
    });
    this.pc.onicecandidate = (e) => {
      if (e.candidate) {
        TC.WS.sendCallSignal('call_ice', { chat_id: this.currentChatId, candidate: e.candidate });
      }
    };
    this.pc.oniceconnectionstatechange = () => {
      if (!this.pc) return;
      const st = this.pc.iceConnectionState;
      const el = document.getElementById('call-status');
      if (el) {
        if (st === 'checking') el.textContent = 'Подключение…';
        else if (st === 'disconnected') el.textContent = 'Связь потеряна, ждём…';
        else if (st === 'failed') {
          el.textContent = 'Не удалось соединиться (сеть)';
          TC.UI.showToast('Не удалось соединиться: пробуем переподключиться');
        }
      }
      if (st === 'connected' || st === 'completed') {
        this._stopRinging();
        this._restartAttempts = 0;
        if (this._iceFailTimer) {
          clearTimeout(this._iceFailTimer);
          this._iceFailTimer = null;
        }
        this._startTimer();
      } else if (st === 'disconnected') {
        this._scheduleIceCheck(4000);
      } else if (st === 'failed') {
        this._scheduleIceCheck(1500);
      }
    };
    this.pc.ontrack = (e) => {
      this.remoteStream = e.streams[0] || this.remoteStream;
      if (!this.remoteStream) return;
      // Видео пришло, если живой видеотрек есть в стриме или у получателей
      let hasVideo = this.remoteStream.getVideoTracks().some((t) => t.readyState === 'live');
      try {
        hasVideo = hasVideo || this.pc.getReceivers().some(
          (r) => r.track && r.track.kind === 'video' && r.track.readyState === 'live'
        );
      } catch {}
      // Звук — всегда через отдельный <audio>: при голосовом звонке
      // видеоэлемент скрыт, и Safari может не играть звук из скрытого видео
      // (чёрный экран + тишина). Картинка — только при видеозвонке.
      // Явно жмём play(): у мобильных Chrome/Safari автоплей по srcObject
      // без жеста пользователя проходит не всегда — отсюда «звонит, а звука нет».
      const audioEl = document.getElementById('call-remote-audio');
      if (audioEl) {
        audioEl.srcObject = this.remoteStream;
        audioEl.play().catch(() => {});
      }
      const v = document.getElementById('call-remote-video');
      const av = document.getElementById('call-avatar-big');
      if (v) {
        v.muted = true;
        v.srcObject = this.remoteStream;
        v.play().catch(() => {});
        const showVideo = this.callType === 'video' && hasVideo;
        v.classList.toggle('hidden', !showVideo);
        if (av) av.classList.toggle('hidden', showVideo);
      }
    };
  },

  _flushIce() {
    if (!this.pc || !this.pc.remoteDescription) return;
    const queued = this._pendingIce;
    this._pendingIce = [];
    queued.forEach((c) => { try { this.pc.addIceCandidate(c).catch(() => {}); } catch {} });
  },

  _scheduleIceCheck(ms) {
    if (this._iceFailTimer) return;
    this._iceFailTimer = setTimeout(async () => {
      this._iceFailTimer = null;
      if (!this.pc) return;
      const st = this.pc.iceConnectionState;
      if (st === 'connected' || st === 'completed') return;
      if (st === 'checking') { this._scheduleIceCheck(5000); return; }
      // disconnected | failed: звонящий пробует ICE-restart с новым offer,
      // отвечающий ждёт (вдруг звонящий перезапустится), потом сдаёмся сами.
      if (this._isCaller && this._restartAttempts < 2) {
        await this._restartIce();
        this._scheduleIceCheck(6000);
      } else if (!this._isCaller && this._restartAttempts < 3) {
        this._restartAttempts++;
        this._scheduleIceCheck(5000);
      } else {
        this.hangup(false);
      }
    }, ms);
  },

  async _restartIce() {
    if (!this.pc || !this._isCaller || this._restarting) return false;
    this._restarting = true;
    this._restartAttempts++;
    try {
      const el = document.getElementById('call-status');
      if (el) el.textContent = 'Переподключение…';
      this.pc.restartIce();
      const offer = await this.pc.createOffer({ iceRestart: true });
      await this.pc.setLocalDescription(offer);
      TC.WS.sendCallSignal('call_offer', {
        chat_id: this.currentChatId,
        call_type: this.callType,
        sdp: this._localDesc(this.pc.localDescription),
      });
      return true;
    } catch {
      return false;
    } finally {
      this._restarting = false;
    }
  },

  _applyBitrates() {
    if (!this.pc) return;
    this.pc.getSenders().forEach((s) => {
      if (!s.track) return;
      try {
        const p = s.getParameters();
        if (!p.encodings || !p.encodings.length) p.encodings = [{}];
        p.encodings[0].maxBitrate = s.track.kind === 'video' ? 1200000 : 64000;
        if (s.track.kind === 'video') p.encodings[0].maxFramerate = 24;
        s.setParameters(p).catch(() => {});
      } catch {}
    });
  },

  _myId() {
    try { return (TC.Storage.get('tc_user') || {}).id || 0; } catch { return 0; }
  },

  _mediaError(type, e) {
    const name = e && e.name;
    if (name === 'NotAllowedError') {
      return 'Микрофон/камера запрещены. Разрешите доступ в браузере. Если открыли внутри Telegram — откройте Tinsel в обычном Chrome: там звонки работают';
    }
    if (name === 'NotFoundError' || name === 'OverconstrainedError') {
      return 'Микрофон или камера не найдены на устройстве';
    }
    return type === 'video' ? 'Камера или микрофон недоступны' : 'Микрофон недоступен';
  },

  async _getLocal(type) {
    const audio = { echoCancellation: true, noiseSuppression: true, autoGainControl: true };
    if (type !== 'video') {
      return navigator.mediaDevices.getUserMedia({ audio });
    }
    const tries = [
      { audio, video: { facingMode: 'user', width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 24, max: 30 } } },
      { audio, video: true },
      { audio },
    ];
    let lastErr = null;
    for (const c of tries) {
      try {
        const stream = await navigator.mediaDevices.getUserMedia(c);
        if (stream.getVideoTracks().length === 0) {
          TC.UI.showToast('Камера недоступна — звонок только со звуком');
        }
        return stream;
      } catch (e) {
        lastErr = e;
        if (e && e.name === 'NotAllowedError') break;
      }
    }
    throw lastErr;
  },

  _localDesc(desc) {
    return { type: desc.type, sdp: desc.sdp };
  },

  _showCallWindow(type, name) {
    const win = document.getElementById('call-window');
    const remote = document.getElementById('call-remote-video');
    const local = document.getElementById('call-local-video');
    const avatar = document.getElementById('call-avatar-big');
    const status = document.getElementById('call-status');
    if (win) win.classList.remove('hidden');
    // Экраны звонка взаимоисключающие: окно звонка прячет модалку входящего
    const inc0 = document.getElementById('incoming-call');
    if (inc0) inc0.classList.add('hidden');
    if (remote) {
      remote.classList.toggle('hidden', type !== 'video');
      remote.srcObject = null;
    }
    if (avatar) {
      avatar.classList.toggle('hidden', type === 'video');
      if (!avatar.querySelector('svg')) avatar.textContent = '👤';
    }
    if (local) {
      local.classList.toggle('hidden', type !== 'video');
      if (this.localStream) local.srcObject = this.localStream;
    }
    if (status) status.textContent = name ? `${name} — звонок…` : 'Звоним…';
  },

  _startTimer() {
    if (this._timerInt) return; // таймер уже идёт — старт не сбрасываем
    this._stopTimer();
    this._startedAt = Date.now();
    this._timerInt = setInterval(() => {
      const el = document.getElementById('call-status');
      if (!el) return;
      const s = Math.floor((Date.now() - this._startedAt) / 1000);
      const mm = String(Math.floor(s / 60)).padStart(2, '0');
      const ss = String(s % 60).padStart(2, '0');
      el.textContent = `${mm}:${ss}`;
    }, 500);
  },

  _stopTimer() {
    if (this._timerInt) {
      clearInterval(this._timerInt);
      this._timerInt = null;
    }
  },

  async startCall(type) {
    if (!this._supported()) {
      TC.UI.showToast('Звонки не поддерживаются в этом браузере');
      return;
    }
    const chatId = TC.Chat.currentChatId;
    if (!chatId || this.pc) return;
    this.currentChatId = chatId;
    this.callType = type;
    this._isCaller = true;
    this._pendingIce = [];
    this._restartAttempts = 0;
    const seq = ++this._callSeq;
    let fetchedStream;
    try {
      fetchedStream = await this._getLocal(type);
    } catch (e) {
      TC.UI.showToast(this._mediaError(type, e));
      this.currentChatId = null;
      return;
    }
    if (seq !== this._callSeq || this.incomingOffer || this.pc) {
      // Пока получали камеру, пришёл входящий или его уже приняли:
      // сами не звоним. В Safari разрешения камеры/микрофона могут
      // занимать секунды — без этой проверки два звонка шли одновременно
      // и оба экрана оставались на экране.
      fetchedStream.getTracks().forEach(t => t.stop());
      if (this.localStream === fetchedStream) this.localStream = null;
      if (seq === this._callSeq) {
        this.currentChatId = null;
        this._isCaller = false;
      }
      return;
    }
    this.localStream = fetchedStream;
    const myStream = this.localStream;
    const abortMine = () => {
      myStream.getTracks().forEach(t => t.stop());
      if (this.localStream === myStream) this.localStream = null;
      if (seq === this._callSeq) this._isCaller = false;
      return;
    };
    await this._ensurePC();
    if (seq !== this._callSeq || this.incomingOffer || !this.pc) return abortMine();
    myStream.getTracks().forEach(t => this.pc.addTrack(t, myStream));
    this._applyBitrates();
    this._showCallWindow(type, TC.Chat.currentChatTitle || '');
    const offer = await this.pc.createOffer();
    if (seq !== this._callSeq || !this.pc) return abortMine();
    await this.pc.setLocalDescription(offer);
    if (seq !== this._callSeq || !this.pc) return abortMine();
    TC.WS.sendCallSignal('call_offer', {
      chat_id: chatId,
      call_type: type,
      sdp: this._localDesc(this.pc.localDescription),
    });
    this._startRinging('outgoing');
    // Никто не ответил за 30 секунд — завершаем сами
    this._ringTimer = setTimeout(() => {
      if (this.pc && !this.remoteStream) {
        TC.UI.showToast('Нет ответа');
        this.hangup(false);
      }
    }, 30000);
  },

  async onIncomingOffer(payload) {
    if (this.pc && !this.remoteStream) {
      // Глэр: оба нажали «звонок» одновременно. Уступает тот, у кого
      // id больше: закрывает свой исходящий и принимает входящий.
      // Второй встречный offer молча игнорирует (hangup НЕ шлём —
      // он убьёт звонок собеседника целиком).
      const polite = this._myId() > (payload.from_user_id || 0);
      if (!polite) return;
      try { this.pc.close(); } catch {}
      this.pc = null;
      this._stopRinging();
      if (this._ringTimer) { clearTimeout(this._ringTimer); this._ringTimer = null; }
      if (this.localStream) {
        this.localStream.getTracks().forEach(t => t.stop());
        this.localStream = null;
      }
      const win0 = document.getElementById('call-window');
      if (win0) win0.classList.add('hidden');
      // _pendingIce НЕ чистим: там кандидаты звонящего, они понадобятся
      // после ответа (flush в answerCall).
      this._callSeq++;
      this._isCaller = false;
      // ниже — обычный путь входящего звонка
    } else if (this.pc) {
      // Offer уже во время звонка — это ICE-restart от звонящего: принимаем
      // его как renegotiation, а не вешаем трубку (иначе переподключение
      // после обрыва умирает на ровном месте). Только из stable:
      // в промежуточных состояниях такой offer — гонка, её не трогаем.
      if (this.pc.signalingState !== 'stable') return;
      if (payload && payload.sdp) {
        try {
          await this.pc.setRemoteDescription(payload.sdp);
          this._flushIce();
          const answer = await this.pc.createAnswer();
          await this.pc.setLocalDescription(answer);
          TC.WS.sendCallSignal('call_answer', {
            chat_id: this.currentChatId || payload.chat_id,
            sdp: this._localDesc(this.pc.localDescription),
          });
        } catch {}
      } else {
        TC.WS.sendCallSignal('call_hangup', { chat_id: payload.chat_id });
      }
      return;
    }
    if (this.incomingOffer) {
      // Уже заняты входящим — вежливо отклоняем второй звонок
      TC.WS.sendCallSignal('call_hangup', { chat_id: payload.chat_id });
      return;
    }
    this.incomingOffer = payload;
    this._callSeq++;
    this.currentChatId = payload.chat_id;
    this.callType = payload.call_type || 'voice';
    const nameEl = document.getElementById('incoming-call-name');
    if (nameEl) nameEl.textContent = payload.from_name || 'Собеседник';
    const cw0 = document.getElementById('call-window');
    if (cw0) cw0.classList.add('hidden');
    const modal = document.getElementById('incoming-call');
    if (modal) modal.classList.remove('hidden');
    this._startRinging('incoming');
    if (navigator.vibrate) {
      try { navigator.vibrate([200, 100, 200]); } catch {}
    }
  },

  async answerCall() {
    const offer = this.incomingOffer;
    if (!offer) return;
    this._stopRinging();
    const modal = document.getElementById('incoming-call');
    if (modal) modal.classList.add('hidden');
    this.incomingOffer = null;
    this._isCaller = false;
    this._restartAttempts = 0;
    const seq = ++this._callSeq;
    if (!this._supported()) {
      TC.UI.showToast('Звонки не поддерживаются в этом браузере');
      TC.WS.sendCallSignal('call_hangup', { chat_id: this.currentChatId });
      return;
    }
    try {
      this.localStream = await this._getLocal(this.callType);
    } catch (e) {
      TC.UI.showToast(this._mediaError(this.callType, e));
      TC.WS.sendCallSignal('call_hangup', { chat_id: this.currentChatId });
      this.currentChatId = null;
      return;
    }
    if (seq !== this._callSeq) {
      // За время получения камеры звонок отменили/отклонили — не воскресаем его
      if (this.localStream) {
        this.localStream.getTracks().forEach(t => t.stop());
        this.localStream = null;
      }
      return;
    }
    if (this.pc) {
      // Страховка от старого pc (гонка исходящего/входящего): закрываем его
      try { this.pc.close(); } catch {}
      this.pc = null;
    }
    await this._ensurePC();
    this.localStream.getTracks().forEach(t => this.pc.addTrack(t, this.localStream));
    this._applyBitrates();
    this._showCallWindow(this.callType, offer.from_name || '');
    try {
      await this.pc.setRemoteDescription(offer.sdp);
      this._flushIce();
      if (seq !== this._callSeq) return;
      const answer = await this.pc.createAnswer();
      if (seq !== this._callSeq) return;
      await this.pc.setLocalDescription(answer);
    } catch {
      this.hangup(false);
      return;
    }
    TC.WS.sendCallSignal('call_answer', {
      chat_id: this.currentChatId,
      sdp: this._localDesc(this.pc.localDescription),
    });
  },

  declineCall() {
    this._callSeq++;
    this._stopRinging();
    const modal = document.getElementById('incoming-call');
    if (modal) modal.classList.add('hidden');
    if (this.currentChatId) {
      TC.WS.sendCallSignal('call_hangup', { chat_id: this.currentChatId });
    }
    this.incomingOffer = null;
    this.currentChatId = null;
    this._pendingIce = [];
  },

  async onAnswer(payload) {
    this._stopRinging();
    if (this._ringTimer) {
      clearTimeout(this._ringTimer);
      this._ringTimer = null;
    }
    if (this.pc && payload && payload.sdp) {
      try { await this.pc.setRemoteDescription(payload.sdp); this._flushIce(); } catch {}
    }
  },

  async onIce(payload) {
    if (!payload || !payload.candidate) return;
    // Кандидаты НИЗЯ терять: пока звонок не принят (или ещё не пришёл answer),
    // pc/remoteDescription нет — и раньше все кандидаты звонящего сгорали
    // в первые же секунды, пока друг не нажимал «Ответить». Из-за этого
    // звонки через NAT/SRFLX фактически не могли соединиться.
    if (this.pc && this.pc.remoteDescription) {
      try { await this.pc.addIceCandidate(payload.candidate); } catch {}
    } else {
      this._pendingIce.push(payload.candidate);
    }
  },

  hangup(remote = false) {
    this._callSeq++;
    this._stopRinging();
    if (this._ringTimer) {
      clearTimeout(this._ringTimer);
      this._ringTimer = null;
    }
    if (!remote && this.currentChatId) {
      TC.WS.sendCallSignal('call_hangup', { chat_id: this.currentChatId });
    }
    this._stopTimer();
    if (this._iceFailTimer) {
      clearTimeout(this._iceFailTimer);
      this._iceFailTimer = null;
    }
    if (this.localStream) {
      this.localStream.getTracks().forEach(t => t.stop());
      this.localStream = null;
    }
    this.remoteStream = null;
    if (this.pc) {
      try { this.pc.close(); } catch {}
      this.pc = null;
    }
    this.incomingOffer = null;
    this.currentChatId = null;
    this._pendingIce = [];
    this._isCaller = false;
    this._restartAttempts = 0;
    this._restarting = false;
    const win = document.getElementById('call-window');
    if (win) win.classList.add('hidden');
    const inc = document.getElementById('incoming-call');
    if (inc) inc.classList.add('hidden');
    const rv = document.getElementById('call-remote-video');
    if (rv) rv.srcObject = null;
    const ra = document.getElementById('call-remote-audio');
    if (ra) ra.srcObject = null;
    const lv = document.getElementById('call-local-video');
    if (lv) lv.srcObject = null;
    if (remote) TC.UI.showToast('Звонок завершён');
  },
};

// Кнопки звонков в шапке чата
document.getElementById('btn-call-voice')?.addEventListener('click', () => TC.Calls.startCall('voice'));
document.getElementById('btn-call-video')?.addEventListener('click', () => TC.Calls.startCall('video'));
document.getElementById('m-btn-call-voice')?.addEventListener('click', () => TC.Calls.startCall('voice'));
document.getElementById('m-btn-call-video')?.addEventListener('click', () => TC.Calls.startCall('video'));
document.getElementById('btn-call-answer')?.addEventListener('click', () => TC.Calls.answerCall());
document.getElementById('btn-call-decline')?.addEventListener('click', () => TC.Calls.declineCall());
document.getElementById('btn-call-hangup')?.addEventListener('click', () => TC.Calls.hangup(false));

window.TC = TC;
