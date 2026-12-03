const express = require('express');
const db = require('../db');
const { log, sleep } = require('../logger');
const { nhFetch, getCdnConfig, normalizeListItem, resolveTagByName } = require('../services/nhentai');

const router = express.Router();

async function syncFollowedTag(tagName, tagType = 'artist', tagId = 0, isInitialFollow = false) {
  const cdn = await getCdnConfig();
  let resolvedId = Number(tagId || 0);
  let resolvedType = tagType || 'artist';

  if (!resolvedId) {
    const found = await resolveTagByName(tagName, resolvedType);
    if (found) {
      resolvedId = found.id;
      resolvedType = found.type;
    }
  }

  let data;
  if (resolvedId > 0) {
    data = await nhFetch(`/api/v2/galleries/tagged?tag_id=${resolvedId}&page=1`);
  } else {
    const query = `${resolvedType}:"${tagName}"`;
    data = await nhFetch(`/api/v2/search?query=${encodeURIComponent(query)}&sort=date&page=1`);
  }

  const rawList = Array.isArray(data.result) ? data.result : [];
  const items = rawList.map(item => normalizeListItem(item, cdn));
  const latestId = items.length > 0 ? Math.max(...items.map(g => g.id)) : 0;
  const previews = items.slice(0, 5).map(g => ({
    id: g.id,
    thumb_url: g.thumb_url,
    title: g.title
  }));

  const existing = db.prepare('SELECT * FROM followed_artists WHERE tag_name = ?').get(tagName);
  if (!existing || isInitialFollow) {
    db.prepare(`
      INSERT INTO followed_artists (tag_name, tag_id, tag_type, last_seen_id, latest_id, new_count, previews_json, last_checked_at)
      VALUES (?, ?, ?, ?, ?, 0, ?, CURRENT_TIMESTAMP)
      ON CONFLICT(tag_name) DO UPDATE SET
        tag_id = CASE WHEN excluded.tag_id > 0 THEN excluded.tag_id ELSE followed_artists.tag_id END,
        tag_type = excluded.tag_type,
        latest_id = excluded.latest_id,
        previews_json = excluded.previews_json,
        last_checked_at = CURRENT_TIMESTAMP
    `).run(tagName, resolvedId, resolvedType, latestId, latestId, JSON.stringify(previews));

    log('FOLLOW', `Followed ${resolvedType}:${tagName} (latest #${latestId})`);
    return 0;
  }

  const unreadCount = items.filter(g => g.id > existing.last_seen_id).length;
  const newlyReleased = items.filter(g => g.id > existing.latest_id).length;

  db.prepare(`
    UPDATE followed_artists
    SET tag_id = ?, latest_id = ?, new_count = ?, previews_json = ?, last_checked_at = CURRENT_TIMESTAMP
    WHERE tag_name = ?
  `).run(
    resolvedId || existing.tag_id,
    Math.max(latestId, existing.latest_id),
    unreadCount,
    JSON.stringify(previews),
    tagName
  );

  if (newlyReleased > 0) {
    log('UPDATE', `New release from ${resolvedType}:${tagName} (+${newlyReleased} new, unread: ${unreadCount}, latest #${latestId})`);
  }
  return newlyReleased;
}

async function runFollowingUpdateCheck(source = 'manual') {
  const rows = db.prepare('SELECT tag_name, tag_type, tag_id FROM followed_artists').all();
  if (rows.length === 0) return { checked: 0, updated: 0 };

  log('POLL', `Checking updates (${source}) for ${rows.length} followed creators...`);
  let updated = 0;
  for (const r of rows) {
    try {
      const n = await syncFollowedTag(r.tag_name, r.tag_type, r.tag_id, false);
      if (n > 0) updated++;
      await sleep(1100); // Respect API rate limits
    } catch (err) {
      log('ERR', `Failed to sync ${r.tag_name}: ${err.message}`);
    }
  }
  log('POLL', `Update check finished. ${updated} creators have new releases.`);
  return { checked: rows.length, updated };
}

router.get('/', (req, res) => {
  const rows = db.prepare('SELECT * FROM followed_artists ORDER BY new_count DESC, latest_id DESC').all();
  const artists = rows.map(r => ({
    ...r,
    previews: JSON.parse(r.previews_json || '[]')
  }));
  const totalNew = artists.reduce((sum, a) => sum + (a.new_count || 0), 0);
  res.json({ artists, total_new: totalNew });
});

router.post('/check-updates', async (req, res) => {
  const result = await runFollowingUpdateCheck('manual');
  res.json({ ok: true, ...result });
});

router.post('/', async (req, res) => {
  try {
    const tagName = (req.body.tag_name || '').trim();
    const tagType = (req.body.tag_type || 'artist').trim();
    const tagId = Number(req.body.tag_id || 0);
    if (!tagName) return res.status(400).json({ error: 'tag_name is required' });

    await syncFollowedTag(tagName, tagType, tagId, true);
    res.json({ ok: true, tag_name: tagName });
  } catch (err) {
    log('ERR', `Failed to follow ${req.body.tag_name}: ${err.message}`);
    res.status(500).json({ error: err.message });
  }
});

router.delete('/:tag', (req, res) => {
  const tag = req.params.tag;
  db.prepare('DELETE FROM followed_artists WHERE tag_name = ?').run(tag);
  log('FOLLOW', `Unfollowed ${tag}`);
  res.json({ ok: true });
});

router.post('/:tag/seen', (req, res) => {
  const tag = req.params.tag;
  const row = db.prepare('SELECT latest_id, new_count FROM followed_artists WHERE tag_name = ?').get(tag);
  if (row) {
    db.prepare('UPDATE followed_artists SET last_seen_id = ?, new_count = 0 WHERE tag_name = ?')
      .run(row.latest_id, tag);
    if (row.new_count > 0) log('FOLLOW', `Marked ${tag} as seen (${row.new_count} read)`);
  }
  res.json({ ok: true });
});

module.exports = { router, runFollowingUpdateCheck };