async function requestJson(url, options = {}) {
  const res = await fetch(url, options);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}

export const api = {
  systemInfo: () => requestJson('/api/system/info'),

  galleries: ({ q = '', lang = '', sort = 'date', tagId = 0, page = 1 }) => {
    const p = new URLSearchParams({ q, lang, sort, page: String(page) });
    if (tagId > 0) p.set('tag_id', String(tagId));
    return requestJson(`/api/galleries?${p}`);
  },
  suggestTags: (q) => requestJson(`/api/galleries/tags/suggest?q=${encodeURIComponent(q)}`),
  randomGallery: () => requestJson('/api/galleries/random'),
  galleryDetail: (id, refresh = false) =>
    requestJson(`/api/galleries/${id}${refresh ? '?refresh=true' : ''}`),
  relatedGalleries: (id) => requestJson(`/api/galleries/${id}/related`),

  following: () => requestJson('/api/following'),
  followTag: (tag_name, tag_type = 'artist', tag_id = 0) =>
    requestJson('/api/following', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ tag_name, tag_type, tag_id })
    }),
  unfollowTag: (tag) => requestJson(`/api/following/${encodeURIComponent(tag)}`, { method: 'DELETE' }),
  markSeen: (tag) => requestJson(`/api/following/${encodeURIComponent(tag)}/seen`, { method: 'POST' }),
  checkUpdates: () => requestJson('/api/following/check-updates', { method: 'POST' }),

  favorites: (params = {}) => {
    const p = new URLSearchParams(params);
    return requestJson(`/api/favorites?${p}`);
  },
  saveFavorite: (payload) =>
    requestJson('/api/favorites', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    }),
  deleteFavorite: (id, syncRemote = false) =>
    requestJson(`/api/favorites/${id}?sync_remote=${syncRemote}`, { method: 'DELETE' }),
  accountFavorites: (page = 1) => requestJson(`/api/favorites/account?page=${page}`),
  syncLatestFavorites: () => requestJson('/api/favorites/sync-latest', { method: 'POST' }),
  importAccountFavorites: (opts = {}) =>
    requestJson('/api/favorites/import-account', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(opts)
    }),
  importStatus: () => requestJson('/api/favorites/import-status'),
  stopImport: () => requestJson('/api/favorites/import-stop', { method: 'POST' }),

  reverseFile: (file) => {
    const form = new FormData();
    form.append('image', file);
    return requestJson('/api/reverse-search', { method: 'POST', body: form });
  },
  reverseUrl: (image_url) =>
    requestJson('/api/reverse-search', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ image_url })
    })
};