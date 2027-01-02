import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const root = join(dirname(fileURLToPath(import.meta.url)), '../..');

function source(relativePath: string): string {
  return readFileSync(join(root, relativePath), 'utf8');
}

describe('public crawl and cache surface', () => {
  it('serves real robots.txt and sitemap.xml instead of the SPA shell', () => {
    const robots = source('public/robots.txt');
    const sitemap = source('public/sitemap.xml');
    expect(robots).toContain('User-agent: *');
    expect(robots).toContain('https://pulse-chi-nine.vercel.app/sitemap.xml');
    expect(robots).not.toContain('<div id="root">');
    expect(sitemap).toContain('https://pulse-chi-nine.vercel.app/');
    expect(sitemap).toContain('https://pulse-chi-nine.vercel.app/map');
    expect(sitemap).toContain('https://pulse-chi-nine.vercel.app/discover');
    expect(sitemap).toContain('https://pulse-chi-nine.vercel.app/events');
    expect(sitemap).not.toContain('<div id="root">');
  });

  it('caches hashed assets for a year and keeps the shell and service worker revalidated', () => {
    const vercel = JSON.parse(source('vercel.json')) as {
      headers: Array<{ source: string; headers: Array<{ key: string; value: string }> }>;
    };
    const cache = (sourcePath: string) => {
      const group = vercel.headers.find(entry => entry.source === sourcePath);
      return group?.headers.find(header => header.key === 'Cache-Control')?.value;
    };
    expect(cache('/assets/(.*)')).toBe('public, max-age=31536000, immutable');
    expect(cache('/index.html')).toBe('no-cache');
    expect(cache('/')).toBe('no-cache');
    expect(cache('/sw.js')).toBe('no-cache');
  });

  it('keeps a single CSP in vercel.json and does not embed one in index.html', () => {
    const html = source('index.html');
    const vercel = source('vercel.json');
    expect(html).not.toMatch(/http-equiv=["']Content-Security-Policy["']/i);
    expect(html).not.toContain('fonts.googleapis.com');
    expect(html).not.toContain('fonts.gstatic.com');
    expect(html).not.toContain('533');
    expect(html).toContain('summary_large_image');
    expect(html).toContain('https://pulse-chi-nine.vercel.app/og.png');
    expect(html).toContain('content="1200"');
    expect(html).toContain('content="630"');
    expect(html).toContain('50 U.S. cities');
    expect(vercel).toContain('https://va.vercel-scripts.com');
    expect(vercel).toContain("connect-src 'self' https: wss:");
    expect(vercel.match(/Content-Security-Policy/g)).toHaveLength(1);
  });
});
