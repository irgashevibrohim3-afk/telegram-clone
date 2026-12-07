window.TC = window.TC || {};
TC.Auth = window.TC.Auth || {};
TC.Auth.initProfile = async () => {
  try {
    const user = await TC.Api.get('/users/me');
    TC.Storage.set('tc_user', user);
    const fullName = `${user.first_name || ''} ${user.last_name || ''}`.trim() || user.username;
    // Заполняем и мобильный профиль (m-profile-*), и блок профиля
    // в окне настроек на десктопе (p-profile-*).
    ['m-profile', 'p-profile', 'pp-profile'].forEach((prefix) => {
      const nameEl = document.getElementById(`${prefix}-name`);
      if (nameEl) nameEl.textContent = fullName;
      const usernameEl = document.getElementById(`${prefix}-username`);
      if (usernameEl) usernameEl.textContent = `@${user.username}`;
      const bioEl = document.getElementById(`${prefix}-bio`);
      if (bioEl) bioEl.textContent = user.bio || '';
      const avatarEl = document.getElementById(`${prefix}-avatar`);
      if (avatarEl) {
        avatarEl.textContent = user.avatar_url ? '' : '👤';
        if (user.avatar_url) {
          avatarEl.innerHTML = `<img src="${user.avatar_url}" style="width:100%;height:100%;object-fit:cover;border-radius:50%"/>`;
        }
      }
    });
  } catch {}
};
window.TC = TC;
