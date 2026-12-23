import type { AnalyticsData } from './social.integrations.interface';

// Optional profile fields depend on account type, audience size and scopes.
// Keep each request independent so a refused metric cannot hide media insights.
export async function metaProfile(
  url: string, token: string, since: number, until: number, instagram = false
): Promise<AnalyticsData[]> {
  const read = async (path: string) => {
    try {
      const response = await fetch(url + path, {
        headers: { Authorization: 'Bearer ' + token },
        signal: AbortSignal.timeout(10000),
      });
      return await response.json();
    } catch {
      return null;
    }
  };
  const metric = instagram ? 'profile_views&metric_type=total_value' : 'page_views_total';
  const [profile, visits] = await Promise.all([
    read('?fields=followers_count'),
    read('/insights?metric=' + metric + '&period=day&since=' + since + '&until=' + until),
  ]);
  const rows: AnalyticsData[] = [];
  const today = new Date().toISOString().slice(0, 10);
  if (Number.isFinite(profile?.followers_count)) {
    rows.push({ label: 'Followers', data: [{ date: today, total: String(profile.followers_count) }] });
  }
  const item = visits?.data?.[0];
  const values = instagram ? [{ value: item?.total_value?.value, end_time: today }] : item?.values;
  const data = (values || []).flatMap((point: any) =>
    Number.isFinite(point?.value) && point.end_time
      ? [{ date: point.end_time.slice(0, 10), total: String(point.value) }]
      : []
  );
  if (data.length) rows.push({ label: 'Profile views', data });
  return rows;
}
