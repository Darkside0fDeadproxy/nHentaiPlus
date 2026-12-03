const fs = require('node:fs');
const path = require('node:path');
const archiverMod = require('archiver');
const { getGalleryDetail } = require('./nhentai');
const { log } = require('../logger');

const BROWSER_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const PROJECT_ROOT = path.resolve(__dirname, '..', '..');
const DOWNLOAD_ROOT = path.join(PROJECT_ROOT, 'Download');

// Support both archiver v7 (callable function) and v8 (ZipArchive class)
function createZipArchive() {
  const opts = { zlib: { level: 0 } };
  if (typeof archiverMod === 'function') return archiverMod('zip', opts);
  if (typeof archiverMod?.ZipArchive === 'function') return new archiverMod.ZipArchive(opts);
  if (typeof archiverMod?.default === 'function') return archiverMod.default('zip', opts);
  throw new Error('Archiver ZipArchive constructor not found');
}

function sanitizePathPart(name, maxLen = 90, fallback = 'Unknown') {
  let cleaned = String(name || '')
    .replace(/[<>:"/\\|?*\x00-\x1F]/g, '_')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[. ]+$/, '')
    .slice(0, maxLen)
    .trim()
    .replace(/[. ]+$/, '');

  // Avoid Windows reserved device filenames
  if (/^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i.test(cleaned)) {
    cleaned = `_${cleaned}`;
  }
  return cleaned || fallback;
}

function getArtistFolderName(detail) {
  const tags = Array.isArray(detail.tags) ? detail.tags : [];
  const artists = tags.filter(t => t.type === 'artist').map(t => t.name).filter(Boolean);
  if (artists.length > 0) return sanitizePathPart(artists.join(', '), 80, 'Unknown Artist');

  const groups = tags.filter(t => t.type === 'group').map(t => t.name).filter(Boolean);
  if (groups.length > 0) return sanitizePathPart(groups.join(', '), 80, 'Unknown Artist');

  return 'Unknown Artist';
}

function getExtension(url) {
  const m = String(url).match(/\.([a-z0-9]+)(?:\?|$)/i);
  return m ? m[1].toLowerCase() : 'jpg';
}

function buildCandidateUrls(page) {
  const set = new Set(Array.isArray(page.alt_urls) ? page.alt_urls : [page.url]);
  for (const base of [...set]) {
    try {
      const u = new URL(base);
      if (/^i[1-4]\.nhentai\.net$/i.test(u.hostname)) {
        for (const h of ['i1.nhentai.net', 'i2.nhentai.net', 'i3.nhentai.net', 'i4.nhentai.net']) {
          const alt = new URL(base);
          alt.hostname = h;
          set.add(alt.toString());
        }
      }
    } catch {}
  }
  return [...set].filter(Boolean);
}

async function fetchPageBufferWithRetry(page) {
  const urls = buildCandidateUrls(page);
  const startIdx = (page.number - 1) % urls.length;
  let lastErr = null;

  for (let attempt = 0; attempt < urls.length * 2; attempt++) {
    const targetUrl = urls[(startIdx + attempt) % urls.length];
    try {
      const res = await fetch(targetUrl, {
        headers: {
          'Referer': 'https://nhentai.net/',
          'User-Agent': BROWSER_UA,
          'Accept': 'image/avif,image/webp,image/apng,image/*,*/*;q=0.8'
        },
        signal: AbortSignal.timeout(25000)
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return Buffer.from(await res.arrayBuffer());
    } catch (err) {
      lastErr = err;
    }
  }
  throw new Error(`Page ${page.number} failed on all CDN nodes: ${lastErr?.message}`);
}

function packCbzToFile(pages, buffers, finalPath) {
  return new Promise((resolve, reject) => {
    const tmpPath = `${finalPath}.tmp`;
    const cleanupTmp = () => {
      try { if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath); } catch {}
    };

    const output = fs.createWriteStream(tmpPath);
    const archive = createZipArchive();

    // Wait for 'close' so Windows file descriptor is fully released before rename
    output.on('close', () => {
      try {
        if (fs.existsSync(finalPath)) fs.unlinkSync(finalPath);
        fs.renameSync(tmpPath, finalPath);
        resolve(fs.statSync(finalPath).size);
      } catch (err) {
        cleanupTmp();
        reject(err);
      }
    });

    output.on('error', (err) => { cleanupTmp(); reject(err); });
    archive.on('error', (err) => { cleanupTmp(); reject(err); });

    archive.pipe(output);

    const digits = Math.max(3, String(pages.length).length);
    for (let i = 0; i < pages.length; i++) {
      const ext = getExtension(pages[i].url);
      const name = `${String(i + 1).padStart(digits, '0')}.${ext}`;
      archive.append(buffers[i], { name });
      buffers[i] = null; // Free page buffer immediately
    }
    Promise.resolve(archive.finalize()).catch((err) => {
      cleanupTmp();
      reject(err);
    });
  });
}

async function saveGalleryCbzToDisk(galleryId) {
  const detail = await getGalleryDetail(galleryId);
  const pages = detail.pages || [];
  if (pages.length === 0) {
    throw new Error('Gallery has no image pages');
  }

  const artistFolder = getArtistFolderName(detail);
  const artistDir = path.join(DOWNLOAD_ROOT, artistFolder);
  fs.mkdirSync(artistDir, { recursive: true });

  const safeTitle = sanitizePathPart(
    detail.title?.pretty || detail.title?.english || `gallery-${detail.id}`,
    110,
    `gallery-${detail.id}`
  );
  const fileName = `[${detail.id}] ${safeTitle}.cbz`;
  const finalPath = path.join(artistDir, fileName);

  const startTime = Date.now();
  const concurrency = Math.min(4, pages.length);
  const buffers = new Array(pages.length);
  let cursor = 0;
  let done = 0;

  async function worker() {
    while (true) {
      const idx = cursor++;
      if (idx >= pages.length) return;
      buffers[idx] = await fetchPageBufferWithRetry(pages[idx]);
      done++;
      if (done % 5 === 0 || done === pages.length) {
        log('DL', `#${detail.id}: ${done}/${pages.length} pages downloaded...`);
      }
    }
  }

  log('DL', `Starting parallel download #${detail.id} (${pages.length} pages, ${concurrency} workers)...`);
  await Promise.all(Array.from({ length: concurrency }, () => worker()));

  const fileSize = await packCbzToFile(pages, buffers, finalPath);
  const sec = Number(((Date.now() - startTime) / 1000).toFixed(1));
  const mb = Number((fileSize / (1024 * 1024)).toFixed(2));
  const relativePath = path.relative(PROJECT_ROOT, finalPath);

  log('DL', `Saved (${mb} MB, ${sec}s) -> ${relativePath}`);
  return {
    ok: true,
    filename: fileName,
    artist_folder: artistFolder,
    relative_path: relativePath,
    full_path: finalPath,
    size_mb: mb,
    duration_sec: sec
  };
}

module.exports = { saveGalleryCbzToDisk };