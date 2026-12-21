const SECRET_ENV_KEYS = [
  'DISCORD_TOKEN',
  'LAVALINK_PASSWORD',
  'SPOTIFY_CLIENT_SECRET',
  'DEEZER_ARL',
];
const DISCORD_TOKEN_PATTERN = /[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{6,}\.[A-Za-z0-9_-]{20,}/g;
const AUTH_HEADER_PATTERN = /\b(Bearer|Bot)\s+[A-Za-z0-9._~+/=-]{8,}/g;
const SECRET_KV_PATTERN =
  /(discord[_-]?token|lavalink[_-]?password|spotify[_-]?client[_-]?secret|deezer[_-]?arl|authorization|password|token|secret)(["']?\s*[:=]\s*["']?)((?!\[redacted\])[^\s"',;}\]]+)/gi;

export function redact(value, env = process.env) {
  let output = value instanceof Error ? (value.stack ?? value.message) : String(value);
  for (const key of SECRET_ENV_KEYS) {
    const secret = env?.[key];
    if (!secret || secret.length < 4 || secret === '[redacted]') {
      continue;
    }
    output = output.split(secret).join('[redacted]');
    const encoded = encodeURIComponent(secret);
    if (encoded !== secret) {
      output = output.split(encoded).join('[redacted]');
    }
  }
  output = output.replace(DISCORD_TOKEN_PATTERN, '[redacted]');
  output = output.replace(AUTH_HEADER_PATTERN, '$1 [redacted]');
  output = output.replace(SECRET_KV_PATTERN, '$1$2[redacted]');
  return output;
}
