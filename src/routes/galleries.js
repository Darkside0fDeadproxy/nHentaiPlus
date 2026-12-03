const express = require('express');
const db = require('../db');
const { log } = require('../logger');
const { nhFetch, getCdnConfig, normalizeListItem, getGalleryDetail, saveTagsToCache } = require('../services/nhentai');
const { saveGalleryCbzToDisk } = require('../services/downloader');

const router = express.Router();
const suggestCache = new Map();

function enrichWithFavFlag(items) {
  const favSet = new Set(db.prepare('SELECT gallery_id FROM favorites').all().map(r => r.gallery_id));
  return items.map(item => ({ ...item, is_favorited: favSet.has(item.id) }));
}

router.get('/', async (req, res) => {
  try {
    const q = (req.query.q || '').trim();
    const lang = (req.query.lang || '').trim();
    const rawSort = (req.query.sort || 'date').trim();
    const sort = rawSort === 'newest' ? 'date' : rawSort;
    const tagId = Number(req.query.tag_id || 0);
    const page = Math.max(1, Number(req.query.page || 1));

    const cdn = await getCdnConfig();
    let finalQuery = q;
    if (lang && !/\blanguage:/i.test(finalQuery)) {
      finalQuery = [finalQuery, `language:${lang}`].filter(Boolean).join(' ');
    }

    let endpoint;
    if (tagId > 0 && !q && !lang) {
      endpoint = `/api/v2/galleries/tagged?tag_id=${tagId}&page=${page}`;
      if (sort && sort !== 'date') endpoint += `&sort=${encodeURIComponent(sort)}`;
    } else if (finalQuery || tagId > 0) {
      if (tagId > 0 && !q) {
        const tRow = db.prepare('SELECT type, name FROM tag_cache WHERE id = ?').get(tagId);
        if (tRow) finalQuery = `${tRow.type}:"${tRow.name}" ${finalQuery}`.trim();
      }
      endpoint = `/api/v2/search?query=${encodeURIComponent(finalQuery || '*')}&sort=${encodeURIComponent(sort)}&page=${page}`;
    } else if (sort === 'popular') {
      endpoint = `/api/v2/galleries/popular?page=${page}`;
    } else if (sort === 'popular-week' || sort === 'popular-today' || sort === 'popular-month') {
      endpoint = `/api/v2/search?query=${encodeURIComponent('*')}&sort=${encodeURIComponent(sort)}&page=${page}`;
    } else {
      endpoint = `/api/v2/galleries?page=${page}`;
    }

    const data = await nhFetch(endpoint);
    const rawList = Array.isArray(data.result) ? data.result : (Array.isArray(data) ? data : []);
    const items = enrichWithFavFlag(rawList.map(item => normalizeListItem(item, cdn)));

    res.json({
      galleries: items,
      page: Number(data.page || page),
      num_pages: Number(data.num_pages || 1),
      per_page: Number(data.per_page || 25),
      total: Number(data.total || 0)
    });
  } catch (err) {
    log('ERR', `Failed to fetch gallery list: ${err.message}`);
    res.status(500).json({ error: err.message });
  }
});

