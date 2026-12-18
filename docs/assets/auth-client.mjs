function withoutProviderTokens(session) {
  if (!session || typeof session !== 'object' ||
      (!Object.hasOwn(session, 'provider_token') && !Object.hasOwn(session, 'provider_refresh_token'))) {
    return session;
  }
  const { provider_token, provider_refresh_token, ...siteSession } = session;
  return siteSession;
}

export function authClientOptions(supabaseUrl) {
  const tokenEndpoint = new URL('/auth/v1/token', supabaseUrl);
  const storageKey = `sb-${tokenEndpoint.hostname.split('.')[0]}-auth-token`;

  // Keep the existing Supabase session while removing any previously saved GitHub tokens.
  try {
    const storage = globalThis.localStorage;
    const session = JSON.parse(storage.getItem(storageKey));
    const siteSession = withoutProviderTokens(session);
    if (siteSession !== session) storage.setItem(storageKey, JSON.stringify(siteSession));
  } catch {
    // The SDK handles unavailable or unreadable browser storage.
  }

  return {
    auth: { flowType: 'pkce', storageKey },
    global: {
      async fetch(input, init) {
        const url = new URL(input instanceof Request ? input.url : input);
        const response = await globalThis.fetch(input, init);
        if (!response.ok || url.origin !== tokenEndpoint.origin || url.pathname !== tokenEndpoint.pathname ||
            url.searchParams.get('grant_type') !== 'pkce') return response;

        // The site needs the Supabase session only. Strip the GitHub tokens before the SDK
        // can persist or broadcast the OAuth session.
        const session = await response.json();
        return Response.json(withoutProviderTokens(session), { status: response.status });
      }
    }
  };
}
