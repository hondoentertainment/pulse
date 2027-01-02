#!/usr/bin/env node
/**
 * Prove each Vercel api/ entry loads the way the Node runtime does.
 *
 * 1. Walk every relative import reachable from api/ and reject specifiers
 *    that Node ESM cannot resolve (no .js/.mjs/.cjs/.json extension, or the
 *    file is missing).
 * 2. Typecheck api/ with tsconfig.api.json (moduleResolution NodeNext) and
 *    fail on relative-specifier diagnostics (TS2835 and friends). Older
 *    handler type errors stay visible in a full `tsc -p tsconfig.api.json`
 *    run; they are not this gate.
 * 3. Transpile the graph with TypeScript without rewriting specifiers, then
 *    dynamically import each api entry. An extensionless import throws
 *    ERR_MODULE_NOT_FOUND here, which is the night-coach production failure.
 *
 *   node scripts/check-api-node-esm.mjs
 *   node scripts/check-api-node-esm.mjs --entry api/cron/night-coach.ts
 *   node scripts/check-api-node-esm.mjs --specifiers-only
 *   node scripts/check-api-node-esm.mjs --entry api/cron/night-coach.ts --skip-tsc
 */
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import ts from 'typescript';
import { collectApiEsmGraph } from './api-esm-graph.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const outDir = join(root, 'dist', 'api-node-esm');

const RELATIVE_SPECIFIER_CODES = new Set([
  2307, // Cannot find module — kept only when the specifier is relative
  2823,
  2834,
  2835,
  2836,
  2846,
  5097,
]);

function parseArgs(argv) {
  const entries = [];
  let specifiersOnly = false;
  let skipTsc = false;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--specifiers-only') specifiersOnly = true;
    else if (arg === '--skip-tsc') skipTsc = true;
    else if (arg === '--entry') {
      const value = argv[i + 1];
      if (!value) throw new Error('--entry requires a path');
      entries.push(value);
      i += 1;
    } else {
      throw new Error(`unknown argument: ${arg}`);
    }
  }
  return { entries, specifiersOnly, skipTsc };
}

function relativeSpecifierDiagnostics() {
  const configPath = join(root, 'tsconfig.api.json');
  const read = ts.readConfigFile(configPath, ts.sys.readFile);
  if (read.error) {
    return [`tsconfig.api.json: ${ts.flattenDiagnosticMessageText(read.error.messageText, '\n')}`];
  }
  const parsed = ts.parseJsonConfigFileContent(read.config, ts.sys, root);
  const program = ts.createProgram({ rootNames: parsed.fileNames, options: parsed.options });
  const blocking = [];
  for (const diagnostic of ts.getPreEmitDiagnostics(program)) {
    if (!RELATIVE_SPECIFIER_CODES.has(diagnostic.code)) continue;
    const text = ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n');
    if (diagnostic.code === 2307 && !/['"]\.[^'"]+['"]/.test(text)) continue;
    const file = diagnostic.file ? relative(root, diagnostic.file.fileName) : 'tsconfig.api.json';
    const at =
      diagnostic.file && diagnostic.start != null
        ? diagnostic.file.getLineAndCharacterOfPosition(diagnostic.start)
        : null;
    const loc = at ? `${file}:${at.line + 1}` : file;
    blocking.push(`${loc} TS${diagnostic.code}: ${text}`);
  }
  return blocking;
}

function emitGraph(files) {
  rmSync(outDir, { recursive: true, force: true });
  for (const rel of files) {
    const sourcePath = join(root, rel);
    const dest = join(outDir, rel.replace(/\.tsx?$/, '.js'));
    mkdirSync(dirname(dest), { recursive: true });
    if (!rel.endsWith('.ts') && !rel.endsWith('.tsx')) {
      writeFileSync(dest, readFileSync(sourcePath));
      continue;
    }
    const transpiled = ts.transpileModule(readFileSync(sourcePath, 'utf8'), {
      fileName: sourcePath,
      compilerOptions: {
        target: ts.ScriptTarget.ES2022,
        module: ts.ModuleKind.ESNext,
        sourceMap: false,
      },
      reportDiagnostics: true,
    });
    const syntax = (transpiled.diagnostics ?? []).filter(
      diagnostic => diagnostic.category === ts.DiagnosticCategory.Error
    );
    if (syntax.length > 0) {
      const text = syntax
        .map(diagnostic => ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n'))
        .join('\n');
      throw new Error(`transpile failed for ${rel}: ${text}`);
    }
    writeFileSync(dest, transpiled.outputText);
  }
}

async function importEntries(entries) {
  const failures = [];
  for (const entry of entries) {
    const compiled = join(outDir, entry.replace(/\.tsx?$/, '.js'));
    try {
      await import(pathToFileURL(compiled).href);
      console.log(`loaded ${entry.replace(/\.tsx?$/, '.js')} under Node ${process.version}`);
    } catch (error) {
      failures.push({ entry, error });
      console.error(`failed to load ${entry}`);
      console.error(error);
    }
  }
  return failures;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const graph = collectApiEsmGraph(root);
  if (graph.offenders.length > 0 || graph.unresolved.length > 0) {
    console.error('api Node ESM relative imports are not loadable:');
    for (const line of [
      ...graph.offenders,
      ...graph.unresolved.map(item => `${item} (unresolved)`),
    ]) {
      console.error(`  ${line}`);
    }
    process.exit(1);
  }
  console.log(
    `api esm: ${graph.files.length} files, ${graph.entries.length} entries, 0 extensionless relative imports`
  );

  if (args.specifiersOnly) return;

  if (!args.skipTsc) {
    const diagnostics = relativeSpecifierDiagnostics();
    if (diagnostics.length > 0) {
      console.error('tsconfig.api.json (NodeNext) reported relative specifier errors:');
      for (const line of diagnostics) console.error(`  ${line}`);
      process.exit(1);
    }
    console.log('api esm: NodeNext reported 0 relative-specifier errors');
  }

  const selected = (args.entries.length > 0 ? args.entries : graph.entries).map(entry =>
    entry.split('\\').join('/')
  );
  const unknown = selected.filter(entry => !graph.entries.includes(entry));
  if (unknown.length > 0) {
    console.error(`not an api function entry: ${unknown.join(', ')}`);
    process.exit(1);
  }

  emitGraph(graph.files);
  const failures = await importEntries(selected);
  if (failures.length > 0) process.exit(1);
  console.log(
    `api esm: ${selected.length} ${selected.length === 1 ? 'entry' : 'entries'} loaded under Node`
  );
}

main().catch(error => {
  console.error(error);
  process.exit(1);
});
