import { spawnSync } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  collectApiEsmGraph,
  relativeImportSpecifiers,
  specifierNeedsNodeExtension,
} from '../../scripts/api-esm-graph.mjs';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

function runCheck(args: string[]) {
  return spawnSync(process.execPath, ['scripts/check-api-node-esm.mjs', ...args], {
    cwd: repoRoot,
    encoding: 'utf8',
    timeout: 120_000,
  });
}

describe('api Node ESM import guard', () => {
  it('rejects the extensionless specifier that crashed night-coach', () => {
    const source = "import { glanceText, type GlancePushPayload } from './glance-push'\n";
    const specs = relativeImportSpecifiers(source);
    expect(specs.filter(specifierNeedsNodeExtension)).toEqual(['./glance-push']);
    expect(specifierNeedsNodeExtension('./glance-push.js')).toBe(false);
  });

  it('requires .js on every relative import reachable from api/', () => {
    const graph = collectApiEsmGraph(repoRoot);
    expect(graph.files.length).toBeGreaterThan(20);
    expect(graph.entries).toContain('api/cron/night-coach.ts');
    expect(graph.offenders).toEqual([]);
    expect(graph.unresolved).toEqual([]);
    expect(graph.edges).toContainEqual({
      from: 'src/lib/venue-surge-notify.ts',
      spec: './glance-push.js',
    });
    expect(graph.edges).toContainEqual({
      from: 'src/lib/im-here-notify.ts',
      spec: './glance-push.js',
    });
    expect(graph.edges).toContainEqual({
      from: 'src/lib/launch-city-quiet.ts',
      spec: './coast-cities.js',
    });
  });

  it('loads the compiled night-coach entry under Node', () => {
    const result = runCheck(['--entry', 'api/cron/night-coach.ts', '--skip-tsc']);
    expect(result.status, `${result.stdout}\n${result.stderr}`).toBe(0);
    expect(result.stdout).toContain('loaded api/cron/night-coach.js under Node');
  }, 120_000);
});
