const usernamePattern = /^[a-z0-9_]{4,24}$/;

export function mountAccount(board) {
  const trigger = document.getElementById('account');
  trigger.hidden = false;
  trigger.textContent = board.admin ? '管理員' : board.account ? '帳號' : '登入';

  const dialog = document.createElement('dialog');
  dialog.className = 'account-dialog';
  dialog.setAttribute('aria-labelledby', 'account-heading');
  dialog.innerHTML = `
    <div class="dialog-header">
      <h2 id="account-heading">帳號</h2>
      <button type="button" class="icon-button" aria-label="關閉">×</button>
    </div>
    <div class="account-member" hidden>
      <p></p>
      <button type="button" class="secondary account-signout">登出</button>
    </div>
    <form class="account-form">
      <label for="account-username">使用者名稱</label>
      <input id="account-username" name="username" autocomplete="username" required maxlength="24" autocapitalize="none" spellcheck="false">
      <label for="account-password">密碼</label>
      <input id="account-password" name="password" type="password" autocomplete="current-password" required maxlength="72">
      <p class="account-register-hint" hidden>使用 4 至 24 個英數字元或底線作為名稱，密碼至少 12 字元。請妥善保存密碼，目前無法透過電子郵件重設。</p>
      <button type="submit" class="primary account-submit">登入</button>
      <button type="button" class="secondary account-toggle">註冊站內帳號</button>
    </form>
    <div class="account-providers">
      <button type="button" class="secondary account-github">使用 GitHub 登入</button>
      <button type="button" class="secondary account-google" hidden>使用 Google 登入</button>
    </div>
    <p role="status" class="form-status"></p>`;
  document.body.append(dialog);

  const form = dialog.querySelector('form');
  const status = dialog.querySelector('[role="status"]');
  const title = dialog.querySelector('h2');
  const oauth = dialog.querySelector('.account-providers');
  const member = dialog.querySelector('.account-member');
  const google = oauth.querySelector('.account-google');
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
    if (!usernamePattern.test(username) || (registering && (password.length < 12 || new TextEncoder().encode(password).length > 72))) {
      status.textContent = '請確認使用者名稱與密碼的格式。';
      return;
    }
    run(form.querySelector('.account-submit'), async () => {
      if (registering) await board.register(username, password);
      await board.signInWithPassword(username, password);
      location.reload();
    });
  });
  dialog.querySelector('.account-signout').addEventListener('click', event =>
    run(event.currentTarget, async () => {
      await board.signOut();
      location.reload();
    })
  );
  dialog.querySelector('.account-github').addEventListener('click', event =>
    run(event.currentTarget, () => board.signIn('github'))
  );
  google.addEventListener('click', event => run(event.currentTarget, () => board.signIn('google')));
  board.googleEnabled().then(enabled => { google.hidden = !enabled; }).catch(() => {});
}