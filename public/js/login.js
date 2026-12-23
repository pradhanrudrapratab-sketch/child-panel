(function () {
  'use strict';
  var h = MK.h;
  var ERR = { discord_denied: 'Discord login was cancelled.', invalid_state: 'That login link expired. Please try again.', discord_failed: 'Discord login failed. Please try again.', discord_not_configured: 'Discord login is not enabled on this store yet.', discord_taken: 'That Discord account is already linked to another customer.' };
  function askCode() {
    MK.$('optDiscord').hidden = true; MK.$('optMc').hidden = true;
    var code = h('input', { type: 'text', maxlength: 14, autocomplete: 'one-time-code', placeholder: '6-digit or recovery code' });
    var go = h('button', { class: 'btn', type: 'button', text: 'Verify' });
    var out = h('div');
    function submit() {
      go.disabled = true; MK.clear(out);
      MK.post('/api/auth/2fa', { code: code.value }).then(function () { location.href = '/account'; })
        .catch(function (e) { go.disabled = false; out.appendChild(h('div', { class: 'alert bad', text: e.message })); });
    }
    go.addEventListener('click', submit); code.addEventListener('keydown', function (e) { if (e.key === 'Enter') submit(); });
    MK.$('loginError').appendChild(h('div', { class: 'panel stack' }, h('h2', { text: 'Two-factor authentication' }),
      h('p', { class: 'sub', text: 'Enter the code from your authenticator app, or one of your recovery codes.' }),
      h('div', { class: 'field' }, h('label', { text: 'Code' }), code), go, out,
      h('button', { class: 'btn ghost sm', type: 'button', text: 'Cancel', onclick: function () { MK.post('/api/auth/logout').then(function () { location.href = '/login'; }); } })));
    code.focus();
  }

  MK.init('none', { title: 'Sign in' }).then(function (d) {
    if (!d) return;
    if (MK.customer) { location.href = '/account'; return; }
    if (MK.twoFactorPending) { askCode(); return; }
    var q = new URLSearchParams(location.search).get('error');
    if (q) MK.$('loginError').appendChild(h('div', { class: 'alert bad', text: ERR[q] || 'Login failed.' }));
    var ds = MK.$('discordSlot');
    if (d.store.discordLogin) ds.appendChild(h('a', { class: 'btn', href: '/auth/discord', text: 'Continue with Discord' }));
    else ds.appendChild(h('div', { class: 'alert', text: 'Discord login is not set up yet. Use your Minecraft account instead.' }));
    if (!d.store.serverConnected) MK.$('mcSlot').appendChild(h('div', { class: 'alert warn', text: 'The Minecraft server is not connected yet, so Minecraft login is unavailable.' }));
    else MK.mcChallenge(MK.$('mcSlot'), function () { setTimeout(function () { location.href = '/account'; }, 600); });
  });
})();
