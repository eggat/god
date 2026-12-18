const usernamePattern = /^[a-z0-9_]{4,24}$/;
const registrationPassword = /^[!-~]{8,72}$/;
const passwordHint = '新密碼至少 8 字元，只接受英文字母、數字和半形符號';

export function mountAccount(board) {
  const trigger = document.getElementById('account');
  trigger.hidden = false;
  trigger.textContent = board.admin ? '管理員' : board.account ? '帳號' : '登入';

  const dialog = document.getElementById('account-template').content.firstElementChild.cloneNode(true);
  dialog.querySelector('.account-register-hint').textContent = passwordHint;
  document.body.append(dialog);

  const form = dialog.querySelector('.account-form');
  const status = dialog.querySelector('[role="status"]');
  const title = dialog.querySelector('h2');
  const oauth = dialog.querySelector('.account-providers');
  const member = dialog.querySelector('.account-member');
  const grant = dialog.querySelector('.account-grant');
  let registering = false;

  function mode(signUp) {
    registering = signUp;
    form.reset();
    status.textContent = '';
    title.textContent = signUp ? '註冊帳號' : '帳號登入';
    form.querySelector('.account-register-hint').hidden = !signUp;
    form.querySelector('.account-submit').textContent = signUp ? '註冊並登入' : '登入';
    form.querySelector('.account-toggle').textContent = signUp ? '返回登入' : '註冊站內帳號';
    form.elements.password.autocomplete = signUp ? 'new-password' : 'current-password';
  }

  trigger.addEventListener('click', () => {
    if (dialog.open) return;
    mode(false);
    member.hidden = !board.account;
    form.hidden = oauth.hidden = Boolean(board.account);
    grant.hidden = !board.admin;
    grant.reset();
    if (board.account) {
      title.textContent = board.admin ? '管理員帳號' : '我的帳號';
      member.querySelector('p').textContent = board.account;
    }
    dialog.showModal();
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
      status.textContent = error.message || '操作失敗，請稍後再試。';
    } finally {
      button.disabled = false;
    }
  }

  form.addEventListener('submit', event => {
    event.preventDefault();
    const username = form.elements.username.value.trim().toLowerCase();
    const password = form.elements.password.value;
    if (!usernamePattern.test(username)) {
      status.textContent = '請確認使用者名稱的格式。';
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
          granted: `${label}帳號「${username}」已成為管理員。`,
          already_admin: `${label}帳號「${username}」已是管理員。`,
          missing: '找不到可授權的帳號，請確認使用者名稱和登入方式。',
          ambiguous: '有多筆符合的帳號，請確認對方的 GitHub 帳號資訊。',
          invalid: '請確認使用者名稱的格式。'
        };
        status.textContent = Object.hasOwn(messages, result) ? messages[result] : '授權失敗，請確認管理員登入狀態。';
        if (result === 'granted') grant.reset();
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
