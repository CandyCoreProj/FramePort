const assert = require('node:assert/strict');
const { buildInstrumentalQueries, pickInstrumental } = require('./instrumental-search');

// Synthetic fixtures exercise selection policy; these are not real songs or search results.
const source = { title: 'Northbound (Official Music Video)', artist: 'River Signal', duration: 180 };
const track = (title, extra = {}) => ({ title, uploader: 'Fixture Channel', duration: 180, ...extra });
const match = track('River Signal — Northbound (Official Instrumental)', { id: 'match' });
assert.deepEqual(buildInstrumentalQueries(source), ['River Signal Northbound instrumental', 'Northbound instrumental']);
assert.deepEqual(buildInstrumentalQueries({ title: '' }), []);
assert.equal(pickInstrumental(source, [match]), match);
assert.equal(pickInstrumental(source, [track('Northbound instrumental', { uploader: 'River Signal' })])?.title, 'Northbound instrumental');
for (const suffix of ['acapella', 'vocals only', 'cover', 'remake', 'type beat', 'sped up', 'slowed', 'reverb', 'extended', 'live', 'remix', 'piano version']) {
  assert.equal(pickInstrumental(source, [track(`River Signal Northbound Instrumental ${suffix}`)]), null, suffix);
}
for (const candidate of [track('River Signal Northbound'), track('Other Artist Northbound instrumental'),
  track('River Signal Other Song instrumental'), track('River Signal Northbound instrumental', { duration: 290 }),
  track('River Signal Northbound instrumental', { duration: null }), track('River Signal Northbound instrumental', { is_live: true })]) {
  assert.equal(pickInstrumental(source, [candidate]), null, candidate.title);
}
assert.equal(pickInstrumental(source, [track('River Signal Northbound karaoke'), match]), match, 'Official instrumental ranks above karaoke');
const punctuation = { title: 'Night’s Edge', artist: 'O’Connor', duration: 210 };
const punctuatedMatch = track("O'Connor - Night's Edge [OFF-VOCAL]", { duration: 212 });
assert.equal(pickInstrumental(punctuation, [punctuatedMatch]), punctuatedMatch);
const thai = { title: 'แสงเหนือ', artist: 'วงทดสอบ', duration: 180 };
assert.ok(pickInstrumental(thai, [track('วงทดสอบ แสงเหนือ instrumental')]));
assert.equal(pickInstrumental(source, []), null);
assert.equal(pickInstrumental(null, [match]), null);
console.log('Instrumental query and strict candidate selection passed');
