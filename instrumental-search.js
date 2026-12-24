function normalize(value) {
  return String(value || '').normalize('NFKC').toLocaleLowerCase('en-US')
    .replace(/[’‘`]/g, "'").replace(/[^\p{L}\p{N}\p{M}]+/gu, ' ').trim();
}

function words(value) {
  return normalize(value).split(/\s+/).filter(Boolean);
}

function cleanTitle(value) {
  return String(value || '')
    .replace(/\b(?:official\s+)?(?:music\s+)?(?:video|audio|lyrics?|visuali[sz]er)\b/gi, ' ')
    .replace(/\b(?:hd|hq|4k|1080p)\b/gi, ' ')
    .replace(/\(\s*\)|\[\s*\]/g, ' ').replace(/\s+/g, ' ').trim();
}

function buildInstrumentalQueries(source) {
  const title = cleanTitle(source?.title);
  if (!normalize(title)) return [];
  const artist = String(source?.artist || '').trim();
  return [...new Set([`${artist} ${title} instrumental`.trim(), `${title} instrumental`])];
}

function pickInstrumental(source, candidates) {
  if (!source || !Array.isArray(candidates)) return null;
  const artistWords = words(String(source.artist || '').replace(/(?:vevo|\s+topic)$/i, ''))
    .filter((word) => !['official', 'channel'].includes(word));
  const titleWords = words(cleanTitle(source.title)).filter((word) => !artistWords.includes(word));
  if (!titleWords.length) return null;
  const originalDuration = Number(source.duration);
  let winner = null;
  let bestScore = -Infinity;
  for (const candidate of candidates) {
    if (!candidate || candidate.is_live || candidate.live_status === 'is_live') continue;
    const title = normalize(candidate.title);
    if (!/\b(?:instrumental|karaoke|off vocals?|no vocals?|without vocals?)\b/.test(title)) continue;
    if (/\b(?:a ?capp?ella|vocals? only|only vocals?|cover|remake|type beat|sped up|speed up|slowed|reverb|extended|live|remix|mashup)\b/.test(title)) continue;
    if (/\b(?:piano|guitar|violin|flute|saxophone|sax|ukulele|orchestral|music box)\s+(?:version|instrumental|arrangement)\b/.test(title) ||
        /\b(?:instrumental|karaoke)\s+(?:piano|guitar|violin|flute|saxophone|ukulele)\b/.test(title)) continue;
    const tokens = new Set(words(title));
    if (!titleWords.every((word) => tokens.has(word))) continue;
    const identity = new Set([...tokens, ...words(candidate.artist), ...words(candidate.uploader), ...words(candidate.channel)]);
    if (artistWords.length && !artistWords.every((word) => identity.has(word))) continue;
    const duration = Number(candidate.duration);
    // Reconstruction policy: allow 15 seconds or 12%; original ID4's exact score thresholds are unverified.
    const tolerance = Math.max(15, originalDuration * 0.12);
    if (originalDuration > 0 && (!Number.isFinite(duration) || duration <= 0 || Math.abs(duration - originalDuration) > tolerance)) continue;
    const channel = normalize(candidate.channel || candidate.uploader);
    const official = /\bofficial\b/.test(title + ' ' + channel) || candidate.channel_is_verified === true;
    const score = (official ? 4 : 0) + (/\binstrumental\b/.test(title) ? 2 : 0) +
      (artistWords.length && artistWords.every((word) => words(channel).includes(word)) ? 2 : 0) -
      (originalDuration > 0 ? Math.abs(duration - originalDuration) / tolerance : 0);
    if (score > bestScore) { winner = candidate; bestScore = score; }
  }
  return winner;
}

module.exports = { buildInstrumentalQueries, pickInstrumental };
