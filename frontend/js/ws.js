window.TC = window.TC || {};
TC.WS = (function() {
  let ws = null;
  let reconnectTimer = null;
  let reconnectAttempts = 0;
  let heartbeatTimer = null;
  let toastTimer = null;
  let disconnectedSince = 0;
  const queue = [];

  function wsUrl() {
    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    return `${proto}//${window.location.host}/ws?token=${TC.Api.getToken() || ''}`;
  }

  function connect() {
    if (!TC.Api.getToken()) return;
    try {
      ws = new WebSocket(wsUrl());
      ws.onopen = () => {
        reconnectAttempts = 0;
        disconnectedSince = 0;
        if (toastTimer) {
          clearTimeout(toastTimer);
          toastTimer = null;
        }
        startHeartbeat();
        while (queue.length) ws.send(queue.shift());
      };
      ws.onmessage = (e) => {
        try {
          const msg = JSON.parse(e.data);
          TC.WS.handleEvent(msg);
        } catch {}
      };
      ws.onclose = () => {
        ws = null;
        stopHeartbeat();
        scheduleReconnect();
      };
      ws.onerror = () => { ws.close(); };
    } catch {
      scheduleReconnect();
    }
  }

  function startHeartbeat() {
    stopHeartbeat();
    // Пинг каждые 25 секунд: прокси (Render/Cloudflare) рвут простаивающие
    // WebSocket-соединения — без heartbeat были циклы «потеряно → реконнект».
    heartbeatTimer = setInterval(() => {
      if (ws && ws.readyState === WebSocket.OPEN) {
        try { ws.send(JSON.stringify({ type: 'ping', payload: {} })); } catch {}
      }
    }, 25000);
  }

  function stopHeartbeat() {
    if (heartbeatTimer) {
      clearInterval(heartbeatTimer);
      heartbeatTimer = null;
    }
  }

  function scheduleReconnect() {
    if (reconnectTimer) clearTimeout(reconnectTimer);
    if (!disconnectedSince) disconnectedSince = Date.now();
    reconnectAttempts++;
    const delay = Math.min(1000 * Math.pow(2, reconnectAttempts - 1), 15000);
    reconnectTimer = setTimeout(connect, delay);
    // Тост — только если отключение затянулось дольше 20 секунд и один раз
    // за эпизод: короткие обрывы переподключаются молча, без спама на экране.
    if (toastTimer) clearTimeout(toastTimer);
    const wait = Math.max(0, 20000 - (Date.now() - disconnectedSince));
    toastTimer = setTimeout(() => {
      if (!ws) TC.UI.showToast(TC.I18n.t('connection_lost'));
    }, wait);
  }

  function send(raw) {
    if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(raw));
    else queue.push(JSON.stringify(raw));
  }

  function joinChat(chatId) {
    send({ type: 'join_chat', payload: { chat_id: chatId } });
  }

  function sendTyping(chatId, typing = true) {
    send({ type: 'typing', payload: { chat_id: chatId, typing } });
  }

  function sendMessage(chatId, text, replyTo) {
    send({ type: 'send_message', payload: { chat_id: chatId, text, reply_to_message_id: replyTo } });
  }

  function sendCallSignal(type, payload) {
    send({ type, payload });
  }

  // Вернулись на вкладку или появилась сеть — подключаемся сразу, не ждём таймер
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && !ws && TC.Api.getToken()) {
      if (reconnectTimer) {
        clearTimeout(reconnectTimer);
        reconnectTimer = null;
      }
      connect();
    }
  });
  window.addEventListener('online', () => {
    if (!ws && TC.Api.getToken()) {
      if (reconnectTimer) {
        clearTimeout(reconnectTimer);
        reconnectTimer = null;
      }
      connect();
    }
  });

  function handleEvent(msg) {
    switch (msg.type) {
      case 'new_message':
        if (msg.payload.chat_id === TC.Chat.currentChatId && TC.Messages.receiveLiveMessage) {
          TC.Messages.receiveLiveMessage(msg.payload);
        }
        TC.Notifications.playSound();
        TC.Notifications.showNotification(msg.payload.sender_name || TC.I18n.t('notification_title'), msg.payload.text || TC.I18n.t('notification_body'));
        TC.Chat.loadChats();
        if (msg.payload.chat_id !== TC.Chat.currentChatId && TC.Notifications.showBanner) {
          TC.Notifications.showBanner(
            msg.payload.sender_name || TC.I18n.t('app_name'),
            msg.payload.text || '📎 Вложение',
            msg.payload.chat_id
          );
        }
        break;
      case 'message_edited':
      case 'message_deleted':
      case 'reaction_updated':
        if (msg.payload.chat_id === TC.Chat.currentChatId && TC.Messages.refreshMessageElement) {
          TC.Messages.refreshMessageElement(msg.payload.message_id);
        }
        break;
      case 'user_typing':
        TC.UI.showTyping(msg.payload.user_id, msg.payload.chat_id);
        break;
      case 'message_read':
        if (msg.payload.chat_id === TC.Chat.currentChatId && TC.Messages.refreshReadStates) {
          TC.Messages.refreshReadStates();
        }
        TC.Chat.loadChats();
        break;
      case 'message_pinned':
      case 'message_unpinned':
        if (msg.payload.chat_id === TC.Chat.currentChatId) {
          TC.Messages.loadMessages(TC.Chat.currentChatId);
          if (TC.UI && TC.UI.showPinnedBar) TC.UI.showPinnedBar();
        }
        break;
      case 'user_status':
        if (TC.Chat && TC.Chat.otherUserId && msg.payload.user_id === TC.Chat.otherUserId) {
          const sub = document.getElementById('chat-subtitle');
          if (sub) sub.textContent = msg.payload.is_online ? TC.I18n.t('online') : TC.I18n.t('seen_recently');
        }
        break;
      case 'call_offer':
        if (TC.Calls) TC.Calls.onIncomingOffer(msg.payload);
        break;
      case 'call_answer':
        if (TC.Calls) TC.Calls.onAnswer(msg.payload);
        break;
      case 'call_ice':
        if (TC.Calls) TC.Calls.onIce(msg.payload);
        break;
      case 'call_hangup':
        if (TC.Calls) TC.Calls.hangup(true);
        break;
    }
  }

  function showTyping(userId, chatId) {
    const el = document.getElementById('typing-indicator');
    const mEl = document.getElementById('m-typing-indicator');
    if (!el || !mEl) return;
    el.classList.remove('hidden');
    mEl.classList.remove('hidden');
    setTimeout(() => {
      el.classList.add('hidden');
      mEl.classList.add('hidden');
    }, 2000);
  }

  return {
    connect,
    joinChat,
    sendTyping,
    sendMessage,
    sendCallSignal,
    handleEvent,
    showTyping
  };
})();
window.TC = TC;
