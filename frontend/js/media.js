window.TC = window.TC || {};
TC.Media = {
  recorder: null,
  chunks: [],
  _uploading: false,
  _stream: null,
  _mode: null,
  _startAt: 0,
  _timerInt: null,

  init() {
    ['btn-attach', 'm-btn-attach', 'btn-attach-file'].forEach(id => {
      const el = document.getElementById(id);
      if (el) el.addEventListener('click', () => this.pickFile());
    });
    // Голосовые и кружки записываются УДЕРЖАНИЕМ кнопки (как в Telegram)
    this.bindHold(document.getElementById('btn-voice'), 'voice');
    this.bindHold(document.getElementById('m-btn-voice'), 'voice');
    this.bindHold(document.getElementById('btn-video'), 'circle');
    this.bindHold(document.getElementById('m-btn-video'), 'circle');
  },

  bindHold(el, mode) {
    if (!el) return;
    el.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      this.startHold(mode);
    });
    const stop = () => this.stopHold();
    el.addEventListener('pointerup', stop);
    el.addEventListener('pointercancel', stop);
    el.addEventListener('pointerleave', stop);
    el.addEventListener('click', (e) => e.preventDefault());
    el.addEventListener('contextmenu', (e) => e.preventDefault());
  },

  pickFile() {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'image/*,video/*,audio/*,.pdf,.zip,.txt';
    input.onchange = async (e) => {
      const file = e.target.files[0];
      if (!file) return;
      await this.uploadFile(file);
    };
    input.click();
  },

  async uploadFile(file, extra = {}) {
    const maxSize = 100 * 1024 * 1024;
    if (file.size > maxSize) {
      alert(TC.I18n.t('file_too_large'));
      return;
    }
    if (this._uploading) return;
    this._uploading = true;
    const fd = new FormData();
    fd.append('file', file);
    TC.UI.showToast(TC.I18n.t('upload_progress'));
    try {
      const res = await TC.Api.post('/media/upload', fd);
      const chatId = TC.Chat.currentChatId;
      const mediaType = file.type.startsWith('image') ? 'photo' :
                        file.type.startsWith('video') ? 'video' :
                        file.type.startsWith('audio') ? 'voice' : 'file';
      const created = await TC.Api.post('/messages', {
        chat_id: chatId,
        text: '',
        media_type: mediaType,
        media_url: res.media_url,
        media_file_name: res.media_file_name,
        media_file_size: res.media_file_size,
        mime_type: res.mime_type,
        ...extra,
      });
      TC.Drafts.clear(chatId);
      if (!TC.Messages.appendMessage(created)) TC.Messages.loadMessages(chatId);
    } catch (err) {
      if (err && (err.name === 'TypeError' || err.status >= 500)) {
        TC.UI.showToast('Сервер просыпается… попробуйте отправить ещё раз через минуту', 6000);
      } else {
        alert(err.message || TC.I18n.t('error_unknown'));
      }
    } finally {
      this._uploading = false;
    }
  },

  _pickMime(candidates) {
    if (!window.MediaRecorder) return '';
    return candidates.find(c => MediaRecorder.isTypeSupported(c)) || '';
  },

  async startHold(mode) {
    if (this.recorder && this.recorder.state === 'recording') return;
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia || !window.MediaRecorder) {
      alert(TC.I18n.t('microphone_error'));
      return;
    }
    const constraints = mode === 'circle'
      ? { audio: true, video: { facingMode: 'user', width: { ideal: 720 }, height: { ideal: 720 } } }
      : { audio: true };
    let stream;
    try {
      stream = await navigator.mediaDevices.getUserMedia(constraints);
    } catch {
      alert(mode === 'circle' ? 'Камера или микрофон недоступны' : TC.I18n.t('microphone_error'));
      return;
    }
    this._stream = stream;
    this._mode = mode;
    this.chunks = [];
    // MP4 ставим первым: его играют и Safari, и Chrome, и Android.
    // WebM/Ogg — запасные для браузеров без MP4-рекордера (Firefox).
    const candidates = mode === 'circle'
      ? ['video/mp4', 'video/webm']
      : ['audio/mp4', 'audio/webm', 'audio/ogg'];
    const mime = this._pickMime(candidates);
    try {
      this.recorder = mime ? new MediaRecorder(stream, { mimeType: mime }) : new MediaRecorder(stream);
    } catch {
      stream.getTracks().forEach(t => t.stop());
      this._stream = null;
      alert(TC.I18n.t('microphone_error'));
      return;
    }
    this.recorder.ondataavailable = (e) => { if (e.data && e.data.size) this.chunks.push(e.data); };
    this.recorder.onstop = () => this._onRecordStop();
    this.recorder.start();
    this._startAt = Date.now();

    if (mode === 'circle') {
      const prev = document.getElementById('circle-preview');
      const pv = prev ? prev.querySelector('video') : null;
      if (prev && pv) {
        pv.srcObject = stream;
        prev.classList.remove('hidden');
      }
    }

    const btns = mode === 'circle' ? ['btn-video', 'm-btn-video'] : ['btn-voice', 'm-btn-voice'];
    btns.forEach(id => {
      const b = document.getElementById(id);
      if (!b) return;
      if (!b._iconHtml) b._iconHtml = b.innerHTML;
      b.classList.add('recording');
    });
    TC.UI.showToast(mode === 'circle'
      ? 'Идёт запись кружка… отпустите, чтобы отправить'
      : 'Идёт запись… отпустите, чтобы отправить');

    const tick = () => {
      const s = Math.round((Date.now() - this._startAt) / 1000);
      btns.forEach(id => {
        const b = document.getElementById(id);
        if (b) b.textContent = s + 'с';
      });
      if (mode === 'circle' && s >= 60) this.stopHold();
      if (mode === 'voice' && s >= 600) this.stopHold();
    };
    tick();
    this._timerInt = setInterval(tick, 250);
  },

  stopHold() {
    if (!this.recorder || this.recorder.state !== 'recording') return;
    this.recorder.stop(); // отправка случится в _onRecordStop
  },

  async _onRecordStop() {
    const duration = (Date.now() - this._startAt) / 1000;
    const mode = this._mode;
    const mime = (this.recorder && this.recorder.mimeType) || '';
    if (this._timerInt) {
      clearInterval(this._timerInt);
      this._timerInt = null;
    }
    ['btn-voice', 'm-btn-voice', 'btn-video', 'm-btn-video'].forEach(id => {
      const b = document.getElementById(id);
      if (b) {
        b.classList.remove('recording');
        if (b._iconHtml) b.innerHTML = b._iconHtml;
      }
    });
    const prev = document.getElementById('circle-preview');
    if (prev) {
      const pv = prev.querySelector('video');
      if (pv) pv.srcObject = null;
      prev.classList.add('hidden');
    }
    if (this._stream) {
      this._stream.getTracks().forEach(t => t.stop());
      this._stream = null;
    }
    this.recorder = null;
    this._mode = null;

    if (duration < 0.8) {
      this.chunks = [];
      TC.UI.showToast('Слишком короткая запись');
      return;
    }
    const isVideo = mode === 'circle';
    let blobType = (mime || (isVideo ? 'video/webm' : 'audio/webm')).split(';')[0].trim();
    const rawBlob = new Blob(this.chunks, { type: blobType });
    this.chunks = [];
    if (rawBlob.size === 0) {
      TC.UI.showToast('Запись получилась пустой — попробуйте ещё раз');
      return;
    }
    // Safari не всегда честно сообщает mimeType рекордера: смотрим первые
    // байты контейнера и называем файл правильно, иначе получатель
    // видит чёрный экран / 0:00 и не может проиграть запись.
    try {
      const head = new Uint8Array(await rawBlob.slice(0, 12).arrayBuffer());
      const tag4 = String.fromCharCode(...head.slice(4, 8));
      const tag0 = String.fromCharCode(...head.slice(0, 4));
      if (tag4 === 'ftyp') blobType = isVideo ? 'video/mp4' : 'audio/mp4';
      else if (tag0 === 'OggS') blobType = isVideo ? 'video/ogg' : 'audio/ogg';
      else if (head[0] === 0x1a && head[1] === 0x45 && head[2] === 0xdf && head[3] === 0xa3) blobType = isVideo ? 'video/webm' : 'audio/webm';
    } catch {}
    const ext = blobType.includes('mp4') ? (isVideo ? 'mp4' : 'm4a')
      : blobType.includes('ogg') ? 'ogg' : 'webm';
    const file = new File([rawBlob], (isVideo ? 'circle' : 'voice') + '.' + ext, { type: blobType });
    TC.UI.showToast(`Отправляю: ${blobType} · ${Math.round(rawBlob.size / 1024)} КБ`);
    await this.uploadFile(file, { duration: Math.round(duration) });
  },

  // Совместимость со старыми вызовами
  toggleVoice() {
    if (this.recorder && this.recorder.state === 'recording') this.stopHold();
    else this.startHold('voice');
  },
};
window.TC = TC;
