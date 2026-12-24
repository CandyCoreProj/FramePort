const assert = require('node:assert/strict');
const { isSpotifyUrl, resolveSpotify, parseSpotifyPage, pickSpotifyMatch, MAX_TRACKS } = require('./spotify-resolver');

const id = '0123456789abcdefghijkl';
const trackUrl = `https://open.spotify.com/track/${id}`;
assert.equal(isSpotifyUrl(trackUrl), true);
assert.equal(isSpotifyUrl(`https://open.spotify.com/intl-th/track/${id}?si=example`), true);
for (const url of [`http://open.spotify.com/track/${id}`, `https://open.spotify.com.evil/track/${id}`,
  `https://user:password@open.spotify.com/track/${id}`, `https://open.spotify.com:444/track/${id}`, 'spotify:track:123', 'file:///album']) {
  assert.equal(isSpotifyUrl(url), false, url);
}
const html = `<meta content="Paper &amp; Light" property="og:title"><meta property='music:musician_description' content='Alice Example'>
<meta name="music:duration" content="180"><meta property="og:image" content="https://i.scdn.co/image/fixture">`;
const track = parseSpotifyPage(html, trackUrl);
assert.equal(track.title, 'Paper & Light');
assert.equal(track.artist, 'Alice Example');
assert.equal(track.duration, 180);
assert.equal(track.thumbnail, 'https://i.scdn.co/image/fixture');
assert.throws(() => parseSpotifyPage('<title>Spotify</title>', trackUrl), /metadata is unavailable/);
assert.throws(() => parseSpotifyPage(`<script id="__NEXT_DATA__">broken</script>`, trackUrl), /invalid JSON/);

const embed = (entity) => `<script type="application/json" id="__NEXT_DATA__">${JSON.stringify({ props: { pageProps: { state: { data: { entity } } } } })}</script>`;
const entity = { name: 'Fixture album', coverArt: { sources: [{ url: 'https://i.scdn.co/image/cover' }] }, trackList: [] };
for (let index = 0; index < 205; index++) {
  entity.trackList.push({ uri: `spotify:track:${String(index).padStart(22, '0')}`, title: `Song ${index}`,
    subtitle: 'Alice Example', duration: { totalMilliseconds: 180000 } });
}
entity.trackCount = 205;
const album = parseSpotifyPage(embed(entity), `https://open.spotify.com/album/${id}`);
assert.equal(album.tracks.length, MAX_TRACKS);
assert.equal(album.total, 205);
assert.equal(album.truncated, true);
assert.equal(album.tracks[0].duration, 180);
assert.equal(album.coverage, 'available-embed-tracks');
const incomplete = parseSpotifyPage(embed({ ...entity, trackList: entity.trackList.slice(0, 2) }), `https://open.spotify.com/playlist/${id}`);
assert.equal(incomplete.truncated, true, 'Embed previews must not pretend to include an entire collection');
const unknownTotal = parseSpotifyPage(embed({ ...entity, trackCount: undefined, trackList: entity.trackList.slice(0, 2) }), `https://open.spotify.com/playlist/${id}`);
assert.equal(unknownTotal.total, null);
assert.equal(unknownTotal.truncated, null, 'Unknown source coverage must stay unknown');
assert.throws(() => parseSpotifyPage(embed({ name: 'Private', trackList: [] }), `https://open.spotify.com/album/${id}`), /No readable tracks/);

const correct = { id: 'abcdefghijk', title: 'Paper & Light (Official Audio)', channel: 'Alice Example - Topic', duration: 181 };
const candidates = [
  { ...correct, id: 'wrongartist', channel: 'Someone Else' },
  { ...correct, id: 'karaokever0', title: 'Alice Example - Paper & Light Karaoke' },
  { ...correct, id: 'wronglength', duration: 400 }, correct,
];
assert.equal(pickSpotifyMatch(track, candidates), correct);
assert.equal(pickSpotifyMatch(track, candidates.slice(0, 3)), null);
assert.equal(pickSpotifyMatch(track, [{ ...correct, duration: undefined }]), null);
assert.equal(pickSpotifyMatch(track, [{ ...correct, is_live: true }]), null);
assert.equal(pickSpotifyMatch(track, [{ ...correct, title: 'Paper & Light 2 (Official Audio)' }]), null);
assert.equal(pickSpotifyMatch({ title: 'Paper', artist: '' }, [correct]), null);

resolveSpotify('file:///invalid').then(() => { throw new Error('Invalid Spotify link accepted'); }, (error) => {
  assert.match(error.message, /Spotify/);
  console.log('Spotify resolver passed: URLs, metadata, embed collections/caps, incomplete coverage and strict YouTube matching; no network requests');
}).catch((error) => { console.error(error); process.exitCode = 1; });
