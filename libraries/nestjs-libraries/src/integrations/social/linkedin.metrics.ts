import type { AnalyticsData } from './social.integrations.interface';
import { linkedinGet } from './linkedin.client';

const day = 86400000;
const utcDay = (t: number) => new Date(t).toISOString().slice(0, 10);
const today = () => utcDay(Date.now());

// A failed source carries no points. Keep it separate from measured zeroes,
// including when another endpoint succeeds for the same Page.
function unavailable(
  label: string,
  error?: { httpStatus?: number },
): AnalyticsData {
  const status = error?.httpStatus;
  const reason: AnalyticsData['unavailable'] = !error
    ? 'not_configured'
    : status === 401
      ? 'reconnect_required'
      : status === 403
        ? 'permission_required'
        : status === 429
          ? 'rate_limited'
          : 'provider_error';
  return { label, data: [], unavailable: reason };
}

function snapshot(label: string, value: number) {
  return Number.isFinite(value)
    ? [{ label, data: [{ date: today(), total: value }] }]
    : [];
}

export async function memberStats(
  token: string,
  postId?: string,
): Promise<AnalyticsData[]> {
  const label = postId ? 'Post' : 'Followers';
  if (process.env.LINKEDIN_MEMBER_ANALYTICS !== 'true')
    return [unavailable(label)];
  try {
    if (!postId) {
      const result = await linkedinGet(token, 'rest/memberFollowersCount?q=me');
      return snapshot(label, result.elements?.[0]?.memberFollowersCount);
    }
    const kind = postId.startsWith('urn:li:ugcPost:') ? 'ugc' : 'share';
    const labels: Record<string, string> = {
      IMPRESSION: 'Impressions',
      MEMBERS_REACHED: 'Reach',
      REACTION: 'Reactions',
      COMMENT: 'Comments',
      RESHARE: 'Shares',
      LINK_CLICKS: 'Outbound Clicks',
    };
    const result = await linkedinGet(
      token,
      `rest/memberCreatorPostAnalytics?q=entity&entity=(${kind}:${encodeURIComponent(postId)})&aggregation=TOTAL`,
    );
    return result.elements.flatMap(
      (m: { metricType: string | Record<string, string>; count: number }) => {
        // LinkedIn also returns the Rest.li union form of the metric enum.
        const key =
          typeof m.metricType === 'string'
            ? m.metricType
            : Object.values(m.metricType || {})[0];
        return Object.prototype.hasOwnProperty.call(labels, key)
          ? snapshot(labels[key], m.count)
          : [];
      },
    );
  } catch (error) {
    return [unavailable(label, error)];
  }
}

const shareFields = {
  Impressions: 'impressionCount',
  'Unique Impressions': 'uniqueImpressionsCount',
  Clicks: 'clickCount',
  Likes: 'likeCount',
  Comments: 'commentCount',
  Shares: 'shareCount',
  Engagement: 'engagement',
};
type Stats = {
  timeRange?: { start: number };
  totalShareStatistics?: Record<string, number>;
  totalPageStatistics?: { views?: { allPageViews?: { pageViews?: number } } };
  followerGains?: { organicFollowerGain?: number; paidFollowerGain?: number };
};

function series(elements: Stats[], post = false): AnalyticsData[] {
  const rows = new Map<string, AnalyticsData>();
  for (const entry of elements) {
    if (!post && !Number.isFinite(entry.timeRange?.start)) continue;
    const date = post ? today() : utcDay(entry.timeRange.start);
    const add = (label: string, value: number) => {
      if (!Number.isFinite(value)) return;
      const row = rows.get(label) || ({ label, data: [] } as AnalyticsData);
      if (label === 'Engagement') row.unit = 'ratio';
      row.data.push({ date, total: value });
      rows.set(label, row);
    };
    add(
      'Page Views',
      entry.totalPageStatistics?.views?.allPageViews?.pageViews,
    );
    add('Organic Followers', entry.followerGains?.organicFollowerGain);
    add('Paid Followers', entry.followerGains?.paidFollowerGain);
    for (const [label, key] of Object.entries(shareFields))
      add(label, entry.totalShareStatistics?.[key]);
  }
  return [...rows.values()];
}

export async function pageStats(
  id: string,
  token: string,
  days: number,
  postId?: string,
): Promise<AnalyticsData[]> {
  const urn = encodeURIComponent('urn:li:organization:' + id);
  const query = '?q=organizationalEntity&organizationalEntity=' + urn;
  const shares = 'rest/organizationalEntityShareStatistics' + query;
  if (postId) {
    const key = postId.startsWith('urn:li:ugcPost:') ? 'ugcPosts' : 'shares';
    // Single-post totals have no timeRange. A missing counter is unknown.
    try {
      const { elements } = await linkedinGet(
        token,
        shares + '&' + key + '=List(' + encodeURIComponent(postId) + ')',
      );
      const rows = series(elements, true);
      if (rows.length) return rows;
      const actions = await linkedinGet(
        token,
        'rest/socialActions/' + encodeURIComponent(postId),
      );
      return [
        ...snapshot('Likes', actions.likesSummary?.totalLikes),
        ...snapshot(
          'Comments',
          actions.commentsSummary?.totalFirstLevelComments,
        ),
      ];
    } catch (error) {
      return [unavailable('Post', error)];
    }
  }
  const end = Date.parse(today());
  const interval = `&timeIntervals=(timeRange:(start:${end - days * day},end:${end}),timeGranularityType:DAY)`;
  const sources = {
    'Page Views':
      'rest/organizationPageStatistics?q=organization&organization=' +
      urn +
      interval,
    'Follower gains':
      'rest/organizationalEntityFollowerStatistics' + query + interval,
    'Share statistics': shares + interval,
    Followers:
      'rest/networkSizes/' + urn + '?edgeType=COMPANY_FOLLOWED_BY_MEMBER',
  };
  return (
    await Promise.all(
      Object.entries(sources).map(async ([label, path]) => {
        try {
          const data = await linkedinGet(token, path);
          return label === 'Followers'
            ? snapshot(label, data.firstDegreeSize)
            : series(data.elements);
        } catch (error) {
          return [unavailable(label, error)];
        }
      }),
    )
  ).flat();
}
