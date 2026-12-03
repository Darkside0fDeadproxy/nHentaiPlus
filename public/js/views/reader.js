import { state, navigate, esc, proxyUrl, tagBadgeStyle, formatUnixDate } from '../state.js';
import { api } from '../api.js';
import { refreshNewBadge } from '../main.js';

let activeKeyHandler = null;
let activeDocClickHandler = null;

function resolvePageImage(page, forceOrig = false) {
  if (forceOrig || state.alwaysOriginal || state.resolution === '100') {
    return { src: proxyUrl(page.url), isOrig: true, label: '100% Original' };
  }
  if (state.resolution === 'sample') {
    return { src: proxyUrl(page.thumb_url || page.url), isOrig: false, label: 'Sample' };
  }
  const pct = Number(state.resolution);
  if (state.sharpEnabled && pct >= 10 && pct < 100) {
    return { src: proxyUrl(page.url, pct), isOrig: false, label: `${pct}% WebP` };
  }
  return { src: proxyUrl(page.thumb_url || page.url), isOrig: false, label: 'Sample' };
}

function renderPagesArea(g) {
  const area = document.getElementById('reader-pages-area');
  if (!area) return;
  const pages = g.pages || [];
  if (pages.length === 0) {
    area.innerHTML = `<div class="p-8 text-center text-neutral-500">No pages available.</div>`;
    return;
  }

  if (state.readerMode === 'single') {
    state.singlePageIndex = Math.max(0, Math.min(state.singlePageIndex, pages.length - 1));
    const pg = pages[state.singlePageIndex];
    const imgInfo = resolvePageImage(pg);

    // Preload next page for smoother navigation
    if (pages[state.singlePageIndex + 1]) {
      const nextImg = new Image();
      nextImg.src = resolvePageImage(pages[state.singlePageIndex + 1]).src;
    }

    area.innerHTML = `
      <div class="max-w-4xl mx-auto space-y-3">
        <div class="flex items-center justify-between bg-[#1b1b1b] border border-[#2c2c2c] px-3 py-2 rounded-lg text-xs sm:text-sm">
          <button type="button" id="btn-pg-prev" ${state.singlePageIndex <= 0 ? 'disabled' : ''}
            class="px-3 py-1 bg-[#262626] hover:bg-[#ed2553] rounded disabled:opacity-30 cursor-pointer">« Prev</button>
          <div class="flex items-center gap-2 text-neutral-300">
            <span>Page <b>${pg.number}</b> / ${pages.length}</span>
            <span class="text-neutral-500">• ${imgInfo.label}</span>
          </div>
          <button type="button" id="btn-pg-next" ${state.singlePageIndex >= pages.length - 1 ? 'disabled' : ''}
            class="px-3 py-1 bg-[#262626] hover:bg-[#ed2553] rounded disabled:opacity-30 cursor-pointer">Next »</button>
        </div>

        <div id="single-page-stage" class="relative bg-[#0a0a0a] border border-[#242424] rounded-lg flex justify-center p-1 cursor-pointer select-none">
          <img id="single-page-img" src="${imgInfo.src}" class="max-h-[86vh] w-auto object-contain rounded" />
        </div>
        <div class="text-center text-xs text-neutral-500">Tip: Click the left/right side of the image or use ← → arrow keys</div>
      </div>
    `;

    const goPrev = () => {
      if (state.singlePageIndex > 0) {
        state.singlePageIndex--;
        renderPagesArea(g);
        document.getElementById('reader-pages-area')?.scrollIntoView({ behavior: 'instant' });
      }
    };
    const goNext = () => {
      if (state.singlePageIndex < pages.length - 1) {
        state.singlePageIndex++;
        renderPagesArea(g);
        document.getElementById('reader-pages-area')?.scrollIntoView({ behavior: 'instant' });
      }
    };

    document.getElementById('btn-pg-prev')?.addEventListener('click', goPrev);
    document.getElementById('btn-pg-next')?.addEventListener('click', goNext);
    document.getElementById('single-page-stage')?.addEventListener('click', (e) => {
      const rect = e.currentTarget.getBoundingClientRect();
      if (e.clientX - rect.left < rect.width * 0.35) goPrev();
      else goNext();
    });

    if (activeKeyHandler) document.removeEventListener('keydown', activeKeyHandler);
    activeKeyHandler = (e) => {
      if (state.view !== 'reader' || state.readerMode !== 'single') return;
      if (['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName)) return;
      if (e.key === 'ArrowLeft') goPrev();
      if (e.key === 'ArrowRight') goNext();
    };
    document.addEventListener('keydown', activeKeyHandler);
  } else {
    area.innerHTML = `
      <div class="max-w-3xl mx-auto space-y-2.5">
        ${pages.map((pg, idx) => {
          const info = resolvePageImage(pg);
          return `
            <div class="relative bg-[#141414] border border-[#242424] rounded overflow-hidden">
              <img src="${info.src}" data-idx="${idx}" data-orig="${info.isOrig}" loading="lazy"
                   class="strip-page-img w-full h-auto block cursor-pointer" />
              <div class="absolute top-2 left-2 bg-black/70 text-neutral-300 text-[11px] px-2 py-0.5 rounded pointer-events-none">
                ${pg.number} / ${pages.length}
              </div>
            </div>
          `;
        }).join('')}
      </div>
    `;
    area.querySelectorAll('.strip-page-img').forEach(img => {
      img.addEventListener('click', () => {
        if (img.dataset.orig === 'true') return;
        const pg = pages[Number(img.dataset.idx)];
        img.src = proxyUrl(pg.url);
        img.dataset.orig = 'true';
      });
    });
  }
}

export async function renderReaderView(mainEl, galleryId) {
  mainEl.innerHTML = `<div class="p-12 text-center text-neutral-400">Loading gallery #${galleryId}...</div>`;
  try {
    const data = await api.galleryDetail(galleryId);
    const g = data.gallery;
    state.activeGallery = g;
    state.singlePageIndex = 0;

    const groupedTypes = ['parody', 'character', 'tag', 'artist', 'group', 'language', 'category'];
    const sortedTags = [...g.tags].sort(
      (a, b) => groupedTypes.indexOf(a.type) - groupedTypes.indexOf(b.type)
    );
    const followedCreators = new Set(data.creators.filter(c => c.is_followed).map(c => c.name.toLowerCase()));
    const resText = state.alwaysOriginal || state.resolution === '100'
      ? '100% Original'
      : (state.resolution === 'sample' ? 'Sample' : `${state.resolution}% WebP`);

    mainEl.innerHTML = `
      <div class="space-y-5">
        <section class="bg-[#191919] border border-[#2b2b2b] rounded-xl p-4 grid grid-cols-1 md:grid-cols-12 gap-5">
          <div class="md:col-span-3 flex justify-center">
            <img src="${proxyUrl(g.thumb_url)}" class="w-52 md:w-full max-w-[240px] aspect-[5/7] object-cover rounded-lg border border-[#333]" />
          </div>

          <div class="md:col-span-9 flex flex-col justify-between space-y-4">
            <div class="space-y-1.5">
              <div class="flex flex-wrap items-center justify-between gap-2 text-xs text-neutral-400">
                <span>Code: <b class="text-[#ed2553]">#${g.id}</b> • ${g.num_pages} pages • ${formatUnixDate(g.upload_date)} • ♥ ${g.num_favorites.toLocaleString()}</span>
                <button type="button" id="btn-back-list" class="text-neutral-300 hover:text-white underline cursor-pointer">← Back</button>
              </div>
              <h1 class="text-lg sm:text-xl font-bold text-white leading-snug">${esc(g.title.english)}</h1>
              ${g.title.japanese ? `<p class="text-xs text-neutral-400">${esc(g.title.japanese)}</p>` : ''}
            </div>

            <div class="flex flex-wrap gap-1.5 text-xs">
              ${sortedTags.map(t => {
                const isCreator = t.type === 'artist' || t.type === 'group';
                const isFollowed = followedCreators.has(t.name.toLowerCase());
                return `
                  <div class="inline-flex items-center border rounded overflow-hidden ${tagBadgeStyle(t.type)}">
                    <button type="button" data-tag-id="${t.id}" data-tag-type="${esc(t.type)}" data-tag-name="${esc(t.name)}"
                      class="tag-btn px-2 py-1 hover:bg-white/10 cursor-pointer flex items-center gap-1">
                      <span class="opacity-60 text-[10px]">${esc(t.type)}:</span>
                      <span class="font-semibold">${esc(t.name)}</span>
                      ${t.count ? `<span class="opacity-50 text-[10px]">(${t.count})</span>` : ''}
                    </button>
                    ${isCreator ? `
                      <button type="button" data-tag="${esc(t.name)}" data-type="${esc(t.type)}" data-id="${t.id}" data-followed="${isFollowed}"
                        title="Follow Creator"
                        class="follow-tag-btn px-1.5 py-1 border-l border-current/20 hover:bg-[#ed2553] hover:text-white cursor-pointer font-bold">
                        ${isFollowed ? '✓' : '+'}
                      </button>
                    ` : ''}
                  </div>
                `;
              }).join('')}
            </div>

            <div class="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[#2a2a2a]">
              <div class="flex flex-wrap items-center gap-2">
                <button type="button" id="btn-toggle-fav"
                  class="${data.is_favorited ? 'bg-[#ed2553] text-white' : 'bg-[#262626] hover:bg-[#323232] text-neutral-200'} px-3.5 py-1.5 rounded-md text-xs sm:text-sm font-semibold cursor-pointer">
                  ${data.is_favorited ? '♥ Favorited' : '♡ Favorite'}
                </button>
                <button type="button" id="btn-download-cbz"
                  class="bg-[#262626] hover:bg-[#ed2553] text-white px-3.5 py-1.5 rounded-md text-xs sm:text-sm font-semibold transition cursor-pointer">
                  ⬇ Download .CBZ
                </button>

                <div class="relative">
                  <button id="btn-reader-menu" type="button"
                    class="bg-[#262626] hover:bg-[#323232] text-neutral-200 px-3 py-1.5 rounded-md text-xs sm:text-sm flex items-center gap-1 cursor-pointer">
                    <span>Options</span><span class="text-[10px] opacity-70">▾</span>
                  </button>
                  <div id="menu-reader-opts" class="hidden absolute left-0 mt-1.5 w-52 bg-[#222222] border border-[#353535] rounded-lg shadow-xl py-1.5 z-30 text-xs">
                    <button type="button" id="btn-switch-reader-mode" class="w-full text-left px-3.5 py-2 hover:bg-[#2e2e2e] cursor-pointer">
                      Mode: ${state.readerMode === 'strip' ? 'Switch to Single Page' : 'Switch to Long Strip'}
                    </button>
                    <button type="button" id="btn-load-related" class="w-full text-left px-3.5 py-2 hover:bg-[#2e2e2e] cursor-pointer">
                      Load Related Galleries
                    </button>
                    <button type="button" id="btn-refresh-detail" class="w-full text-left px-3.5 py-2 hover:bg-[#2e2e2e] cursor-pointer">
                      Refresh Metadata Cache
                    </button>
                    <a href="https://nhentai.net/g/${g.id}/" target="_blank"
                      class="block w-full text-left px-3.5 py-2 hover:bg-[#2e2e2e] text-neutral-300">
                      Open on nHentai.net ↗
                    </a>
                  </div>
                </div>
              </div>

              <span class="text-xs text-neutral-400">
                Resolution: <b class="text-neutral-200">${resText}</b>
                ${!state.alwaysOriginal && state.resolution !== '100' ? ' (click image for 100%)' : ''}
              </span>
            </div>

            <div id="dl-status-line" class="hidden text-xs text-emerald-400 bg-emerald-950/30 border border-emerald-500/30 rounded px-3 py-1.5"></div>

            <div id="fav-organizer" class="${data.is_favorited ? '' : 'hidden'} bg-[#131313] border border-[#2f2f2f] rounded-lg p-3 text-xs space-y-2">
              <div class="font-semibold text-[#ed2553]">Local Collection & Note:</div>
              <div class="flex flex-wrap gap-2">
                <input id="fav-collection" type="text" placeholder="Collection name"
                  value="${esc(data.favorite_info?.collection_name || 'Uncategorized')}"
                  class="bg-[#1e1e1e] border border-[#353535] rounded px-2.5 py-1.5 text-white outline-none focus:border-[#ed2553]" />
                <input id="fav-note" type="text" placeholder="Personal note (optional)"
                  value="${esc(data.favorite_info?.note || '')}"
                  class="flex-1 min-w-[180px] bg-[#1e1e1e] border border-[#353535] rounded px-2.5 py-1.5 text-white outline-none focus:border-[#ed2553]" />
                <button type="button" id="btn-save-fav-meta" class="bg-[#ed2553] hover:bg-[#d61f49] text-white px-3 py-1.5 rounded font-semibold cursor-pointer">
                  Save
                </button>
              </div>
            </div>
          </div>
        </section>

        <section id="reader-pages-area"></section>
        <section id="reader-related-area" class="pt-4"></section>
      </div>
    `;

    renderPagesArea(g);

    document.getElementById('btn-back-list')?.addEventListener('click', () => {
      if (window.history.length > 1) window.history.back();
      else navigate('galleries');
    });

    document.getElementById('btn-download-cbz')?.addEventListener('click', async (e) => {
      const btn = e.currentTarget;
      const statusLine = document.getElementById('dl-status-line');
      if (btn.disabled) return;
      btn.disabled = true;
      btn.textContent = `⏳ Downloading (${g.num_pages} pages)...`;
      if (statusLine) statusLine.classList.add('hidden');

      try {
        const resp = await fetch(`/api/galleries/${g.id}/download-cbz`, { method: 'POST' });
        const result = await resp.json().catch(() => ({}));
        if (!resp.ok) throw new Error(result.error || `HTTP ${resp.status}`);

        btn.className = 'bg-emerald-600 hover:bg-emerald-500 text-white px-3.5 py-1.5 rounded-md text-xs sm:text-sm font-semibold transition cursor-pointer';
        btn.textContent = '✓ Saved (.CBZ)';
        if (statusLine) {
          statusLine.textContent = `✓ Saved to: ${result.relative_path} (${result.size_mb} MB • ${result.duration_sec}s)`;
          statusLine.classList.remove('hidden');
        }
      } catch (err) {
        alert(`Failed to save CBZ: ${err.message}`);
        btn.textContent = '⬇ Download .CBZ';
      } finally {
        btn.disabled = false;
      }
    });

    mainEl.querySelectorAll('.tag-btn').forEach(btn => {
      btn.addEventListener('click', (e) => {
        e.preventDefault();
        const type = btn.dataset.tagType || 'tag';
        const name = btn.dataset.tagName || '';
        navigate('galleries', { q: `${type}:"${name}"`, tagId: 0, page: 1 });
      });
    });

    mainEl.querySelectorAll('.follow-tag-btn').forEach(btn => {
      btn.addEventListener('click', async () => {
        const name = btn.dataset.tag;
        const type = btn.dataset.type;
        const tid = Number(btn.dataset.id);
        const followed = btn.dataset.followed === 'true';
        if (followed) {
          await api.unfollowTag(name);
          btn.dataset.followed = 'false';
          btn.textContent = '+';
        } else {
          await api.followTag(name, type, tid);
          btn.dataset.followed = 'true';
          btn.textContent = '✓';
        }
        refreshNewBadge();
      });
    });

    const menuBtn = document.getElementById('btn-reader-menu');
    const menuBox = document.getElementById('menu-reader-opts');
    menuBtn?.addEventListener('click', (e) => {
      e.stopPropagation();
      menuBox.classList.toggle('hidden');
    });

    if (activeDocClickHandler) document.removeEventListener('click', activeDocClickHandler);
    activeDocClickHandler = () => menuBox?.classList.add('hidden');
    document.addEventListener('click', activeDocClickHandler);

    document.getElementById('btn-switch-reader-mode')?.addEventListener('click', () => {
      state.readerMode = state.readerMode === 'strip' ? 'single' : 'strip';
      localStorage.setItem('nh_reader_mode', state.readerMode);
      const sel = document.getElementById('setting-reader-mode');
      if (sel) sel.value = state.readerMode;
      renderReaderView(mainEl, g.id);
    });

    document.getElementById('btn-refresh-detail')?.addEventListener('click', async () => {
      mainEl.innerHTML = `<div class="p-12 text-center text-neutral-400">Refreshing gallery #${g.id}...</div>`;
      await api.galleryDetail(g.id, true);
      renderReaderView(mainEl, g.id);
    });

    document.getElementById('btn-load-related')?.addEventListener('click', async () => {
      const relEl = document.getElementById('reader-related-area');
      relEl.innerHTML = `<div class="text-sm text-neutral-400">Loading related galleries...</div>`;
      try {
        const rel = await api.relatedGalleries(g.id);
        relEl.innerHTML = `
          <h3 class="text-base font-bold text-white mb-3">Related Galleries</h3>
          <div class="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-5 gap-3">
            ${(rel.galleries || []).map(item => `
              <div data-id="${item.id}" class="rel-card bg-[#1b1b1b] border border-[#2c2c2c] hover:border-[#ed2553] rounded-lg overflow-hidden cursor-pointer">
                <img src="${proxyUrl(item.thumb_url)}" loading="lazy" class="w-full aspect-[5/7] object-cover" />
                <div class="p-2 text-xs text-neutral-200 line-clamp-2">${esc(item.title)}</div>
              </div>
            `).join('')}
          </div>
        `;
        relEl.querySelectorAll('.rel-card').forEach(c => {
          c.addEventListener('click', () => navigate('reader', { galleryId: Number(c.dataset.id) }));
        });
        relEl.scrollIntoView({ behavior: 'smooth' });
      } catch (err) {
        relEl.innerHTML = `<div class="text-xs text-rose-400">Failed to load related galleries: ${esc(err.message)}</div>`;
      }
    });

    let isFav = data.is_favorited;
    const favBtn = document.getElementById('btn-toggle-fav');
    const orgBox = document.getElementById('fav-organizer');

    favBtn?.addEventListener('click', async () => {
      favBtn.disabled = true;
      try {
        if (isFav) {
          const r = await api.deleteFavorite(g.id, state.syncRemoteFav);
          isFav = false;
          favBtn.className = 'bg-[#262626] hover:bg-[#323232] text-neutral-200 px-3.5 py-1.5 rounded-md text-xs sm:text-sm font-semibold cursor-pointer';
          favBtn.textContent = '♡ Favorite';
          orgBox.classList.add('hidden');
          if (r.remote_error) alert(`Removed locally, but failed on nHentai account: ${r.remote_error}`);
        } else {
          const r = await api.saveFavorite({ gallery: g, sync_remote: state.syncRemoteFav });
          isFav = true;
          favBtn.className = 'bg-[#ed2553] text-white px-3.5 py-1.5 rounded-md text-xs sm:text-sm font-semibold cursor-pointer';
          favBtn.textContent = r.remote_synced ? '♥ Favorited (Synced)' : '♥ Favorited';
          orgBox.classList.remove('hidden');
          if (r.remote_error) alert(`Saved locally, but failed to sync to nHentai account: ${r.remote_error}`);
        }
      } finally {
        favBtn.disabled = false;
      }
    });

    document.getElementById('btn-save-fav-meta')?.addEventListener('click', async () => {
      const collection_name = document.getElementById('fav-collection').value;
      const note = document.getElementById('fav-note').value;
      await api.saveFavorite({ gallery: g, collection_name, note, sync_remote: state.syncRemoteFav });
      alert('Collection & note saved!');
    });
  } catch (err) {
    mainEl.innerHTML = `<div class="p-8 text-center text-rose-400">Error: ${esc(err.message)}</div>`;
  }
}