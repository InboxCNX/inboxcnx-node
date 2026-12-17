// Writes src/version.ts from package.json. A library that reads its package.json at import
// time breaks in bundlers (Turbopack, webpack), so the version ships as a constant.
import { readFileSync, writeFileSync } from 'node:fs';

const { version } = JSON.parse(readFileSync('package.json', 'utf8'));
writeFileSync(
  'src/version.ts',
  `// Written by scripts/version.mjs from package.json. Do not edit.\n/** The version of this library, also sent as \`User-Agent: inboxcnx-node/<version>\`. */\nexport const VERSION = '${version}';\n`,
);
