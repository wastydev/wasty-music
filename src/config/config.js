const INVALID_ENV_VALUE = /^(change[-_]?me|your[-_].*|placeholder|example|xxx+)$/i;
const SNOWFLAKE = /^\d{17,20}$/;
const LOG_LEVELS = ['debug', 'info', 'warn', 'error'];

function isBlank(value) {
  return value === undefined || value === null || String(value).trim() === '';
}

function readRequired(env, key) {
  if (isBlank(env[key])) {
    throw new Error(`${key} zorunlu`);
  }
  const value = String(env[key]).trim();
  if (INVALID_ENV_VALUE.test(value)) {
    throw new Error(`${key} geçersiz (geçersiz placeholder)`);
  }
  return value;
}

function readSnowflake(env, key) {
  const value = readRequired(env, key);
  if (!SNOWFLAKE.test(value)) {
    throw new Error(`${key} geçersiz (snowflake olmalı)`);
  }
  return value;
}

function readOptionalSnowflake(env, key) {
  if (isBlank(env[key])) {
    return null;
  }
  return readSnowflake(env, key);
}

function readOwnerIds(env) {
  if (isBlank(env.BOT_OWNER_IDS)) {
    return [];
  }
  return String(env.BOT_OWNER_IDS)
    .split(',')
    .map((id) => id.trim())
    .filter((id) => id !== '')
    .map((id) => {
      if (!SNOWFLAKE.test(id)) {
        throw new Error('BOT_OWNER_IDS geçersiz (snowflake olmalı)');
      }
      return id;
    });
}

function readPort(env) {
  if (isBlank(env.LAVALINK_PORT)) {
    return 2333;
  }
  const raw = String(env.LAVALINK_PORT).trim();
  if (!/^\d+$/.test(raw)) {
    throw new Error('LAVALINK_PORT geçersiz (1-65535 arası tamsayı olmalı)');
  }
  const port = Number(raw);
  if (port < 1 || port > 65535) {
    throw new Error('LAVALINK_PORT geçersiz (1-65535 arası tamsayı olmalı)');
  }
  return port;
}

function readLogLevel(env) {
  if (isBlank(env.LOG_LEVEL)) {
    return 'info';
  }
  const value = String(env.LOG_LEVEL).trim();
  if (!LOG_LEVELS.includes(value)) {
    throw new Error('LOG_LEVEL geçersiz (debug|info|warn|error)');
  }
  return value;
}

export function loadConfig(env = process.env) {
  const discordToken = readRequired(env, 'DISCORD_TOKEN');
  const clientId = readSnowflake(env, 'CLIENT_ID');
  const devGuildId = readOptionalSnowflake(env, 'DEV_GUILD_ID');
  const ownerIds = readOwnerIds(env);
  const lavalinkPassword = readRequired(env, 'LAVALINK_PASSWORD');
  const lavalinkPort = readPort(env);
  const lavalinkHost = isBlank(env.LAVALINK_HOST) ? '127.0.0.1' : String(env.LAVALINK_HOST).trim();
  const lavalinkNodeName = isBlank(env.LAVALINK_NODE_NAME)
    ? 'music-lavalink'
    : String(env.LAVALINK_NODE_NAME).trim();
  const dbPath = isBlank(env.DB_PATH) ? 'data/bot.db' : String(env.DB_PATH).trim();
  const logLevel = readLogLevel(env);

  return {
    discordToken,
    clientId,
    devGuildId,
    ownerIds,
    dbPath,
    logLevel,
    lavalink: {
      host: lavalinkHost,
      port: lavalinkPort,
      password: lavalinkPassword,
      nodeName: lavalinkNodeName,
    },
  };
}
