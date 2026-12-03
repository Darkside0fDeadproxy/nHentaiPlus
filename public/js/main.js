import { state, registerNavigator, navigate, esc, tagBadgeStyle } from './state.js';
import { api } from './api.js';
import { renderGalleriesView } from './views/galleries.js';
import { renderReaderView } from './views/reader.js';
import { renderFollowingView } from './views/following.js';
import { renderFavoritesView } from './views/favorites.js';
import { openReverseModal } from './views/reverse.js';

const mainEl = document.getElementById('app-main');
const searchForm = document.getElementById('search-form');
const searchInput = document.getElementById('search-input');
const searchDropdown = document.getElementById('search-dropdown');
const badgeNewTotal = document.getElementById('badge-new-total');

const settingSort = document.getElementById('setting-sort');
const settingLang = document.getElementById('setting-lang');
const settingReaderMode = document.getElementById('setting-reader-mode');
const settingRes = document.getElementById('setting-resolution');
const settingAlwaysOrig = document.getElementById('setting-always-original');
const settingInfinite = document.getElementById('setting-infinite');
const settingSyncRemote = document.getElementById('setting-sync-remote');

const SYNTAX_HELPERS = [
  { prefix: 'tag:', hint: 'Filter by tag' },
  { prefix: 'artist:', hint: 'Filter by artist' },
  { prefix: 'parody:', hint: 'Filter by parody' },
  { prefix: 'character:', hint: 'Filter by character' },
  { prefix: 'group:', hint: 'Filter by group' },
  { prefix: 'language:', hint: 'Filter by language' },
  { prefix: 'category:', hint: 'Filter by category' },
  { prefix: 'pages:', hint: 'Filter by page count (pages:N)' },
  { prefix: 'favorites:', hint: 'Filter by favorites (favorites:N)' },
  { prefix: 'uploaded:', hint: 'Filter by upload date (uploaded:Nd)' },
  { prefix: 'title:"', hint: 'Search title text' },
  { prefix: 'jtitle:"', hint: 'Search Japanese title' }
];

settingSort.value = state.sort;
settingLang.value = state.lang;
settingReaderMode.value = state.readerMode;
settingRes.value = state.resolution;
settingAlwaysOrig.checked = state.alwaysOriginal;
settingInfinite.checked = state.infinite;
settingSyncRemote.checked = state.syncRemoteFav;
settingRes.disabled = state.alwaysOriginal;

function closeAllDropdowns(exceptMenu = null) {
  for (const id of ['menu-explore', 'menu-filter', 'menu-settings', 'search-dropdown']) {
    const el = document.getElementById(id);
    if (el && el !== exceptMenu) el.classList.add('hidden');
  }
}

function bindDropdown(btnId, menuId) {
  const btn = document.getElementById(btnId);
  const menu = document.getElementById(menuId);
  btn.addEventListener('click', (e) => {
    e.stopPropagation();
    const isHidden = menu.classList.contains('hidden');
    closeAllDropdowns(menu);
    menu.classList.toggle('hidden', !isHidden);
  });
}

bindDropdown('btn-explore-menu', 'menu-explore');
bindDropdown('btn-filter-menu', 'menu-filter');
bindDropdown('btn-settings-menu', 'menu-settings');

document.addEventListener('click', (e) => {
  if (!e.target.closest('[data-dropdown]') && !e.target.closest('#search-box-wrap')) {
    closeAllDropdowns();
  }
});

function updateNavHighlight(view) {
  const activeMap = { galleries: 'nav-galleries', following: 'nav-following', favorites: 'nav-favorites' };
  for (const id of ['nav-galleries', 'nav-following', 'nav-favorites']) {
    const el = document.getElementById(id);
    const isActive = activeMap[view] === id;
    el.classList.toggle('bg-[#ed2553]', isActive);
    el.classList.toggle('text-white', isActive);
    el.classList.toggle('text-neutral-200', !isActive);
  }
}

export async function refreshNewBadge() {
  try {
    const data = await api.following();
    if (data.total_new > 0) {
      badgeNewTotal.textContent = data.total_new;
      badgeNewTotal.classList.remove('hidden');
    } else {
      badgeNewTotal.classList.add('hidden');
    }
  } catch {}
}

