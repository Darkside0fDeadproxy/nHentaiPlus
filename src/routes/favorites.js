const express = require('express');
const db = require('../db');
const config = require('../config');
const { log, sleep } = require('../logger');
const { nhFetch, getCdnConfig, normalizeListItem } = require('../services/nhentai');

const router = express.Router();

function getMeta(key, fallback = '') {
  const row = db.prepare('SELECT value FROM app_meta WHERE key = ?').get(key);
  return row ? row.value : fallback;
}

function setMeta(key, value) {
  db.prepare(`
    INSERT INTO app_meta (key, value) VALUES (?, ?)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value
  `).run(key, String(value));
}

const importJob = {
  running: false,
  cancelRequested: false,
  page: 0,
  numPages: 0,
  imported: 0,
  skipped: 0,
  waitUntil: 0,
  message: '',
  error: ''
};

function getImportSnapshot() {
  const waitSecondsLeft = importJob.waitUntil > Date.now()
    ? Math.ceil((importJob.waitUntil - Date.now()) / 1000)
    : 0;
  const savedNextPage = Math.max(1, Number(getMeta('fav_import_next_page', '1')));
  return {
    running: importJob.running,
    page: importJob.page,
    num_pages: importJob.numPages,
    imported: importJob.imported,
    skipped: importJob.skipped,
    wait_seconds_left: waitSecondsLeft,
    message: importJob.message,
    error: importJob.error,
    saved_next_page: savedNextPage
  };
}

function joinTags(tags, type) {
  return (tags || []).filter(t => t.type === type).map(t => t.name).join(', ');
}

function resolveTagIdsFromLocalCache(tagIds) {
  if (!Array.isArray(tagIds) || tagIds.length === 0) return [];
  const placeholders = tagIds.map(() => '?').join(',');
  return db.prepare(`SELECT id, type, name FROM tag_cache WHERE id IN (${placeholders})`).all(...tagIds);
}

