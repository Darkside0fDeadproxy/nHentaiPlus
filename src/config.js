require('dotenv').config();

// ANSI color codes for terminal logging
const C = {
  reset: '\x1b[0m',
  gray: '\x1b[90m',
  cyan: '\x1b[36m',
  green: '\x1b[32m',
  yellow: '\x1b[33m',
  red: '\x1b[31m',
  magenta: '\x1b[35m',
  blue: '\x1b[34m'
};

const LEVEL_COLORS = {
  INFO: C.cyan,
  HTTP: C.gray,
  API: C.blue,
  TAG: C.magenta,
  FOLLOW: C.cyan,
  FAV: C.yellow,
  UPDATE: C.green,
  POLL: C.blue,
  SAUCE: C.magenta,
  DL: C.green,
  WARN: C.yellow,
  ERR: C.red
};

module.exports = {
  PORT: Number(process.env.PORT) || 8001,
  NHENTAI_API_KEY: (process.env.NHENTAI_API_KEY || '').trim(),
  SAUCENAO_API_KEY: (process.env.SAUCENAO_API_KEY || '').trim(),
  USER_AGENT: (process.env.USER_AGENT || 'nHentaiPlus/1.0').trim(),
  POLL_MINUTES: Number(process.env.POLL_INTERVAL_MINUTES) || 15,
  LOG_PROXY: process.env.LOG_PROXY === 'true',
  NHENTAI_BASE_URL: 'https://nhentai.net',
  SAUCENAO_URL: 'https://saucenao.com/search.php',
  C,
  LEVEL_COLORS
};