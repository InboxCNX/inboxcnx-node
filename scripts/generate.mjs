// Regenerates src/generated/ from an OpenAPI spec. Never edit that folder by hand.
//
//   node scripts/generate.mjs [spec]   a file path or URL, by default the live spec
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const OUT = 'src/generated';
const source = process.argv[2] ?? 'https://api.inboxcnx.com/openapi.json';

// Read once, so the generator and the lists below see the same spec.
const text = /^https?:\/\//.test(source)
  ? await (async () => {
      const res = await fetch(source);
      if (!res.ok) throw new Error(`${source} answered ${res.status}`);
      return res.text();
    })()
  : readFileSync(source, 'utf8');
const spec = JSON.parse(text);
const dir = mkdtempSync(join(tmpdir(), 'inboxcnx-spec-'));
try {
  writeFileSync(join(dir, 'openapi.json'), text);
  execFileSync(
    'openapi-ts',
    [
      '-s',
      '--no-log-file',
      '-i',
      join(dir, 'openapi.json'),
      '-o',
      OUT,
      '-c',
      '@hey-api/client-fetch',
    ],
    { stdio: 'inherit' },
  );
} finally {
  rmSync(dir, { recursive: true, force: true });
}

// Two repairs of the generator's output. It turns the escaped `\u0000` in
// descriptions into a NUL byte, which makes git treat the file as binary. And
// it writes an open enum as `'a' | string`, which TypeScript reduces to
// `string`, so an editor would offer none of the known values.
for (const entry of readdirSync(OUT, { recursive: true, withFileTypes: true })) {
  if (!entry.isFile()) continue;
  const path = join(entry.parentPath, entry.name);
  const content = readFileSync(path, 'utf8');
  const repaired = content
    .replaceAll('\0', '\\u0000')
    .replace(/('(?:[^'\\\n]|\\.)*') \| string\b/g, '$1 | (string & {})');
  if (repaired !== content) writeFileSync(path, repaired);
}

// The operations that take a required Idempotency-Key, for the client to fill.
const resolve = (p) => (p.$ref ? spec.components.parameters[p.$ref.split('/').pop()] : p);
const idempotent = [];
// The operations that answer with a file, whatever its content type.
const binary = [];
for (const item of Object.values(spec.paths)) {
  for (const op of Object.values(item)) {
    const params = (op.parameters ?? []).map(resolve);
    if (params.some((p) => p.in === 'header' && p.required && /^idempotency-key$/i.test(p.name))) {
      idempotent.push(op.operationId);
    }
    const success = Object.entries(op.responses).filter(([status]) => status.startsWith('2'));
    const bodies = success.flatMap(([, r]) => Object.values(r.content ?? {}));
    if (bodies.some((b) => b.schema?.format === 'binary')) binary.push(op.operationId);
  }
}
// Each operation's success responses by name: TypeScript cannot read them off
// the generated functions, whose result type depends on a type parameter.
const sdk = readFileSync(join(OUT, 'sdk.gen.ts'), 'utf8');
const types = readFileSync(join(OUT, 'types.gen.ts'), 'utf8');
const names = [...sdk.matchAll(/^export const (\w+) = /gm)].map((m) => m[1]).sort();
const responses = names.map((name) => {
  const type = `${name[0].toUpperCase()}${name.slice(1)}Responses`;
  if (!types.includes(`export type ${type} = `)) throw new Error(`no ${type} for ${name}`);
  return [name, type];
});

// One namespace per tag, camelCase without `and`. A method drops the tag's
// noun when that noun is all that follows the verb (`listMessages` →
// `messages.list`); any other operationId stays whole.
const words = (tag) => tag.split(/\s+/).filter((w) => w.toLowerCase() !== 'and');
const camel = (ws) =>
  ws.map((w, i) => (i ? w[0].toUpperCase() : w[0].toLowerCase()) + w.slice(1)).join('');
const singular = (w) =>
  w
    .replace(/(x|s|ch|sh)es$/, '$1')
    .replace(/ies$/, 'y')
    .replace(/s$/, '');
