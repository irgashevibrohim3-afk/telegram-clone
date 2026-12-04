window.TC = window.TC || {};
TC.Messages = (function() {
  let messagesOffset = 0;
  let hasMore = true;
  let loading = false;
  let currentChatId = null;

  const els = {
    messages: document.getElementById('messages'),
    mMessages: document.getElementById('m-messages'),
    input: document.getElementById('message-input'),
    mInput: document.getElementById('m-message-input'),
    send: document.getElementById('btn-send'),
    mSend: document.getElementById('m-btn-send'),
    typing: document.getElementById('typing-indicator'),
    mTyping: document.getElementById('m-typing-indicator'),
    pinned: document.getElementById('pinned-bar'),
    mPinned: document.getElementById('m-pinned-bar'),
    pinnedText: document.getElementById('pinned-text'),
    mPinnedText: document.getElementById('m-pinned-text'),
    closePinned: document.getElementById('btn-close-pinned'),
    mClosePinned: document.getElementById('m-btn-close-pinned'),
  };

  async function loadMessages(chatId, reset = true) {
    if (loading) return;
    currentChatId = chatId;
    if (reset) {
      messagesOffset = 0;
      hasMore = true;
      document.getElementById('messages')?.replaceChildren();
      document.getElementById('m-messages')?.replaceChildren();
    }
    loading = true;
    try {
      const list = await TC.Api.get(`/messages?chat_id=${chatId}&limit=50&offset=${messagesOffset}`);
      renderMessages(list, reset);
      messagesOffset += list.length;
      hasMore = list.length === 50;
    } catch (err) {
      console.error(err);
    } finally {
      loading = false;
    }
  }

  function renderMessages(list, reset) {
    const containers = [];
    if (els.messages) containers.push(els.messages);
    if (els.mMessages) containers.push(els.mMessages);
    containers.forEach(container => {
      if (reset) container.innerHTML = '';
      list.forEach(m => container.appendChild(createMessageEl(m)));
      container.scrollTop = container.scrollHeight;
    });
  }

  function createMessageEl(m) {
    const div = document.createElement('div');
    const user = TC.Storage.get('tc_user');
    const me = m.sender_id === (user ? user.id : null);
    div.className = `message ${me ? 'me' : 'other'} ${m.deleted_for_all ? 'deleted' : ''} ${m.edited_at ? 'edited' : ''}`;
    div.dataset.messageId = m.id;
    const senderName = me ? '' : `${m.sender_first_name || ''} ${m.sender_last_name || ''}`.trim() || m.sender_username || '';
    const time = new Date(m.created_at).toLocaleTimeString(TC.I18n.current === 'ru' ? 'ru-RU' : 'en-US', { hour: '2-digit', minute: '2-digit' });
    const status = me ? `<span class="message-status ${m.read_count > 0 ? 'read' : 'delivered'}">✓${m.read_count > 0 ? '✓' : ''}</span>` : '';

    let html = '';
    if (m.reply_to_message_id) {
      html += `<div class="reply-preview"><b>${TC.UI.escapeHtml(senderName)}</b>${TC.UI.escapeHtml(m.text || '')}</div>`;
    }
    if (m.text && !m.deleted_for_all) {
      html += `<div class="message-bubble">${renderMarkdown(m.text)}</div>`;
    } else if (m.deleted_for_all) {
      html += `<div class="message-bubble">${TC.I18n.t('deleted_msg_placeholder')}</div>`;
    }
    if (m.media_url) {
      if (m.media_type === 'photo') html += `<img class="media-preview" src="${m.media_url}" />`;
      else if (m.media_type === 'video') html += `<video class="media-preview" controls src="${m.media_url}"></video>`;
      else html += `<div class="file-msg"><div class="file-icon">📎</div><div class="file-name">${TC.UI.escapeHtml(m.media_file_name || 'file')}</div><div class="file-size">${(m.media_file_size / 1024 / 1024).toFixed(2)} МБ</div></div>`;
    }
    if (m.reactions && m.reactions.length) {
      html += `<div class="reactions">${m.reactions.map(r => `<div class="reaction-item${r.me ? ' me' : ''}">${r.emoji}<span class="reaction-count">${r.count}</span></div>`).join('')}</div>`;
    }
    html += `<div class="message-time">${time}</div>${status}`;
    div.innerHTML = html;
    return div;
  }

  function renderMarkdown(text) {
    let out = text
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
      .replace(/\*(.+?)\*/g, '<em>$1</em>')
      .replace(/`(.+?)`/g, '<code>$1</code>')
      .replace(/\[(.+?)\]\((https?:\/\/[^\s]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>')
      .replace(/\n/g, '<br>');
    return out;
  }

  async function sendMessage(text, replyTo = null, media = null) {
    if (!currentChatId) return;
    const payload = { chat_id: currentChatId, text };
    if (replyTo) payload.reply_to_message_id = replyTo;
    if (media) Object.assign(payload, media);
    try {
      await TC.Api.post('/messages', payload);
      if (els.input) els.input.value = '';
      if (els.mInput) els.mInput.value = '';
      TC.Drafts.clear(currentChatId);
      loadMessages(currentChatId);
      TC.WS.sendMessage(currentChatId, text, replyTo);
    } catch (err) {
      alert(err.message || TC.I18n.t('error_unknown'));
    }
  }

  async function editMessage(id) {
    const m = document.querySelector(`.message[data-message-id="${id}"]`);
    if (!m) return;
    const bubble = m.querySelector('.message-bubble');
    const oldText = bubble ? bubble.textContent : '';
    const newText = prompt(TC.I18n.t('edit_message_caption'), oldText);
    if (newText === null || newText === oldText) return;
    try {
      await TC.Api.patch(`/messages/${id}`, { text: newText });
      loadMessages(currentChatId);
    } catch (err) {
      alert(err.message || TC.I18n.t('error_unknown'));
    }
  }

  async function deleteMessage(id, forAll) {
    if (!confirm(forAll ? TC.I18n.t('delete_confirm_all') : TC.I18n.t('delete_confirm'))) return;
    try {
      await TC.Api.del(`/messages/${id}?for_all=${forAll}`);
      loadMessages(currentChatId);
    } catch (err) {
      alert(err.message || TC.I18n.t('error_unknown'));
    }
  }

  async function addReaction(id, emoji) {
    try {
      await TC.Api.post(`/messages/${id}/reactions`, { message_id: id, emoji });
      loadMessages(currentChatId);
    } catch {}
  }

  async function markRead(id) {
    try { await TC.Api.post(`/messages/${id}/read`); } catch {}
  }

  async function pin(id) {
    try { await TC.Api.post(`/messages/${id}/pin`); loadMessages(currentChatId); } catch {}
  }

  async function copy(id) {
    const m = document.querySelector(`.message[data-message-id="${id}"]`);
    if (!m) return;
    const text = m.innerText;
    navigator.clipboard.writeText(text).then(() => TC.UI.showToast(TC.I18n.t('copied')));
  }

  function replyTo(id) {
    const m = document.querySelector(`.message[data-message-id="${id}"]`);
    if (!m) return;
    const input = els.input || els.mInput;
    if (!input) return;
    input.focus();
    TC.UI.showToast(TC.I18n.t('reply_to') + ' ' + id);
  }

  function scrollToBottom() {
    [els.messages, els.mMessages].forEach(c => { if (c) c.scrollTop = c.scrollHeight; });
  }

  return {
    loadMessages,
    sendMessage,
    editMessage,
    deleteMessage,
    addReaction,
    markRead,
    pin,
    copy,
    replyTo,
    scrollToBottom,
    messagesOffset: { get() { return messagesOffset; }, set(v) { messagesOffset = v; } },
    hasMore: { get() { return hasMore; } },
    loading: { get() { return loading; } }
  };
})();
window.TC = TC;
