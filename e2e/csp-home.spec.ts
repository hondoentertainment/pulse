import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';

const vercel = JSON.parse(readFileSync(new URL('../vercel.json', import.meta.url), 'utf8')) as {
  headers: Array<{ headers: Array<{ key: string; value: string }> }>;
};
const csp = vercel.headers
  .flatMap(group => group.headers)
  .find(header => header.key === 'Content-Security-Policy')?.value;

test('home page loads under the vercel.json CSP with no violations', async ({ page }) => {
  expect(csp).toBeTruthy();
  const consoleViolations: string[] = [];
  page.on('console', msg => {
    const text = msg.text();
    if (
      /content security policy|refused to (load|connect|apply|execute|create|frame)/i.test(text)
    ) {
      consoleViolations.push(text);
    }
  });

  await page.addInitScript(() => {
    const violations: string[] = [];
    (window as unknown as { __cspViolations: string[] }).__cspViolations = violations;
    document.addEventListener('securitypolicyviolation', event => {
      violations.push(`${event.violatedDirective} ${event.blockedURI}`);
    });
  });

  await page.route('**/*', async route => {
    const response = await route.fetch();
    const headers = { ...response.headers() };
    if (route.request().resourceType() === 'document') {
      headers['content-security-policy'] = csp!;
    }
    await route.fulfill({ response, headers });
  });

  const fontStatuses: number[] = [];
  page.on('response', response => {
    if (response.url().includes('.woff2')) fontStatuses.push(response.status());
  });

  const documentResponse = await page.goto('/');
  expect(documentResponse?.headers()['content-security-policy']).toContain("font-src 'self'");
  await page.waitForLoadState('domcontentloaded');
  await expect(page).toHaveTitle(/Pulse/i);
  await page.waitForTimeout(1500);

  const html = await page.content();
  expect(html).not.toContain('Content-Security-Policy');
  expect(html).not.toContain('fonts.googleapis.com');
  expect(html).not.toContain('fonts.gstatic.com');

  const pageViolations = await page.evaluate(
    () =>
      (window as unknown as { __cspViolations?: string[] }).__cspViolations ?? [
        'csp listener missing',
      ]
  );
  expect(consoleViolations, consoleViolations.join('\n')).toEqual([]);
  expect(pageViolations, pageViolations.join('\n')).toEqual([]);
  expect(fontStatuses.some(status => status === 200)).toBe(true);

  const robots = await page.request.get('/robots.txt');
  const robotsBody = await robots.text();
  expect(robots.status()).toBe(200);
  expect(robotsBody).toContain('Sitemap:');
  expect(robotsBody).not.toContain('<div id="root">');

  const sitemap = await page.request.get('/sitemap.xml');
  const sitemapBody = await sitemap.text();
  expect(sitemap.status()).toBe(200);
  expect(sitemapBody).toContain('https://pulse-chi-nine.vercel.app/map');
  expect(sitemapBody).not.toContain('<div id="root">');

  const og = await page.request.get('/og.png');
  expect(og.status()).toBe(200);
  expect(og.headers()['content-type'] ?? '').toContain('image/png');
});
