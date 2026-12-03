const config = require('../config');
const db = require('../db');
const { log } = require('../logger');

const LANG_TAG_MAP = {
  12227: 'english',
  6346: 'japanese',
  29963: 'chinese'
};

let cdnState = {
  imageServers: [
    'https://i1.nhentai.net',
    'https://i2.nhentai.net',
    'https://i3.nhentai.net',
    'https://i4.nhentai.net'
  ],
  thumbServers: [
    'https://t1.nhentai.net',
    'https://t2.nhentai.net',
    'https://t3.nhentai.net'
  ],
  updatedAt: 0
};

function ensureHttps(hostOrUrl) {
  const s = String(hostOrUrl || '').trim().replace(/\/+$/, '');
  if (!s) return '';
  if (s.startsWith('https://')) return s;
  if (s.startsWith('http://')) return `https://${s.slice(7)}`;
  return `https://${s}`;
}

function djb2Hash(str) {
  let hash = 5381;
  for (let i = 0; i < str.length; i++) {
    hash = ((hash << 5) + hash + str.charCodeAt(i)) | 0;
  }
  return Math.abs(hash);
}

function cleanAssetPath(rawPath, mediaId) {
  let p = String(rawPath || '').trim();
  if (!p) return '';
  if (p.startsWith('http://') || p.startsWith('https://')) return ensureHttps(p);
  p = p.replace(/^\/+/, '');
  if (mediaId) {
    // Guard against duplicate galleries/{mediaId}/ path segments
    const dupPrefix = `galleries/${mediaId}/galleries/${mediaId}/`;
    if (p.startsWith(dupPrefix)) p = p.slice(`galleries/${mediaId}/`.length);
    if (!p.startsWith('galleries/')) p = `galleries/${mediaId}/${p}`;
  }
  return p;
}

function buildAssetUrl(servers, rawPath, mediaId, serverOffset = 0) {
  const clean = cleanAssetPath(rawPath, mediaId);
  if (!clean) return '';
  if (clean.startsWith('https://')) return clean;
  const list = servers.length ? servers : ['https://i1.nhentai.net'];
  const idx = (djb2Hash(clean) + serverOffset) % list.length;
  return `${list[idx]}/${clean}`;
}

async function nhFetch(endpoint, options = {}) {
  const url = `${config.NHENTAI_BASE_URL}${endpoint}`;
  const headers = {
    'User-Agent': config.USER_AGENT,
    'Accept': 'application/json',
    ...(options.headers || {})
  };
  if (config.NHENTAI_API_KEY) {
    headers['Authorization'] = `Key ${config.NHENTAI_API_KEY}`;
  }
  if (options.body && !headers['Content-Type']) {
    headers['Content-Type'] = 'application/json';
  }

  const start = Date.now();
  const res = await fetch(url, {
    method: options.method || 'GET',
    headers,
    body: options.body
  });
  const ms = Date.now() - start;
  const text = await res.text();

  if (res.status === 429) {
    const retryAfter = Number(res.headers.get('retry-after')) || 60;
    log('WARN', `nHentai rate limit (429) on ${endpoint} - retry-after: ${retryAfter}s`);
    const err = new Error(`nHentai rate limit (429), retry in ${retryAfter} seconds`);
    err.status = 429;
    err.retryAfter = retryAfter;
    throw err;
  }

  if (!res.ok) {
    log('ERR', `nHentai API ${endpoint} -> HTTP ${res.status} (${ms}ms): ${text.slice(0, 200)}`);
    throw new Error(`nHentai HTTP ${res.status}`);
  }

  if (res.status === 204 || !text.trim()) {
    log('API', `nHentai ${endpoint} -> OK (${ms}ms)`);
    return { ok: true };
  }

  let json;
  try {
    json = JSON.parse(text);
  } catch {
    throw new Error(`Invalid JSON response from ${endpoint}`);
  }

  log('API', `nHentai ${endpoint} -> OK (${ms}ms)`);
  return json;
}

async function getCdnConfig(force = false) {
  const age = Date.now() - cdnState.updatedAt;
  if (!force && cdnState.updatedAt > 0 && age < 3600 * 1000) {
    return cdnState;
  }
  try {
    const data = await nhFetch('/api/v2/cdn');
    const imgServers = (data.image_servers || []).map(ensureHttps).filter(Boolean);
    const thmServers = (data.thumb_servers || []).map(ensureHttps).filter(Boolean);
    if (imgServers.length) cdnState.imageServers = imgServers;
    if (thmServers.length) cdnState.thumbServers = thmServers;
    cdnState.updatedAt = Date.now();
  } catch (err) {
    log('WARN', `Using fallback CDN config (${err.message})`);
  }
  return cdnState;
}

function saveTagsToCache(tags) {
  if (!Array.isArray(tags) || tags.length === 0) return;
  const stmt = db.prepare(`
    INSERT INTO tag_cache (id, type, name, slug, count, updated_at)
    VALUES (?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
    ON CONFLICT(id) DO UPDATE SET
      type = excluded.type,
      name = excluded.name,
      slug = excluded.slug,
      count = CASE WHEN excluded.count > 0 THEN excluded.count ELSE tag_cache.count END,
      updated_at = CURRENT_TIMESTAMP
  `);
  for (const t of tags) {
    if (!t?.id || !t?.name) continue;
    stmt.run(Number(t.id), String(t.type || 'tag'), String(t.name), String(t.slug || ''), Number(t.count || 0));
  }
}

