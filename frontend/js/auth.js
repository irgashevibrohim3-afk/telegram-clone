window.TC = window.TC || {};
TC.Auth = window.TC.Auth || {};
TC.Auth.initProfile = async () => {
  try {
    const user = await TC.Api.get('/users/me');
    TC.Storage.set('tc_user', user);
    const nameEl = document.getElementById('m-profile-name');
    if (nameEl) nameEl.textContent = `${user.first_name || ''} ${user.last_name || ''}`.trim() || user.username;
    const usernameEl = document.getElementById('m-profile-username');
    if (usernameEl) usernameEl.textContent = `@${user.username}`;
    const bioEl = document.getElementById('m-profile-bio');
    if (bioEl) bioEl.textContent = user.bio || '';
    const avatarEl = document.getElementById('m-profile-avatar');
    if (avatarEl) avatarEl.textContent = user.avatar_url ? '' : '👤';
    if (user.avatar_url && avatarEl) {
      avatarEl.innerHTML = `<img src="${user.avatar_url}" style="width:100%;height:100%;object-fit:cover;border-radius:50%"/>`;
    }
  } catch {}
};
window.TC = TC;
