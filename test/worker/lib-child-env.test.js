import test from 'node:test';
import assert from 'node:assert/strict';
import { childEnv } from '../../src/worker/lib/child-env.js';

const kept = [
  'PATH', 'HOME', 'USER', 'LOGNAME', 'SHELL', 'LANG', 'LC_ALL', 'TMPDIR', 'XDG_CONFIG_HOME',
  'HTTPS_PROXY', 'http_proxy', 'no_proxy', 'NODE_EXTRA_CA_CERTS', 'SSL_CERT_FILE', 'CLAUDE_CODE_CLIENT_CERT',
  'ANTHROPIC_API_KEY', 'ANTHROPIC_BASE_URL', 'AWS_PROFILE', 'GOOGLE_APPLICATION_CREDENTIALS', 'CLOUD_ML_REGION',
  'VERTEX_REGION_X', 'AZURE_CLIENT_ID', 'CLAUDE_CODE_USE_BEDROCK', 'CLAUDE_CODE_SKIP_VERTEX_AUTH',
  'CLAUDE_CODE_OAUTH_TOKEN', 'CLAUDE_CONFIG_DIR', 'DISABLE_TELEMETRY', 'LOCI_MODEL',
  'SystemRoot', 'Path', 'USERPROFILE', 'APPDATA', 'ComSpec',
];
const dropped = [
  'ARCTRI_MCP_TOKEN', 'ARCTRI_SESSION', 'CLAUDE_CODE_MESSAGING_TOKEN', 'CLAUDE_CODE_MESSAGING_SOCKET',
  'CLAUDE_CODE_SESSION_ID', 'CLAUDECODE', 'CLAUDE_PID', 'SSH_AUTH_SOCK', 'GITHUB_TOKEN', 'DATABASE_URL',
  'NODE_OPTIONS', 'PWD',
];
const envOf = (names) => Object.fromEntries(names.map((name) => [name, `value of ${name}`]));

test('childEnv passes what claude needs to run, sign in and reach the API', () => {
  assert.deepStrictEqual(childEnv(envOf(kept)), envOf(kept));
});

test('childEnv drops session handles and unrelated secrets', () => {
  assert.deepStrictEqual(childEnv(envOf(dropped)), {});
});

test('childEnv passes the extra names listed in LOCI_ENV_PASSTHROUGH', () => {
  const env = { ...envOf(['MY_GATEWAY_KEY', 'OTHER', 'DATABASE_URL']), LOCI_ENV_PASSTHROUGH: 'MY_GATEWAY_KEY, OTHER' };
  assert.deepStrictEqual(Object.keys(childEnv(env)).sort(), ['LOCI_ENV_PASSTHROUGH', 'MY_GATEWAY_KEY', 'OTHER']);
});
