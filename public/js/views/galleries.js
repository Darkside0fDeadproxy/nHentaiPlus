import { state, navigate, esc, proxyUrl } from '../state.js';
import { api } from '../api.js';

let observer = null;

function createCardHtml(g) {
  const thumb = proxyUrl(g.thumb_url);
  const langBadge = g.languages?.length
    ? `<span class="bg-black/75 text-neutral-200 text-[10px] font-bold uppercase px-1.5 py-0.5 rounded">${esc(g.languages[0].slice(0, 2))}</span>`
    : '';
  const favBadge = g.is_favorited
    ? `<span class="bg-[#ed2553] text-white text-[10px] px-1.5 py-0.5 rounded font-bold">♥</span>`
    : '';

  return `
    <div data-gallery-id="${g.id}"
         class="gallery-card group bg-[#1b1b1b] border border-[#2b2b2b] hover:border-[#ed2553] rounded-lg overflow-hidden cursor-pointer flex flex-col transition">
      <div class="relative aspect-[5/7] bg-[#121212] overflow-hidden">
        <img src="${thumb}" loading="lazy" class="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300" />
        <div class="absolute top-1.5 left-1.5 flex gap-1">${langBadge}</div>
        <div class="absolute top-1.5 right-1.5">${favBadge}</div>
        <div class="absolute bottom-1.5 right-1.5 bg-black/75 text-neutral-200 text-[10px] font-semibold px-1.5 py-0.5 rounded">
          ${g.num_pages}p
        </div>
      </div>
      <div class="p-2 flex-1 flex items-start">
        <div class="text-xs text-neutral-200 group-hover:text-white line-clamp-2 leading-snug font-medium">
          ${esc(g.title)}
        </div>
      </div>
    </div>
  `;
}

function bindCardClicks(rootEl) {
  rootEl.querySelectorAll('.gallery-card').forEach(card => {
    card.addEventListener('click', () => {
      navigate('reader', { galleryId: Number(card.dataset.galleryId) });
    });
  });
}

function setupPaginationUI(mainEl) {
  const sentinel = document.getElementById('infinite-sentinel');
  const manualPag = document.getElementById('manual-pagination');
  if (!sentinel || !manualPag) return;

  if (observer) observer.disconnect();

  if (state.infinite) {
    manualPag.classList.add('hidden');
    if (!state.hasMore) {
      sentinel.textContent = 'Reached the last page.';
      return;
    }
    sentinel.textContent = 'Scroll down to load the next page...';
    observer = new IntersectionObserver((entries) => {
      if (entries[0].isIntersecting && !state.loading && state.hasMore) {
        state.page += 1;
        renderGalleriesView(mainEl, false);
      }
    }, { rootMargin: '350px' });
    observer.observe(sentinel);
  } else {
    sentinel.textContent = '';
    manualPag.classList.remove('hidden');
    manualPag.innerHTML = `
      <button type="button" id="btn-prev-page" ${state.page <= 1 ? 'disabled' : ''}
        class="px-3.5 py-1.5 bg-[#1e1e1e] border border-[#333] hover:border-[#ed2553] rounded text-sm disabled:opacity-35 cursor-pointer">« Previous</button>
      <span class="px-3 py-1.5 text-sm font-semibold text-[#ed2553]">Page ${state.page} / ${state.numPages}</span>
      <button type="button" id="btn-next-page" ${!state.hasMore ? 'disabled' : ''}
        class="px-3.5 py-1.5 bg-[#1e1e1e] border border-[#333] hover:border-[#ed2553] rounded text-sm disabled:opacity-35 cursor-pointer">Next »</button>
    `;
    document.getElementById('btn-prev-page')?.addEventListener('click', () => {
      state.page = Math.max(1, state.page - 1);
      renderGalleriesView(mainEl, true);
    });
    document.getElementById('btn-next-page')?.addEventListener('click', () => {
      state.page += 1;
      renderGalleriesView(mainEl, true);
    });
  }
}

