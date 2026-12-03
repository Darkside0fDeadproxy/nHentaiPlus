import { navigate, esc, proxyUrl } from '../state.js';
import { api } from '../api.js';

export function openReverseModal() {
  const root = document.getElementById('modal-root');
  if (!root) return;

  root.innerHTML = `
    <div id="reverse-backdrop" class="fixed inset-0 bg-black/80 backdrop-blur-xs z-50 flex items-center justify-center p-3">
      <div class="bg-[#1b1b1b] border border-[#333] rounded-xl w-full max-w-3xl max-h-[90vh] flex flex-col overflow-hidden shadow-2xl">
        <div class="px-4 py-3 border-b border-[#2c2c2c] flex items-center justify-between">
          <div>
            <h2 class="font-bold text-white text-base">Reverse Image Search (SauceNAO)</h2>
            <p class="text-xs text-neutral-400">Upload a file, drag & drop, paste a screenshot (Ctrl+V), or enter an image URL</p>
          </div>
          <button type="button" id="btn-close-reverse" class="text-neutral-400 hover:text-white text-lg px-2 cursor-pointer">✕</button>
        </div>

        <div class="p-4 overflow-y-auto space-y-4">
          <div id="reverse-dropzone"
            class="border-2 border-dashed border-[#3a3a3a] hover:border-[#ed2553] rounded-lg p-5 text-center cursor-pointer bg-[#141414] transition">
            <input id="reverse-file-input" type="file" accept="image/*" class="hidden" />
            <div class="text-sm text-neutral-200 font-medium">Click to choose an image, drag & drop here, or press <kbd class="px-1.5 py-0.5 bg-[#2a2a2a] rounded text-xs">Ctrl+V</kbd></div>
            <div class="text-xs text-neutral-500 mt-1">Supports JPG, PNG, WebP (max 15 MB)</div>
          </div>

          <form id="reverse-url-form" class="flex gap-2">
            <input id="reverse-url-input" type="url" placeholder="Or paste an image URL (https://...)"
              class="flex-1 bg-[#121212] border border-[#333] rounded-md px-3 py-1.5 text-sm text-white outline-none focus:border-[#ed2553]" />
            <button type="submit" class="bg-[#ed2553] hover:bg-[#d61f49] text-white px-4 py-1.5 rounded-md text-sm font-semibold cursor-pointer">
              Search URL
            </button>
          </form>

          <div id="reverse-status" class="hidden text-sm text-neutral-300"></div>
          <div id="reverse-results" class="space-y-2.5"></div>
        </div>
      </div>
    </div>
  `;

  let pasteHandler = null;
  let escHandler = null;

  function closeModal() {
    if (pasteHandler) document.removeEventListener('paste', pasteHandler);
    if (escHandler) document.removeEventListener('keydown', escHandler);
    root.innerHTML = '';
  }

  async function runSearch(promise) {
    const statusEl = document.getElementById('reverse-status');
    const resEl = document.getElementById('reverse-results');
    statusEl.classList.remove('hidden');
    statusEl.innerHTML = `<span class="text-neutral-300">Searching SauceNAO...</span>`;
    resEl.innerHTML = '';

    try {
      const { results } = await promise;
      if (!results || results.length === 0) {
        statusEl.textContent = 'No matching results found.';
        return;
      }
      statusEl.textContent = `Found ${results.length} candidates:`;

      resEl.innerHTML = results.map(r => {
        const simColor = r.similarity >= 80 ? 'bg-emerald-600' : (r.similarity >= 60 ? 'bg-amber-600' : 'bg-neutral-600');
        return `
          <div class="bg-[#141414] border border-[#2b2b2b] rounded-lg p-2.5 flex gap-3 items-start">
            <img src="${proxyUrl(r.thumbnail)}" class="w-16 h-20 object-cover rounded bg-[#1f1f1f] shrink-0" />
            <div class="flex-1 min-w-0 space-y-1 text-xs">
              <div class="flex flex-wrap items-center gap-2">
                <span class="${simColor} text-white font-bold px-1.5 py-0.5 rounded">${r.similarity.toFixed(1)}%</span>
                <span class="text-neutral-400">${esc(r.index_name)}</span>
              </div>
              <div class="font-semibold text-white text-sm truncate">${esc(r.title)}</div>
              ${r.creator ? `<div class="text-rose-300">Creator: ${esc(r.creator)}</div>` : ''}
              <div class="flex flex-wrap gap-2 pt-1">
                ${r.nh_id ? `
                  <button type="button" data-nhid="${r.nh_id}" class="rev-open-id bg-[#ed2553] hover:bg-[#d61f49] text-white px-2.5 py-1 rounded font-semibold cursor-pointer">
                    Open #${r.nh_id}
                  </button>
                ` : ''}
                ${r.suggested_query ? `
                  <button type="button" data-q="${esc(r.suggested_query)}" class="rev-search-nh bg-[#262626] hover:bg-[#353535] text-neutral-200 px-2.5 py-1 rounded cursor-pointer">
                    Search Title on nHentai
                  </button>
                ` : ''}
                ${(r.ext_urls || []).slice(0, 2).map(u => `
                  <a href="${esc(u)}" target="_blank" class="text-neutral-400 hover:text-white underline py-1 truncate max-w-[200px]">Source ↗</a>
                `).join('')}
              </div>
            </div>
          </div>
        `;
      }).join('');

      resEl.querySelectorAll('.rev-open-id').forEach(b => {
        b.addEventListener('click', () => {
          closeModal();
          navigate('reader', { galleryId: Number(b.dataset.nhid) });
        });
      });
      resEl.querySelectorAll('.rev-search-nh').forEach(b => {
        b.addEventListener('click', () => {
          closeModal();
          navigate('galleries', { q: b.dataset.q, page: 1 });
        });
      });
    } catch (err) {
      statusEl.innerHTML = `<span class="text-rose-400">Error: ${esc(err.message)}</span>`;
    }
  }

  document.getElementById('btn-close-reverse')?.addEventListener('click', closeModal);
  document.getElementById('reverse-backdrop')?.addEventListener('click', (e) => {
    if (e.target.id === 'reverse-backdrop') closeModal();
  });

  const dropzone = document.getElementById('reverse-dropzone');
  const fileInput = document.getElementById('reverse-file-input');
  dropzone?.addEventListener('click', () => fileInput.click());
  fileInput?.addEventListener('change', () => {
    if (fileInput.files?.[0]) runSearch(api.reverseFile(fileInput.files[0]));
  });
  dropzone?.addEventListener('dragover', (e) => {
    e.preventDefault();
    dropzone.classList.add('border-[#ed2553]');
  });
  dropzone?.addEventListener('dragleave', () => dropzone.classList.remove('border-[#ed2553]'));
  dropzone?.addEventListener('drop', (e) => {
    e.preventDefault();
    dropzone.classList.remove('border-[#ed2553]');
    const file = e.dataTransfer?.files?.[0];
    if (file) runSearch(api.reverseFile(file));
  });

  document.getElementById('reverse-url-form')?.addEventListener('submit', (e) => {
    e.preventDefault();
    const u = document.getElementById('reverse-url-input').value.trim();
    if (u) runSearch(api.reverseUrl(u));
  });

  pasteHandler = (e) => {
    const item = [...(e.clipboardData?.items || [])].find(i => i.type.startsWith('image/'));
    if (item) {
      const file = item.getAsFile();
      if (file) runSearch(api.reverseFile(file));
    }
  };
  escHandler = (e) => {
    if (e.key === 'Escape') closeModal();
  };
  document.addEventListener('paste', pasteHandler);
  document.addEventListener('keydown', escHandler);
}