window.TC = window.TC || {};
TC.Chat = (function() {
  let currentChatId = null;
  let currentChatType = null;
  let currentChatTitle = null;
  let otherUserId = null;
  let myLastReadId = 0;
  let lastChats = [];
  let searchTab = 'all';

  const els = {
    chatList: document.getElementById('chat-list'),
    mChatList: document.getElementById('m-chat-list'),
    chatSearch: document.getElementById('chat-search'),
    mChatSearch: document.getElementById('m-chat-search'),
    chatWindow: document.getElementById('chat-window'),
    chatEmpty: document.getElementById('chat-empty') || document.querySelector('.chat-empty'),
    chatTitle: document.getElementById('chat-title'),
    chatSubtitle: document.getElementById('chat-subtitle'),
    chatAvatar: document.getElementById('chat-avatar'),
    mChatTitle: document.getElementById('m-chat-title'),
    mChatAvatar: document.getElementById('m-chat-avatar'),
    newChatBtn: document.getElementById('btn-new-chat'),
    mCompose: document.getElementById('m-btn-compose'),
    mBack: document.getElementById('m-btn-back'),
    mBackContacts: document.getElementById('m-btn-back-contacts'),
    mContacts: document.getElementById('mobile-contacts'),
    mContactSearch: document.getElementById('m-contacts-search'),
    mContactList: document.getElementById('m-contact-list'),
    mChats: document.getElementById('mobile-chats'),
    mChat: document.getElementById('mobile-chat'),
    badge: document.getElementById('badge-unread'),
  };

  async function loadChats() {
    try {
      const chats = await TC.Api.get('/chats');
      lastChats = chats;
      renderChatList(chats);
      TC.Notifications.setUnreadTotal(chats.reduce((sum, c) => sum + (c.unread_count || 0), 0));
    } catch (err) {
      console.error(err);
    }
  }

  function timeStr(iso) {
    if (!iso) return '';
    const d = new Date(iso);
    return d.toLocaleTimeString(TC.I18n.current === 'ru' ? 'ru-RU' : 'en-US', { hour: '2-digit', minute: '2-digit' });
  }

  function renderChatList(chats) {
    const container = els.chatList;
    const mContainer = els.mChatList;
    if (!container || !mContainer) return;
    container.innerHTML = '';
    mContainer.innerHTML = '';
    let unreadTotal = 0;

    chats.forEach(c => {
      unreadTotal += (c.unread_count || 0);
      const title = c.title || (c.type === 'private' ? TC.I18n.t('chat_type_private') : '');
      const avatar = c.type === 'private' ? '👤' : c.type === 'group' ? '👥' : '📢';
      const item = document.createElement('div');
      item.className = 'chat-item' + (c.id === currentChatId ? ' active' : '');
      item.dataset.chatId = c.id;
      item.innerHTML = `
        <div class="chat-item-avatar">${c.photo_url ? `<img src="${c.photo_url}" style="width:100%;height:100%;object-fit:cover;border-radius:50%"/>` : avatar}</div>
        <div class="chat-item-info">
          <div class="chat-item-header">
            <div class="chat-item-title">${TC.UI.escapeHtml(title)}</div>
            <div class="chat-item-time">${timeStr(c.last_message_at)}</div>
          </div>
          <div class="chat-item-preview">
            <div class="chat-item-text">${TC.UI.escapeHtml(c.last_message_preview || TC.I18n.t('no_messages'))}</div>
            ${c.unread_count > 0 ? `<div class="chat-item-unread">${c.unread_count}</div>` : ''}
          </div>
        </div>
      `;
      item.addEventListener('click', () => openChat(c.id, c.type, title));
      container.appendChild(item);

      const mItem = item.cloneNode(true);
      mItem.addEventListener('click', () => {
        openChat(c.id, c.type, title);
        TC.App.switchScreen('mobile-chat');
      });
      mContainer.appendChild(mItem);
    });

    // Пустой список: подсказка вместо белого экрана (особенно важно на телефоне,
    // где новый пользователь видит только пустой список чатов)
    if (!chats.length) {
      const empty = document.createElement('div');
      empty.className = 'chat-item-empty';
      empty.style.cssText = 'padding:28px 22px;color:var(--tg-text-secondary);text-align:center;line-height:1.6';
      empty.textContent = 'Пока нет чатов. Найдите друга в поиске по @username.';
      container.appendChild(empty);
      mContainer.appendChild(empty.cloneNode(true));
    }

    if (els.badge) {
      els.badge.textContent = unreadTotal;
      els.badge.classList.toggle('hidden', unreadTotal === 0);
    }
    TC.Notifications.setUnreadTotal(unreadTotal);
  }

  async function openChat(chatId, type, title) {
    currentChatId = chatId;
    currentChatType = type;
    currentChatTitle = title;
    TC.Messages.messagesOffset = 0;
    TC.Messages.hasMore = true;
    TC.Messages.loading = false;

    if (els.chatWindow) els.chatWindow.classList.remove('hidden');
    if (els.chatEmpty) els.chatEmpty.classList.add('hidden');
    if (els.chatTitle) els.chatTitle.textContent = title || '';
    if (els.mChatTitle) els.mChatTitle.textContent = title || '';
    if (els.chatAvatar) els.chatAvatar.textContent = type === 'private' ? '👤' : type === 'group' ? '👥' : '📢';
    if (els.mChatAvatar) els.mChatAvatar.textContent = type === 'private' ? '👤' : type === 'group' ? '👥' : '📢';
    // Реальный статус собеседника (онлайн/был недавно) и его аватар —
    // раньше здесь всегда висел статичный «Онлайн».
    otherUserId = null;
    if (els.chatSubtitle) els.chatSubtitle.textContent = '';
    try {
      const members = await TC.Api.get(`/chats/${chatId}/members`);
      const me = TC.Storage.get('tc_user');
      const myRow = (members || []).find(mm => me && mm.user_id === me.id);
      myLastReadId = myRow ? (myRow.last_read_message_id || 0) : 0;
      const other = (members || []).find(mm => !me || mm.user_id !== me.id);
      if (type === 'private' && other) {
        otherUserId = other.user_id;
        if (els.chatSubtitle) {
          els.chatSubtitle.textContent = other.is_online
            ? TC.I18n.t('online')
            : TC.I18n.t('seen_recently');
        }
        const avatarHtml = other.avatar_url
          ? `<img src="${other.avatar_url}" style="width:100%;height:100%;object-fit:cover;border-radius:50%"/>`
          : null;
        [els.chatAvatar, els.mChatAvatar].forEach(av => {
          if (!av) return;
          if (avatarHtml) av.innerHTML = avatarHtml;
          else av.textContent = '👤';
        });
      } else if (els.chatSubtitle) {
        els.chatSubtitle.textContent = `${(members || []).length} ${TC.I18n.current === 'ru' ? 'участников' : 'members'}`;
      }
    } catch {}

    document.querySelectorAll('.chat-item').forEach(el => {
      el.classList.toggle('active', parseInt(el.dataset.chatId) === chatId);
    });

    await TC.Messages.loadMessages(chatId);
    TC.Drafts.renderDraft(chatId);
    TC.WS.joinChat(chatId);
  }

  async function createChat(type, title, participantIds) {
    try {
      const chat = await TC.Api.post('/chats', { type, title, participant_ids: participantIds });
      await loadChats();
      openChat(chat.id, chat.type, chat.title);
      TC.App.switchScreen(TC.App.isMobile() ? 'mobile-chat' : 'app');
    } catch (err) {
      alert(err.message || TC.I18n.t('error_unknown'));
    }
  }

  async function searchUsers(q) {
    try {
      return await TC.Api.get(`/users/search?q=${encodeURIComponent(q)}`);
    } catch { return []; }
  }

  // ===== Поиск людей по username =====
  let searchTimer = null;

  async function runSearch(query) {
    const users = await searchUsers(query);
    renderUserResults(users, query);
  }

  function renderUserResults(users, query) {
    const render = (container) => {
      if (!container) return;
      container.innerHTML = '';
      if (!users.length) {
        const empty = document.createElement('div');
        empty.className = 'chat-item-empty';
        empty.style.cssText = 'padding:20px 16px;color:var(--tg-text-secondary);text-align:center';
        empty.textContent = `Ничего не найдено по «${query}»`;
        container.appendChild(empty);
        return;
      }
      users.forEach(u => {
        const name = `${u.first_name || ''} ${u.last_name || ''}`.trim() || u.username;
        const item = document.createElement('div');
        item.className = 'chat-item';
        item.dataset.userId = u.id;
        item.innerHTML = `
          <div class="chat-item-avatar">${u.avatar_url ? `<img src="${u.avatar_url}" style="width:100%;height:100%;object-fit:cover;border-radius:50%"/>` : '👤'}</div>
          <div class="chat-item-info">
            <div class="chat-item-header">
              <div class="chat-item-title">${TC.UI.escapeHtml(name)}</div>
            </div>
            <div class="chat-item-preview">
              <div class="chat-item-text">@${TC.UI.escapeHtml(u.username)}${u.is_online ? ' · ' + TC.I18n.t('online_now') : ''}</div>
            </div>
          </div>
        `;
        item.addEventListener('click', async () => {
          clearSearch();
          await createChat('private', undefined, [u.id]);
        });
        container.appendChild(item);
      });
    };
    render(els.chatList);
    render(els.mChatList);
  }

  function clearSearch() {
    if (els.chatSearch) els.chatSearch.value = '';
    if (els.mChatSearch) els.mChatSearch.value = '';
    loadChats();
  }

  function handleSearchInput(value) {
    clearTimeout(searchTimer);
    // Люди часто вводят username с «@» (как в Telegram) — знак убираем,
    // иначе поиск ищет буквально «@name» и ничего не находит.
    const q = (value || '').trim().replace(/^@+/, '').trim();
    if (!q) {
      loadChats();
      return;
    }
    searchTimer = setTimeout(() => runSearch(q), 250);
  }

  const SEARCH_ICON_SVG = '<svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20.5 20.5-4-4"/></svg>';

  function initSearch() {
    // Кнопка «Поиск» (и мобильная лупа) открывает отдельный экран поиска:
    // пустая вкладка с вашими чатами, дальше — вкладки Все/Люди/Группы/Каналы.
    document.getElementById('btn-open-search')?.addEventListener('click', openSearchView);
    document.getElementById('m-btn-search')?.addEventListener('click', openSearchView);
    document.getElementById('btn-search-back')?.addEventListener('click', closeSearchView);
    const input = document.getElementById('search-view-input');
    input?.addEventListener('input', (e) => {
      clearTimeout(searchTimer);
      searchTimer = setTimeout(() => runSearchView(e.target.value), 250);
    });
    input?.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') closeSearchView();
    });
    document.querySelectorAll('[data-stab]').forEach(btn => {
      btn.addEventListener('click', () => {
        searchTab = btn.dataset.stab;
        document.querySelectorAll('[data-stab]').forEach(b => b.classList.toggle('active', b === btn));
        runSearchView(input ? input.value : '');
      });
    });
    document.getElementById('search-results')?.addEventListener('click', async (e) => {
      if (e.target.closest('[data-create-group]')) {
        const title = prompt('Название группы:');
        if (!title || !title.trim()) return;
        closeSearchView();
        await createChat('group', title.trim(), []);
      }
    });
    // Старая мобильная строка поиска осталась в DOM, но больше не используется.
    document.getElementById('m-btn-close-search')?.addEventListener('click', () => {
      document.getElementById('mobile-search-bar')?.classList.add('hidden');
    });
  }
  initSearch();

  function openSearchView() {
    document.querySelector('.app-shell')?.classList.add('searching');
    document.getElementById('view-search')?.classList.remove('hidden');
    renderSearchEmpty();
    const inp = document.getElementById('search-view-input');
    if (inp) {
      inp.value = '';
      setTimeout(() => inp.focus(), 50);
    }
  }

  function closeSearchView() {
    document.querySelector('.app-shell')?.classList.remove('searching');
    document.getElementById('view-search')?.classList.add('hidden');
  }

  function makeResultItem({ avatarHtml, name, sub, onClick }) {
    const item = document.createElement('div');
    item.className = 'search-result-item';
    item.innerHTML = `<div class="chat-item-avatar">${avatarHtml}</div><div class="chat-item-info"><div class="chat-item-header"><div class="chat-item-title"></div></div><div class="chat-item-preview"><div class="chat-item-text"></div></div></div>`;
    item.querySelector('.chat-item-title').textContent = name;
    item.querySelector('.chat-item-text').textContent = sub;
    item.addEventListener('click', onClick);
    return item;
  }

  function chatResultItem(c) {
    const avatarHtml = c.photo_url
      ? `<img src="${c.photo_url}" alt=""/>`
      : (c.type === 'group' ? '👥' : c.type === 'channel' ? '📢' : '👤');
    return makeResultItem({
      avatarHtml,
      name: c.title || 'Чат',
      sub: c.last_message_preview || '',
      onClick: async () => {
        closeSearchView();
        await openChat(c.id, c.type, c.title);
        if (TC.App.isMobile()) TC.App.switchScreen('mobile-chat');
      },
    });
  }

  function renderSearchEmpty() {
    const box = document.getElementById('search-results');
    if (!box) return;
    box.innerHTML = '';
    const empty = document.createElement('div');
    empty.className = 'search-empty';
    empty.innerHTML = `<div class="search-empty-icon">${SEARCH_ICON_SVG}</div><div class="search-empty-title">Люди, группы и каналы</div><div class="search-empty-hint">Введите имя или @username — найдём за секунду</div><button type="button" class="btn btn-primary btn-create-group" data-create-group="1">Создать группу</button>`;
    box.appendChild(empty);
    if (lastChats && lastChats.length) {
      const title = document.createElement('div');
      title.className = 'search-section-title';
      title.textContent = 'Ваши чаты';
      box.appendChild(title);
      lastChats.forEach(c => box.appendChild(chatResultItem(c)));
    }
  }

  async function runSearchView(value) {
    const box = document.getElementById('search-results');
    if (!box) return;
    const q = (value || '').trim().replace(/^@+/, '').trim();
    if (!q) {
      renderSearchEmpty();
      return;
    }
    const users = await searchUsers(q);
    const ql = q.toLowerCase();
    const chats = (lastChats || []).filter(c =>
      (c.title || '').toLowerCase().includes(ql) ||
      (c.last_message_preview || '').toLowerCase().includes(ql));
    box.innerHTML = '';
    let shown = 0;
    const section = (title) => {
      const d = document.createElement('div');
      d.className = 'search-section-title';
      d.textContent = title;
      box.appendChild(d);
    };
    if (searchTab === 'all' || searchTab === 'people') {
      if (users.length && searchTab === 'all') section('Люди');
      users.forEach(u => {
        const name = `${u.first_name || ''} ${u.last_name || ''}`.trim() || u.username;
        box.appendChild(makeResultItem({
          avatarHtml: u.avatar_url ? `<img src="${u.avatar_url}" alt=""/>` : '👤',
          name,
          sub: '@' + u.username + (u.is_online ? ' · ' + TC.I18n.t('online_now') : ''),
          onClick: async () => {
            closeSearchView();
            await createChat('private', undefined, [u.id]);
          },
        }));
        shown++;
      });
    }
    if (searchTab === 'all' || searchTab === 'groups') {
      const gs = chats.filter(c => c.type === 'group');
      if (gs.length) {
        if (searchTab === 'all') section('Группы');
        gs.forEach(c => { box.appendChild(chatResultItem(c)); shown++; });
      }
    }
    if (searchTab === 'all' || searchTab === 'channels') {
      const cs = chats.filter(c => c.type === 'channel');
      if (cs.length) {
        if (searchTab === 'all') section('Каналы');
        cs.forEach(c => { box.appendChild(chatResultItem(c)); shown++; });
      }
    }
    if (!shown) {
      const empty = document.createElement('div');
      empty.className = 'search-empty';
      empty.innerHTML = '<div class="search-empty-title">Ничего не найдено</div><div class="search-empty-hint">Попробуйте другое имя или @username</div>';
      box.appendChild(empty);
    }
  }

  async function renderContacts(filter = '') {
    try {
      const users = await TC.Api.get(`/users/search?q=${encodeURIComponent(filter)}`);
      const list = document.getElementById('m-contact-list');
      if (!list) return;
      list.innerHTML = '';
      users.forEach(u => {
        const item = document.createElement('div');
        item.className = 'chat-item';
        item.innerHTML = `
          <div class="chat-item-avatar">${u.avatar_url ? `<img src="${u.avatar_url}" style="width:100%;height:100%;object-fit:cover;border-radius:50%"/>` : '👤'}</div>
          <div class="chat-item-info">
            <div class="chat-item-header">
              <div class="chat-item-title">${TC.UI.escapeHtml(`${u.first_name || ''} ${u.last_name || ''}`.trim() || u.username)}</div>
              <div class="chat-item-time">${u.is_online ? TC.I18n.t('online_now') : TC.I18n.t('seen_recently')}</div>
            </div>
            <div class="chat-item-preview">
              <div class="chat-item-text">@${TC.UI.escapeHtml(u.username)}</div>
            </div>
          </div>
        `;
        item.addEventListener('click', () => createChat('private', undefined, [u.id]));
        list.appendChild(item);
      });
    } catch {}
  }

  return {
    loadChats,
    openChat,
    createChat,
    searchUsers,
    renderContacts,
    get currentChatId() { return currentChatId; },
    get otherUserId() { return otherUserId; },
    get myLastReadId() { return myLastReadId; },
    get currentChatType() { return currentChatType; }
  };
})();
window.TC = TC;
