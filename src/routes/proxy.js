const express = require('express');
const { Readable } = require('node:stream');
const { log } = require('../logger');

let sharp = null;
try {
  sharp = require('sharp');
} catch {
  // Fallback to raw media streaming if sharp is not installed
}

const router = express.Router();
const BROWSER_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

function isAllowedHost(hostname) {
  return hostname.endsWith('nhentai.net') || hostname.endsWith('saucenao.com');
}

function buildFallbackCandidates(targetUrl) {
  const urls = [targetUrl];
  try {
    const u = new URL(targetUrl);
    if (/^i[1-4]\.nhentai\.net$/i.test(u.hostname)) {
      for (const h of ['i1.nhentai.net', 'i2.nhentai.net', 'i3.nhentai.net', 'i4.nhentai.net']) {
        if (h !== u.hostname) {
          const alt = new URL(targetUrl);
          alt.hostname = h;
          urls.push(alt.toString());
        }
      }
    } else if (/^t[1-3]\.nhentai\.net$/i.test(u.hostname)) {
      for (const h of ['t1.nhentai.net', 't2.nhentai.net', 't3.nhentai.net']) {
        if (h !== u.hostname) {
          const alt = new URL(targetUrl);
          alt.hostname = h;
          urls.push(alt.toString());
        }
      }
    }
  } catch {}
  return urls;
}

router.get('/', async (req, res) => {
  try {
    const target = req.query.url;
    if (!target) return res.status(400).send('Missing url');

    const parsed = new URL(target);
    if (!isAllowedHost(parsed.hostname)) {
      log('WARN', `Proxy blocked external domain: ${parsed.hostname}`);
      return res.status(403).send('Forbidden domain');
    }

    const scale = Number(req.query.scale);
    const wantsResize = Boolean(sharp && Number.isFinite(scale) && scale >= 10 && scale < 100);
    const isSauceNao = parsed.hostname.endsWith('saucenao.com');

    const headers = {
      'Referer': isSauceNao ? 'https://saucenao.com/' : 'https://nhentai.net/',
      'User-Agent': BROWSER_UA
    };
    if (!wantsResize && req.headers.range) headers['Range'] = req.headers.range;

    const candidates = buildFallbackCandidates(target);
    let upstream = null;
    for (const candidateUrl of candidates) {
      try {
        const resp = await fetch(candidateUrl, { headers, signal: AbortSignal.timeout(15000) });
        if (resp.ok || resp.status === 206) {
          upstream = resp;
          break;
        }
      } catch {}
    }

    if (!upstream) {
      log('WARN', `Proxy failed to load media across all CDN nodes: ${target}`);
      return res.status(502).end();
    }

    const ct = (upstream.headers.get('content-type') || '').toLowerCase();
    const contentLen = Number(upstream.headers.get('content-length') || 0);
    const isStaticImage = ['image/jpeg', 'image/jpg', 'image/png', 'image/webp', 'image/avif'].some(t => ct.includes(t));

    // Resize static images on-the-fly to WebP when scale percentage (25/50/75) is requested
    if (wantsResize && isStaticImage && contentLen <= 40 * 1024 * 1024) {
      const inputBuffer = Buffer.from(await upstream.arrayBuffer());
      try {
        const meta = await sharp(inputBuffer).metadata();
        if (meta.width && meta.width > 1) {
          const targetWidth = Math.max(1, Math.round(meta.width * (scale / 100)));
          const outBuffer = await sharp(inputBuffer)
            .rotate()
            .resize({ width: targetWidth, withoutEnlargement: true })
            .webp({ quality: 88 })
            .toBuffer();

          res.setHeader('Content-Type', 'image/webp');
          res.setHeader('Content-Length', outBuffer.length);
          res.setHeader('Cache-Control', 'public, max-age=86400');
          return res.end(outBuffer);
        }
      } catch (resizeErr) {
        log('WARN', `Image resize failed, falling back to original: ${resizeErr.message}`);
      }
      if (ct) res.setHeader('Content-Type', ct);
      res.setHeader('Content-Length', inputBuffer.length);
      res.setHeader('Cache-Control', 'public, max-age=86400');
      return res.end(inputBuffer);
    }

    res.status(upstream.status);
    if (ct) res.setHeader('Content-Type', ct);
    const rawLen = upstream.headers.get('content-length');
    const contentRange = upstream.headers.get('content-range');
    if (rawLen) res.setHeader('Content-Length', rawLen);
    if (contentRange) res.setHeader('Content-Range', contentRange);
    res.setHeader('Accept-Ranges', 'bytes');
    res.setHeader('Cache-Control', 'public, max-age=86400');

    if (!upstream.body) return res.end();
    Readable.fromWeb(upstream.body).pipe(res);
  } catch (err) {
    log('ERR', `Proxy error: ${err.message}`);
    if (!res.headersSent) res.status(500).send('Proxy error');
  }
});

module.exports = router;