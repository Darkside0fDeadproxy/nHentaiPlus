const express = require('express');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const zlib = require('node:zlib');
const archiverMod = require('archiver');
const { log } = require('../logger');

const router = express.Router();
const PROJECT_ROOT = path.resolve(__dirname, '..', '..');
const DOWNLOAD_ROOT = path.join(PROJECT_ROOT, 'Download');
const zipIndexCache = new Map();

function createZipArchive() {
  const opts = { zlib: { level: 0 } };
  if (typeof archiverMod === 'function') return archiverMod('zip', opts);
  if (typeof archiverMod?.ZipArchive === 'function') return new archiverMod.ZipArchive(opts);
  if (typeof archiverMod?.default === 'function') return archiverMod.default('zip', opts);
  throw new Error('Invalid archiver module');
}

function getLanIps() {
  const ips = [];
  for (const list of Object.values(os.networkInterfaces())) {
    for (const net of list || []) {
      if (net.family === 'IPv4' && !net.internal) ips.push(net.address);
    }
  }
  return ips;
}

function resolveSafeComicPath(artist, file) {
  const safeArtist = path.basename(String(artist || ''));
  const safeFile = path.basename(String(file || ''));
  const target = safeArtist === '_root_'
    ? path.resolve(DOWNLOAD_ROOT, safeFile)
    : path.resolve(DOWNLOAD_ROOT, safeArtist, safeFile);

  if (!target.startsWith(DOWNLOAD_ROOT + path.sep) || !/\.(cbz|zip)$/i.test(target)) {
    throw new Error('Invalid comic path');
  }
  if (!fs.existsSync(target)) throw new Error('File not found');
  return target;
}

// Lightweight Central Directory parser to list/read pages inside .cbz without full extraction
function parseZipEntries(filePath) {
  const stat = fs.statSync(filePath);
  const cached = zipIndexCache.get(filePath);
  if (cached && cached.mtimeMs === stat.mtimeMs && cached.size === stat.size) {
    return cached.entries;
  }

  if (stat.size < 22) return [];
  const fd = fs.openSync(filePath, 'r');
  try {
    const tailSize = Math.min(stat.size, 65557);
    const tail = Buffer.allocUnsafe(tailSize);
    fs.readSync(fd, tail, 0, tailSize, stat.size - tailSize);

    let eocdPos = -1;
    for (let i = tailSize - 22; i >= 0; i--) {
      if (tail.readUInt32LE(i) === 0x06054b50) {
        const cdOff = tail.readUInt32LE(i + 16);
        const cdSig = Buffer.allocUnsafe(4);
        if (cdOff + 4 <= stat.size) {
          fs.readSync(fd, cdSig, 0, 4, cdOff);
          if (cdSig.readUInt32LE(0) === 0x02014b50) {
            eocdPos = i;
            break;
          }
        }
      }
    }
    if (eocdPos === -1) return [];

    const totalEntries = tail.readUInt16LE(eocdPos + 10);
    const cdSize = tail.readUInt32LE(eocdPos + 12);
    const cdOffset = tail.readUInt32LE(eocdPos + 16);

    const cdBuf = Buffer.allocUnsafe(cdSize);
    fs.readSync(fd, cdBuf, 0, cdSize, cdOffset);

    const entries = [];
    let pos = 0;
    for (let i = 0; i < totalEntries && pos + 46 <= cdBuf.length; i++) {
      if (cdBuf.readUInt32LE(pos) !== 0x02014b50) break;
      const method = cdBuf.readUInt16LE(pos + 10);
      const compSize = cdBuf.readUInt32LE(pos + 20);
      const nameLen = cdBuf.readUInt16LE(pos + 28);
      const extraLen = cdBuf.readUInt16LE(pos + 30);
      const commentLen = cdBuf.readUInt16LE(pos + 32);
      const localHeaderOffset = cdBuf.readUInt32LE(pos + 42);
      const name = cdBuf.subarray(pos + 46, pos + 46 + nameLen).toString('utf8');
      pos += 46 + nameLen + extraLen + commentLen;

      if (!name.startsWith('__MACOSX') && /\.(jpe?g|png|webp|gif|avif)$/i.test(name)) {
        entries.push({ name, method, compSize, localHeaderOffset });
      }
    }

    entries.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }));
    zipIndexCache.set(filePath, { mtimeMs: stat.mtimeMs, size: stat.size, entries });
    return entries;
  } finally {
    fs.closeSync(fd);
  }
}

function readZipEntryBuffer(filePath, entry) {
  const fd = fs.openSync(filePath, 'r');
  try {
    const lh = Buffer.allocUnsafe(30);
    fs.readSync(fd, lh, 0, 30, entry.localHeaderOffset);
    if (lh.readUInt32LE(0) !== 0x04034b50) throw new Error('Corrupted ZIP local header');
    const lhNameLen = lh.readUInt16LE(26);
    const lhExtraLen = lh.readUInt16LE(28);
    const dataStart = entry.localHeaderOffset + 30 + lhNameLen + lhExtraLen;

    const compBuf = Buffer.allocUnsafe(entry.compSize);
    fs.readSync(fd, compBuf, 0, entry.compSize, dataStart);

    if (entry.method === 0) return compBuf;
    if (entry.method === 8) return zlib.inflateRawSync(compBuf);
    throw new Error(`Unsupported compression method (${entry.method})`);
  } finally {
    fs.closeSync(fd);
  }
}

