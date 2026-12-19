import { platforms } from './locations.mjs?v=20261218-6';

export const adminProviderNames = { site: '站內帳號', github: 'GitHub', other: '其他登入方式' };

const pageSize = 25;
const timeFormat = new Intl.DateTimeFormat('zh-TW', { dateStyle: 'medium', timeStyle: 'medium' });

function accountName(username, provider) {
  return (username || '未提供使用者名稱') + '（' + (adminProviderNames[provider] || adminProviderNames.other) + '）';
}

function historyEntry(entry) {
  const row = document.createElement('li');
  const time = document.createElement('time');
  time.dateTime = entry.occurred_at;
  time.textContent = timeFormat.format(new Date(entry.occurred_at));
  const detail = document.createElement('p');
  const actor = accountName(entry.actor_username, entry.actor_provider);
  if (entry.action === 'remove_work') {
    const site = platforms[entry.work_site]?.label || entry.work_site;
    const work = entry.work_title ? `《${entry.work_title}》` : '作品';
    detail.textContent = `${actor} 下架了${work} · ${site} #${entry.work_code}`;
  } else {
    const target = accountName(entry.target_username, entry.target_provider);
    detail.textContent = entry.action === 'grant_admin'
      ? `${actor} 將 ${target} 新增為管理員`
      : `${actor} 取消了 ${target} 的管理員權限`;
  }
  row.append(time, detail);
  return row;
}

export function mountAdminHistory(board, trigger, canOpen) {
  const dialog = document.getElementById('admin-history-dialog');
  const list = dialog.querySelector('ol');
  const status = dialog.querySelector('[role="status"]');
  const more = dialog.querySelector('.admin-history-more');
  let before = null;
  let revision = 0;

  async function load() {
    const request = ++revision;
    more.disabled = true;
    status.textContent = '正在載入操作紀錄…';
    try {
      const result = await board.listAdminHistory(before, pageSize + 1);
      if (request !== revision || !dialog.open) return;
      const page = result.slice(0, pageSize);
      list.append(...page.map(historyEntry));
      before = page.at(-1)?.id ?? before;
      more.hidden = result.length <= pageSize;
      status.textContent = list.childElementCount ? '' : '目前沒有操作紀錄。';
    } catch {
      if (request !== revision || !dialog.open) return;
      status.textContent = '無法載入操作紀錄，請重新開啟後再試。';
    } finally {
      if (request === revision) more.disabled = false;
    }
  }

  trigger.addEventListener('click', () => {
    if (dialog.open || !canOpen()) return;
    before = null;
    list.replaceChildren();
    more.hidden = true;
    dialog.showModal();
    void load();
  });
  dialog.querySelector('.icon-button').addEventListener('click', () => dialog.close());
  more.addEventListener('click', () => { if (canOpen()) void load(); });
  dialog.addEventListener('close', () => {
    if (dialog.open) return;
    revision += 1;
    list.replaceChildren();
  });
  return dialog;
}