router.get('/tags/suggest', async (req, res) => {
  try {
    const raw = (req.query.q || '').trim().toLowerCase();
    if (!raw) return res.json({ tags: [] });

    let typeFilter = '';
    let term = raw.replace(/"/g, '');
    const prefixMatch = raw.match(/^(tag|artist|parody|character|group|language|category):(.*)$/);
    if (prefixMatch) {
      typeFilter = prefixMatch[1];
      term = prefixMatch[2].replace(/"/g, '').trim();
    }

    const cacheKey = `${typeFilter}:${term}`;
    if (suggestCache.has(cacheKey)) {
      return res.json({ tags: suggestCache.get(cacheKey) });
    }

    let sql = 'SELECT id, type, name, count FROM tag_cache WHERE LOWER(name) LIKE ?';
    const params = [`%${term}%`];
    if (typeFilter) {
      sql += ' AND type = ?';
      params.push(typeFilter);
    }
    sql += ' ORDER BY count DESC LIMIT 12';
    const localRows = term ? db.prepare(sql).all(...params) : [];

    let remoteRows = [];
    if (term.length >= 2) {
      try {
        const body = typeFilter ? { query: term, type: typeFilter } : { query: term };
        const data = await nhFetch('/api/v2/tags/search', {
          method: 'POST',
          body: JSON.stringify(body)
        });
        const list = Array.isArray(data?.result) ? data.result : (Array.isArray(data) ? data : []);
        saveTagsToCache(list);
        remoteRows = list.slice(0, 12).map(t => ({
          id: Number(t.id),
          type: String(t.type || typeFilter || 'tag'),
          name: String(t.name || ''),
          count: Number(t.count || 0)
        }));
      } catch {
        // Fallback silently to local SQLite tag_cache
      }
    }

    const mergedMap = new Map();
    for (const t of [...remoteRows, ...localRows]) {
      if (t.name && !mergedMap.has(`${t.type}:${t.name}`)) {
        mergedMap.set(`${t.type}:${t.name}`, t);
      }
    }
    const tags = [...mergedMap.values()].slice(0, 12);
    suggestCache.set(cacheKey, tags);
    if (suggestCache.size > 200) suggestCache.delete(suggestCache.keys().next().value);

    res.json({ tags });
  } catch {
    res.json({ tags: [] });
  }
});

router.get('/random', async (req, res) => {
  try {
    const data = await nhFetch('/api/v2/galleries/random');
    const id = Number(data?.id || data?.gallery_id);
    if (!id) throw new Error('Random gallery ID not found');
    res.json({ id });
  } catch (err) {
    log('ERR', `Failed to fetch random gallery: ${err.message}`);
    res.status(500).json({ error: err.message });
  }
});

router.get('/:id', async (req, res) => {
  try {
    const id = Number(req.params.id);
    if (!id) return res.status(400).json({ error: 'Invalid gallery ID' });

    const detail = await getGalleryDetail(id, req.query.refresh !== 'true');
    const followedSet = new Set(
      db.prepare('SELECT LOWER(tag_name) AS n FROM followed_artists').all().map(r => r.n)
    );
    const fav = db.prepare('SELECT * FROM favorites WHERE gallery_id = ?').get(id);

    const creators = detail.tags
      .filter(t => t.type === 'artist' || t.type === 'group')
      .map(t => ({
        ...t,
        is_followed: followedSet.has(t.name.toLowerCase())
      }));

    res.json({
      gallery: detail,
      creators,
      is_favorited: Boolean(fav),
      favorite_info: fav || null
    });
  } catch (err) {
    log('ERR', `Failed to fetch gallery #${req.params.id}: ${err.message}`);
    res.status(500).json({ error: err.message });
  }
});

router.get('/:id/related', async (req, res) => {
  try {
    const id = Number(req.params.id);
    const cdn = await getCdnConfig();
    const data = await nhFetch(`/api/v2/galleries/${id}/related`);
    const rawList = Array.isArray(data.result) ? data.result : (Array.isArray(data) ? data : []);
    res.json({ galleries: enrichWithFavFlag(rawList.map(item => normalizeListItem(item, cdn))) });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

async function handleDownloadCbz(req, res) {
  try {
    const id = Number(req.params.id);
    if (!id) return res.status(400).json({ error: 'Invalid gallery ID' });
    const result = await saveGalleryCbzToDisk(id);
    res.json(result);
  } catch (err) {
    log('ERR', `CBZ download #${req.params.id} failed: ${err.message}`);
    res.status(500).json({ error: err.message });
  }
}

router.post('/:id/download-cbz', handleDownloadCbz);
router.get('/:id/download-cbz', handleDownloadCbz);

module.exports = router;