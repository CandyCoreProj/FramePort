const MAX_TRACKS = 200;
const MAX_PAGE_BYTES = 8 * 1024 * 1024;

function spotifyIdentity(value) {
  let url;
  try { url = new URL(value); } catch { throw new Error('Invalid Spotify URL'); }
  const match = /^\/(?:intl-[a-z]{2,3}(?:-[a-z]{2,3})?\/)?(track|album|playlist|episode)\/([A-Za-z0-9]{22})\/?$/.exec(url.pathname);
  if (url.protocol !== 'https:' || url.hostname !== 'open.spotify.com' || url.port || url.username || url.password || !match) {
    throw new Error('Use a public HTTPS Spotify track, album, playlist or episode link');
  }
  return { kind: match[1], id: match[2], url: `https://open.spotify.com/${match[1]}/${match[2]}` };
}

function isSpotifyUrl(value) {
  try { spotifyIdentity(value); return true; } catch { return false; }
}

function decodeHtml(text) {
  if (typeof text !== 'string') return '';
  const entities = { amp: '&', quot: '"', apos: "'", lt: '<', gt: '>', nbsp: ' ', middot: '·' };
  return String(text || '').replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (entity, code) => {
    if (code[0] !== '#') return entities[code.toLowerCase()] ?? entity;
    const value = code[1].toLowerCase() === 'x' ? parseInt(code.slice(2), 16) : Number(code.slice(1));
    return value > 0 && value <= 0x10ffff && !(value >= 0xd800 && value <= 0xdfff) ? String.fromCodePoint(value) : entity;
  }).replace(/\s+/g, ' ').trim();
}

function attributes(tag) {
  return Object.fromEntries([...tag.matchAll(/([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)]
    .map((match) => [match[1].toLowerCase(), decodeHtml(match[2] ?? match[3])]));
}

function imageUrl(value) {
  try { const url = new URL(value); return url.protocol === 'https:' ? url.href : undefined; } catch { return undefined; }
}

function durationOf(entity) {
  const ms = Number(entity?.duration_ms ?? entity?.duration?.totalMilliseconds);
  return Number.isFinite(ms) && ms > 0 ? ms / 1000 : undefined;
}

function artistOf(entity) {
  const artists = Array.isArray(entity?.artists) ? entity.artists.map((artist) => decodeHtml(artist?.name)).filter(Boolean) : [];
  return artists.length ? artists.join(', ') : decodeHtml(entity?.artist || entity?.subtitle);
}

function parseSpotifyPage(html, value) {
  const identity = spotifyIdentity(value);
  if (typeof html !== 'string' || Buffer.byteLength(html) > MAX_PAGE_BYTES) throw new Error('Spotify page is missing or too large');
  const meta = {};
  for (const tag of html.match(/<meta\b[^>]*>/gi) || []) {
    const attr = attributes(tag);
    if (attr.property || attr.name) meta[attr.property || attr.name] = attr.content || '';
  }
  let entity;
  for (const match of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi)) {
    if (attributes(match[1]).id !== '__NEXT_DATA__') continue;
    try {
      const data = JSON.parse(match[2]);
      entity = data?.props?.pageProps?.state?.data?.entity;
    } catch { throw new Error('Spotify embed metadata is invalid JSON'); }
    break;
  }
  const title = decodeHtml(entity?.name || entity?.title || meta['og:title']);
  if (entity?.uri && entity.uri !== `spotify:${identity.kind}:${identity.id}`) throw new Error('Spotify returned metadata for a different item');
  const thumbnail = imageUrl(entity?.coverArt?.sources?.[0]?.url || entity?.visualIdentity?.image?.[0]?.url || meta['og:image']);
  if (identity.kind === 'album' || identity.kind === 'playlist') {
    if (!title || !Array.isArray(entity?.trackList)) throw new Error('Spotify collection metadata is unavailable; try an individual public track');
    const unique = new Map();
    for (const item of entity.trackList) {
      const match = /^spotify:track:([A-Za-z0-9]{22})$/.exec(item?.uri || '');
      const trackTitle = decodeHtml(item?.title || item?.name);
      const artist = artistOf(item);
      if (!match || !trackTitle || !artist) continue;
      unique.set(match[1], { source: 'spotify', kind: 'track', id: match[1],
        url: `https://open.spotify.com/track/${match[1]}`, title: trackTitle, artist,
        duration: durationOf(item), thumbnail: imageUrl(item?.coverArt?.sources?.[0]?.url) || thumbnail });
    }
    const all = [...unique.values()];
    if (!all.length) throw new Error('No readable tracks in this public Spotify collection');
    const statedTotal = Number(entity.trackCount ?? entity.totalTrackCount);
    const total = Number.isInteger(statedTotal) && statedTotal >= all.length ? statedTotal : null;
    return { ...identity, source: 'spotify', title, artist: artistOf(entity), thumbnail,
      tracks: all.slice(0, MAX_TRACKS), total,
      truncated: all.length > MAX_TRACKS ? true : total === null ? null : total > all.length,
      coverage: 'available-embed-tracks', skipped: entity.trackList.length - all.length };
  }
  const description = meta['og:description'] || '';
  const parts = description.split(/\s*[·•]\s*/);
  const artist = artistOf(entity) || meta['music:musician_description'] || (parts.length > 1 ? parts[0].trim() : '');
  const duration = durationOf(entity) || Number(meta['music:duration']) || undefined;
  if (!title || !artist) throw new Error('Spotify title/artist metadata is unavailable; the link may be private or the page format changed');
  return { ...identity, source: 'spotify', title, artist, thumbnail,
    duration: Number.isFinite(duration) && duration > 0 ? duration : undefined,
    album: parts.length > 2 ? parts[1] : undefined };
}

async function fetchText(value, signal) {
  const timeout = AbortSignal.timeout(15000);
  const requestSignal = signal ? AbortSignal.any([signal, timeout]) : timeout;
  let url = new URL(value);
  for (let redirects = 0; redirects <= 3; redirects++) {
    const response = await fetch(url, { signal: requestSignal, redirect: 'manual',
      headers: { 'User-Agent': url.pathname.startsWith('/embed/')
        ? 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36'
        : 'facebookexternalhit/1.1', 'Accept-Language': 'en-US,en;q=0.9' } });
    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get('location');
      await response.body?.cancel();
      if (!location) throw new Error('Spotify redirect has no destination');
      url = new URL(location, url);
      if (url.protocol !== 'https:' || url.hostname !== 'open.spotify.com' || url.username || url.password || url.port) {
        throw new Error('Spotify redirected outside its public metadata service');
      }
      continue;
    }
    if (!response.ok) { await response.body?.cancel(); throw new Error(`Spotify metadata request failed (${response.status})`); }
    const chunks = [];
    let bytes = 0;
    for await (const chunk of response.body) {
      bytes += chunk.length;
      if (bytes > MAX_PAGE_BYTES) { await response.body.cancel().catch(() => {}); throw new Error('Spotify metadata is too large'); }
      chunks.push(chunk);
    }
    return Buffer.concat(chunks).toString('utf8');
  }
  throw new Error('Spotify redirected too many times');
}

