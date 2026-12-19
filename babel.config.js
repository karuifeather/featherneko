const fs = require('fs');
const path = require('path');

/**
 * Nearest `.env` walking up from this folder. Git worktrees live under the main checkout
 * (`.claude/worktrees/<name>`) and have no `.env` of their own; without this, a build made in a
 * worktree silently inlines `undefined` for every `@env` value (e.g. an empty MAL client id, which
 * makes every MAL API call 403 and every discussion "Couldn't load").
 */
function findEnvFile(start) {
  let dir = start;
  for (;;) {
    const candidate = path.join(dir, '.env');
    if (fs.existsSync(candidate)) return candidate;
    const parent = path.dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

function readEnvKey(file, key) {
  if (!file) return '';
  const line = fs
    .readFileSync(file, 'utf8')
    .split(/\r?\n/)
    .find((l) => l.trim().startsWith(`${key}=`));
  return line ? line.slice(line.indexOf('=') + 1).trim().replace(/^["']|["']$/g, '') : '';
}

const envFile = findEnvFile(__dirname);
const isProduction = process.env.NODE_ENV === 'production' || process.env.BABEL_ENV === 'production';
if (isProduction && !readEnvKey(envFile, 'MAL_CLIENT_ID') && !process.env.MAL_CLIENT_ID) {
  const msg =
    `MAL_CLIENT_ID is missing (looked for .env from ${__dirname} upward; found ${envFile ?? 'none'}). ` +
    'The build would ship without MAL access (every discussion fails). Set ALLOW_MISSING_ENV=1 to build anyway.';
  if (process.env.ALLOW_MISSING_ENV !== '1') throw new Error(msg);
  console.warn(`[babel] ${msg}`);
}

module.exports = function (api) {
  api.cache(true);
  return {
    presets: [
      ['babel-preset-expo', { jsxImportSource: 'nativewind' }],
      'nativewind/babel',
    ],
    plugins: [
      [
        'module:react-native-dotenv',
        {
          moduleName: '@env',
          path: envFile ?? '.env',
        },
      ],
      'react-native-reanimated/plugin', // must be last
    ],
  };
};
