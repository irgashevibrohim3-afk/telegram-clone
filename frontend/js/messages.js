window.TC = window.TC || {};
TC.Messages = (function() {
  let messagesOffset = 0;
  let hasMore = true;
  let loading = false;
  let currentChatId = null;
  let replyTarget = null;
  let lastMarkedReadId = 0;
  let sending = false;
  let lastListSignature = '';
  let pendingUnreadId = null;
  const messageCache = new Map();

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
    replyBar: document.getElementById('reply-bar'),
    mReplyBar: document.getElementById('m-reply-bar'),
    replyText: document.getElementById('reply-text'),
    mReplyText: document.getElementById('m-reply-text'),
  };

  async function loadMessages(chatId, reset = true) {
    if (loading) return;
    if (chatId !== currentChatId) {
      lastMarkedReadId = 0;
      lastListSignature = '';
      clearReply();
      setSelectionMode(false);
    }
    currentChatId = chatId;
    if (reset) {
      messagesOffset = 0;
      hasMore = true;
      // Контейнеры НЕ очищаем заранее: раньше экран на секунду чернел/пустел,
      // пока шёл запрос. Очистка происходит при рендере свежих данных.
    }
    loading = true;
    try {
      const list = await TC.Api.get(`/messages?chat_id=${chatId}&limit=50&offset=${messagesOffset}`);
      if (reset) {
        const myId = TC.Storage.get('tc_user')?.id;
        const lastRead = (TC.Chat && TC.Chat.myLastReadId) || 0;
        const firstUnread = list.filter(m => m.sender_id !== myId && m.id > lastRead).sort((x, y) => x.id - y.id)[0];
        pendingUnreadId = firstUnread ? firstUnread.id : null;
      }
      const sig = JSON.stringify(list.map(m => [m.id, m.text, m.media_url, m.edited_at, m.deleted_for_all, m.read_count, m.is_pinned ? 1 : 0]));
      const alreadyRendered = reset && sig === lastListSignature && els.messages && els.messages.children.length > 0;
      if (!alreadyRendered) {
        renderMessages(list, reset);
        if (reset) lastListSignature = sig;
      }
      if (reset) {
        // Открытие чата — сразу к новым сообщениям внизу, даже если лента
        // не перерисовывалась (тот же чат открыли заново).
        [els.messages, els.mMessages].forEach(scrollBottomOf);
      }
      pendingUnreadId = null;
      maybeMarkRead(list);
      if (loadOutbox().length) flushOutbox();
      messagesOffset += list.length;
      hasMore = list.length === 50;
    } catch (err) {
      console.error(err);
    } finally {
      loading = false;
    }
  }

  function scrollBottomOf(container) {
    // Реально скроллится обёртка .messages-wrap, а не сама лента #messages —
    // раньше scrollTop ставился узлу, который не прокручивается.
    const wrap = container ? (container.closest('.messages-wrap') || container) : null;
    if (!wrap) return;
    const jump = () => { wrap.scrollTop = wrap.scrollHeight; };
    jump();
    requestAnimationFrame(jump);
    setTimeout(jump, 120);
  }

  function renderMessages(list, reset) {
    const containers = [];
    if (els.messages) containers.push(els.messages);
    if (els.mMessages) containers.push(els.mMessages);
    // Сначала заполняем кэш — чтобы цитата ответа нашла оригинал,
    // даже если список идёт от новых сообщений к старым.
    list.forEach(m => messageCache.set(m.id, { text: m.text || '', senderName: senderNameOf(m) }));
    // API отдаёт страницу от новых к старым — показываем по хронологии:
    // старые сверху, новые снизу (иначе новые сообщения «приходили сверху»).
    const sorted = [...list].sort((a, b) =>
      (new Date(a.created_at) - new Date(b.created_at)) || (a.id - b.id));
    containers.forEach(container => {
      if (reset) {
        container.innerHTML = '';
        sorted.forEach(m => {
          if (pendingUnreadId && m.id === pendingUnreadId) {
            const div = document.createElement('div');
            div.className = 'unread-divider';
            div.textContent = 'Непрочитанные сообщения';
            container.appendChild(div);
          }
          container.appendChild(createMessageEl(m));
        });
        scrollBottomOf(container);
      } else {
        // Подгрузка более старых сообщений: вставляем сверху и сохраняем
        // позицию прокрутки обёртки, чтобы лента не прыгала.
        const wrap = container.closest('.messages-wrap') || container;
        const prevHeight = wrap.scrollHeight;
        const prevTop = wrap.scrollTop;
        const frag = document.createDocumentFragment();
        sorted.forEach(m => frag.appendChild(createMessageEl(m)));
        container.insertBefore(frag, container.firstChild);
        wrap.scrollTop = prevTop + (wrap.scrollHeight - prevHeight);
      }
    });
  }

  function senderNameOf(m) {
    const user = TC.Storage.get('tc_user');
    const me = m.sender_id === (user ? user.id : null);
    return me ? '' : `${m.sender_first_name || ''} ${m.sender_last_name || ''}`.trim() || m.sender_username || '';
  }

  function maybeMarkRead(list) {
    // Открытый чат = сообщения прочитаны: помечаем последнее входящее,
    // сервер сдвигает last_read_message_id — счётчик непрочитанных
    // и бейдж на вкладке после этого сбрасываются (loadChats ниже).
    const user = TC.Storage.get('tc_user');
    const myId = user ? user.id : null;
    let latest = 0;
    (list || []).forEach(m => {
      if (!m.deleted_for_all && m.sender_id !== myId && m.id > latest) latest = m.id;
    });
    if (latest > lastMarkedReadId) {
      lastMarkedReadId = latest;
      markRead(latest).then(() => {
        if (TC.Chat && TC.Chat.loadChats) TC.Chat.loadChats();
      });
    }
  }

  function isStickerText(text) {
    const t = (text || '').trim();
    if (!t || t.length > 12) return false;
    return /^[\p{Extended_Pictographic}\p{Emoji_Modifier}\uFE0F\u200D]+$/u.test(t);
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

    let html = '<span class="select-check">✓</span>';
    if (m.reply_to_message_id) {
      const orig = messageCache.get(m.reply_to_message_id);
      const who = orig ? orig.senderName : senderName;
      const snippet = orig ? orig.text : (m.text || '');
      html += `<div class="reply-preview" data-reply-id="${m.reply_to_message_id}"><b>${TC.UI.escapeHtml(who)}</b>${TC.UI.escapeHtml(snippet.slice(0, 90))}</div>`;
    }
    if (m.text && !m.deleted_for_all && isStickerText(m.text)) {
      html += `<div class="sticker-message">${TC.UI.escapeHtml(m.text.trim())}</div>`;
    } else if (m.text && !m.deleted_for_all) {
      html += `<div class="message-bubble">${renderMarkdown(m.text)}</div>`;
    } else if (m.deleted_for_all) {
      html += `<div class="message-bubble">${TC.I18n.t('deleted_msg_placeholder')}</div>`;
    }
    if (m.media_url) {
      if (m.media_type === 'photo') html += `<img class="media-preview" src="${m.media_url}" alt="" />`;
      else if (m.media_type === 'video') html += (m.duration != null)
        ? `<span class="video-circle-wrap"><video class="media-preview video-circle" src="${m.media_url}" muted loop playsinline preload="metadata"></video><span class="video-sound-badge">🔇</span></span>`
        : `<video class="media-preview" controls src="${m.media_url}"></video>`;
      else if (m.media_type === 'voice' || m.media_type === 'audio') html += `<audio class="media-preview" controls preload="metadata" src="${m.media_url}"></audio>`;
      else if (m.media_type === 'sticker') html += `<img class="media-preview sticker-message" src="${m.media_url}" alt="" />`;
      else html += `<div class="file-msg"><div class="file-icon">📎</div><div class="file-name">${TC.UI.escapeHtml(m.media_file_name || 'file')}</div><div class="file-size">${(m.media_file_size / 1024 / 1024).toFixed(2)} МБ</div></div>`;
    }
    if (m.reactions && m.reactions.length) {
      html += `<div class="reactions">${m.reactions.map(r => `<div class="reaction-item${r.me ? ' me' : ''}">${r.emoji}<span class="reaction-count">${r.count}</span></div>`).join('')}</div>`;
    }
    html += `${m.is_pinned ? '<span class="pin-mark" title="Закреплённое сообщение">📌</span>' : ''}<div class="message-time">${time}</div>${status}`;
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

  // Точечное добавление/обновление одного сообщения — без перерисовки
  // всей ленты (раньше экран мигал тёмным при каждом сообщении).
  function appendMessage(m) {
    if (!m || m.chat_id !== currentChatId) return false;
    if (document.querySelector(`.message[data-message-id="${m.id}"]`)) return false;
    messageCache.set(m.id, { text: m.text || '', senderName: senderNameOf(m) });
    [els.messages, els.mMessages].forEach(container => {
      if (!container) return;
      container.appendChild(createMessageEl(m));
      scrollBottomOf(container);
    });
    lastListSignature = '';
    return true;
  }

  async function refreshMessageElement(id) {
    let fresh = null;
    try { fresh = await TC.Api.get(`/messages/${id}`); } catch {}
    document.querySelectorAll(`.message[data-message-id="${id}"]`).forEach(old => {
      if (!fresh) {
        old.remove();
        return;
      }
      messageCache.set(fresh.id, { text: fresh.text || '', senderName: senderNameOf(fresh) });
      old.replaceWith(createMessageEl(fresh));
    });
    if (fresh && !document.querySelector(`.message[data-message-id="${id}"]`)) appendMessage(fresh);
    lastListSignature = '';
  }

  async function refreshReadStates() {
    if (!currentChatId) return;
    try {
      const list = await TC.Api.get(`/messages?chat_id=${currentChatId}&limit=50&offset=0`);
      list.forEach(m => {
        document.querySelectorAll(`.message[data-message-id="${m.id}"] .message-status`).forEach(st => {
          st.className = `message-status ${m.read_count > 0 ? 'read' : 'delivered'}`;
          st.textContent = m.read_count > 0 ? '✓✓' : '✓';
        });
      });
    } catch {}
  }

  async function receiveLiveMessage(payload) {
    try {
      const m = await TC.Api.get(`/messages/${payload.message_id}`);
      if (appendMessage(m)) maybeMarkRead([m]);
    } catch {
      loadMessages(currentChatId);
    }
  }

  // === Офлайн-очередь сообщений: нет сети — положим и отправим позже ===
  const OUTBOX_KEY = 'tc_outbox';
  let flushingOutbox = false;
  function loadOutbox() {
    try { return JSON.parse(localStorage.getItem(OUTBOX_KEY) || '[]'); } catch { return []; }
  }
  function saveOutbox(q) {
    try { localStorage.setItem(OUTBOX_KEY, JSON.stringify(q)); } catch {}
  }
  function appendPendingBubble(text) {
    const div = document.createElement('div');
    div.className = 'message me pending';
    div.innerHTML = `<div class="message-bubble">${renderMarkdown(text)} <span class="pending-mark">⏳</span></div>`;
    [els.messages, els.mMessages].forEach(c => {
      if (c) {
        c.appendChild(div.cloneNode(true));
        scrollBottomOf(c);
      }
    });
  }
  async function flushOutbox() {
    if (flushingOutbox) return;
    flushingOutbox = true;
    try {
      let q = loadOutbox();
      while (q.length) {
        const item = q[0];
        try {
          const created = await TC.Api.post('/messages', {
            chat_id: item.chat_id,
            text: item.text,
            ...(item.reply_to_message_id ? { reply_to_message_id: item.reply_to_message_id } : {}),
          });
          appendMessage(created);
        } catch { break; }
        q = q.slice(1);
        saveOutbox(q);
      }
    } finally {
      flushingOutbox = false;
    }
  }
  window.addEventListener('online', () => flushOutbox());
  setInterval(() => {
    if (navigator.onLine && loadOutbox().length) flushOutbox();
  }, 15000);

  async function sendMessage(text, replyTo = null, media = null) {
    if (!currentChatId) return;
    // Защита от дублей: пока предыдущее сообщение не ушло (сервер спит —
    // запрос висит ~минуту), повторные клики/Enter игнорируем, иначе
    // при пробуждении сервера все они уйдут разом спамом.
    if (sending) return;
    sending = true;
    [els.send, els.mSend].forEach(b => { if (b) b.disabled = true; });
    const rid = replyTo || (replyTarget ? replyTarget.id : null);
    const payload = { chat_id: currentChatId, text };
    if (rid) payload.reply_to_message_id = rid;
    if (media) Object.assign(payload, media);
    try {
      const created = await TC.Api.post('/messages', payload);
      if (els.input) els.input.value = '';
      if (els.mInput) els.mInput.value = '';
      TC.Drafts.clear(currentChatId);
      clearReply();
      if (!appendMessage(created)) loadMessages(currentChatId);
      TC.WS.sendMessage(currentChatId, text, rid);
    } catch (err) {
      const isNetworkError = err && (err.name === 'TypeError' || err.status >= 500 || /failed to fetch|networkerror|load failed|server unavailable|http 502|http 503|http 504/i.test(err.message || ''));
      if (isNetworkError) {
        // Сеть недоступна: сообщение не теряем — в очередь и ⏳-пузырь
        const q = loadOutbox();
        q.push({ chat_id: currentChatId, text, reply_to_message_id: rid, ts: Date.now() });
        saveOutbox(q);
        clearReply();
        if (els.input) els.input.value = '';
        if (els.mInput) els.mInput.value = '';
        appendPendingBubble(text);
        TC.UI.showToast('Нет сети — сообщение отправится позже');
        return;
      }
      alert(err.message || TC.I18n.t('error_unknown'));
    } finally {
      sending = false;
      const hasText = !!((els.input && els.input.value.trim()) || (els.mInput && els.mInput.value.trim()));
      [els.send, els.mSend].forEach(b => { if (b) b.disabled = !hasText; });
    }
  }

  async function editMessage(id) {
    const cached = messageCache.get(id) || messageCache.get(Number(id));
    let oldText = cached ? cached.text : '';
    if (!oldText) {
      const m = document.querySelector(`.message[data-message-id="${id}"]`);
      const bubble = m ? m.querySelector('.message-bubble') : null;
      oldText = bubble ? bubble.textContent : '';
    }
    if (!oldText) {
      TC.UI.showToast('Нельзя изменить это сообщение');
      return;
    }
    const newText = prompt(TC.I18n.t('edit_message_caption'), oldText);
    if (newText === null || newText === oldText) return;
    try {
      await TC.Api.patch(`/messages/${id}`, { text: newText });
      refreshMessageElement(id);
    } catch (err) {
      alert(err.message || TC.I18n.t('error_unknown'));
    }
  }

  async function deleteMessage(id, forAll) {
    if (!confirm(forAll ? TC.I18n.t('delete_confirm_all') : TC.I18n.t('delete_confirm'))) return;
    try {
      await TC.Api.del(`/messages/${id}?for_all=${forAll}`);
      if (forAll) {
        refreshMessageElement(id);
      } else {
        document.querySelectorAll(`.message[data-message-id="${id}"]`).forEach(el => el.remove());
      }
    } catch (err) {
      alert(err.message || TC.I18n.t('error_unknown'));
    }
  }

  async function addReaction(id, emoji) {
    try {
      await TC.Api.post(`/messages/${id}/reactions`, { message_id: id, emoji });
      refreshMessageElement(id);
    } catch {}
  }

  async function markRead(id) {
    try { await TC.Api.post(`/messages/${id}/read`); } catch {}
  }

  async function pin(id) {
    const cid = currentChatId;
    if (!cid) return;
    try {
      const pins = await TC.Api.get(`/messages/pinned?chat_id=${cid}`);
      const isPinned = Array.isArray(pins) && pins.some(p => Number(p.id) === Number(id));
      if (isPinned) {
        await TC.Api.del(`/messages/${id}/pin`);
        TC.UI.showToast('Сообщение откреплено');
      } else {
        await TC.Api.post(`/messages/${id}/pin`, {});
        TC.UI.showToast('Сообщение закреплено 📌');
      }
      refreshMessageElement(id);
      if (TC.UI && TC.UI.showPinnedBar) TC.UI.showPinnedBar();
    } catch (err) {
      TC.UI.showToast(err.message || 'Не удалось закрепить');
    }
  }

  // === Множественный выбор сообщений ===
  const selectedIds = new Set();
  let selectionMode = false;

  function updateSelectionUI() {
    document.querySelectorAll('.selection-count').forEach(el => {
      el.textContent = `Выбрано: ${selectedIds.size}`;
    });
    const allOwn = selectedIds.size > 0 && [...selectedIds].every(id => {
      const el = document.querySelector(`.message[data-message-id="${id}"]`);
      return el && el.classList.contains('me');
    });
    document.querySelectorAll('[data-sel-action="delete-all"]').forEach(b => {
      b.style.display = (selectionMode && selectedIds.size > 0 && allOwn) ? '' : 'none';
    });
    document.querySelectorAll('[data-sel-action="pin"]').forEach(b => {
      b.style.display = (selectionMode && selectedIds.size === 1) ? '' : 'none';
    });
  }

  function setSelectionMode(on) {
    selectionMode = on;
    document.body.classList.toggle('selection-mode', on);
    ['selection-bar', 'm-selection-bar'].forEach(id => {
      document.getElementById(id)?.classList.toggle('hidden', !on);
    });
    if (!on) {
      selectedIds.clear();
      document.querySelectorAll('.message.selected').forEach(el => el.classList.remove('selected'));
    }
    updateSelectionUI();
  }

  function toggleSelect(id) {
    const numId = Number(id);
    if (selectedIds.has(numId)) selectedIds.delete(numId);
    else selectedIds.add(numId);
    document.querySelectorAll(`.message[data-message-id="${numId}"]`).forEach(el => {
      el.classList.toggle('selected', selectedIds.has(numId));
    });
    updateSelectionUI();
    if (selectionMode && !selectedIds.size) setSelectionMode(false);
  }

  function startSelection(id) {
    if (!selectionMode) setSelectionMode(true);
    if (id != null && !selectedIds.has(Number(id))) toggleSelect(id);
  }

  async function deleteSelected(forAll) {
    const ids = [...selectedIds].sort((a, b) => a - b);
    if (!ids.length) return;
    if (!confirm(forAll ? 'Удалить выбранные сообщения для всех?' : 'Удалить выбранные сообщения у себя?')) return;
    setSelectionMode(false);
    for (const id of ids) {
      try { await TC.Api.del(`/messages/${id}?for_all=${forAll}`); } catch {}
    }
    if (forAll) {
      for (const id of ids) refreshMessageElement(id);
    } else {
      ids.forEach(id => document.querySelectorAll(`.message[data-message-id="${id}"]`).forEach(el => el.remove()));
    }
    TC.UI.showToast(`Удалено: ${ids.length}`);
  }

  async function forwardSelected() {
    const ids = [...selectedIds].sort((a, b) => a - b);
    if (!ids.length) return;
    const target = prompt('Кому переслать? Введите @username:');
    if (!target || !target.trim()) return;
    const name = target.trim().replace(/^@+/, '');
    try {
      const users = await TC.Api.get(`/users/search?q=${encodeURIComponent(name)}`);
      const user = (users || []).find(u => (u.username || '').replace(/^@+/, '').toLowerCase() === name.toLowerCase())
        || (users && users[0]);
      if (!user) { TC.UI.showToast('Пользователь не найден'); return; }
      const chat = await TC.Api.post('/chats', { type: 'private', participant_ids: [user.id] });
      for (const id of ids) {
        const el = document.querySelector(`.message[data-message-id="${id}"]`);
        const cached = messageCache.get(id) || messageCache.get(Number(id));
        const payload = { chat_id: chat.id, forward_from_message_id: id, forward_from_chat_id: currentChatId };
        const img = el ? el.querySelector('img.media-preview') : null;
        const vid = el ? el.querySelector('video.media-preview') : null;
        const aud = el ? el.querySelector('audio.media-preview') : null;
        if (img) { payload.media_type = 'photo'; payload.media_url = img.getAttribute('src'); payload.text = ''; }
        else if (vid) { payload.media_type = 'video'; payload.media_url = vid.getAttribute('src'); payload.text = ''; }
        else if (aud) { payload.media_type = 'voice'; payload.media_url = aud.getAttribute('src'); payload.text = ''; }
        else payload.text = cached ? cached.text : '';
        await TC.Api.post('/messages', payload);
      }
      TC.UI.showToast(`Переслано: ${ids.length}`);
      setSelectionMode(false);
    } catch (err) {
      TC.UI.showToast(err.message || 'Не удалось переслать');
    }
  }

  function copySelected() {
    const ids = [...selectedIds].sort((a, b) => a - b);
    const texts = ids.map(id => {
      const c = messageCache.get(id) || messageCache.get(Number(id));
      return c ? c.text : '';
    }).filter(Boolean);
    if (!texts.length) { TC.UI.showToast('Нет текста для копирования'); return; }
    navigator.clipboard.writeText(texts.join('\n'))
      .then(() => { TC.UI.showToast('Скопировано: ' + texts.length); setSelectionMode(false); })
      .catch(() => TC.UI.showToast('Не удалось скопировать'));
  }

  async function forward(id) {
    const el = document.querySelector(`.message[data-message-id="${id}"]`);
    const cached = messageCache.get(id) || messageCache.get(Number(id));
    const target = prompt('Кому переслать? Введите @username:');
    if (!target || !target.trim()) return;
    const name = target.trim().replace(/^@+/, '');
    try {
      const users = await TC.Api.get(`/users/search?q=${encodeURIComponent(name)}`);
      const user = (users || []).find(u => (u.username || '').replace(/^@+/, '').toLowerCase() === name.toLowerCase())
        || (users && users[0]);
      if (!user) {
        TC.UI.showToast('Пользователь не найден');
        return;
      }
      const chat = await TC.Api.post('/chats', { type: 'private', participant_ids: [user.id] });
      const payload = {
        chat_id: chat.id,
        forward_from_message_id: id,
        forward_from_chat_id: currentChatId,
      };
      const img = el ? el.querySelector('img.media-preview') : null;
      const vid = el ? el.querySelector('video.media-preview') : null;
      const aud = el ? el.querySelector('audio.media-preview') : null;
      if (img) {
        payload.media_type = 'photo';
        payload.media_url = img.getAttribute('src');
        payload.text = '';
      } else if (vid) {
        payload.media_type = 'video';
        payload.media_url = vid.getAttribute('src');
        payload.text = '';
      } else if (aud) {
        payload.media_type = 'voice';
        payload.media_url = aud.getAttribute('src');
        payload.text = '';
      } else {
        payload.text = cached ? cached.text : '';
      }
      await TC.Api.post('/messages', payload);
      TC.UI.showToast('Переслано');
    } catch (err) {
      TC.UI.showToast(err.message || 'Не удалось переслать');
    }
  }

  async function copy(id) {
    const m = document.querySelector(`.message[data-message-id="${id}"]`);
    if (!m) return;
    const text = m.innerText;
    navigator.clipboard.writeText(text).then(() => TC.UI.showToast(TC.I18n.t('copied')));
  }

  function setReplyBar() {
    const label = replyTarget ? `Ответ ${replyTarget.sender || ''}: ${replyTarget.text.slice(0, 80)}` : '';
    if (els.replyBar) {
      els.replyBar.classList.toggle('hidden', !replyTarget);
      if (els.replyText) els.replyText.textContent = label;
    }
    if (els.mReplyBar) {
      els.mReplyBar.classList.toggle('hidden', !replyTarget);
      if (els.mReplyText) els.mReplyText.textContent = label;
    }
  }

  function clearReply() {
    replyTarget = null;
    setReplyBar();
  }

  function replyTo(id) {
    const orig = messageCache.get(id);
    let text = orig ? orig.text : '';
    let who = orig ? orig.senderName : '';
    if (!text) {
      const el = document.querySelector(`.message[data-message-id="${id}"] .message-bubble`);
      text = el ? el.textContent : '';
    }
    replyTarget = { id, text, sender: who };
    setReplyBar();
    const mobileLayout = window.innerWidth <= 900
      || (window.innerWidth <= 1100 && window.matchMedia && window.matchMedia('(pointer: coarse)').matches);
    const input = mobileLayout ? (els.mInput || els.input) : (els.input || els.mInput);
    if (input) input.focus();
  }

  function openLightbox(src) {
    let lb = document.getElementById('lightbox');
    if (!lb) {
      lb = document.createElement('div');
      lb.id = 'lightbox';
      lb.className = 'lightbox hidden';
      lb.innerHTML = '<img alt="" />';
      lb.addEventListener('click', () => lb.classList.add('hidden'));
      document.body.appendChild(lb);
    }
    lb.querySelector('img').src = src;
    lb.classList.remove('hidden');
  }

  // === Панель эмодзи и стикеров ===
  const EMOJIS = ['😀', '😁', '😂', '🤣', '😃', '😄', '😅', '😆', '😉', '😊', '😋', '😎', '😍', '😘', '🥰', '😗', '🙂', '🤗', '🤩', '🤔', '😐', '🙄', '😏', '😣', '😥', '😮', '😪', '🥱', '😴', '😌', '😛', '😜', '😝', '🤪', '😒', '😞', '😔', '😟', '😕', '🙁', '☹️', '😖', '😩', '🥺', '😢', '😭', '😤', '😠', '😡', '🤬', '😳', '🥵', '🥶', '😱', '😨', '😰', '🤫', '🤭', '🥴', '😵', '🤢', '😷', '🤒', '🤕', '🤑', '🤠', '🤡', '😈', '👿', '💀', '👻', '👽', '🤖', '👍', '👎', '👏', '🙏', '🔥', '❤️', '💯', '🎉', '🎂', '🌹', '💔', '💕', '💖', '💘', '✨', '⭐', '🌟'];
  // Большая встроенная библиотека стикеров по группам (эмодзи-картинки).
  const STICKER_GROUPS = [
    { label: 'Смайлы', items: ['😀', '😁', '😂', '🤣', '😃', '😄', '😅', '😆', '😉', '😊', '😋', '😎', '😍', '😘', '🥰', '😗', '😙', '😚', '🙂', '🤗', '🤩', '🤔', '🤨', '😐', '😑', '😶', '🙄', '😏', '😣', '😥', '😮', '🤐', '😯', '😪', '😫', '🥱', '😴', '😌', '😛', '😜', '😝', '🤪', '😒', '😞', '😔', '😟', '😕', '🙁', '☹️', '😖', '😩', '🥺', '😢', '😭', '😤', '😠', '😡', '🤬', '🤯', '😳', '🥵', '🥶', '😱', '😨', '😰', '😓', '🤫', '🤭', '🫢', '🫣', '🥴', '😵', '🤮', '🤢', '🤧', '😷', '🤒', '🤕', '🤑', '🤠', '🤡', '🤥', '🥸', '😈', '👿', '👹', '👺', '💀', '☠️', '👻', '👽', '👾', '🤖', '💩', '😺', '😸', '😹', '😻', '😼', '😽', '🙀', '😿', '😾'] },
    { label: 'Жесты и люди', items: ['👋', '🤚', '🖐️', '✋', '🖖', '👌', '🤌', '🤏', '✌️', '🤞', '🫰', '🤟', '🤘', '🤙', '👈', '👉', '👆', '👇', '☝️', '👍', '👎', '👊', '✊', '🤛', '🤜', '👏', '🙌', '🫶', '👐', '🤲', '🤝', '🙏', '✍️', '💪', '🦾', '🦿', '🦵', '🦶', '👂', '🦻', '👃', '🧠', '🫀', '🫁', '🦷', '🦴', '👀', '👁️', '👅', '👄', '🫦', '💋', '👶', '🧒', '👦', '👧', '🧑', '👨', '👩', '🧓', '👴', '👵', '🙍', '🙎', '🙅', '🙆', '💁', '🙋', '🧏', '🙇', '🤦', '🤷', '👮', '🕵️', '💂', '🥷', '👷', '🧑‍⚕️', '👩‍⚕️', '👨‍⚕️', '🧑‍🎓', '👩‍🎓', '👨‍🎓', '🧑‍🏫'] },
    { label: 'Сердечки и эмоции', items: ['❤️', '🧡', '💛', '💚', '💙', '💜', '🖤', '🤍', '🤎', '💔', '❣️', '💕', '💞', '💓', '💗', '💖', '💘', '💝', '💟', '♥️', '💯', '💢', '💥', '💫', '💦', '💨', '🕳️', '💬', '🗨️', '🗯️', '💭', '💤', '👁️‍🗨️'] },
    { label: 'Животные', items: ['🐶', '🐱', '🐭', '🐹', '🐰', '🦊', '🐻', '🐼', '🐻‍❄️', '🐨', '🐯', '🦁', '🐮', '🐷', '🐽', '🐸', '🐵', '🙈', '🙉', '🙊', '🐒', '🐔', '🐧', '🐦', '🐤', '🦆', '🦅', '🦉', '🦇', '🐺', '🐗', '🐴', '🦄', '🐝', '🪱', '🐛', '🦋', '🐌', '🐞', '🐜', '🦟', '🦗', '🕷️', '🦂', '🐢', '🐍', '🦎', '🦖', '🦕', '🐙', '🦑', '🦐', '🦞', '🦀', '🐡', '🐠', '🐟', '🐬', '🐳', '🐋', '🦈', '🐊', '🐅', '🐆', '🦓', '🦍', '🦧', '🐘', '🦛', '🦏', '🐪', '🐫', '🦒', '🦘', '🦬', '🐃', '🐂', '🐄', '🐎', '🐖', '🐏', '🐑', '🦙', '🐐', '🦌', '🐕', '🐩', '🐈', '🐈‍⬛', '🦮', '🐾'] },
    { label: 'Еда', items: ['🍏', '🍎', '🍐', '🍊', '🍋', '🍌', '🍉', '🍇', '🍓', '🫐', '🍒', '🍑', '🥭', '🍍', '🥥', '🥝', '🍅', '🍆', '🥑', '🥦', '🥒', '🌶️', '🫑', '🌽', '🥕', '🧄', '🧅', '🥔', '🍠', '🍯', '🍞', '🧀', '🥚', '🍳', '🧈', '🥞', '🧇', '🥓', '🥩', '🍗', '🍖', '🌭', '🍔', '🍟', '🍕', '🥪', '🥙', '🧆', '🌮', '🌯', '🫔', '🥗', '🥘', '🫕', '🍝', '🍜', '🍲', '🍛', '🍣', '🍱', '🥟', '🦪', '🍤', '🍦', '🍧', '🍨', '🍩', '🍪', '🎂', '🍰', '🧁', '🥧', '🍫', '🍬', '🍭', '🍮', '🍼', '🥛', '☕', '🫖', '🍵', '🧃', '🥤', '🍺', '🍷', '🍸', '🍹', '🍾', '🥂'] },
    { label: 'Предметы и праздник', items: ['⚽', '🏀', '🏈', '⚾', '🥎', '🎾', '🎱', '🪀', '🏓', '🏸', '🥊', '🥋', '🎯', '🎮', '🕹️', '🎲', '🎰', '🧸', '🪅', '🪆', '🎈', '🎉', '🎊', '🎁', '🎀', '🪩', '🪄', '🧨', '✨', '🎆', '🎇', '🌟', '⭐', '💫', '⚡', '🔥', '💥', '☄️', '🌈', '☀️', '🌙', '🌊', '❄️', '☃️', '⛄', '🔮', '📚', '✏️', '📌', '📎', '✂️', '🔑', '💡', '💰', '💎', '👑', '🎩', '👓', '🕶️', '👜', '🎒', '☂️', '🌂', '🚗', '✈️', '🚀', '🛸', '🏠', '🏰', '⛺', '🏝️', '🌋', '🗽', '🗼', '🏔️', '🏙️', '🌇', '🌆', '🌃', '🌉', '🌁', '🌌', '🌠', '🎡', '🎢', '🎠', '⛲', '⛴️', '🚢', '⚓', '🛟', '🧲', '🧪', '🧬', '🔬', '🔭', '📡', '💉', '🩹', '🩺', '⚰️', '🪦', '🧱', '🔨', '⚒️', '🛠️', '⛏️', '🔧', '🪓', '🗡️', '⚔️', '🔫', '🛡️', '🚿', '🛁', '🛋️', '🛏️', '🚪', '🪑', '🪟', '🧹', '🧺', '🧻', '🚽', '🚰', '🛀', '🧼', '🪥', '🪒', '🧴', '🧷', '🧽', '🪣'] },
  ];

  function buildEmojiPanel(panel, mobile) {
    if (!panel) return;
    panel.innerHTML = '';
    const mkLabel = (txt) => {
      const d = document.createElement('div');
      d.className = 'emoji-panel-label';
      d.textContent = txt;
      panel.appendChild(d);
    };
    mkLabel('Эмодзи — вставить в текст');
    EMOJIS.forEach(e => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'emoji-btn';
      b.textContent = e;
      b.addEventListener('click', () => {
        const input = mobile ? els.mInput : els.input;
        if (!input) return;
        input.value += e;
        input.dispatchEvent(new Event('input', { bubbles: true }));
        input.focus();
      });
      panel.appendChild(b);
    });
    STICKER_GROUPS.forEach(group => {
      mkLabel(group.label + ' — отправить сразу');
      group.items.forEach(e => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'sticker-btn';
        b.textContent = e;
        b.addEventListener('click', () => sendMessage(e));
        panel.appendChild(b);
      });
    });
    // Свой стикер: любая картинка из телефона/компьютера уходит
    // сообщением-стикером и хранится в базе (media_type=sticker).
    mkLabel('Свои картинки');
    const own = document.createElement('button');
    own.type = 'button';
    own.className = 'sticker-btn';
    own.textContent = '🖼️';
    own.title = 'Отправить свою картинку стикером';
    own.addEventListener('click', () => {
      const inp = document.createElement('input');
      inp.type = 'file';
      inp.accept = 'image/*';
      inp.onchange = async () => {
        const f = inp.files && inp.files[0];
        if (!f || !currentChatId) return;
        const fd = new FormData();
        fd.append('file', f);
        try {
          const res = await TC.Api.post('/media/upload', fd);
          await TC.Api.post('/messages', {
            chat_id: currentChatId,
            media_type: 'sticker',
            media_url: res.media_url,
            media_file_name: res.media_file_name,
            media_file_size: res.media_file_size,
            mime_type: res.mime_type,
          });
          loadMessages(currentChatId);
        } catch (err) {
          alert(err.message || TC.I18n.t('error_unknown'));
        }
      };
      inp.click();
    });
    panel.appendChild(own);
  }

  function toggleEmojiPanel(mobile) {
    const panel = document.getElementById(mobile ? 'm-emoji-panel' : 'emoji-panel');
    const other = document.getElementById(mobile ? 'emoji-panel' : 'm-emoji-panel');
    if (other) other.classList.add('hidden');
    if (panel) panel.classList.toggle('hidden');
  }

  // Инициализация: панели, отмена ответа, клики по сообщениям (цитата/фото)
  buildEmojiPanel(document.getElementById('emoji-panel'), false);
  buildEmojiPanel(document.getElementById('m-emoji-panel'), true);
  document.getElementById('btn-emoji')?.addEventListener('click', () => toggleEmojiPanel(false));
  document.getElementById('m-btn-emoji')?.addEventListener('click', () => toggleEmojiPanel(true));
  document.getElementById('btn-reply-cancel')?.addEventListener('click', clearReply);
  document.querySelectorAll('[data-sel-action]').forEach(btn => {
    btn.addEventListener('click', async () => {
      const op = btn.dataset.selAction;
      if (op === 'cancel') setSelectionMode(false);
      else if (op === 'forward') await forwardSelected();
      else if (op === 'copy') copySelected();
      else if (op === 'pin') {
        const only = [...selectedIds][0];
        if (only != null) {
          await pin(only);
          setSelectionMode(false);
        }
      } else if (op === 'delete') await deleteSelected(false);
      else if (op === 'delete-all') await deleteSelected(true);
    });
  });
  document.getElementById('m-btn-reply-cancel')?.addEventListener('click', clearReply);
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    document.getElementById('lightbox')?.classList.add('hidden');
    clearReply();
    setSelectionMode(false);
  });
  [els.messages, els.mMessages].forEach(container => {
    if (!container) return;
    container.addEventListener('click', (e) => {
      if (selectionMode) {
        const msgEl = e.target.closest ? e.target.closest('.message') : null;
        if (msgEl) toggleSelect(msgEl.dataset.messageId);
        return;
      }
      const prev = e.target.closest ? e.target.closest('.reply-preview') : null;
      if (prev) {
        const target = document.querySelector(`.message[data-message-id="${prev.dataset.replyId}"]`);
        if (target) {
          target.scrollIntoView({ behavior: 'smooth', block: 'center' });
          target.classList.add('flash');
          setTimeout(() => target.classList.remove('flash'), 1300);
        }
        return;
      }
      if (e.target.tagName === 'VIDEO' && e.target.classList.contains('video-circle')) {
        // Клик по кружку: включить/выключить звук (как в Telegram)
        const v = e.target;
        v.muted = !v.muted;
        if (!v.muted) v.play().catch(() => {});
        const badge = v.parentElement ? v.parentElement.querySelector('.video-sound-badge') : null;
        if (badge) badge.textContent = v.muted ? '🔇' : '🔊';
        return;
      }
      if (e.target.tagName === 'IMG' && e.target.classList.contains('media-preview')) {
        openLightbox(e.target.src);
      }
    });
  });

  // Видеокружки играют, только когда видны на экране
  if ('IntersectionObserver' in window) {
    const circleObserver = new IntersectionObserver((entries) => {
      entries.forEach(en => {
        const v = en.target;
        if (en.isIntersecting) {
          v.play().catch(() => {});
        } else {
          v.pause();
        }
      });
    }, { threshold: 0.4 });
    const observeCircles = () => {
      document.querySelectorAll('video.video-circle:not([data-observed])').forEach(v => {
        v.dataset.observed = '1';
        circleObserver.observe(v);
      });
    };
    [els.messages, els.mMessages].forEach(c => {
      if (c) new MutationObserver(observeCircles).observe(c, { childList: true, subtree: true });
    });
    observeCircles();
  }

  function scrollToBottom() {
    [els.messages, els.mMessages].forEach(scrollBottomOf);
  }

  return {
    loadMessages,
    sendMessage,
    editMessage,
    edit: editMessage,
    deleteMessage,
    addReaction,
    markRead,
    pin,
    forward,
    appendMessage,
    refreshMessageElement,
    refreshReadStates,
    receiveLiveMessage,
    copy,
    replyTo,
    startSelection,
    scrollToBottom,
    messagesOffset: { get() { return messagesOffset; }, set(v) { messagesOffset = v; } },
    hasMore: { get() { return hasMore; } },
    loading: { get() { return loading; } }
  };
})();
window.TC = TC;
