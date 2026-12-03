import { navigate, esc, proxyUrl } from '../state.js';
import { api } from '../api.js';
import { refreshNewBadge } from '../main.js';

async function promptAddCreator(mainEl) {
  const input = prompt('Enter artist/group name (e.g. artist_name or group:circle_name):');
  if (!input) return;
  let tagType = 'artist';
  let tagName = input.trim();
  if (tagName.includes(':')) {
    const [t, ...rest] = tagName.split(':');
    tagType = t.trim().toLowerCase();
    tagName = rest.join(':').trim();
  }
  try {
    await api.followTag(tagName, tagType, 0);
    await refreshNewBadge();
    renderFollowingView(mainEl);
  } catch (err) {
    alert(`Failed to follow: ${err.message}`);
  }
}

export async function renderFollowingView(mainEl) {
  mainEl.innerHTML = `<div class="p-10 text-center text-neutral-400">Loading Following list...</div>`;
  try {
    const data = await api.following();
    refreshNewBadge();

    mainEl.innerHTML = `
      <div class="flex flex-wrap items-center justify-between gap-3 mb-5 pb-3 border-b border-[#262626]">
        <div>
          <h1 class="text-xl font-bold text-white">Following Creators</h1>
          <p class="text-xs text-neutral-400">Track new releases from your favorite artists and circles</p>
        </div>
        <div class="flex gap-2">
          <button type="button" id="btn-add-follow" class="border border-[#ed2553] text-[#ed2553] hover:bg-[#ed2553]/15 px-3 py-1.5 rounded-md text-xs sm:text-sm font-semibold cursor-pointer">
            + Add Creator
          </button>
          <button type="button" id="btn-check-updates" class="bg-[#ed2553] hover:bg-[#d61f49] text-white px-3.5 py-1.5 rounded-md text-xs sm:text-sm font-semibold cursor-pointer">
            Check Updates
          </button>
        </div>
      </div>

      <div class="space-y-4">
        ${data.artists.length === 0 ? `
          <div class="p-10 text-center text-neutral-500 border border-dashed border-[#2d2d2d] rounded-lg">
            No followed artists or groups yet. Open a gallery and click the <b>+</b> button next to an artist tag!
          </div>
        ` : data.artists.map(a => `
          <div class="bg-[#191919] border border-[#2b2b2b] hover:border-[#ed2553]/60 rounded-xl overflow-hidden transition">
            <div class="grid grid-cols-3 sm:grid-cols-5 gap-1 bg-[#121212] p-1">
              ${[0, 1, 2, 3, 4].map(i => {
                const prev = a.previews[i];
                if (!prev) return `<div class="aspect-[5/7] bg-[#161616] rounded ${i >= 3 ? 'hidden sm:block' : ''}"></div>`;
                return `
                  <div data-tag="${esc(a.tag_name)}" data-id="${prev.id}"
                       class="follow-prev aspect-[5/7] overflow-hidden rounded cursor-pointer group ${i >= 3 ? 'hidden sm:block' : ''}">
                    <img src="${proxyUrl(prev.thumb_url)}" loading="lazy"
                         class="w-full h-full object-cover group-hover:scale-105 transition-transform" />
                  </div>
                `;
              }).join('')}
            </div>

            <div class="px-4 py-3 flex flex-wrap items-center justify-between gap-2">
              <div class="flex flex-wrap items-center gap-2">
                <button type="button" data-tag="${esc(a.tag_name)}" data-type="${esc(a.tag_type)}" data-tid="${a.tag_id || 0}"
                  class="follow-open-gal text-base font-bold text-white hover:text-[#ed2553] cursor-pointer">
                  <span class="text-xs font-normal text-neutral-400 mr-1">${esc(a.tag_type)}:</span>${esc(a.tag_name)}
                </button>
                ${a.new_count > 0 ? `
                  <span class="bg-[#ed2553] text-white text-xs font-semibold px-2.5 py-0.5 rounded-full">
                    ${a.new_count} new releases
                  </span>
                ` : `<span class="text-xs text-neutral-500">Up to date</span>`}
              </div>

              <div class="flex items-center gap-2.5">
                ${a.new_count > 0 ? `
                  <button type="button" data-tag="${esc(a.tag_name)}" class="btn-mark-seen text-xs text-neutral-300 hover:text-white underline cursor-pointer">
                    Mark seen
                  </button>
                ` : ''}
                <button type="button" data-tag="${esc(a.tag_name)}"
                  class="btn-unfollow bg-[#282828] hover:bg-rose-600 text-neutral-200 hover:text-white text-xs font-semibold px-3.5 py-1.5 rounded-full cursor-pointer transition">
                  Following
                </button>
              </div>
            </div>
          </div>
        `).join('')}
      </div>
    `;

    document.getElementById('btn-add-follow')?.addEventListener('click', () => promptAddCreator(mainEl));
    document.getElementById('btn-check-updates')?.addEventListener('click', async (e) => {
      e.target.textContent = 'Checking...';
      e.target.disabled = true;
      await api.checkUpdates();
      renderFollowingView(mainEl);
    });

    mainEl.querySelectorAll('.follow-prev').forEach(el => {
      el.addEventListener('click', async () => {
        await api.markSeen(el.dataset.tag);
        refreshNewBadge();
        navigate('reader', { galleryId: Number(el.dataset.id) });
      });
    });

    mainEl.querySelectorAll('.follow-open-gal').forEach(el => {
      el.addEventListener('click', async () => {
        await api.markSeen(el.dataset.tag);
        refreshNewBadge();
        const tid = Number(el.dataset.tid);
        if (tid > 0) navigate('galleries', { tagId: tid, tagLabel: el.dataset.tag, page: 1 });
        else navigate('galleries', { q: `${el.dataset.type}:"${el.dataset.tag}"`, page: 1 });
      });
    });

    mainEl.querySelectorAll('.btn-mark-seen').forEach(el => {
      el.addEventListener('click', async () => {
        await api.markSeen(el.dataset.tag);
        renderFollowingView(mainEl);
      });
    });

    mainEl.querySelectorAll('.btn-unfollow').forEach(el => {
      el.addEventListener('click', async () => {
        if (!confirm(`Unfollow ${el.dataset.tag}?`)) return;
        await api.unfollowTag(el.dataset.tag);
        renderFollowingView(mainEl);
      });
    });
  } catch (err) {
    mainEl.innerHTML = `<div class="p-8 text-rose-400">Error: ${esc(err.message)}</div>`;
  }
}