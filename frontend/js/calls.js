window.TC = window.TC || {};

// Голосовые и видеозвонки (WebRTC). Сигналинг (offer/answer/ICE/hangup)
// идёт через наш WebSocket: сервер пересылает пакеты собеседнику в чате.
// STUN бесплатный от Google — для звонка двоих друзей обычно хватает;
// за NAT симметричный может понадобиться TURN (это уже платно, не сейчас).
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

  _ensurePC() {
    this.pc = new RTCPeerConnection({
      iceServers: [
        { urls: 'stun:stun.l.google.com:19302' },
        { urls: 'stun:stun1.l.google.com:19302' },
        // Публичный демо-TURN (Metered): помогает при CGNAT/строгом NAT,
        // где одного STUN мало и звонок «подключается», но медиа не идёт.
        { urls: 'turn:openrelay.metered.ca:80', username: 'openrelay.metered.ca', credential: 'openrelay.metered.ca' },
        { urls: 'turn:openrelay.metered.ca:443?transport=tcp', username: 'openrelay.metered.ca', credential: 'openrelay.metered.ca' },
        { urls: 'turns:openrelay.metered.ca:443?transport=tcp', username: 'openrelay.metered.ca', credential: 'openrelay.metered.ca' },
      ],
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
          TC.UI.showToast('Не удалось соединиться: попробуйте Wi-Fi у обоих');
        }
      }
      if (st === 'connected' || st === 'completed') {
        this._stopRinging();
        if (this._iceFailTimer) {
          clearTimeout(this._iceFailTimer);
          this._iceFailTimer = null;
        }
        this._startTimer();
      } else if (st === 'failed' && !this._iceFailTimer) {
        this._iceFailTimer = setTimeout(() => {
          if (this.pc && this.pc.iceConnectionState === 'failed') this.hangup(false);
        }, 6000);
      }
    };
    this.pc.ontrack = (e) => {
      this.remoteStream = e.streams[0];
      const hasVideo = this.remoteStream.getVideoTracks().length > 0;
      // Звук — всегда через отдельный <audio>: при голосовом звонке
      // видеоэлемент скрыт, и Safari может не играть звук из скрытого видео
      // (чёрный экран + тишина). Картинка — только при видеозвонке.
      const audioEl = document.getElementById('call-remote-audio');
      if (audioEl) audioEl.srcObject = this.remoteStream;
      const v = document.getElementById('call-remote-video');
      const av = document.getElementById('call-avatar-big');
      if (v) {
        v.muted = true;
        v.srcObject = this.remoteStream;
        const showVideo = this.callType === 'video' && hasVideo;
        v.classList.toggle('hidden', !showVideo);
        if (av) av.classList.toggle('hidden', showVideo);
      }
    };
  },

  _getLocal(type) {
    const constraints = type === 'video'
      ? { audio: true, video: { facingMode: 'user' } }
      : { audio: true };
    return navigator.mediaDevices.getUserMedia(constraints);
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
    if (remote) {
      remote.classList.toggle('hidden', type !== 'video');
      remote.srcObject = null;
    }
    if (avatar) {
      avatar.classList.toggle('hidden', type === 'video');
      avatar.textContent = '👤';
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
    try {
      this.localStream = await this._getLocal(type);
    } catch {
      TC.UI.showToast(type === 'video' ? 'Камера или микрофон недоступны' : 'Микрофон недоступен');
      this.currentChatId = null;
      return;
    }
    this._ensurePC();
    this.localStream.getTracks().forEach(t => this.pc.addTrack(t, this.localStream));
    this._showCallWindow(type, TC.Chat.currentChatTitle || '');
    const offer = await this.pc.createOffer();
    await this.pc.setLocalDescription(offer);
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

  onIncomingOffer(payload) {
    if (this.pc || this.incomingOffer) {
      // Уже заняты — вежливо отклоняем второй звонок
      TC.WS.sendCallSignal('call_hangup', { chat_id: payload.chat_id });
      return;
    }
    this.incomingOffer = payload;
    this.currentChatId = payload.chat_id;
    this.callType = payload.call_type || 'voice';
    const nameEl = document.getElementById('incoming-call-name');
    if (nameEl) nameEl.textContent = payload.from_name || 'Собеседник';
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
    if (!this._supported()) {
      TC.UI.showToast('Звонки не поддерживаются в этом браузере');
      TC.WS.sendCallSignal('call_hangup', { chat_id: this.currentChatId });
      return;
    }
    try {
      this.localStream = await this._getLocal(this.callType);
    } catch {
      TC.UI.showToast(this.callType === 'video' ? 'Камера или микрофон недоступны' : 'Микрофон недоступен');
      TC.WS.sendCallSignal('call_hangup', { chat_id: this.currentChatId });
      this.currentChatId = null;
      return;
    }
    this._ensurePC();
    this.localStream.getTracks().forEach(t => this.pc.addTrack(t, this.localStream));
    this._showCallWindow(this.callType, offer.from_name || '');
    try {
      await this.pc.setRemoteDescription(offer.sdp);
      const answer = await this.pc.createAnswer();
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
    this._stopRinging();
    const modal = document.getElementById('incoming-call');
    if (modal) modal.classList.add('hidden');
    if (this.currentChatId) {
      TC.WS.sendCallSignal('call_hangup', { chat_id: this.currentChatId });
    }
    this.incomingOffer = null;
    this.currentChatId = null;
  },

  async onAnswer(payload) {
    this._stopRinging();
    if (this._ringTimer) {
      clearTimeout(this._ringTimer);
      this._ringTimer = null;
    }
    if (this.pc && payload && payload.sdp) {
      try { await this.pc.setRemoteDescription(payload.sdp); } catch {}
    }
  },

  async onIce(payload) {
    if (this.pc && payload && payload.candidate) {
      try { await this.pc.addIceCandidate(payload.candidate); } catch {}
    }
  },

  hangup(remote = false) {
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