async function resolveSpotify(value, { signal } = {}) {
  const identity = spotifyIdentity(value);
  const results = await Promise.allSettled([
    fetchText(`https://open.spotify.com/oembed?url=${encodeURIComponent(identity.url)}`, signal),
    fetchText(`https://open.spotify.com/embed/${identity.kind}/${identity.id}`, signal),
  ]);
  signal?.throwIfAborted();
  let oembed;
  if (results[0].status === 'fulfilled') {
    try { oembed = JSON.parse(results[0].value); } catch {}
  }
  let result;
  let error;
  if (results[1].status === 'fulfilled') {
    try { result = parseSpotifyPage(results[1].value, identity.url); } catch (cause) { error = cause; }
  }
  if (!result && !['album', 'playlist'].includes(identity.kind)) {
    result = parseSpotifyPage(await fetchText(identity.url, signal), identity.url);
  }
  if (!result) throw error || new Error('Spotify collection is private, unavailable, or its page format changed');
  if (!result.thumbnail && oembed?.provider_name === 'Spotify') result.thumbnail = imageUrl(oembed.thumbnail_url);
  return result;
}

function normalized(value) {
  return String(value || '').normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

function pickSpotifyMatch(source, candidates) {
  const title = normalized(source?.title);
  const artist = normalized(source?.artist);
  if (!title || !artist || !Array.isArray(candidates)) return null;
  const sourceText = `${title} ${artist}`;
  const variants = ['cover', 'remix', 'karaoke', 'instrumental', 'slowed', 'sped up', 'nightcore', 'live',
    'piano', 'guitar', 'reverb', '8d', 'extended', 'loop', 'remake'];
  let best = null;
  let bestScore = -Infinity;
  for (const candidate of candidates) {
    if (!/^[A-Za-z0-9_-]{11}$/.test(candidate?.id || '') || candidate.is_live || candidate.live_status === 'is_upcoming') continue;
    const candidateTitle = normalized(candidate.title);
    const combined = ` ${candidateTitle} ${normalized(candidate.channel || candidate.uploader)} `;
    if (!title.split(' ').every((word) => ` ${candidateTitle} `.includes(` ${word} `)) ||
        !artist.split(' ').every((word) => combined.includes(` ${word} `))) continue;
    const allowed = new Set([...sourceText.split(' '), 'official', 'audio', 'video', 'music', 'lyrics', 'lyric',
      'visualizer', 'hd', 'hq', '4k', 'topic', 'original']);
    if (candidateTitle.split(' ').some((word) => !allowed.has(word))) continue;
    if (variants.some((variant) => combined.includes(` ${variant} `) && !` ${sourceText} `.includes(` ${variant} `))) continue;
    const sourceDuration = Number(source.duration);
    const duration = Number(candidate.duration);
    if (sourceDuration > 0 && (!duration || Math.abs(duration - sourceDuration) > Math.max(7, sourceDuration * 0.08))) continue;
    const difference = sourceDuration > 0 ? Math.abs(duration - sourceDuration) : 0;
    const score = (candidateTitle === title ? 20 : 0) + (candidate.channel_is_verified ? 10 : 0) - difference;
    if (score > bestScore) { best = candidate; bestScore = score; }
  }
  return best;
}

module.exports = { isSpotifyUrl, resolveSpotify, parseSpotifyPage, pickSpotifyMatch, MAX_TRACKS };