async function runBackgroundImport(startPage) {
  importJob.running = true;
  importJob.cancelRequested = false;
  importJob.page = startPage;
  importJob.numPages = startPage;
  importJob.imported = 0;
  importJob.skipped = 0;
  importJob.waitUntil = 0;
  importJob.error = '';
  importJob.message = `Starting import from page ${startPage}...`;

  let anchorSec = Number(getMeta('fav_import_anchor_sec', '0'));
  if (startPage === 1 || !anchorSec) {
    anchorSec = Math.floor(Date.now() / 1000);
    setMeta('fav_import_anchor_sec', String(anchorSec));
  }

  log('INFO', `Starting background favorites import from page ${startPage}...`);

  try {
    const cdn = await getCdnConfig();
    const existsStmt = db.prepare('SELECT 1 FROM favorites WHERE gallery_id = ?');
    const insertStmt = db.prepare(`
      INSERT INTO favorites (
        gallery_id, media_id, title, japanese_title, thumb_url, num_pages,
        artist_tags, group_tags, parody_tags, character_tags, language_tags, all_tags,
        collection_name, note, upload_date, favorited_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(gallery_id) DO UPDATE SET
        favorited_at = CASE
          WHEN favorites.collection_name = 'Imported from nHentai' AND favorites.note = ''
          THEN excluded.favorited_at
          ELSE favorites.favorited_at
        END
    `);

    let page = startPage;
    let numPages = startPage;

    while (page <= numPages && !importJob.cancelRequested) {
      importJob.page = page;
      importJob.message = `Fetching page ${page}${numPages > startPage || page > 1 ? `/${numPages}` : ''}...`;

      try {
        const data = await nhFetch(`/api/v2/favorites?page=${page}`);
        numPages = Math.max(1, Number(data.num_pages || 1));
        const perPage = Math.max(1, Number(data.per_page || 25));
        importJob.numPages = numPages;

        const rawList = Array.isArray(data.result) ? data.result : (Array.isArray(data.galleries) ? data.galleries : []);
        if (rawList.length === 0) {
          setMeta('fav_import_next_page', '1');
          break;
        }

        for (let idx = 0; idx < rawList.length; idx++) {
          const item = normalizeListItem(rawList[idx], cdn);
          const alreadyExists = Boolean(existsStmt.get(item.id));
          const cachedDetail = db.prepare('SELECT data_json FROM gallery_cache WHERE id = ?').get(item.id);
          let tags = [];
          if (cachedDetail) {
            tags = JSON.parse(cachedDetail.data_json).tags || [];
          } else if (item.tag_ids.length) {
            tags = resolveTagIdsFromLocalCache(item.tag_ids);
          }

          // Preserve exact nHentai favorite order via descending anchor timestamps
          const offsetSec = (page - 1) * perPage + idx;
          const favAt = new Date((anchorSec - offsetSec) * 1000).toISOString().replace('T', ' ').slice(0, 19);

          insertStmt.run(
            item.id,
            item.media_id,
            item.title,
            item.japanese_title,
            item.thumb_url,
            item.num_pages,
            joinTags(tags, 'artist'),
            joinTags(tags, 'group'),
            joinTags(tags, 'parody'),
            joinTags(tags, 'character'),
            joinTags(tags, 'language') || item.languages.join(', '),
            tags.map(t => t.name).join(', '),
            'Imported from nHentai',
            '',
            0,
            favAt
          );
          if (alreadyExists) importJob.skipped++;
          else importJob.imported++;
        }

        log('FAV', `Import page ${page}/${numPages}: +${importJob.imported} new, ${importJob.skipped} synced`);
        page++;
        setMeta('fav_import_next_page', page <= numPages ? String(page) : '1');

        if (page <= numPages && !importJob.cancelRequested) {
          await sleep(1800);
        }
      } catch (err) {
        if (err.status === 429) {
          const baseWait = Math.max(60, Number(err.retryAfter) || 60);
          const waitSec = baseWait + 30;
          importJob.waitUntil = Date.now() + waitSec * 1000;
          importJob.message = `Rate limited at page ${page}/${numPages}. Waiting ${waitSec}s before auto-resuming...`;
          log('WARN', `Import paused at page ${page}/${numPages} (429). Waiting ${waitSec}s before resuming...`);

          while (Date.now() < importJob.waitUntil && !importJob.cancelRequested) {
            await sleep(1000);
          }
          importJob.waitUntil = 0;
          continue;
        }
        throw err;
      }
    }

    if (importJob.cancelRequested) {
      importJob.message = `Stopped at page ${importJob.page}. (New: ${importJob.imported}, Synced: ${importJob.skipped})`;
      log('WARN', importJob.message);
    } else {
      setMeta('fav_import_next_page', '1');
      importJob.message = `Import complete! New: ${importJob.imported}, Synced: ${importJob.skipped}`;
      log('INFO', importJob.message);
    }
  } catch (err) {
    importJob.error = err.message;
    importJob.message = `Stopped at page ${importJob.page}: ${err.message}`;
    log('ERR', `Favorites import failed at page ${importJob.page}: ${err.message}`);
  } finally {
    importJob.running = false;
    importJob.waitUntil = 0;
  }
}

router.get('/', (req, res) => {
  const q = (req.query.q || '').trim().toLowerCase();
  const artist = (req.query.artist || '').trim();
  const parody = (req.query.parody || '').trim();
  const collection = (req.query.collection || '').trim();
  const sort = req.query.sort || 'favorited_desc';

  let sql = 'SELECT * FROM favorites WHERE 1=1';
  const params = [];

  if (q) {
    sql += ' AND (LOWER(title) LIKE ? OR LOWER(japanese_title) LIKE ? OR LOWER(all_tags) LIKE ? OR LOWER(artist_tags) LIKE ? OR LOWER(parody_tags) LIKE ? OR LOWER(note) LIKE ?)';
    params.push(`%${q}%`, `%${q}%`, `%${q}%`, `%${q}%`, `%${q}%`, `%${q}%`);
  }
  if (artist) {
    sql += ' AND (", " || artist_tags || ", ") LIKE ?';
    params.push(`%, ${artist}, %`);
  }
  if (parody) {
    sql += ' AND (", " || parody_tags || ", ") LIKE ?';
    params.push(`%, ${parody}, %`);
  }
  if (collection) {
    sql += ' AND collection_name = ?';
    params.push(collection);
  }

  const sortMap = {
    favorited_desc: 'favorited_at DESC, gallery_id DESC',
    favorited_asc: 'favorited_at ASC, gallery_id ASC',
    id_desc: 'gallery_id DESC',
    artist_asc: 'artist_tags ASC, gallery_id DESC'
  };
  sql += ` ORDER BY ${sortMap[sort] || 'favorited_at DESC, gallery_id DESC'}`;

  const items = db.prepare(sql).all(...params);
  const allRows = db.prepare('SELECT artist_tags, parody_tags, collection_name FROM favorites').all();

  const artistCounts = {};
  const parodyCounts = {};
  const collectionCounts = {};
  for (const r of allRows) {
    const col = r.collection_name || 'Uncategorized';
    collectionCounts[col] = (collectionCounts[col] || 0) + 1;
    for (const a of (r.artist_tags || '').split(',').map(s => s.trim()).filter(Boolean)) {
      artistCounts[a] = (artistCounts[a] || 0) + 1;
    }
    for (const p of (r.parody_tags || '').split(',').map(s => s.trim()).filter(Boolean)) {
      parodyCounts[p] = (parodyCounts[p] || 0) + 1;
    }
  }

  res.json({
    favorites: items,
    facets: {
      artists: Object.entries(artistCounts).sort((a, b) => b[1] - a[1]),
      parodies: Object.entries(parodyCounts).sort((a, b) => b[1] - a[1]),
      collections: Object.entries(collectionCounts).sort((a, b) => b[1] - a[1])
    }
  });
});