export async function renderGalleriesView(mainEl, reset = true) {
  if (state.loading) return;

  if (reset) {
    state.galleries = [];
    state.hasMore = true;
    const activeFilterText = state.tagId
      ? `Tag: <b>${esc(state.tagLabel)}</b>`
      : (state.q ? `Search: <b>${esc(state.q)}</b>` : `Sort: <b>${esc(state.sort)}</b>`);

    mainEl.innerHTML = `
      <div class="flex flex-wrap items-center justify-between gap-2 mb-4 pb-2.5 border-b border-[#252525] text-xs text-neutral-400">
        <div class="flex flex-wrap items-center gap-2">
          <span id="galleries-meta">Loading galleries... (${activeFilterText})</span>
          ${(state.q || state.tagId) ? `
            <button type="button" id="btn-clear-filter" class="text-[#ed2553] hover:underline cursor-pointer">✕ Clear Filter</button>
          ` : ''}
        </div>
        <div class="flex items-center gap-1.5">
          <span>Page:</span>
          <input id="jump-page-input" type="number" min="1" value="${state.page}"
            class="w-16 bg-[#181818] border border-[#333] rounded px-2 py-1 text-center text-white outline-none focus:border-[#ed2553]" />
          <button type="button" id="btn-jump-page" class="bg-[#ed2553] hover:bg-[#d61f49] text-white px-2.5 py-1 rounded font-semibold cursor-pointer">Go</button>
        </div>
      </div>
      <div id="galleries-container" class="space-y-4"></div>
      <div id="infinite-sentinel" class="py-6 text-center text-sm text-neutral-500"></div>
      <div id="manual-pagination" class="hidden py-4 flex justify-center items-center gap-2"></div>
    `;

    document.getElementById('btn-clear-filter')?.addEventListener('click', () =>
      navigate('galleries', { q: '', tagId: 0, page: 1 })
    );
    document.getElementById('btn-jump-page')?.addEventListener('click', () => {
      const target = Math.max(1, Number(document.getElementById('jump-page-input').value || 1));
      state.page = target;
      renderGalleriesView(mainEl, true);
    });
  }

  state.loading = true;
  const sentinel = document.getElementById('infinite-sentinel');
  if (sentinel) sentinel.textContent = 'Loading galleries...';

  try {
    const data = await api.galleries({
      q: state.q,
      lang: state.lang,
      sort: state.sort,
      tagId: state.tagId,
      page: state.page
    });

    const batch = data.galleries || [];
    state.numPages = Math.max(1, data.num_pages || 1);
    state.hasMore = state.page < state.numPages && batch.length > 0;

    const metaEl = document.getElementById('galleries-meta');
    if (metaEl && reset) {
      const label = state.tagId
        ? `Tag: <b class="text-white">${esc(state.tagLabel)}</b>`
        : (state.q ? `Results for "<b class="text-white">${esc(state.q)}</b>"` : `Browse (<b class="text-white">${esc(state.sort)}</b>)`);
      const langTxt = state.lang ? ` • ${esc(state.lang)}` : '';
      metaEl.innerHTML = `${label}${langTxt} • Page <b class="text-white">${data.page}</b> / ${state.numPages}`;
    }

    const container = document.getElementById('galleries-container');
    if (batch.length === 0 && state.galleries.length === 0) {
      container.innerHTML = `<div class="p-10 text-center text-neutral-500 border border-dashed border-[#2d2d2d] rounded-lg">No galleries found.</div>`;
      state.hasMore = false;
    } else if (batch.length > 0) {
      state.galleries.push(...batch);
      if (!reset || state.page > 1) {
        const div = document.createElement('div');
        div.className = 'flex items-center gap-3 text-xs text-neutral-500 pt-2';
        div.innerHTML = `<div class="h-px bg-[#262626] flex-1"></div><span>Page ${state.page}</span><div class="h-px bg-[#262626] flex-1"></div>`;
        container.appendChild(div);
      }
      const grid = document.createElement('div');
      grid.className = 'grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-3';
      grid.innerHTML = batch.map(createCardHtml).join('');
      bindCardClicks(grid);
      container.appendChild(grid);
    }

    setupPaginationUI(mainEl);
  } catch (err) {
    if (sentinel) sentinel.innerHTML = `<span class="text-rose-400">Failed to load: ${esc(err.message)}</span>`;
  } finally {
    state.loading = false;
  }
}