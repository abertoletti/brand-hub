// The publishing service and the Hub use the same OAuth grants and Page checks.
// Community Management can have its own developer app, without Sign In or Share.
export const linkedinVersion = '202610';
export const isPage = (provider: string) => provider === 'linkedin-page';

export function linkedinApp(provider: string) {
  const page = isPage(provider);
  const separate =
    page &&
    (process.env.LINKEDIN_PAGE_CLIENT_ID ||
      process.env.LINKEDIN_PAGE_CLIENT_SECRET);
  return {
    client_id: separate
      ? process.env.LINKEDIN_PAGE_CLIENT_ID
      : process.env.LINKEDIN_CLIENT_ID,
    client_secret: separate
      ? process.env.LINKEDIN_PAGE_CLIENT_SECRET
      : process.env.LINKEDIN_CLIENT_SECRET,
    redirect_uri: `${process.env.FRONTEND_URL}/integrations/social/${provider}`,
    scopes: page
      ? [
          'rw_organization_admin',
          'w_organization_social',
          'r_organization_social',
        ]
      : [
          'openid',
          'profile',
          'w_member_social',
          ...(process.env.LINKEDIN_MEMBER_ANALYTICS === 'true'
            ? ['r_member_profileAnalytics', 'r_member_postAnalytics']
            : []),
        ],
  };
}

export function authorizationUrl(provider: string, state: string) {
  const { client_id, client_secret, redirect_uri, scopes } =
    linkedinApp(provider);
  if (!client_id || !client_secret) throw Error('LinkedIn app not configured');
  return (
    'https://www.linkedin.com/oauth/v2/authorization?' +
    new URLSearchParams({
      response_type: 'code',
      client_id,
      redirect_uri,
      state,
      scope: scopes.join(' '),
    })
  );
}

export async function exchange(
  provider: string,
  grant: { code: string } | { refresh_token: string },
) {
  const { client_id, client_secret, redirect_uri, scopes } =
    linkedinApp(provider);
  if (
    !client_id ||
    !client_secret ||
    !('code' in grant ? grant.code : grant.refresh_token)
  )
    throw Error('LinkedIn authorization required');
  const response = await fetch(
    'https://www.linkedin.com/oauth/v2/accessToken',
    {
      method: 'POST',
      body: new URLSearchParams({
        client_id,
        client_secret,
        ...('code' in grant
          ? { grant_type: 'authorization_code', redirect_uri, code: grant.code }
          : {
              grant_type: 'refresh_token',
              refresh_token: grant.refresh_token,
            }),
      }),
      signal: AbortSignal.timeout(20000),
    },
  );
  const result = await response.json();
  if (!response.ok || !result.access_token || !(Number(result.expires_in) > 0))
    throw Error('LinkedIn authorization failed');
  // OAuth permits omitting scope when the granted set matches the request.
  if (result.scope != null) {
    const granted = String(result.scope).split(/[,\s]+/);
    // A reduced analytics grant must not prevent a verified author from
    // publishing. Report missing read access from the individual endpoints.
    const required = scopes.filter((s) => !s.endsWith('Analytics'));
    if (!required.every((s) => granted.includes(s)))
      throw Error('Missing LinkedIn permissions');
  }
  return {
    accessToken: String(result.access_token),
    expiresIn: Number(result.expires_in),
    refreshToken:
      result.refresh_token ||
      ('refresh_token' in grant ? grant.refresh_token : undefined),
  };
}

export async function linkedinGet(token: string, path: string) {
  const response = await fetch('https://api.linkedin.com/' + path, {
    headers: {
      Authorization: 'Bearer ' + token,
      ...(path.startsWith('rest/')
        ? {
            'X-Restli-Protocol-Version': '2.0.0',
            'LinkedIn-Version': linkedinVersion,
          }
        : {}),
    },
    signal: AbortSignal.timeout(20000),
  });
  if (!response.ok)
    throw Object.assign(Error('LinkedIn request failed'), {
      httpStatus: response.status,
    });
  return response.json();
}

export async function member(token: string) {
  const user = await linkedinGet(token, 'v2/userinfo');
  if (typeof user.sub !== 'string' || !user.sub || !user.name)
    throw Error('LinkedIn member unavailable');
  return {
    id: user.sub as string,
    name: String(user.name),
    username: '',
    picture: user.picture || '',
  };
}

// Only organic publishing roles count. Never follow a URL supplied by the API
// with the grant. An incomplete list is an error, not a revocation.
export async function pageAccess(token: string) {
  const ids = new Set<string>();
  let memberId = '';
  for (let start = 0, page = 0; page < 50; page++) {
    const { elements, paging } = await linkedinGet(
      token,
      'rest/organizationAcls?q=roleAssignee&state=APPROVED&count=100&start=' +
        start,
    );
    if (!Array.isArray(elements)) break;
    for (const acl of elements) {
      if (acl.state !== 'APPROVED') continue;
      const owner = /^urn:li:person:([\w-]+)$/.exec(acl.roleAssignee)?.[1];
      if (!owner || (memberId && owner !== memberId))
        throw Error('LinkedIn account mismatch');
      memberId = owner;
      const id = /^urn:li:organization:([1-9]\d*)$/.exec(acl.organization)?.[1];
      if (id && ['ADMINISTRATOR', 'CONTENT_ADMINISTRATOR'].includes(acl.role))
        ids.add(id);
    }
    start += elements.length;
    if (
      !paging?.links?.some((l: { rel: string }) => l.rel === 'next') &&
      !(paging?.total > start)
    )
      return { memberId, ids: [...ids] };
    if (!elements.length) break;
  }
  throw Error('Incomplete LinkedIn Page list');
}

export async function organization(token: string, id: string) {
  if (!/^[1-9]\d*$/.test(id)) throw Error('Invalid LinkedIn Page');
  // Content administrators may only be allowed the public fields.
  const data = await linkedinGet(token, 'rest/organizations/' + id).catch(
    async (err) => {
      if (err.httpStatus !== 403) throw err;
      const lookup = await linkedinGet(
        token,
        'rest/organizationsLookup?ids=List(' + id + ')',
      );
      if (!lookup.results?.[id]) throw err;
      return lookup.results[id];
    },
  );
  if (String(data.id) !== id || !data.localizedName)
    throw Error('LinkedIn Page mismatch');
  // Some company records supply the multi-locale field only. Do not mix
  // translations when LinkedIn specifies a preferred locale.
  const localized = (field: any) => {
    const locale = field?.preferredLocale;
    return locale && field.localized?.[locale.language + '_' + locale.country];
  };
  return {
    id,
    page: id,
    name: String(data.localizedName),
    username: data.vanityName || '',
    picture:
      data.logoV2?.['original~']?.elements?.[0]?.identifiers?.[0]?.identifier ||
      '',
    website: data.localizedWebsite ?? localized(data.website),
    description: data.localizedDescription ?? localized(data.description),
    tagline: data.localizedTagline ?? localized(data.tagline),
  };
}

export async function authorizedPage(token: string, id: string) {
  if (
    typeof id !== 'string' ||
    !/^[1-9]\d*$/.test(id) ||
    !(await pageAccess(token)).ids.includes(id)
  )
    throw Error('Select a LinkedIn Page you can publish to');
  return organization(token, id);
}