function mimeFromName(name) {
  const ext = path.extname(name).toLowerCase();
  if (ext === '.png') return 'image/png';
  if (ext === '.webp') return 'image/webp';
  if (ext === '.gif') return 'image/gif';
  if (ext === '.avif') return 'image/avif';
  return 'image/jpeg';
}

function scanLibrary() {
  if (!fs.existsSync(DOWNLOAD_ROOT)) return [];
  const comics = [];
  const rootEntries = fs.readdirSync(DOWNLOAD_ROOT, { withFileTypes: true });

  for (const dirent of rootEntries) {
    if (dirent.isDirectory()) {
      const artistDir = path.join(DOWNLOAD_ROOT, dirent.name);
      for (const f of fs.readdirSync(artistDir, { withFileTypes: true })) {
        if (f.isFile() && /\.(cbz|zip)$/i.test(f.name)) {
          const fullPath = path.join(artistDir, f.name);
          const stat = fs.statSync(fullPath);
          let pages = 0;
          try { pages = parseZipEntries(fullPath).length; } catch {}
          comics.push({
            artist: dirent.name,
            file: f.name,
            title: f.name.replace(/\.(cbz|zip)$/i, ''),
            pages,
            size_mb: Number((stat.size / (1024 * 1024)).toFixed(2)),
            mtime: stat.mtimeMs
          });
        }
      }
    } else if (dirent.isFile() && /\.(cbz|zip)$/i.test(dirent.name)) {
      const fullPath = path.join(DOWNLOAD_ROOT, dirent.name);
      const stat = fs.statSync(fullPath);
      let pages = 0;
      try { pages = parseZipEntries(fullPath).length; } catch {}
      comics.push({
        artist: '_root_',
        file: dirent.name,
        title: dirent.name.replace(/\.(cbz|zip)$/i, ''),
        pages,
        size_mb: Number((stat.size / (1024 * 1024)).toFixed(2)),
        mtime: stat.mtimeMs
      });
    }
  }

  comics.sort((a, b) => b.mtime - a.mtime);
  return comics;
}

router.get('/list', (req, res) => {
  try {
    const comics = scanLibrary();
    const artistCounts = {};
    for (const c of comics) {
      const label = c.artist === '_root_' ? 'Other' : c.artist;
      artistCounts[label] = (artistCounts[label] || 0) + 1;
    }
    res.json({
      comics,
      artists: Object.entries(artistCounts).sort((a, b) => a[0].localeCompare(b[0])),
      lan_ips: getLanIps(),
      port: req.socket.localPort || 8001
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.get('/page', (req, res) => {
  try {
    const filePath = resolveSafeComicPath(req.query.artist, req.query.file);
    const idx = Math.max(0, Number(req.query.idx || 0));
    const entries = parseZipEntries(filePath);
    if (entries.length === 0) return res.status(404).send('No images found');
    const entry = entries[Math.min(idx, entries.length - 1)];
    const buf = readZipEntryBuffer(filePath, entry);

    res.setHeader('Content-Type', mimeFromName(entry.name));
    res.setHeader('Content-Length', buf.length);
    res.setHeader('Cache-Control', 'public, max-age=86400');
    res.end(buf);
  } catch (err) {
    res.status(404).send(err.message);
  }
});

router.get('/download', (req, res) => {
  try {
    const filePath = resolveSafeComicPath(req.query.artist, req.query.file);
    res.download(filePath, path.basename(filePath));
  } catch (err) {
    res.status(404).json({ error: err.message });
  }
});

router.get('/download-all', async (req, res) => {
  try {
    const filterArtist = String(req.query.artist || '').trim();
    const list = scanLibrary().filter(c => !filterArtist || c.artist === filterArtist);
    if (list.length === 0) return res.status(404).json({ error: 'No comics found to download' });

    const bundleName = filterArtist
      ? `nHentaiPlus-${filterArtist.replace(/[^a-z0-9_-]/gi, '_')}.zip`
      : 'nHentaiPlus-All-Comics.zip';

    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', `attachment; filename="${bundleName}"`);

    const archive = createZipArchive();
    archive.on('error', (err) => {
      log('ERR', `Save All bundle error: ${err.message}`);
      if (!res.headersSent) res.status(500).end();
      else res.end();
    });
    archive.pipe(res);

    for (const item of list) {
      const fullPath = resolveSafeComicPath(item.artist, item.file);
      const zipPath = item.artist === '_root_' ? item.file : `${item.artist}/${item.file}`;
      archive.file(fullPath, { name: zipPath });
    }

    log('DL', `Streaming Save All bundle (${list.length} comics) -> ${bundleName}`);
    await archive.finalize();
  } catch (err) {
    if (!res.headersSent) res.status(500).json({ error: err.message });
  }
});

module.exports = router;