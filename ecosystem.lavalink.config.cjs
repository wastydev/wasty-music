const path = require('node:path');

/** @type {import('pm2').StartOptions} */

module.exports = {
  apps: [
    {
      name: 'music-lavalink',
      script: 'java',
      interpreter: 'none',
      args: '-Xms128m -Xmx384m -XX:+UseG1GC -XX:MaxGCPauseMillis=50 -jar Lavalink.jar',
      cwd: path.join(__dirname, 'lavalink'),
      exec_mode: 'fork',
      instances: 1,
      watch: false,
      max_memory_restart: '600M',
      env: { NODE_ENV: 'production' },
      env_production: { NODE_ENV: 'production' },
      error_file: path.join(__dirname, 'logs', 'err.log'),
      out_file: path.join(__dirname, 'logs', 'out.log'),
      log_file: path.join(__dirname, 'logs', 'combined.log'),
    },
  ],
};