const namespaces = {};
const docs = {};
const scopes = {};
for (const item of Object.values(spec.paths)) {
  for (const op of Object.values(item)) {
    const tag = op.tags?.[0];
    if (!tag) throw new Error(`${op.operationId} has no tag`);
    const ns = camel(words(tag));
    const noun = `${ns[0].toUpperCase()}${ns.slice(1)}`;
    const [, verb, rest] = /^([a-z]+)(.*)$/.exec(op.operationId);
    const method = rest === noun || rest === singular(noun) ? verb : op.operationId;
    namespaces[ns] ??= {};
    if (namespaces[ns][method]) {
      throw new Error(`${ns}.${method} would name ${namespaces[ns][method]} and ${op.operationId}`);
    }
    namespaces[ns][method] = op.operationId;
    docs[op.operationId] = [op.summary, op.description].filter(Boolean).join('\n\n');
    // Alternatives, one per credential type; each lists the scopes it needs.
    const sets = (op.security ?? spec.security ?? []).map((alt) =>
      Object.values(alt).flat().sort(),
    );
    scopes[op.operationId] = [...new Set(sets.map((set) => JSON.stringify(set)))].map((set) =>
      JSON.parse(set),
    );
  }
}
const sorted = (object) =>
  Object.fromEntries(Object.entries(object).sort(([a], [b]) => a.localeCompare(b)));
for (const ns of Object.keys(namespaces)) namespaces[ns] = sorted(namespaces[ns]);
// The namespaces as a type with each operation's summary and description, so
// an editor shows them on the client's methods, which a mapped type would drop.
const jsdoc = (text, indent) =>
  [
    '/**',
    ...text
      .replaceAll('*/', '*\\/')
      .split('\n')
      .map((line) => (line ? ` * ${line}` : ' *')),
    ' */',
  ]
    .map((line) => `${indent}${line}`)
    .join('\n');
const tagDocs = Object.fromEntries(
  (spec.tags ?? []).map((t) => [camel(words(t.name)), t.description ?? '']),
);
const operationsType = Object.entries(sorted(namespaces)).flatMap(([ns, methods]) => [
  ...(tagDocs[ns] ? [jsdoc(tagDocs[ns], '  ')] : []),
  `  ${ns}: {`,
  ...Object.entries(methods).flatMap(([method, id]) => [
    jsdoc(docs[id], '    '),
    `    ${method}: Call<'${id}'>;`,
  ]),
  '  };',
]);
const apiVersion = spec.info.version;
if (!apiVersion) throw new Error('the spec names no API version (info.version)');
const batchIds =
  spec.paths['/v1/messages/batch'].post.requestBody.content['application/json'].schema.properties
    .ids;

writeFileSync(
  join(OUT, 'operations.gen.ts'),
  [
    '// This file is auto-generated by scripts/generate.mjs',
    '',
    "import type { Call } from '../client.js';",
    `import type { ${responses.map(([, t]) => t).join(', ')} } from './types.gen.js';`,
    '',
    `export const IDEMPOTENT_OPERATIONS = ${JSON.stringify(idempotent.sort())} as const;`,
    `export const BINARY_OPERATIONS = ${JSON.stringify(binary.sort())} as const;`,
    '/** The version of the InboxCNX API this library speaks. Every request sends it as `X-InboxCNX-Version`. */',
    `export const API_VERSION = '${apiVersion}';`,
    `export const MESSAGE_BATCH_MAX_IDS = ${batchIds.maxItems};`,
    '',
    `export const NAMESPACES = ${JSON.stringify(sorted(namespaces), null, 2)} as const;`,
    '',
    '/** Per operation, the scope sets that allow it, one per credential type. An empty set needs no scope. */',
    `export const OPERATION_SCOPES: Record<string, readonly (readonly string[])[]> = ${JSON.stringify(sorted(scopes))};`,
    '',
    '/** Every operation of the API in the namespace of its tag, each returning its response body and throwing `ApiError` outside 2xx. */',
    'export type InboxCNXOperations = {',
    ...operationsType,
    '};',
    '',
    'export type OperationResponses = {',
    ...responses.map(([n, t]) => `  ${n}: ${t};`),
    '};',
    '',
  ].join('\n'),
);
