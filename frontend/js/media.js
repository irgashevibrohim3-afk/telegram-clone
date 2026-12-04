window.TC = window.TC || {};
TC.Media = {
  recorder: null,
  chunks: [],
  init() {
    ['btn-attach', 'm-btn-attach', 'btn-attach-file'].forEach(id => {
      const el = document.getElementById(id);
      if (el) el.addEventListener('click', () => this.pickFile());
    });
    ['btn-voice', 'm-btn-voice'].forEach(id => {
      const el = document.getElementById(id);
      if (el) el.addEventListener('click', () => this.toggleVoice());
    });
  },
  async pickFile() {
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
  async uploadFile(file) {
    const maxSize = 100 * 1024 * 1024;
    if (file.size > maxSize) {
      alert(TC.I18n.t('file_too_large'));
      return;
    }
    const fd = new FormData();
    fd.append('file', file);
    TC.UI.showToast(TC.I18n.t('upload_progress'));
    try {
      const res = await TC.Api.post('/media/upload', fd);
      const chatId = TC.Chat.currentChatId;
      const mediaType = file.type.startsWith('image') ? 'photo' :
                        file.type.startsWith('video') ? 'video' :
                        file.type.startsWith('audio') ? 'voice' : 'file';
      await TC.Api.post('/messages', {
        chat_id: chatId,
        text: '',
        media_type: mediaType,
        media_url: res.media_url,
        media_file_name: res.media_file_name,
        media_file_size: res.media_file_size,
        mime_type: res.mime_type
      });
      TC.Drafts.clear(chatId);
      TC.Messages.loadMessages(chatId);
    } catch (err) {
      alert(err.message || TC.I18n.t('error_unknown'));
    }
  },
  toggleVoice() {
    if (this.recorder && this.recorder.state === 'recording') {
      this.stopVoice();
    } else {
      this.startVoice();
    }
  },
  async startVoice() {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      this.recorder = new MediaRecorder(stream);
      this.chunks = [];
      this.recorder.ondataavailable = (e) => this.chunks.push(e.data);
      this.recorder.start();
      document.getElementById('btn-voice')?.classList.add('recording');
      document.getElementById('m-btn-voice')?.classList.add('recording');
      TC.UI.showToast(TC.I18n.t('recording'));
      setTimeout(() => this.stopVoice(), 10 * 60 * 1000);
    } catch {
      alert(TC.I18n.t('microphone_error'));
    }
  },
  stopVoice() {
    if (!this.recorder) return;
    this.recorder.stop();
    document.getElementById('btn-voice')?.classList.remove('recording');
    document.getElementById('m-btn-voice')?.classList.remove('recording');
    this.recorder.onstop = async () => {
      const blob = new Blob(this.chunks, { type: 'audio/ogg' });
      const file = new File([blob], 'voice.ogg', { type: 'audio/ogg' });
      await this.uploadFile(file);
      const stream = this.recorder.stream;
      stream.getTracks().forEach(t => t.stop());
      this.recorder = null;
    };
  }
};
window.TC = TC;
