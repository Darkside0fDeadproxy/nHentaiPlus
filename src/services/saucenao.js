const config = require('../config');
const { log } = require('../logger');

// Strip metadata brackets to build a cleaner fallback search query
function cleanTitleForSearch(raw) {
  if (!raw) return '';
  return String(raw)
    .replace(/\[[^\]]*\]/g, ' ')
    .replace(/\([^)]*\)/g, ' ')
    .replace(/\{[^}]*\}/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function parseResults(json) {
  if (json.header?.status && json.header.status < 0) {
    throw new Error(json.header.message || 'SauceNAO API error');
  }

  const shortRem = json.header?.short_remaining;
  const longRem = json.header?.long_remaining;
  log('SAUCE', `Received ${(json.results || []).length} candidates (remaining quota: ${shortRem}/30s, ${longRem}/day)`);

  return (json.results || []).map(item => {
    const h = item.header || {};
    const d = item.data || {};
    const extUrls = Array.isArray(d.ext_urls) ? d.ext_urls : [];

    let nhId = null;
    for (const u of extUrls) {
      const m = String(u).match(/nhentai\.net\/g\/(\d+)/i);
      if (m) {
        nhId = Number(m[1]);
        break;
      }
    }

    const creator = Array.isArray(d.creator)
      ? d.creator.filter(Boolean).join(', ')
      : (d.creator || d.author_name || d.member_name || '');

    const rawTitle = d.eng_name || d.jp_name || d.source || d.title || d.material || '';
    const suggestedQuery = cleanTitleForSearch(d.jp_name || d.eng_name || d.source || d.title || '');

    return {
      similarity: Number(h.similarity || 0),
      index_name: h.index_name || '',
      thumbnail: h.thumbnail || '',
      title: rawTitle || (nhId ? `nHentai #${nhId}` : 'Untitled'),
      jp_name: d.jp_name || '',
      eng_name: d.eng_name || '',
      creator: String(creator),
      part: d.part || '',
      ext_urls: extUrls,
      nh_id: nhId,
      suggested_query: suggestedQuery
    };
  });
}

async function searchByBuffer(buffer, filename = 'image.jpg', mimetype = 'image/jpeg') {
  if (!config.SAUCENAO_API_KEY) {
    throw new Error('SAUCENAO_API_KEY is not set in .env');
  }

  const form = new FormData();
  form.append('api_key', config.SAUCENAO_API_KEY);
  form.append('output_type', '2');
  form.append('db', '999');
  form.append('numres', '10');
  form.append('file', new Blob([buffer], { type: mimetype }), filename);

  const start = Date.now();
  const res = await fetch(config.SAUCENAO_URL, { method: 'POST', body: form });
  const ms = Date.now() - start;

  if (!res.ok) {
    log('ERR', `SauceNAO upload failed HTTP ${res.status} (${ms}ms)`);
    throw new Error(`SauceNAO HTTP ${res.status}`);
  }

  const json = await res.json();
  return parseResults(json);
}

async function searchByUrl(imageUrl) {
  if (!config.SAUCENAO_API_KEY) {
    throw new Error('SAUCENAO_API_KEY is not set in .env');
  }

  const url = new URL(config.SAUCENAO_URL);
  url.searchParams.set('api_key', config.SAUCENAO_API_KEY);
  url.searchParams.set('output_type', '2');
  url.searchParams.set('db', '999');
  url.searchParams.set('numres', '10');
  url.searchParams.set('url', imageUrl);

  const start = Date.now();
  const res = await fetch(url.toString());
  const ms = Date.now() - start;

  if (!res.ok) {
    log('ERR', `SauceNAO URL lookup failed HTTP ${res.status} (${ms}ms)`);
    throw new Error(`SauceNAO HTTP ${res.status}`);
  }

  const json = await res.json();
  return parseResults(json);
}

module.exports = { searchByBuffer, searchByUrl };