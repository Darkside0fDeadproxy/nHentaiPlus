const express = require('express');
const path = require('path');
const os = require('node:os');
const config = require('./src/config');
const db = require('./src/db');
const { log } = require('./src/logger');
const { getCdnConfig } = require('./src/services/nhentai');

const proxyRouter = require('./src/routes/proxy');
const galleriesRouter = require('./src/routes/galleries');
const { router: followingRouter, runFollowingUpdateCheck } = require('./src/routes/following');
const favoritesRouter = require('./src/routes/favorites');
const reverseRouter = require('./src/routes/reverse');
const libraryRouter = require('./src/routes/library');

let sharpEnabled = false;
try {
  require('sharp');
  sharpEnabled = true;
} catch {}

function printStartupBanner(port) {
  const line = '='.repeat(64);
  const rows = [['PC (Localhost)', `http://localhost:${port}`]];

  for (const [ifaceName, list] of Object.entries(os.networkInterfaces())) {
    for (const net of list || []) {
      if (net.family === 'IPv4' && !net.internal) {
        rows.push([ifaceName.slice(0, 17), `http://${net.address}:${port}`]);
      }
    }
  }

  console.log('');
  console.log(line);
  console.log('  nHentaiPlus Server is Running!');
  console.log(line);
  for (const [label, url] of rows) {
    console.log(`  ${label.padEnd(18)} : ${url}`);
  }
  console.log(line);
  console.log('  * Keep this window open while using the app.');
  console.log('  * Mobile CBZ Library: append /cbz.html to any URL above.');
  console.log('  * Close this window (X) to stop the server.');
  console.log('');
}

const app = express();
app.use(express.json({ limit: '5mb' }));
app.use(express.static(path.join(__dirname, 'public')));

// HTTP request logger
app.use((req, res, next) => {
  if (!req.path.startsWith('/api')) return next();
  if (req.path === '/api/proxy' && !config.LOG_PROXY) return next();

  const start = Date.now();
  const clientIp = (req.ip || req.socket.remoteAddress || '').replace(/^::ffff:/, '');
  res.on('finish', () => {
    const ms = Date.now() - start;
    const statusColor = res.statusCode >= 400 ? config.C.red : config.C.green;
    log('HTTP', `${clientIp} | ${req.method} ${req.originalUrl} -> ${statusColor}${res.statusCode}${config.C.reset} (${ms}ms)`);
  });
  next();
});

app.get('/api/system/info', (req, res) => {
  res.json({
    has_nh_key: Boolean(config.NHENTAI_API_KEY),
    has_sauce_key: Boolean(config.SAUCENAO_API_KEY),
    sharp_enabled: sharpEnabled
  });
});

app.use('/api/proxy', proxyRouter);
app.use('/api/galleries', galleriesRouter);
app.use('/api/following', followingRouter);
app.use('/api/favorites', favoritesRouter);
app.use('/api/reverse-search', reverseRouter);
app.use('/api/library', libraryRouter);

// SPA history fallback for clean directory URLs like /g/123456
app.use((req, res, next) => {
  if (req.method === 'GET' && !req.path.startsWith('/api')) {
    return res.sendFile(path.join(__dirname, 'public', 'index.html'));
  }
  next();
});

setInterval(() => {
  runFollowingUpdateCheck('auto-polling').catch(err => {
    log('ERR', `Polling error: ${err.message}`);
  });
}, config.POLL_MINUTES * 60 * 1000);

process.on('uncaughtException', (err) => {
  log('ERR', `Uncaught Exception: ${err.stack || err.message}`);
});

process.on('unhandledRejection', (reason) => {
  log('ERR', `Unhandled Rejection: ${reason}`);
});

app.listen(config.PORT, '0.0.0.0', async () => {
  process.stdout.write('\x1b]0;nHentaiPlus Server\x07');
  printStartupBanner(config.PORT);

  const followCount = db.prepare('SELECT COUNT(*) AS c FROM followed_artists').get().c;
  const favCount = db.prepare('SELECT COUNT(*) AS c FROM favorites').get().c;
  const tagCount = db.prepare('SELECT COUNT(*) AS c FROM tag_cache').get().c;

  log('INFO', `Database ready -> Followed: ${followCount} creators | Favorites: ${favCount} galleries | Tag Cache: ${tagCount}`);
  log('INFO', `Resize Engine (sharp): ${sharpEnabled ? 'ACTIVE (25% / 50% / 75% ready)' : 'Disabled'}`);
  log('INFO', `Auto-polling interval: every ${config.POLL_MINUTES} min`);

  if (!config.NHENTAI_API_KEY) log('WARN', 'NHENTAI_API_KEY is not set in .env!');
  if (!config.SAUCENAO_API_KEY) log('WARN', 'SAUCENAO_API_KEY is not set in .env!');

  await getCdnConfig(true);
});