router.get('/account', async (req, res) => {
  try {
    if (!config.NHENTAI_API_KEY) {
      return res.status(400).json({ error: 'NHENTAI_API_KEY is not set in .env' });
    }
    const page = Math.max(1, Number(req.query.page || 1));
    const cdn = await getCdnConfig();
    const data = await nhFetch(`/api/v2/favorites?page=${page}`);
    const rawList = Array.isArray(data.result) ? data.result : (Array.isArray(data.galleries) ? data.galleries : []);
    const favSet = new Set(db.prepare('SELECT gallery_id FROM favorites').all().map(r => r.gallery_id));

    res.json({
      galleries: rawList.map(item => {
        const g = normalizeListItem(item, cdn);
        return { ...g, is_favorited: favSet.has(g.id) };
      }),
      page: Number(data.page || page),
      num_pages: Number(data.num_pages || 1),
      total: Number(data.total || rawList.length)
    });
  } catch (err) {
    log('ERR', `Failed to load nHentai account favorites: ${err.message}`);
    res.status(500).json({ error: err.message });
  }
});

router.get('/import-status', (req, res) => {
  res.json(getImportSnapshot());
});

router.post('/import-stop', (req, res) => {
  if (importJob.running) {
    importJob.cancelRequested = true;
    importJob.message = 'Stopping import...';
  }
  res.json({ ok: true });
});

router.post('/sync-latest', async (req, res) => {
  try {
    if (!config.NHENTAI_API_KEY) {
      return res.status(400).json({ error: 'NHENTAI_API_KEY is not set in .env' });
    }
    const cdn = await getCdnConfig();
    const existsStmt = db.prepare('SELECT 1 FROM favorites WHERE gallery_id = ?');
    const insertStmt = db.prepare(`
      INSERT INTO favorites (
        gallery_id, media_id, title, japanese_title, thumb_url, num_pages,
        artist_tags, group_tags, parody_tags, character_tags, language_tags, all_tags,
        collection_name, note, upload_date, favorited_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(gallery_id) DO NOTHING
    `);

    const anchorSec = Math.floor(Date.now() / 1000);
    let added = 0;
    let checkedPages = 0;

    for (let page = 1; page <= 5; page++) {
      const data = await nhFetch(`/api/v2/favorites?page=${page}`);
      checkedPages++;
      const rawList = Array.isArray(data.result) ? data.result : (Array.isArray(data.galleries) ? data.galleries : []);
      if (rawList.length === 0) break;

      let newInThisPage = 0;
      const perPage = Math.max(1, Number(data.per_page || 25));

      for (let idx = 0; idx < rawList.length; idx++) {
        const item = normalizeListItem(rawList[idx], cdn);
        if (existsStmt.get(item.id)) continue;

        const cachedDetail = db.prepare('SELECT data_json FROM gallery_cache WHERE id = ?').get(item.id);
        let tags = [];
        if (cachedDetail) tags = JSON.parse(cachedDetail.data_json).tags || [];
        else if (item.tag_ids.length) tags = resolveTagIdsFromLocalCache(item.tag_ids);

        const offsetSec = (page - 1) * perPage + idx;
        const favAt = new Date((anchorSec - offsetSec) * 1000).toISOString().replace('T', ' ').slice(0, 19);

        const info = insertStmt.run(
          item.id, item.media_id, item.title, item.japanese_title, item.thumb_url, item.num_pages,
          joinTags(tags, 'artist'), joinTags(tags, 'group'), joinTags(tags, 'parody'),
          joinTags(tags, 'character'), joinTags(tags, 'language') || item.languages.join(', '),
          tags.map(t => t.name).join(', '), 'Imported from nHentai', '', 0, favAt
        );
        if (info.changes > 0) {
          added++;
          newInThisPage++;
        }
      }

      if (newInThisPage === 0) break;
      await sleep(800);
    }

    log('FAV', `Sync Latest finished (${checkedPages} pages checked, +${added} new favorites)`);
    res.json({ ok: true, added, checked_pages: checkedPages });
  } catch (err) {
    log('ERR', `Sync Latest failed: ${err.message}`);
    res.status(500).json({ error: err.message });
  }
});

