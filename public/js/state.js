const savedSort = localStorage.getItem('nh_sort');

export const state = {
  view: 'galleries',
  q: '',
  tagId: 0,
  tagLabel: '',
  lang: localStorage.getItem('nh_lang') || '',
  sort: !savedSort || savedSort === 'newest' ? 'date' : savedSort,
  page: 1,
  numPages: 1,
  infinite: localStorage.getItem('nh_infinite') !== 'false',
  readerMode: localStorage.getItem('nh_reader_mode') || 'strip',
  resolution: localStorage.getItem('nh_resolution') || '100',
  alwaysOriginal: localStorage.getItem('nh_always_original') === 'true',
  syncRemoteFav: localStorage.getItem('nh_sync_remote') !== 'false',
  sharpEnabled: false,
  hasNhKey: false,
  hasSauceKey: false,
  galleries: [],
  loading: false,
  hasMore: true,
  currentGalleryId: null,
  activeGallery: null,
  singlePageIndex: 0
};

let navigatorHandler = null;

export function registerNavigator(fn) {
  navigatorHandler = fn;
}

export function navigate(view, opts = {}) {
  if (navigatorHandler) navigatorHandler(view, opts);
}

export function esc(str) {
  return String(str || '').replace(/[&<>"']/g, m => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[m]));
}

export function proxyUrl(url, scale = null) {
  if (!url) return '';
  let q = `/api/proxy?url=${encodeURIComponent(url)}`;
  if (scale && scale >= 10 && scale < 100) q += `&scale=${scale}`;
  return q;
}

export function tagBadgeStyle(type) {
  switch (String(type)) {
    case 'artist': return 'border-rose-500/40 bg-rose-500/10 text-rose-300';
    case 'group': return 'border-amber-500/40 bg-amber-500/10 text-amber-300';
    case 'parody': return 'border-purple-500/40 bg-purple-500/10 text-purple-300';
    case 'character': return 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300';
    case 'language': return 'border-sky-500/40 bg-sky-500/10 text-sky-300';
    case 'category': return 'border-teal-500/40 bg-teal-500/10 text-teal-300';
    default: return 'border-neutral-700 bg-[#252525] text-neutral-200';
  }
}

export function formatUnixDate(unixSec) {
  if (!unixSec) return '-';
  return new Date(Number(unixSec) * 1000).toLocaleDateString('en-US', {
    day: '2-digit', month: 'short', year: 'numeric'
  });
}