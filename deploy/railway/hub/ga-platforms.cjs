// A web host and a GA property are not sufficient to authorize arbitrary apps.
// Check an exact linked package, or suggest the site's own reverse-DNS name
// for confirmation at setup. Never discover new identities from a report.
const nonProduction =
  /(?:^|[^a-z0-9])(?:test(?:ing)?|qa|dev(?:elopment)?|debug|staging|stage|sandbox|demo|beta|preview|uat|internal|local)(?:$|[^a-z0-9])/i;

function sameApp(a, b) {
  return (
    a.streamId === b.streamId &&
    a.platform === b.platform &&
    a.appId === b.appId
  );
}

function platformPlan(info, environment, previous, packages = []) {
  const apps = info.appStreams || [];
  const saved = previous?.appStreams;
  const automatic = !saved || previous.automaticApps === true;
  const host = info.streams[0]?.host || '';
  const domain = host
    .replace(/^www\./, '')
    .split('.')
    .reverse()
    .join('.');
  const ownIds = new Set([
    domain,
    ...['app', 'mobile', 'ios', 'android'].map(
      (suffix) => domain + '.' + suffix,
    ),
  ]);
  const production =
    environment === 'production' &&
    !nonProduction.test(info.propertyName) &&
    !nonProduction.test(host);
  const reasons = {};
  const selected = apps.filter((s) => {
    const known = saved?.find((a) => sameApp(a, s));
    const sameIdentity = (a) =>
      a.platform === s.platform && a.appId === s.appId;
    const candidate =
      production &&
      !nonProduction.test(s.streamName) &&
      !nonProduction.test(s.appId);
    let reason;
    if (!automatic) reason = known ? 'saved' : 'excluded';
    else if (!candidate) reason = 'test';
    else if (known) reason = 'saved';
    else if (saved?.some((a) => a.streamId === s.streamId || sameIdentity(a)))
      reason = 'changed';
    else if (apps.filter(sameIdentity).length !== 1) reason = 'duplicate';
    else if (saved) {
      // Only a new platform with a previously approved identifier can join
      // automatically. A replacement of an existing stream needs approval.
      reason = previous.automaticAppIds?.includes(s.appId)
        ? 'approved_id'
        : 'review';
    } else if (packages.includes(s.appId)) reason = 'store';
    else if (!packages.length && domain.includes('.') && ownIds.has(s.appId))
      reason = 'domain';
    else reason = 'review';
    reasons[s.streamId] = reason;
    return ['store', 'domain', 'saved', 'approved_id'].includes(reason);
  });
  const web =
    info.streams.find((s) => s.streamId === previous?.streamId) ||
    (info.streams.length === 1 ? info.streams[0] : null);
  const keepWeb =
    previous?.streamId === web?.streamId && previous?.realtimeWeb !== undefined;
  const dedicated =
    !!web &&
    production &&
    !nonProduction.test(web.streamName) &&
    !/\b(shared|multi[- ]?site|condiviso)\b/i.test(
      [info.propertyName, web.streamName].join(' '),
    );
  const realtimeWeb = keepWeb
    ? previous.realtimeWeb
    : previous?.realtimeWeb === undefined && dedicated;
  return {
    appStreamIds: selected.map((s) => s.streamId),
    automaticApps: automatic,
    realtimeWeb,
    webStreamId: web?.streamId ?? null,
    webReason: keepWeb ? 'saved' : realtimeWeb ? 'host' : 'review',
    reasons,
  };
}
module.exports = { platformPlan };
