import { state, navigate, esc, proxyUrl } from '../state.js';
import { api } from '../api.js';

let importPollTimer = null;

function stopImportPolling() {
  if (importPollTimer) {
    clearInterval(importPollTimer);
    importPollTimer = null;
  }
}

export async function renderFavoritesView(mainEl, opts = {}) {
  stopImportPolling();

  const tab = opts.tab || 'local';
  const q = opts.q || '';
  const artist = opts.artist || '';
  const parody = opts.parody || '';
  const collection = opts.collection || '';
  const sort = opts.sort || 'favorited_desc';
  const accPage = opts.accPage || 1;

  const tabsHtml = `
    <div class="flex flex-wrap items-center justify-between gap-2 mb-4 pb-3 border-b border-[#262626]">
      <div class="flex items-center gap-2">
        <button type="button" id="tab-fav-local"
          class="px-3.5 py-1.5 rounded-md text-xs sm:text-sm font-semibold cursor-pointer ${tab === 'local' ? 'bg-[#ed2553] text-white' : 'bg-[#222] text-neutral-300 hover:bg-[#2c2c2c]'}">
          Organized Local
        </button>
        <button type="button" id="tab-fav-account"
          class="px-3.5 py-1.5 rounded-md text-xs sm:text-sm font-semibold cursor-pointer ${tab === 'account' ? 'bg-[#ed2553] text-white' : 'bg-[#222] text-neutral-300 hover:bg-[#2c2c2c]'}">
          nHentai Account
        </button>
      </div>
      <div class="flex flex-wrap items-center gap-2">
        <button type="button" id="btn-sync-latest"
          class="bg-[#ed2553] hover:bg-[#d61f49] text-white px-3 py-1.5 rounded-md text-xs font-semibold cursor-pointer transition">
          ⚡ Sync Latest
        </button>
        <button type="button" id="btn-import-account"
          class="bg-[#232323] hover:bg-[#ed2553] border border-[#363636] text-neutral-200 hover:text-white px-3 py-1.5 rounded-md text-xs font-semibold cursor-pointer transition">
          ↓ Import All Account Favorites
        </button>
      </div>
    </div>
    <div id="import-banner" class="hidden mb-4 bg-[#1a1a1a] border border-[#333] rounded-lg p-3 text-xs flex flex-wrap items-center justify-between gap-2"></div>
  `;

  async function updateImportBanner(autoRefreshOnFinish = false) {
    if (state.view !== 'favorites') {
      stopImportPolling();
      return;
    }
    const banner = document.getElementById('import-banner');
    const btn = document.getElementById('btn-import-account');
    if (!banner) return;

    try {
      const st = await api.importStatus();
      if (st.running) {
        banner.classList.remove('hidden');
        if (btn) btn.disabled = true;

        const pct = st.num_pages > 0 ? Math.round((st.page / st.num_pages) * 100) : 0;
        const waitTxt = st.wait_seconds_left > 0
          ? `<span class="text-amber-400 font-semibold">⏳ Rate limited (429) at page ${st.page}/${st.num_pages} — auto-resuming in ${st.wait_seconds_left}s</span>`
          : `<span class="text-neutral-200">Importing page <b>${st.page}</b>${st.num_pages ? `/${st.num_pages}` : ''} (${pct}%) • +${st.imported} new, ${st.skipped} synced</span>`;

        banner.innerHTML = `
          <div class="space-y-1 flex-1 min-w-[220px]">
            <div>${waitTxt}</div>
            <div class="w-full h-1.5 bg-[#2a2a2a] rounded overflow-hidden">
              <div class="h-full bg-[#ed2553] transition-all" style="width: ${pct}%"></div>
            </div>
          </div>
          <button type="button" id="btn-stop-import" class="bg-rose-700 hover:bg-rose-600 text-white px-2.5 py-1 rounded font-semibold cursor-pointer">
            Stop
          </button>
        `;
        document.getElementById('btn-stop-import')?.addEventListener('click', () => api.stopImport());

        if (!importPollTimer) {
          importPollTimer = setInterval(() => updateImportBanner(true), 1000);
        }
      } else {
        stopImportPolling();
        if (btn) {
          btn.disabled = false;
          btn.textContent = st.saved_next_page > 1
            ? `↓ Resume Import (from Page ${st.saved_next_page})`
            : '↓ Import All Account Favorites';
        }
        if (st.message) {
          banner.classList.remove('hidden');
          banner.innerHTML = `<span class="${st.error ? 'text-rose-400' : 'text-emerald-400'}">${esc(st.message)}</span>`;
          if (autoRefreshOnFinish && tab === 'local' && st.imported > 0) {
            renderFavoritesView(mainEl, { ...opts, tab: 'local' });
          }
        }
      }
    } catch {}
  }

  function bindHeaderEvents() {
    document.getElementById('tab-fav-local')?.addEventListener('click', () =>
      renderFavoritesView(mainEl, { tab: 'local' })
    );
    document.getElementById('tab-fav-account')?.addEventListener('click', () =>
      renderFavoritesView(mainEl, { tab: 'account', accPage: 1 })
    );
    document.getElementById('btn-sync-latest')?.addEventListener('click', async (e) => {
      const btn = e.currentTarget;
      btn.disabled = true;
      btn.textContent = 'Syncing...';
      try {
        const res = await api.syncLatestFavorites();
        alert(`Sync complete! +${res.added} new favorites saved locally.`);
        renderFavoritesView(mainEl, { tab: 'local' });
      } catch (err) {
        alert(`Sync failed: ${err.message}`);
        btn.disabled = false;
        btn.textContent = '⚡ Sync Latest';
      }
    });
    document.getElementById('btn-import-account')?.addEventListener('click', async () => {
      const st = await api.importStatus().catch(() => ({ saved_next_page: 1 }));
      let startPage = st.saved_next_page || 1;
      if (startPage === 1) {
        const custom = prompt('Start importing from which page? (Keep 1 to sync from beginning, or enter e.g. 15 to resume):', '1');
        if (custom === null) return;
        startPage = Math.max(1, Number(custom) || 1);
      }
      await api.importAccountFavorites({ start_page: startPage });
      updateImportBanner(true);
    });
    updateImportBanner(false);
  }

  if (tab === 'account') {
    mainEl.innerHTML = `${tabsHtml}<div class="p-10 text-center text-neutral-400">Loading nHentai account favorites...</div>`;
    bindHeaderEvents();
    try {
      const data = await api.accountFavorites(accPage);
      const list = data.galleries || [];
      mainEl.innerHTML = `
        ${tabsHtml}
        <div class="text-xs text-neutral-400 mb-3">Page ${data.page} / ${data.num_pages}</div>
        ${list.length === 0 ? `
          <div class="p-8 text-center text-neutral-500 border border-dashed border-[#2c2c2c] rounded">No account favorites found.</div>
        ` : `
          <div class="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-3">
            ${list.map(g => `
              <div data-id="${g.id}" class="acc-fav-card bg-[#1b1b1b] border border-[#2c2c2c] hover:border-[#ed2553] rounded-lg overflow-hidden cursor-pointer relative">
                <div class="relative aspect-[5/7]">
                  <img src="${proxyUrl(g.thumb_url)}" loading="lazy" class="w-full h-full object-cover" />
                  ${g.is_favorited ? '<span class="absolute top-1.5 right-1.5 bg-[#ed2553] text-white text-[10px] px-1.5 py-0.5 rounded font-bold">♥ Local</span>' : ''}
                </div>
                <div class="p-2 text-xs text-neutral-200 line-clamp-2">${esc(g.title)}</div>
              </div>
            `).join('')}
          </div>
          <div class="py-5 flex justify-center items-center gap-2">
            <button type="button" id="acc-prev" ${data.page <= 1 ? 'disabled' : ''} class="px-3 py-1 bg-[#1e1e1e] border border-[#333] rounded text-xs disabled:opacity-35 cursor-pointer">« Prev</button>
            <span class="text-xs text-neutral-300">Page ${data.page} / ${data.num_pages}</span>
            <button type="button" id="acc-next" ${data.page >= data.num_pages ? 'disabled' : ''} class="px-3 py-1 bg-[#1e1e1e] border border-[#333] rounded text-xs disabled:opacity-35 cursor-pointer">Next »</button>
          </div>
        `}
      `;
      bindHeaderEvents();
      mainEl.querySelectorAll('.acc-fav-card').forEach(c =>
        c.addEventListener('click', () => navigate('reader', { galleryId: Number(c.dataset.id) }))
      );
      document.getElementById('acc-prev')?.addEventListener('click', () =>
        renderFavoritesView(mainEl, { tab: 'account', accPage: accPage - 1 })
      );
      document.getElementById('acc-next')?.addEventListener('click', () =>
        renderFavoritesView(mainEl, { tab: 'account', accPage: accPage + 1 })
      );
    } catch (err) {
      mainEl.innerHTML = `${tabsHtml}<div class="p-6 bg-rose-950/30 border border-rose-500/30 text-rose-300 rounded text-sm">${esc(err.message)}</div>`;
      bindHeaderEvents();
    }
    return;
  }

  const data = await api.favorites({ q, artist, parody, collection, sort });
  mainEl.innerHTML = `
    ${tabsHtml}
    <div class="flex flex-wrap items-center gap-2 mb-4 text-xs sm:text-sm">
      <input id="fav-q" type="text" value="${esc(q)}" placeholder="Search titles, tags, artists, parodies, notes..."
        class="flex-1 min-w-[200px] bg-[#181818] border border-[#333] rounded px-3 py-1.5 text-white outline-none focus:border-[#ed2553]" />

      <select id="fav-artist" class="bg-[#181818] border border-[#333] rounded px-2.5 py-1.5 text-neutral-200">
        <option value="">All Artists</option>
        ${data.facets.artists.map(([n, c]) => `<option value="${esc(n)}" ${artist === n ? 'selected' : ''}>${esc(n)} (${c})</option>`).join('')}
      </select>

      <select id="fav-parody" class="bg-[#181818] border border-[#333] rounded px-2.5 py-1.5 text-neutral-200">
        <option value="">All Parodies</option>
        ${data.facets.parodies.map(([n, c]) => `<option value="${esc(n)}" ${parody === n ? 'selected' : ''}>${esc(n)} (${c})</option>`).join('')}
      </select>

      <select id="fav-col" class="bg-[#181818] border border-[#333] rounded px-2.5 py-1.5 text-neutral-200">
        <option value="">All Collections</option>
        ${data.facets.collections.map(([n, c]) => `<option value="${esc(n)}" ${collection === n ? 'selected' : ''}>${esc(n)} (${c})</option>`).join('')}
      </select>

      <select id="fav-sort" class="bg-[#181818] border border-[#333] rounded px-2.5 py-1.5 text-neutral-200">
        <option value="favorited_desc" ${sort === 'favorited_desc' ? 'selected' : ''}>Newest Saved</option>
        <option value="favorited_asc" ${sort === 'favorited_asc' ? 'selected' : ''}>Oldest Saved</option>
        <option value="id_desc" ${sort === 'id_desc' ? 'selected' : ''}>Newest Gallery ID</option>
        <option value="artist_asc" ${sort === 'artist_asc' ? 'selected' : ''}>Group by Artist (A-Z)</option>
      </select>

      <button type="button" id="btn-fav-filter" class="bg-[#ed2553] hover:bg-[#d61f49] text-white px-3.5 py-1.5 rounded font-semibold cursor-pointer">
        Filter
      </button>
    </div>

    ${data.favorites.length === 0 ? `
      <div class="p-10 text-center text-neutral-500 border border-dashed border-[#2d2d2d] rounded-lg">
        No matching local favorites found.
      </div>
    ` : `
      <div class="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-3">
        ${data.favorites.map(f => `
          <div data-id="${f.gallery_id}" class="local-fav-card bg-[#1b1b1b] border border-[#2c2c2c] hover:border-[#ed2553] rounded-lg overflow-hidden cursor-pointer flex flex-col">
            <div class="relative aspect-[5/7] bg-[#121212]">
              <img src="${proxyUrl(f.thumb_url)}" loading="lazy" class="w-full h-full object-cover" />
              <span class="absolute bottom-1.5 right-1.5 bg-black/75 text-neutral-200 text-[10px] px-1.5 py-0.5 rounded">${f.num_pages}p</span>
            </div>
            <div class="p-2 text-xs space-y-1">
              <div class="font-semibold text-neutral-100 line-clamp-2">${esc(f.title)}</div>
              <div class="text-rose-300 truncate">${esc(f.artist_tags || 'unknown artist')}</div>
              <div class="text-[11px] text-neutral-400 truncate">${esc(f.collection_name)}</div>
              ${f.note ? `<div class="text-[11px] text-neutral-500 italic truncate">"${esc(f.note)}"</div>` : ''}
            </div>
          </div>
        `).join('')}
      </div>
    `}
  `;

  bindHeaderEvents();
  const applyFilter = () => renderFavoritesView(mainEl, {
    tab: 'local',
    q: document.getElementById('fav-q').value,
    artist: document.getElementById('fav-artist').value,
    parody: document.getElementById('fav-parody').value,
    collection: document.getElementById('fav-col').value,
    sort: document.getElementById('fav-sort').value
  });

  document.getElementById('btn-fav-filter')?.addEventListener('click', applyFilter);
  document.getElementById('fav-q')?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') applyFilter();
  });
  mainEl.querySelectorAll('.local-fav-card').forEach(c =>
    c.addEventListener('click', () => navigate('reader', { galleryId: Number(c.dataset.id) }))
  );
}