function normalizeListItem(item, cdn) {
  const thumbPath = typeof item.thumbnail === 'string' ? item.thumbnail : item.thumbnail?.path;
  const tagIds = Array.isArray(item.tag_ids) ? item.tag_ids.map(Number) : [];
  const langs = tagIds.map(id => LANG_TAG_MAP[id]).filter(Boolean);
  return {
    id: Number(item.id),
    media_id: String(item.media_id || ''),
    title: item.english_title || item.japanese_title || item.title?.english || item.title?.pretty || `Gallery #${item.id}`,
    japanese_title: item.japanese_title || item.title?.japanese || '',
    thumb_url: buildAssetUrl(cdn.thumbServers, thumbPath, item.media_id),
    num_pages: Number(item.num_pages || 0),
    tag_ids: tagIds,
    languages: langs,
    blacklisted: Boolean(item.blacklisted)
  };
}

function normalizeDetail(raw, cdn) {
  const mediaId = String(raw.media_id || '');
  const thumbPath = typeof raw.thumbnail === 'string' ? raw.thumbnail : raw.thumbnail?.path;
  const tags = Array.isArray(raw.tags) ? raw.tags : [];
  saveTagsToCache(tags);

  const pages = (Array.isArray(raw.pages) ? raw.pages : []).map((pg, idx) => {
    const pPath = typeof pg === 'string' ? pg : pg.path;
    const tPath = typeof pg === 'object' ? (pg.thumbnail || pg.path) : pg;
    const altUrls = cdn.imageServers.map((_, offset) =>
      buildAssetUrl(cdn.imageServers, pPath, mediaId, offset)
    );
    return {
      number: Number(pg.number || idx + 1),
      url: altUrls[0] || '',
      alt_urls: altUrls,
      thumb_url: buildAssetUrl(cdn.thumbServers, tPath, mediaId),
      width: Number(pg.width || 0),
      height: Number(pg.height || 0)
    };
  });

  return {
    id: Number(raw.id),
    media_id: mediaId,
    title: {
      english: raw.title?.english || raw.english_title || `Gallery #${raw.id}`,
      japanese: raw.title?.japanese || raw.japanese_title || '',
      pretty: raw.title?.pretty || raw.title?.english || `Gallery #${raw.id}`
    },
    thumb_url: buildAssetUrl(cdn.thumbServers, thumbPath, mediaId),
    num_pages: Number(raw.num_pages || pages.length),
    num_favorites: Number(raw.num_favorites || 0),
    upload_date: Number(raw.upload_date || 0),
    tags: tags.map(t => ({
      id: Number(t.id),
      type: String(t.type || 'tag'),
      name: String(t.name || ''),
      slug: String(t.slug || ''),
      count: Number(t.count || 0)
    })),
    pages
  };
}

async function getGalleryDetail(galleryId, useCache = true) {
  const id = Number(galleryId);
  const cdn = await getCdnConfig();

  if (useCache) {
    const cached = db.prepare('SELECT data_json, updated_at FROM gallery_cache WHERE id = ?').get(id);
    if (cached) {
      const ageMs = Date.now() - new Date(cached.updated_at + 'Z').getTime();
      if (ageMs < 6 * 3600 * 1000) {
        return JSON.parse(cached.data_json);
      }
    }
  }

  const raw = await nhFetch(`/api/v2/galleries/${id}`);
  const normalized = normalizeDetail(raw, cdn);

  db.prepare(`
    INSERT INTO gallery_cache (id, data_json, updated_at)
    VALUES (?, ?, CURRENT_TIMESTAMP)
    ON CONFLICT(id) DO UPDATE SET data_json = excluded.data_json, updated_at = CURRENT_TIMESTAMP
  `).run(id, JSON.stringify(normalized));

  return normalized;
}

async function resolveTagByName(name, preferredType = 'artist') {
  const cleanName = String(name || '').trim().toLowerCase();
  const slug = cleanName.replace(/\s+/g, '-').replace(/[^a-z0-9-_]/g, '');

  const cached = db.prepare('SELECT * FROM tag_cache WHERE (LOWER(name) = ? OR slug = ?) AND type = ? LIMIT 1')
    .get(cleanName, slug, preferredType);
  if (cached) return cached;

  const tryTypes = [...new Set([preferredType, 'artist', 'group', 'parody', 'character', 'tag'])];
  for (const t of tryTypes) {
    try {
      const data = await nhFetch(`/api/v2/tags/${encodeURIComponent(t)}/${encodeURIComponent(slug)}`);
      if (data && data.id) {
        saveTagsToCache([{ ...data, type: data.type || t }]);
        return { id: Number(data.id), type: data.type || t, name: data.name, slug: data.slug || slug };
      }
    } catch {
      // Try the next tag type if 404
    }
  }
  return null;
}

module.exports = {
  nhFetch,
  getCdnConfig,
  normalizeListItem,
  normalizeDetail,
  getGalleryDetail,
  resolveTagByName,
  saveTagsToCache
};