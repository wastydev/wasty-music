/** @type {import('pm2').StartOptions} */

module.exports = {
  apps: [
    {
      name: 'music-bot',
      script: './src/index.js',
      cwd: __dirname,
      exec_mode: 'fork',
      instances: 1,
      watch: false,
      max_memory_restart: '350M',
      env: { NODE_ENV: 'production' },
      env_production: { NODE_ENV: 'production' },
      error_file: './logs/err.log',
      out_file: './logs/out.log',
      log_file: './logs/combined.log',
    },
  ],
};