router.post('/import-account', (req, res) => {
  if (!config.NHENTAI_API_KEY) {
    return res.status(400).json({ error: 'NHENTAI_API_KEY is not set in .env' });
  }
  if (importJob.running) {
    return res.json({ ok: true, already_running: true, status: getImportSnapshot() });
  }

  let startPage = Math.max(1, Number(req.body?.start_page || 0));
  if (!startPage) {
    startPage = req.body?.reset ? 1 : Math.max(1, Number(getMeta('fav_import_next_page', '1')));
  }

  runBackgroundImport(startPage);
  res.json({ ok: true, started: true, start_page: startPage });
});

router.post('/', async (req, res) => {
  try {
    const { gallery, collection_name = 'Uncategorized', note = '', sync_remote = false } = req.body;
    if (!gallery || !gallery.id) return res.status(400).json({ error: 'Invalid gallery payload' });

    const id = Number(gallery.id);
    const exists = db.prepare('SELECT gallery_id FROM favorites WHERE gallery_id = ?').get(id);
    const tags = Array.isArray(gallery.tags) ? gallery.tags : [];
    const title = gallery.title?.pretty || gallery.title?.english || gallery.title || `Gallery #${id}`;
    const jpTitle = gallery.title?.japanese || gallery.japanese_title || '';

    db.prepare(`
      INSERT INTO favorites (
        gallery_id, media_id, title, japanese_title, thumb_url, num_pages,
        artist_tags, group_tags, parody_tags, character_tags, language_tags, all_tags,
        collection_name, note, upload_date
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(gallery_id) DO UPDATE SET
        collection_name = excluded.collection_name,
        note = excluded.note
    `).run(
      id,
      String(gallery.media_id || ''),
      String(title),
      String(jpTitle),
      String(gallery.thumb_url || ''),
      Number(gallery.num_pages || 0),
      joinTags(tags, 'artist'),
      joinTags(tags, 'group'),
      joinTags(tags, 'parody'),
      joinTags(tags, 'character'),
      joinTags(tags, 'language'),
      tags.map(t => t.name).join(', '),
      collection_name.trim() || 'Uncategorized',
      note,
      Number(gallery.upload_date || 0)
    );

    let remoteSynced = false;
    let remoteError = '';
    if (sync_remote && config.NHENTAI_API_KEY) {
      try {
        await nhFetch(`/api/v2/galleries/${id}/favorite`, { method: 'POST' });
        remoteSynced = true;
        log('FAV', `Synced favorite #${id} to nHentai account`);
      } catch (err) {
        remoteError = err.message;
        log('WARN', `Favorite #${id} saved locally, failed to sync to nHentai: ${err.message}`);
      }
    }

    log('FAV', exists ? `Updated favorite #${id} (${collection_name})` : `Favorited #${id} (${title.slice(0, 45)})`);
    res.json({ ok: true, remote_synced: remoteSynced, remote_error: remoteError });
  } catch (err) {
    log('ERR', `Failed to save favorite: ${err.message}`);
    res.status(500).json({ error: err.message });
  }
});

router.delete('/:id', async (req, res) => {
  const id = Number(req.params.id);
  db.prepare('DELETE FROM favorites WHERE gallery_id = ?').run(id);

  let remoteSynced = false;
  let remoteError = '';
  if (req.query.sync_remote === 'true' && config.NHENTAI_API_KEY) {
    try {
      await nhFetch(`/api/v2/galleries/${id}/favorite`, { method: 'DELETE' });
      remoteSynced = true;
      log('FAV', `Synced unfavorite #${id} to nHentai account`);
    } catch (err) {
      remoteError = err.message;
      log('WARN', `Unfavorite #${id} removed locally, failed on nHentai: ${err.message}`);
    }
  }
  log('FAV', `Unfavorited #${id}`);
  res.json({ ok: true, remote_synced: remoteSynced, remote_error: remoteError });
});

module.exports = router;