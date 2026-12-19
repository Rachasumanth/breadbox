// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vitest';
import {
  filterRelevantResults,
  parseBingRss,
  parseDuckDuckGoHtml,
  parseDuckDuckGoInstant,
  parseWikipediaOpenSearch,
  webSearch,
} from '../src/tools.js';

const DDG_FIXTURE = `
<html><body>
<div class="result"><a class="result__a" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fexample.com%2Fdht22&amp;rut=abc">DHT22 datasheet — Example</a>
<a class="result__snippet">The DHT22 is a digital temperature and humidity sensor.</a></div>
<div class="result"><a class="result__a" href="https://example.org/dht22-guide">DHT22 guide</a>
<a class="result__snippet">How to wire the DHT22.</a></div>
</body></html>`;

const BING_RSS_FIXTURE = `<?xml version="1.0"?><rss><channel>
<item><title>DHT22 Datasheet PDF</title><link>https://example.com/dht22.pdf</link><description>DHT22 digital humidity sensor datasheet.</description></item>
<item><title>DHT22 tutorial</title><link>https://example.org/tutorial</link><description>Using the DHT22 with Arduino.</description></item>
</channel></rss>`;

describe('web research — parsers', () => {
  it('parses DuckDuckGo HTML results and unwraps uddg redirect links', () => {
    const results = parseDuckDuckGoHtml(DDG_FIXTURE, 5);
    expect(results).toHaveLength(2);
    expect(results[0]).toEqual({
      title: 'DHT22 datasheet — Example',
      url: 'https://example.com/dht22',
      snippet: 'The DHT22 is a digital temperature and humidity sensor.',
    });
    expect(results[1].url).toBe('https://example.org/dht22-guide');
  });

  it('parses Bing RSS items', () => {
    const results = parseBingRss(BING_RSS_FIXTURE, 5);
    expect(results).toHaveLength(2);
    expect(results[0].title).toBe('DHT22 Datasheet PDF');
    expect(results[0].url).toBe('https://example.com/dht22.pdf');
    expect(results[0].snippet).toContain('DHT22');
  });

  it('parses Wikipedia opensearch and DuckDuckGo instant answers', () => {
    const wiki = parseWikipediaOpenSearch(['DHT22', ['DHT22'], ['Digital humidity sensor'], ['https://en.wikipedia.org/wiki/DHT22']], 5);
    expect(wiki).toEqual([{ title: 'DHT22', url: 'https://en.wikipedia.org/wiki/DHT22', snippet: 'Digital humidity sensor' }]);

    const instant = parseDuckDuckGoInstant(
      {
        Heading: 'DHT22',
        AbstractText: 'The DHT22 is a digital temperature and humidity sensor.',
        AbstractURL: 'https://en.wikipedia.org/wiki/DHT22',
        RelatedTopics: [{ Text: 'DHT22 pinout', FirstURL: 'https://example.com/pinout' }, { Topics: [{ Text: 'DHT22 vs DHT11', FirstURL: 'https://example.com/compare' }] }],
      },
      5,
    );
    expect(instant).toHaveLength(3);
    expect(instant[0].url).toBe('https://en.wikipedia.org/wiki/DHT22');
    expect(instant[2].title).toBe('DHT22 vs DHT11');
  });

  it('drops irrelevant/decoy results that share no query tokens', () => {
    const decoys = [
      { title: 'Skincare contact us', url: 'https://shop.example.com/contact', snippet: 'Feel free to contact us for skincare.' },
      { title: 'Yahoo Mail', url: 'https://mail.yahoo.com/', snippet: 'Free email storage.' },
    ];
    expect(filterRelevantResults('DHT22 datasheet', decoys)).toEqual([]);
    const good = [{ title: 'DHT22 datasheet', url: 'https://example.com/dht22', snippet: 'Digital humidity sensor' }];
    expect(filterRelevantResults('DHT22 datasheet', [...decoys, ...good])).toHaveLength(3);
  });
});

describe('web research — provider chain', () => {
  const fakeFetch = (routes: Record<string, (url: string) => { status: number; body: string } | undefined>) => {
    return (async (url: any) => {
      const u = String(url);
      for (const [prefix, handler] of Object.entries(routes)) {
        if (u.startsWith(prefix)) {
          const r = handler(u);
          if (!r) break;
          return { ok: r.status >= 200 && r.status < 300, status: r.status, headers: new Map([['content-type', 'text/html']]), text: async () => r.body, arrayBuffer: async () => new TextEncoder().encode(r.body).buffer, url: u } as any;
        }
      }
      return { ok: false, status: 503, headers: new Map(), text: async () => '', arrayBuffer: async () => new ArrayBuffer(0), url: u } as any;
    }) as typeof fetch;
  };

  it('falls through challenged/irrelevant providers to the first one with relevant results', async () => {
    const fetchImpl = fakeFetch({
      'https://html.duckduckgo.com/': () => ({ status: 202, body: '<html><title>DuckDuckGo</title>challenge</html>' }),
      'https://lite.duckduckgo.com/': () => ({ status: 202, body: 'challenge' }),
      'https://www.bing.com/': () => ({
        status: 200,
        body: '<?xml version="1.0"?><rss><channel><item><title>Skincare shop</title><link>https://shop.example.com/</link><description>Contact us for skincare.</description></item></channel></rss>',
      }),
      'https://en.wikipedia.org/': () => ({ status: 200, body: JSON.stringify(['DHT22', ['DHT22'], ['Digital humidity and temperature sensor'], ['https://en.wikipedia.org/wiki/DHT22']]) }),
    });
    const { results, source, attempts } = await webSearch('DHT22 datasheet', 4, fetchImpl);
    expect(source).toBe('wikipedia');
    expect(results).toHaveLength(1);
    expect(results[0].url).toBe('https://en.wikipedia.org/wiki/DHT22');
    expect(attempts.some((a) => a.startsWith('duckduckgo:'))).toBe(true);
    expect(attempts.some((a) => a.startsWith('bing-rss:'))).toBe(true);
  });

  it('returns an empty result with diagnostics when every provider fails', async () => {
    const fetchImpl = fakeFetch({});
    const { results, attempts } = await webSearch('DHT22 datasheet', 4, fetchImpl);
    expect(results).toEqual([]);
    expect(attempts.length).toBeGreaterThanOrEqual(5);
  });

  it('uses the DuckDuckGo HTML provider first when it returns relevant results', async () => {
    const fetchImpl = fakeFetch({
      'https://html.duckduckgo.com/': () => ({ status: 200, body: DDG_FIXTURE }),
    });
    const { results, source } = await webSearch('DHT22 datasheet', 4, fetchImpl);
    expect(source).toBe('duckduckgo');
    expect(results).toHaveLength(2);
  });
});
