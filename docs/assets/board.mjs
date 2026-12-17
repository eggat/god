import { supabaseUrl, supabasePublishableKey } from './config.mjs';

const demoKey = 'ride-preview-account';
const local = ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname);
const pageSize = 24;

export async function connectBoard() {
  if (!local && supabaseUrl && supabasePublishableKey) {
    const { createClient } = await import('https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.95.3/+esm');
    const client = createClient(supabaseUrl, supabasePublishableKey, { auth: { flowType: 'pkce' } });

    async function rpc(name, params) {
      const { data, error } = await client.rpc(name, params);
      if (error) throw new Error(error.message);
      return data;
    }

    const { data } = await client.auth.getSession();
    const user = data.session?.user;
    return {
      mode: 'cloud',
      account: user?.user_metadata?.user_name || (user ? 'GitHub 帳號' : ''),
      async signIn() {
        const requested = await client.auth.signInWithOAuth({
          provider: 'github',
          options: { redirectTo: new URL('.', location.href).href }
        });
        if (requested.error) throw requested.error;
      },
      async signOut() {
        const { error } = await client.auth.signOut({ scope: 'local' });
        if (error) throw error;
      },
      list: (site, before) => rpc('ride_list', { p_site: site, p_before: before, p_limit: pageSize + 1 }),
      add: (site, code) => rpc('ride_add', { p_site: site, p_code: code }),
      vote: id => rpc('ride_vote', { p_id: id })
    };
  }

  if (!local || location.protocol === 'file:') return { mode: 'off' };

  const getAccount = () => localStorage.getItem(demoKey) || '1';

  async function request(path, data) {
    const response = await fetch(new URL('./__preview/' + path, location.href), {
      method: data ? 'POST' : 'GET',
      headers: { 'X-Preview-Account': getAccount(), 'Content-Type': 'application/json' },
      body: data && JSON.stringify(data)
    });
    if (!response.ok) throw new Error('本機推薦服務暫時無法使用。');
    return response.json();
  }

  const preview = await request('status').catch(() => null);
  if (preview?.mode !== 'local') return { mode: 'off' };
  return {
    mode: 'local',
    account: getAccount(),
    setAccount(value) { localStorage.setItem(demoKey, value); },
    list: (site, before) => request('list?' + new URLSearchParams({ site: site || '', before: before || '' })),
    add: (site, code) => request('add', { site, code }),
    vote: id => request('vote', { id })
  };
}

export { pageSize };
