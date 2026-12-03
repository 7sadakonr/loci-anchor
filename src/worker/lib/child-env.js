// The worker inherits the environment of whichever session started it: handles
// to that session, pane tokens and unrelated secrets. `claude -p` gets only
// what it needs to run, sign in and reach the API.
const NAMES = [
  'PATH', 'HOME', 'USER', 'LOGNAME', 'SHELL', 'LANG', 'LANGUAGE', 'TERM', 'TMPDIR', 'TMP', 'TEMP',
  // proxies and certificates
  'HTTP_PROXY', 'HTTPS_PROXY', 'NO_PROXY', 'ALL_PROXY', 'NODE_EXTRA_CA_CERTS', 'SSL_CERT_FILE', 'SSL_CERT_DIR',
  'CLAUDE_CODE_CERT_STORE', 'CLAUDE_CODE_CLIENT_CERT', 'CLAUDE_CODE_CLIENT_KEY',
  'CLAUDE_CODE_CLIENT_KEY_PASSPHRASE', 'CLAUDE_CODE_PROXY_RESOLVES_HOSTS',
  // sign-in, config and gateways
  'CLAUDE_CONFIG_DIR', 'CLAUDE_CODE_OAUTH_TOKEN', 'CLAUDE_CODE_OAUTH_REFRESH_TOKEN', 'CLAUDE_CODE_OAUTH_SCOPES',
  'CLAUDE_CODE_API_KEY_HELPER_TTL_MS', 'API_TIMEOUT_MS', 'CLAUDE_CODE_DISABLE_EXPERIMENTAL_BETAS',
  'CLAUDE_CODE_DISABLE_STRUCTURED_OUTPUTS', 'CLAUDE_CODE_GATEWAY_HINT_HEADERS',
  // privacy choices must reach every call
  'DISABLE_TELEMETRY', 'DISABLE_ERROR_REPORTING', 'DO_NOT_TRACK', 'CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC',
  'DISABLE_AUTOUPDATER',
  // Windows
  'SYSTEMROOT', 'SYSTEMDRIVE', 'WINDIR', 'COMSPEC', 'PATHEXT', 'USERPROFILE', 'HOMEDRIVE', 'HOMEPATH',
  'APPDATA', 'LOCALAPPDATA', 'PROGRAMDATA', 'PROGRAMFILES', 'PROGRAMFILES(X86)', 'CLAUDE_CODE_GIT_BASH_PATH',
];
const PREFIXES = [
  'LC_', 'XDG_', 'ANTHROPIC_', 'AWS_', 'GOOGLE_', 'CLOUDSDK_', 'CLOUD_ML_', 'VERTEX_', 'AZURE_',
  'CLAUDE_CODE_USE_', 'CLAUDE_CODE_SKIP_', 'LOCI_',
];

/** The part of `env` a background claude call may see. LOCI_ENV_PASSTHROUGH adds names. */
export function childEnv(env) {
  const extra = (env.LOCI_ENV_PASSTHROUGH || '').split(',').map((name) => name.trim().toUpperCase());
  const allowed = new Set([...NAMES, ...extra.filter(Boolean)]);
  // Case is ignored: proxies are often lowercase, and Windows writes `Path`.
  return Object.fromEntries(
    Object.entries(env).filter(([name]) => {
      const upper = name.toUpperCase();
      return allowed.has(upper) || PREFIXES.some((prefix) => upper.startsWith(prefix));
    })
  );
}
