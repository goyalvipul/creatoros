import { describe, expect, it } from 'vitest';
import { fetchFacebookPageDaily } from './meta/facebook';
import type { ConnectorContext } from './types';

describe('Facebook dated Page metrics', () => {
  it('keeps available daily values when another metric is rejected', async () => {
    const ctx: ConnectorContext = {
      credentials: { accessToken: 'test' },
      config: {},
      now: () => 0,
      sleep: async () => {},
      fetch: async (url) => {
        const metric = new URL(url).searchParams.get('metric');
        if (metric === 'page_post_engagements') return new Response('not available', { status: 403 });
        return new Response(
          JSON.stringify({
            data: [
              {
                name: metric,
                values: [
                  { value: 8, end_time: '2026-12-25T08:00:00+0000' },
                  { value: null, end_time: '2026-12-26T08:00:00+0000' },
                ],
              },
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      },
    };
    const result = await fetchFacebookPageDaily(ctx, 'page1');
    expect(result.rows).toEqual([
      { day: '2026-12-24', metric: 'views', value: 8 },
      { day: '2026-12-24', metric: 'page_views', value: 8 },
    ]);
    expect(result.failures).toHaveLength(1);
  });
});