function buildUrlFromState(view, opts = {}) {
  if (view === 'reader' && state.currentGalleryId) {
    return `/g/${state.currentGalleryId}`;
  }
  if (view === 'following') return '/following';
  if (view === 'favorites') {
    return opts.tab === 'account' ? '/favorites?tab=account' : '/favorites';
  }
  const p = new URLSearchParams();
  if (state.q) p.set('q', state.q);
  if (state.tagId > 0) {
    p.set('tag_id', String(state.tagId));
    if (state.tagLabel) p.set('tag_label', state.tagLabel);
  }
  if (state.sort && state.sort !== 'date') p.set('sort', state.sort);
  if (state.lang) p.set('lang', state.lang);
  if (state.page > 1) p.set('page', String(state.page));
  const qs = p.toString();
  return qs ? `/?${qs}` : '/';
}

function parseCurrentUrl() {
  const p = window.location.pathname;
  const sp = new URLSearchParams(window.location.search);
  const gMatch = p.match(/^\/g\/(\d+)\/?$/);
  if (gMatch) {
    return { view: 'reader', opts: { galleryId: Number(gMatch[1]), _fromHistory: true } };
  }
  if (p === '/following') {
    return { view: 'following', opts: { _fromHistory: true } };
  }
  if (p === '/favorites') {
    return { view: 'favorites', opts: { tab: sp.get('tab') || 'local', _fromHistory: true } };
  }
  return {
    view: 'galleries',
    opts: {
      q: sp.get('q') || '',
      tagId: Number(sp.get('tag_id') || 0),
      tagLabel: sp.get('tag_label') || '',
      sort: sp.get('sort') || state.sort,
      lang: sp.has('lang') ? sp.get('lang') : state.lang,
      page: Math.max(1, Number(sp.get('page') || 1)),
      _fromHistory: true
    }
  };
}

function handleNavigate(view, opts = {}) {
  closeAllDropdowns();
  state.loading = false;
  state.view = view;

  if (opts.q !== undefined) {
    state.q = opts.q;
    state.tagId = 0;
    state.tagLabel = '';
    searchInput.value = opts.q;
  }
  if (opts.tagId !== undefined) {
    state.tagId = opts.tagId;
    state.tagLabel = opts.tagLabel || '';
    if (opts.tagId > 0 && opts.q === undefined) {
      state.q = '';
      searchInput.value = '';
    }
  }
  if (opts.sort !== undefined) {
    state.sort = opts.sort === 'newest' ? 'date' : opts.sort;
    settingSort.value = state.sort;
    localStorage.setItem('nh_sort', state.sort);
  }
  if (opts.lang !== undefined) {
    state.lang = opts.lang;
    settingLang.value = opts.lang;
  }
  if (opts.page !== undefined) state.page = opts.page;
  if (opts.galleryId !== undefined) state.currentGalleryId = opts.galleryId;

  if (!opts._fromHistory) {
    const nextUrl = buildUrlFromState(view, opts);
    const curUrl = window.location.pathname + window.location.search;
    if (curUrl !== nextUrl) window.history.pushState(null, '', nextUrl);
  }

  updateNavHighlight(view);
  window.scrollTo({ top: 0, behavior: 'instant' });

  if (view === 'galleries') renderGalleriesView(mainEl, true);
  else if (view === 'reader') renderReaderView(mainEl, state.currentGalleryId);
  else if (view === 'following') renderFollowingView(mainEl);
  else if (view === 'favorites') renderFavoritesView(mainEl, opts);
}

registerNavigator(handleNavigate);

window.addEventListener('popstate', () => {
  const parsed = parseCurrentUrl();
  handleNavigate(parsed.view, parsed.opts);
});

// ================= SEARCH AUTOCOMPLETE & SYNTAX DROPDOWN =================
let suggestTimer = null;

function getLastTokenInfo(val) {
  const trimmedStart = val.trimStart();
  const match = trimmedStart.match(/^(.*?\s)?([^\s]+)$/);
  if (!match) return { before: '', token: '' };
  return { before: match[1] || '', token: match[2] || '' };
}

