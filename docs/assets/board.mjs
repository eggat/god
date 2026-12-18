import { supabaseUrl, supabasePublishableKey } from './config.mjs?v=20261218';
import { authClientOptions } from './auth-client.mjs?v=20261218';

const demoKey = 'ride-preview-account';
const local = ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname);
const pageSize = 24;
const accountDomain = '@accounts.night-ride.invalid';

export async function connectBoard() {
  if (!local && supabaseUrl && supabasePublishableKey) {
    const createClient = globalThis.supabase?.createClient;
    if (!createClient) throw new Error('Could not load the account service.');
    const client = createClient(supabaseUrl, supabasePublishableKey, authClientOptions(supabaseUrl));

    async function rpc(name, params) {
      const { data, error } = await client.rpc(name, params);
      if (error) throw new Error(error.message);
      return data;
    }

    const { data } = await client.auth.getSession();
    const user = data.session?.user;
    const admin = user ? await rpc('ride_is_admin').catch(() => false) : false;
    const localName = user?.email?.endsWith(accountDomain) ? user.email.slice(0, -accountDomain.length) : '';
    return {
      mode: 'cloud',
      admin,
      account: localName || user?.user_metadata?.user_name || (user ? 'Signed in' : ''),
      async signIn() {
        const requested = await client.auth.signInWithOAuth({
          provider: 'github',
          options: { redirectTo: new URL('.', location.href).href }
        });
        if (requested.error) throw requested.error;
      },
      async signInWithPassword(username, password) {
        const { error } = await client.auth.signInWithPassword({ email: username + accountDomain, password });
        if (error) throw new Error('Could not sign in. Check your username and password.');
      },
      async register(username, password) {
        const response = await fetch(new URL('/functions/v1/ride-register', supabaseUrl), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ username, password })
        });
        if (response.status === 429) throw new Error('The registration limit has been reached. Try again later.');
        if (!response.ok) throw new Error('Could not create the account. Try another username or try again later.');
      },
      async signOut() {
        const { error } = await client.auth.signOut({ scope: 'local' });
        if (error) throw error;
      },
      list: (site, before) => rpc('ride_list', { p_site: site, p_before: before, p_limit: pageSize + 1 }),
      add: (site, code, title) => rpc('ride_add', { p_site: site, p_code: code, p_title: title || null }),
      grantAdmin: (provider, username) => rpc('ride_grant_admin', { p_provider: provider, p_username: username }),
      listAdmins: () => rpc('ride_list_admins'),
      revokeAdmin: userId => rpc('ride_revoke_admin', { p_user_id: userId }),
      remove: id => rpc('ride_remove', { p_id: id }),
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
    if (!response.ok) throw new Error('Local picks are temporarily unavailable.');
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
