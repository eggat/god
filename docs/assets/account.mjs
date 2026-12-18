const usernamePattern = /^[a-z0-9_]{4,24}$/;
const registrationPassword = /^[!-~]{8,72}$/;
const passwordHint = 'New passwords must be at least 8 characters and use only English letters, digits, and ASCII symbols.';

export function mountAccount(board) {
  const trigger = document.getElementById('account');
  trigger.hidden = false;
  trigger.textContent = board.admin ? 'Admin' : board.account ? 'Account' : 'Sign in';

  const dialog = document.getElementById('account-template').content.firstElementChild.cloneNode(true);
  dialog.querySelector('.account-register-hint').textContent = passwordHint;
  document.body.append(dialog);

  const form = dialog.querySelector('.account-form');
  const status = dialog.querySelector('.account-status');
  const title = dialog.querySelector('h2');
  const oauth = dialog.querySelector('.account-providers');
  const member = dialog.querySelector('.account-member');
  const grant = dialog.querySelector('.account-grant');
  const roster = dialog.querySelector('.account-roster');
  const rosterList = roster.querySelector('ul');
  const rosterStatus = roster.querySelector('[role="status"]');
  let registering = false;
  let rosterRevision = 0;

  function mode(signUp) {
    registering = signUp;
    form.reset();
    status.textContent = '';
    title.textContent = signUp ? 'Create an account' : 'Sign in';
    form.querySelector('.account-register-hint').hidden = !signUp;
    form.querySelector('.account-submit').textContent = signUp ? 'Create account and sign in' : 'Sign in';
    form.querySelector('.account-toggle').textContent = signUp ? 'Back to sign in' : 'Create an account';
    form.elements.password.autocomplete = signUp ? 'new-password' : 'current-password';
  }

  trigger.addEventListener('click', () => {
    if (dialog.open) return;
    mode(false);
    member.hidden = !board.account;
    form.hidden = oauth.hidden = Boolean(board.account);
    grant.hidden = roster.hidden = !board.admin;
    grant.reset();
    if (board.account) {
      title.textContent = board.admin ? 'Admin account' : 'My account';
      member.querySelector('p').textContent = board.account;
    }
    dialog.showModal();
    if (board.admin) refreshRoster();
  });

  dialog.querySelector('.icon-button').addEventListener('click', () => dialog.close());
  form.querySelector('.account-toggle').addEventListener('click', () => {
    mode(!registering);
    form.elements.username.focus();
  });

  async function run(button, action) {
    button.disabled = true;
    status.textContent = '';
    try {
      await action();
    } catch (error) {
      status.textContent = error.message || 'Something went wrong. Try again.';
    } finally {
      button.disabled = false;
    }
  }

  function adminRow(admin) {
    const row = document.createElement('li');
    const identity = document.createElement('div');
    const username = document.createElement('strong');
    const detail = document.createElement('span');
    const provider = { site: 'Site account', github: 'GitHub', other: 'Other sign-in method' }[admin.provider];
    username.textContent = admin.username || 'No username available';
    detail.textContent = provider + (admin.is_self ? ' · You' : '');
    identity.append(username, detail);
    row.append(identity);
    if (admin.is_self) return row;

    const revoke = document.createElement('button');
    revoke.type = 'button';
    revoke.className = 'secondary';
    revoke.textContent = 'Revoke access';
    revoke.setAttribute('aria-label', `Revoke admin access for ${username.textContent} (${provider})`);
    revoke.addEventListener('click', () => run(revoke, async () => {
      const result = await board.revokeAdmin(admin.user_id).catch(() => null);
      const messages = {
        revoked: `Admin access revoked for ${username.textContent} (${provider}).`,
        missing: 'This account is no longer an administrator.',
        self: 'You cannot revoke your own admin access.'
      };
      status.textContent = Object.hasOwn(messages, result) ? messages[result] : 'Could not revoke access. Sign in as an administrator.';
      if (result === 'revoked' || result === 'missing') {
        if (document.activeElement === revoke) roster.querySelector('h3').focus();
        await refreshRoster();
      }
    }));
    row.append(revoke);
    return row;
  }

  async function refreshRoster() {
    const revision = ++rosterRevision;
    rosterStatus.textContent = 'Loading administrators…';
    const admins = await board.listAdmins().catch(() => null);
    if (revision !== rosterRevision) return;
    rosterList.replaceChildren(...(admins || []).map(adminRow));
    rosterStatus.textContent = admins ? '' : 'Could not load administrators. Sign in as an administrator.';
  }

  form.addEventListener('submit', event => {
    event.preventDefault();
    const username = form.elements.username.value.trim().toLowerCase();
    const password = form.elements.password.value;
    if (!usernamePattern.test(username)) {
      status.textContent = 'Check the username format.';
      return;
    }
    if (registering && !registrationPassword.test(password)) {
      status.textContent = passwordHint;
      return;
    }
    run(form.querySelector('.account-submit'), async () => {
      if (registering) await board.register(username, password);
      await board.signInWithPassword(username, password);
      location.reload();
    });
  });

  if (board.admin) {
    grant.addEventListener('submit', event => {
      event.preventDefault();
      const provider = grant.elements.provider.value;
      const username = grant.elements.username.value.trim().toLowerCase();
      const label = grant.elements.provider.selectedOptions[0].textContent;
      run(grant.querySelector('button'), async () => {
        const result = await board.grantAdmin(provider, username).catch(() => null);
        const messages = {
          granted: `Admin access granted to ${username} (${label}).`,
          already_admin: `${username} (${label}) already has admin access.`,
          missing: 'No eligible account found. Check the username and sign-in method.',
          ambiguous: 'Multiple accounts match. Confirm the GitHub username.',
          invalid: 'Check the username format.'
        };
        status.textContent = Object.hasOwn(messages, result) ? messages[result] : 'Could not grant access. Sign in as an administrator.';
        if (result === 'granted') {
          grant.reset();
          await refreshRoster();
        }
      });
    });
  }

  dialog.querySelector('.account-signout').addEventListener('click', event =>
    run(event.currentTarget, async () => {
      await board.signOut();
      location.reload();
    })
  );
  dialog.querySelector('.account-github').addEventListener('click', event =>
    run(event.currentTarget, () => board.signIn())
  );
}