function renderSearchDropdown(tags = []) {
  const val = searchInput.value;
  const trimmed = val.trim();
  const { before } = getLastTokenInfo(val);

  const searchTopHtml = trimmed ? `
    <button type="button" id="dd-search-now"
      class="w-full text-left px-3 py-2.5 bg-[#2a2a2a] hover:bg-[#ed2553] text-white flex items-center gap-2 border-b border-[#353535] cursor-pointer">
      <span class="text-neutral-300">↵</span>
      <span>Search for <b>${esc(trimmed)}</b></span>
    </button>
  ` : '';

  const tagsHtml = tags.length > 0 ? `
    <div class="border-b border-[#333] py-1">
      <div class="px-3 py-1 text-[11px] uppercase tracking-wider text-neutral-500 font-semibold">Tag Suggestions</div>
      ${tags.map(t => `
        <button type="button" data-type="${esc(t.type)}" data-name="${esc(t.name)}"
          class="dd-tag-item w-full text-left px-3 py-2 hover:bg-[#2a2a2a] flex items-center justify-between gap-2 cursor-pointer">
          <div class="flex items-center gap-2 truncate">
            <span class="px-1.5 py-0.5 rounded border text-[10px] ${tagBadgeStyle(t.type)}">${esc(t.type)}</span>
            <span class="text-neutral-100 font-medium truncate">${esc(t.name)}</span>
          </div>
          ${t.count ? `<span class="text-neutral-500 text-[11px]">${t.count.toLocaleString()}</span>` : ''}
        </button>
      `).join('')}
    </div>
  ` : '';

  const helpersHtml = SYNTAX_HELPERS.map(h => `
    <button type="button" data-prefix="${esc(h.prefix)}"
      class="dd-helper-item w-full text-left px-3 py-2 hover:bg-[#2a2a2a] flex items-center justify-between gap-2 cursor-pointer">
      <span class="text-neutral-100 font-mono">${esc(h.prefix)}...</span>
      <span class="text-neutral-500">${esc(h.hint)}</span>
    </button>
  `).join('');

  searchDropdown.innerHTML = `${searchTopHtml}${tagsHtml}<div class="py-1">${helpersHtml}</div>`;
  searchDropdown.classList.remove('hidden');

  document.getElementById('dd-search-now')?.addEventListener('click', () => searchForm.requestSubmit());

  searchDropdown.querySelectorAll('.dd-tag-item').forEach(btn => {
    btn.addEventListener('click', () => {
      const insertion = `${btn.dataset.type}:"${btn.dataset.name}" `;
      const endsWithSpace = /\s$/.test(val);
      searchInput.value = endsWithSpace ? `${val}${insertion}` : `${before}${insertion}`;
      searchDropdown.classList.add('hidden');
      searchForm.requestSubmit();
    });
  });

  searchDropdown.querySelectorAll('.dd-helper-item').forEach(btn => {
    btn.addEventListener('click', () => {
      const prefix = btn.dataset.prefix;
      const endsWithSpace = /\s$/.test(val) || !val;
      searchInput.value = endsWithSpace ? `${val}${prefix}` : `${before}${prefix}`;
      searchInput.focus();
      renderSearchDropdown([]);
    });
  });
}

searchInput.addEventListener('focus', () => {
  closeAllDropdowns(searchDropdown);
  renderSearchDropdown([]);
  const { token } = getLastTokenInfo(searchInput.value);
  if (token.length >= 2) {
    api.suggestTags(token).then(d => renderSearchDropdown(d.tags || [])).catch(() => {});
  }
});

searchInput.addEventListener('input', () => {
  closeAllDropdowns(searchDropdown);
  renderSearchDropdown([]);
  clearTimeout(suggestTimer);
  const { token } = getLastTokenInfo(searchInput.value);
  if (token.length >= 2 && !/\s$/.test(searchInput.value)) {
    suggestTimer = setTimeout(async () => {
      try {
        const d = await api.suggestTags(token);
        if (document.activeElement === searchInput) renderSearchDropdown(d.tags || []);
      } catch {}
    }, 220);
  }
});

