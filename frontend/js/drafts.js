window.TC = window.TC || {};
TC.Drafts = {
  inputs: {},
  init(inputId) {
    this.inputs[TC.Chat.currentChatId] = document.getElementById(inputId);
    const el = this.inputs[TC.Chat.currentChatId];
    if (!el) return;
    el.value = TC.Drafts.getDraft(TC.Chat.currentChatId);
    el.addEventListener('input', () => TC.Drafts.save(TC.Chat.currentChatId, el.value));
  },
  save(chatId, text) {
    TC.Storage.saveDraft(chatId, text);
  },
  renderDraft(chatId) {
    const input = this.inputs[chatId] || document.getElementById('message-input') || document.getElementById('m-message-input');
    if (!input) return;
    input.value = TC.Storage.getDraft(chatId, '');
  },
  clear(chatId) {
    TC.Storage.clearDraft(chatId);
    const input = this.inputs[chatId] || document.getElementById('message-input') || document.getElementById('m-message-input');
    if (input) input.value = '';
  }
};
window.TC = TC;