// Navbar & Dropdown Actions
document.getElementById('btn-home').addEventListener('click', () =>
  navigate('galleries', { q: '', tagId: 0, sort: 'date', page: 1 })
);
document.getElementById('nav-galleries').addEventListener('click', () =>
  navigate('galleries', { q: state.q, tagId: state.tagId, page: 1 })
);
document.getElementById('nav-following').addEventListener('click', () => navigate('following'));
document.getElementById('nav-favorites').addEventListener('click', () => navigate('favorites'));

document.getElementById('btn-open-reverse').addEventListener('click', () => {
  closeAllDropdowns();
  openReverseModal();
});
document.getElementById('btn-search-camera').addEventListener('click', () => openReverseModal());

document.getElementById('btn-random').addEventListener('click', async () => {
  closeAllDropdowns();
  try {
    const { id } = await api.randomGallery();
    navigate('reader', { galleryId: id });
  } catch (err) {
    alert(`Failed to load random gallery: ${err.message}`);
  }
});

document.getElementById('btn-pop-today').addEventListener('click', () =>
  navigate('galleries', { q: '', tagId: 0, sort: 'popular-today', page: 1 })
);
document.getElementById('btn-pop-week').addEventListener('click', () =>
  navigate('galleries', { q: '', tagId: 0, sort: 'popular-week', page: 1 })
);
document.getElementById('btn-pop-month').addEventListener('click', () =>
  navigate('galleries', { q: '', tagId: 0, sort: 'popular-month', page: 1 })
);

searchForm.addEventListener('submit', (e) => {
  e.preventDefault();
  searchDropdown.classList.add('hidden');
  const val = searchInput.value.trim();
  if (/^\d{4,7}$/.test(val)) {
    navigate('reader', { galleryId: Number(val) });
    return;
  }
  navigate('galleries', { q: val, tagId: 0, page: 1 });
});

settingSort.addEventListener('change', () => {
  state.sort = settingSort.value;
  localStorage.setItem('nh_sort', state.sort);
  if (state.view === 'galleries') navigate('galleries', { page: 1 });
});

settingLang.addEventListener('change', () => {
  state.lang = settingLang.value;
  localStorage.setItem('nh_lang', state.lang);
  if (state.view === 'galleries') navigate('galleries', { page: 1 });
});

settingInfinite.addEventListener('change', () => {
  state.infinite = settingInfinite.checked;
  localStorage.setItem('nh_infinite', String(state.infinite));
  if (state.view === 'galleries') renderGalleriesView(mainEl, true);
});

settingReaderMode.addEventListener('change', () => {
  state.readerMode = settingReaderMode.value;
  localStorage.setItem('nh_reader_mode', state.readerMode);
  if (state.view === 'reader' && state.currentGalleryId) renderReaderView(mainEl, state.currentGalleryId);
});

settingRes.addEventListener('change', () => {
  state.resolution = settingRes.value;
  localStorage.setItem('nh_resolution', state.resolution);
  if (state.view === 'reader' && state.currentGalleryId) renderReaderView(mainEl, state.currentGalleryId);
});

settingAlwaysOrig.addEventListener('change', () => {
  state.alwaysOriginal = settingAlwaysOrig.checked;
  localStorage.setItem('nh_always_original', String(state.alwaysOriginal));
  settingRes.disabled = state.alwaysOriginal;
  if (state.view === 'reader' && state.currentGalleryId) renderReaderView(mainEl, state.currentGalleryId);
});

settingSyncRemote.addEventListener('change', () => {
  state.syncRemoteFav = settingSyncRemote.checked;
  localStorage.setItem('nh_sync_remote', String(state.syncRemoteFav));
});

(async () => {
  try {
    const info = await api.systemInfo();
    state.sharpEnabled = Boolean(info.sharp_enabled);
    state.hasNhKey = Boolean(info.has_nh_key);
    state.hasSauceKey = Boolean(info.has_sauce_key);
  } catch {}
  refreshNewBadge();
  const initial = parseCurrentUrl();
  handleNavigate(initial.view, initial.opts);
})();