import test from 'node:test';
import assert from 'node:assert/strict';
import { ButtonStyle } from 'discord.js';
import { COLORS } from '../src/ui/embeds.js';
import { createClickGuard } from '../src/utils/clickGuard.js';
import {
  nowPlayingButtons,
  nowPlayingComponents,
  nowPlayingExtraButtons,
  nowPlayingFilterSelect,
  queuePagerButtons,
} from '../src/ui/components.js';
import { FILTER_NAMES } from '../src/services/filterService.js';
import {
  buildNowPlayingEmbed,
  buildQueueEmbed,
  buildQualityEmbed,
  buildHelpEmbed,
  buildQueuedTracksEmbed,
  buildStartedTrackEmbed,
  trackTitleLink,
} from '../src/ui/views.js';
import { text } from '../src/ui/text.js';
import { formatDuration } from '../src/utils/format.js';

test('createClickGuard: ilk true, aynı anahtar false, süre sonrası true', () => {
  let now = 1000;
  const guard = createClickGuard({ windowMs: 1500, now: () => now });
  assert.equal(guard.tryAcquire('k1'), true);
  assert.equal(guard.tryAcquire('k1'), false);
  assert.equal(guard.tryAcquire('k2'), true);
  now += 1499;
  assert.equal(guard.tryAcquire('k1'), false);
  now += 1;
  assert.equal(guard.tryAcquire('k1'), true);
});

test('nowPlayingButtons: 5 buton, customId ve etiketler', () => {
  const row = nowPlayingButtons({ paused: false, loop: 'off' });
  const json = row.toJSON();
  assert.equal(json.components.length, 5);
  assert.deepEqual(
    json.components.map((c) => c.custom_id),
    ['music:toggle', 'music:skip', 'music:stop', 'music:loop', 'music:shuffle'],
  );
  assert.equal(json.components[0].label, text.components.pause);
  assert.equal(json.components[0].style, ButtonStyle.Primary);
  assert.equal(json.components[1].label, text.components.skip);
  assert.equal(json.components[2].label, text.components.stop);
  assert.equal(json.components[3].label, text.components.loop);
  assert.equal(json.components[4].label, text.components.shuffle);
  for (const c of json.components) {
    assert.equal(c.disabled, false);
  }
});

test('nowPlayingButtons: paused true toggle etiketi resume; disabled hepsi', () => {
  const paused = nowPlayingButtons({ paused: true, loop: 'off' }).toJSON();
  assert.equal(paused.components[0].label, text.components.resume);
  assert.equal(paused.components[0].style, ButtonStyle.Secondary);
  const disabled = nowPlayingButtons({ paused: false, disabled: true }).toJSON();
  assert.ok(disabled.components.every((c) => c.disabled === true));
});

test('nowPlayingButtons: loop track → Döngü: Parça etiketi ve Primary stil', () => {
  const json = nowPlayingButtons({ paused: false, loop: 'track' }).toJSON();
  assert.equal(text.components.loopModes.track, 'Döngü: Parça');
  assert.equal(json.components[3].custom_id, 'music:loop');
  assert.equal(json.components[3].label, text.components.loopModes.track);
  assert.equal(json.components[3].style, ButtonStyle.Primary);
});

test('nowPlayingButtons: loop queue → Döngü: Kuyruk etiketi ve Primary stil', () => {
  const json = nowPlayingButtons({ paused: false, loop: 'queue' }).toJSON();
  assert.equal(text.components.loopModes.queue, 'Döngü: Kuyruk');
  assert.equal(json.components[3].label, text.components.loopModes.queue);
  assert.equal(json.components[3].style, ButtonStyle.Primary);
});

test('nowPlayingButtons: loop off veya undefined → mevcut Döngü etiketi ve Secondary stil', () => {
  for (const loop of ['off', undefined]) {
    const json = nowPlayingButtons({ paused: false, loop }).toJSON();
    assert.equal(json.components[3].label, text.components.loop);
    assert.equal(json.components[3].style, ButtonStyle.Secondary);
  }
});

test('nowPlayingExtraButtons: ses -10/+10 ve favori butonu', () => {
  const json = nowPlayingExtraButtons().toJSON();
  assert.equal(json.components.length, 3);
  assert.deepEqual(
    json.components.map((c) => c.custom_id),
    ['music:vol:down', 'music:vol:up', 'music:fav'],
  );
  assert.deepEqual(
    json.components.map((c) => c.label),
    [text.components.volumeDown, text.components.volumeUp, text.components.favorite],
  );
  const disabled = nowPlayingExtraButtons({ disabled: true }).toJSON();
  assert.ok(disabled.components.every((c) => c.disabled === true));
});

test('nowPlayingFilterSelect: 12 filtre seçeneği, seçili filtre default, disabled', () => {
  const json = nowPlayingFilterSelect({ filter: 'bassboost' }).toJSON();
  assert.equal(json.components.length, 1);
  const select = json.components[0];
  assert.equal(select.custom_id, 'music:filter');
  assert.equal(select.placeholder, text.components.filterPlaceholder);
  assert.equal(select.options.length, FILTER_NAMES.length);
  assert.deepEqual(
    select.options.map((option) => option.value),
    [...FILTER_NAMES],
  );
  assert.equal(select.options.find((option) => option.default === true)?.value, 'bassboost');
  assert.equal(select.options[0].label, text.music.filterLabels.off);
  const disabled = nowPlayingFilterSelect({ disabled: true }).toJSON();
  assert.equal(disabled.components[0].disabled, true);
});

test('nowPlayingComponents: ana satır + ek satır + filtre seçici', () => {
  const rows = nowPlayingComponents({ paused: false, loop: 'track', filter: 'nightcore' });
  assert.equal(rows.length, 3);
  assert.equal(rows[0].toJSON().components.length, 5);
  assert.equal(rows[1].toJSON().components.length, 3);
  assert.equal(rows[2].toJSON().components[0].custom_id, 'music:filter');
  assert.equal(
    rows[2].toJSON().components[0].options.find((option) => option.default === true)?.value,
    'nightcore',
  );
});

test('queuePagerButtons: İlk/Önceki/Yenile/Sonraki/Son sayfa sınırları', () => {
  const row = queuePagerButtons(1, 3).toJSON();
  assert.deepEqual(
    row.components.map((c) => c.custom_id),
    ['queue:first:1', 'queue:prev:0', 'queue:refresh:1', 'queue:next:2', 'queue:last:3'],
  );
  assert.deepEqual(
    row.components.map((c) => c.disabled),
    [true, true, false, false, false],
  );
  const row3 = queuePagerButtons(3, 3).toJSON();
  assert.deepEqual(
    row3.components.map((c) => c.custom_id),
    ['queue:first:1', 'queue:prev:2', 'queue:refresh:3', 'queue:next:4', 'queue:last:3'],
  );
  assert.deepEqual(
    row3.components.map((c) => c.disabled),
    [false, false, false, true, true],
  );
  const row1 = queuePagerButtons(1, 1).toJSON();
  assert.deepEqual(
    row1.components.map((c) => c.disabled),
    [true, true, false, true, true],
  );
  const labels = row.components.map((c) => c.label);
  assert.deepEqual(labels, [
    text.components.first,
    text.components.prev,
    text.components.refresh,
    text.components.next,
    text.components.last,
  ]);
});

test('trackTitleLink: http uri linke çevrilir, parantezler güvenli, uri yoksa düz başlık', () => {
  assert.equal(
    trackTitleLink({ title: 'Şarkı', uri: 'https://example.com/a' }),
    '[Şarkı](https://example.com/a)',
  );
  assert.equal(
    trackTitleLink({ title: 'A [B]', uri: 'https://example.com/a(1)' }),
    '[A (B)](https://example.com/a%281%29)',
  );
  assert.equal(trackTitleLink({ title: 'Düz başlık', uri: '' }), 'Düz başlık');
});

test('buildNowPlayingEmbed: başlık, url, açıklama, alanlar, thumbnail, footer, color', () => {
  const track = {
    title: 'İlk şarkı',
    author: 'Artist',
    uri: 'https://example.com/a',
    duration: 60000,
    thumbnail: 'https://example.com/cover.jpg',
  };
  const snapshot = {
    paused: false,
    volume: 80,
    filter: 'off',
    loop: 'off',
    queueSize: 2,
    position: 30000,
    upcoming: [],
  };
  const json = buildNowPlayingEmbed({ track, snapshot, text, now: 1_000_000 }).toJSON();
  assert.equal(json.title, 'İlk şarkı');
  assert.equal(json.url, 'https://example.com/a');
  assert.equal(json.thumbnail.url, 'https://example.com/cover.jpg');
  assert.ok(json.description.includes('🎤 **Artist**'));
  assert.equal(json.description.includes('[Artist]('), false);
  assert.ok(json.description.includes('━') && json.description.includes('🔘'));
  assert.ok(json.description.includes(`\`${formatDuration(30000)}\``));
  assert.ok(json.description.includes(`\`${formatDuration(60000)}\``));
  assert.ok(json.description.includes(text.music.endsIn(1030)));
  assert.equal(json.description.includes('⏳ Bitiş: <t:1030:R>'), true);
  const byName = new Map(json.fields.map((f) => [f.name, f.value]));
  assert.equal(byName.get(text.music.status), text.music.playing);
  assert.equal(byName.get(text.music.volume), '🔊 %80');
  assert.equal(byName.get(text.music.filter), '🎛️ Kapalı');
  assert.equal(byName.get(text.music.loop), '🔁 Kapalı');
  assert.equal(byName.get(text.music.queue), '📋 2');
  assert.equal(json.footer.text, `${text.music.nowPlayingFooter} • Wasty Music`);
  assert.equal(json.color, COLORS.primary);
});

test('buildNowPlayingEmbed: paused veya canlıyken geri sayım yok', () => {
  const track = { title: 'S', author: 'A', duration: 60000 };
  const pausedJson = buildNowPlayingEmbed({
    track,
    snapshot: { paused: true, position: 10000 },
    text,
    now: 1_000_000,
  }).toJSON();
  assert.equal(pausedJson.description.includes('⏳ Bitiş:'), false);

  const live = { title: 'Canlı', author: 'A', isStream: true, duration: 0 };
  const liveJson = buildNowPlayingEmbed({
    track: live,
    snapshot: { paused: false, position: 0 },
    text,
    now: 1_000_000,
  }).toJSON();
  assert.equal(liveJson.description.includes('⏳ Bitiş:'), false);
  assert.ok(liveJson.description.includes(`🔴 **${text.music.live}**`));
});

test('buildNowPlayingEmbed: filtre ve loop alanları Türkçe etiketli', () => {
  const track = { title: 'S', duration: 60000 };
  const json = buildNowPlayingEmbed({
    track,
    snapshot: { filter: 'bassboost', loop: 'track' },
    text,
    now: 1_000_000,
  }).toJSON();
  const byName = new Map(json.fields.map((f) => [f.name, f.value]));
  assert.equal(byName.get(text.music.filter), '🎛️ Bass Boost');
  assert.equal(byName.get(text.music.loop), '🔁 Parça');

  const queueJson = buildNowPlayingEmbed({
    track,
    snapshot: { filter: 'nightcore', loop: 'queue' },
    text,
  }).toJSON();
  const queueFields = new Map(queueJson.fields.map((f) => [f.name, f.value]));
  assert.equal(queueFields.get(text.music.filter), '🎛️ Nightcore');
  assert.equal(queueFields.get(text.music.loop), '🔁 Kuyruk');
});

test('buildNowPlayingEmbed: bilinmeyen filtre/loop adı olduğu gibi kalır', () => {
  const json = buildNowPlayingEmbed({
    track: { title: 'S', duration: 60000 },
    snapshot: { filter: 'futurePreset', loop: 'weirdMode' },
    text,
  }).toJSON();
  const byName = new Map(json.fields.map((f) => [f.name, f.value]));
  assert.equal(byName.get(text.music.filter), '🎛️ futurePreset');
  assert.equal(byName.get(text.music.loop), '🔁 weirdMode');
});

test('buildNowPlayingEmbed: paused warning rengi ve stream canlı metni', () => {
  const track = { title: 'Canlı', author: 'A', isStream: true, duration: 0 };
  const snapshot = {
    paused: true,
    volume: 50,
    filter: 'off',
    loop: 'off',
    queueSize: 0,
    position: 0,
  };
  const json = buildNowPlayingEmbed({ track, snapshot, text }).toJSON();
  const byName = new Map(json.fields.map((f) => [f.name, f.value]));
  assert.equal(byName.get(text.music.status), text.music.paused);
  assert.ok(json.description.includes(`🔴 **${text.music.live}**`));
  assert.equal(byName.get(text.music.volume), '🔊 %50');
  assert.equal(json.color, COLORS.warning);
});

test('buildNowPlayingEmbed: uri olmadan yazar ve ilerleme çubuğu', () => {
  const json = buildNowPlayingEmbed({
    track: { title: 'T', author: 'A', duration: 1000 },
    snapshot: {},
    text,
  }).toJSON();
  assert.ok(json.description.startsWith('🎤 **A**'));
  assert.equal(json.url, undefined);
});

test('buildQueueEmbed: 25 parça, özet satırı, page clamp, 5 satır, totalPages/page', () => {
  const upcoming = Array.from({ length: 25 }, (_, i) => ({
    title: `T${i}`,
    author: `A${i}`,
    duration: 1000,
  }));
  const { embed, page, totalPages } = buildQueueEmbed({ upcoming, page: 99, text });
  assert.equal(totalPages, 3);
  assert.equal(page, 3);
  const json = embed.toJSON();
  assert.equal(json.title, text.queue.title);
  const lines = json.description.split('\n');
  assert.equal(lines.length, 7);
  assert.equal(lines[0], text.queue.summary(25, formatDuration(25 * 1000)));
  assert.equal(lines[1], '');
  assert.ok(lines[2].includes('`21`'));
  assert.ok(lines[2].includes('T20'));
  assert.ok(lines[6].includes('`25`'));
  assert.ok(lines[6].includes('T24'));
  assert.ok(json.footer.text.includes(`Sayfa ${page} / ${totalPages}`));
});

test('buildQueueEmbed: boş kuyruk açıklaması', () => {
  const { embed } = buildQueueEmbed({ upcoming: [], text });
  assert.equal(embed.toJSON().description, text.queue.empty);
});

test('buildQueueEmbed: özet satırı çalan dahil count ve toplam süre verir', () => {
  const { embed } = buildQueueEmbed({
    current: { title: 'A', duration: 60000 },
    upcoming: [{ title: 'B', duration: 30000 }],
    text,
  });
  const description = embed.toJSON().description;
  assert.ok(description.startsWith(text.queue.summary(2, formatDuration(90000))), description);
  assert.ok(description.includes(`**${text.music.nowPlayingTitle}**`));
});

test('buildQueueEmbed: canlı parça toplam süreye eklenmez, + Canlı eki gelir', () => {
  const { embed } = buildQueueEmbed({
    current: { title: 'A', duration: 60000 },
    upcoming: [
      { title: 'B', duration: 30000 },
      { title: 'Canlı', isStream: true, duration: 0 },
    ],
    text,
  });
  const description = embed.toJSON().description;
  assert.ok(
    description.startsWith(text.queue.summary(3, `${formatDuration(90000)} + ${text.music.live}`)),
    description,
  );
});

test('buildQueueEmbed: yalnız canlı parçada toplam 0:00 + Canlı', () => {
  const { embed } = buildQueueEmbed({
    upcoming: [{ title: 'Canlı', isStream: true, duration: 0 }],
    text,
  });
  const description = embed.toJSON().description;
  assert.ok(description.startsWith(text.queue.summary(1, `0:00 + ${text.music.live}`)));
});

test('buildQueueEmbed: current çalar satırı', () => {
  const current = { title: 'Çal', author: 'X', duration: 1000 };
  const { embed } = buildQueueEmbed({
    current,
    upcoming: [{ title: 'N1', author: 'Y', duration: 1000 }],
    text,
  });
  const description = embed.toJSON().description;
  assert.ok(description.includes(`**${text.music.nowPlayingTitle}**`));
  assert.ok(description.includes('Çal — X'));
  assert.ok(description.includes('`01`'));
  assert.ok(description.includes('N1'));
});

test('buildQueueEmbed: yazarsız parçalarda sonda asılı " — " kalmaz', () => {
  const { embed } = buildQueueEmbed({
    current: { title: 'Çal', duration: 1000 },
    upcoming: [
      { title: 'N1', duration: 1000 },
      { title: 'N2', author: 'Y', duration: 1000 },
    ],
    text,
  });
  const lines = embed.toJSON().description.split('\n');
  assert.ok(lines[2].includes(`**${text.music.nowPlayingTitle}**`));
  assert.ok(lines[3].includes('Çal'));
  assert.equal(lines[3].includes(' — '), false);
  assert.equal(lines[3].trim().endsWith(' —'), false);
  assert.equal(lines[4], '');
  assert.ok(lines[5].includes('`01` N1'));
  assert.equal(lines[5].includes(' — '), false);
  assert.ok(lines[6].includes('`02` N2 — Y'));
});

test('buildQueueEmbed: footer loop değeri Türkçe', () => {
  for (const [loop, expected] of [
    ['off', 'Kapalı'],
    ['track', 'Parça'],
    ['queue', 'Kuyruk'],
    [undefined, 'off'],
  ]) {
    const { embed } = buildQueueEmbed({ upcoming: [], loop, text });
    const footer = embed.toJSON().footer.text;
    assert.ok(footer.includes(expected), `${loop} → ${expected} bekleniyordu: ${footer}`);
  }
});

test('buildNowPlayingEmbed: requesterId varsa 👤 <@id> satırı eklenir', () => {
  const track = { title: 'T', author: 'A', duration: 60000, requesterId: 'user-9' };
  const json = buildNowPlayingEmbed({ track, snapshot: {}, text }).toJSON();
  assert.ok(json.description.includes(text.music.requestedByLabel('user-9')));

  const plain = buildNowPlayingEmbed({
    track: { title: 'T', author: 'A', duration: 60000 },
    snapshot: {},
    text,
  }).toJSON();
  assert.equal(plain.description.includes(text.music.requestedByLabel('user-9')), false);
});

test('buildQueuedTracksEmbed: tek parça — başlık linki, yazar, süre, sıra, kuyruk, çalan', () => {
  const track = {
    title: 'Yeni Parça',
    author: 'Sanatçı',
    uri: 'https://example.com/yeni',
    duration: 123000,
    thumbnail: 'https://example.com/thumb.jpg',
  };
  const current = { title: 'Çalan', author: 'X', uri: 'https://example.com/calan' };
  const json = buildQueuedTracksEmbed({
    tracks: [track],
    added: 1,
    skipped: 0,
    current,
    queueSize: 4,
    text,
  }).toJSON();
  assert.equal(json.title, text.music.playQueued);
  assert.ok(json.description.includes('**[Yeni Parça](https://example.com/yeni)**'));
  assert.ok(json.description.includes('🎤 Sanatçı'));
  assert.equal(json.thumbnail.url, 'https://example.com/thumb.jpg');
  const byName = new Map(json.fields.map((f) => [f.name, f.value]));
  assert.equal(byName.get(text.music.duration), '2:03');
  assert.equal(byName.get(text.music.position), '#4');
  assert.equal(byName.get(text.music.queue), '4');
  assert.equal(byName.get(text.music.nowPlayingTitle), '[Çalan](https://example.com/calan)');
  assert.equal(json.color, COLORS.success);
});

test('buildQueuedTracksEmbed: çoklu parça listesi, sınır uyarısı ve warning rengi', () => {
  const tracks = Array.from({ length: 3 }, (_, i) => ({
    title: `P${i}`,
    author: `A${i}`,
    duration: 60000,
  }));
  const json = buildQueuedTracksEmbed({
    tracks,
    added: 3,
    skipped: 2,
    current: null,
    queueSize: 5,
    text,
  }).toJSON();
  assert.ok(json.description.includes('1. **P0** — A0'));
  assert.ok(json.description.includes('3. **P2** — A2'));
  const byName = new Map(json.fields.map((f) => [f.name, f.value]));
  assert.equal(byName.get(text.music.queue), '5');
  assert.equal(byName.get(text.common.info), text.music.playSkipped(2));
  assert.equal(json.color, COLORS.warning);
});

test('buildStartedTrackEmbed: parça adı, yazar, süre, kuyruk ve uyarı', () => {
  const track = {
    title: 'Başlayan',
    author: 'Sanatçı',
    uri: 'https://example.com/baslayan',
    duration: 61000,
    thumbnail: 'https://example.com/t.jpg',
  };
  const json = buildStartedTrackEmbed({ track, queueSize: 1, skipped: 0, text }).toJSON();
  assert.equal(json.title, text.music.playStarted);
  assert.ok(json.description.includes('**[Başlayan](https://example.com/baslayan)**'));
  assert.ok(json.description.includes('🎤 Sanatçı'));
  assert.equal(json.thumbnail.url, 'https://example.com/t.jpg');
  const byName = new Map(json.fields.map((f) => [f.name, f.value]));
  assert.equal(byName.get(text.music.duration), '1:01');
  assert.equal(byName.get(text.music.queue), '1');
  assert.equal(json.color, COLORS.success);
});

test('buildStartedTrackEmbed: requesterId varsa İsteyen alanı eklenir', () => {
  const track = { title: 'Başlayan', author: 'A', duration: 61000, requesterId: 'user-3' };
  const json = buildStartedTrackEmbed({ track, queueSize: 1, text }).toJSON();
  const byName = new Map(json.fields.map((f) => [f.name, f.value]));
  assert.equal(byName.get(text.music.requestedBy), '<@user-3>');

  const plain = buildStartedTrackEmbed({
    track: { title: 'Başlayan', author: 'A', duration: 61000 },
    queueSize: 1,
    text,
  }).toJSON();
  const plainByName = new Map(plain.fields.map((f) => [f.name, f.value]));
  assert.equal(plainByName.has(text.music.requestedBy), false);
});

test('buildQueuedTracksEmbed: requesterId alanı ve position parametresi', () => {
  const track = { title: 'S', author: 'A', duration: 60000, requesterId: 'user-7' };
  const withPosition = buildQueuedTracksEmbed({
    tracks: [track],
    added: 1,
    queueSize: 3,
    position: 1,
    text,
  }).toJSON();
  const byName = new Map(withPosition.fields.map((f) => [f.name, f.value]));
  assert.equal(byName.get(text.music.requestedBy), '<@user-7>');
  assert.equal(byName.get(text.music.position), '#1');

  // position verilmezse queueSize kullanılır (mevcut davranış).
  const fallback = buildQueuedTracksEmbed({
    tracks: [track],
    added: 1,
    queueSize: 3,
    text,
  }).toJSON();
  const fallbackByName = new Map(fallback.fields.map((f) => [f.name, f.value]));
  assert.equal(fallbackByName.get(text.music.position), '#3');
});

test('buildQualityEmbed: kanal bilgileri, boost, auto max, ses, node, ping, encoder', () => {
  const snapshot = { volume: 80, filter: 'off', connected: true, ping: 42 };
  const channel = { bitrate: 256000, guild: { premiumTier: 2 } };
  const settings = { maxBitrate: true };
  const nodeStatus = { ready: true, nodes: [1, 2] };
  const json = buildQualityEmbed({ snapshot, settings, channel, nodeStatus, text }).toJSON();
  assert.equal(json.title, text.quality.title);
  const byName = new Map(json.fields.map((f) => [f.name, f.value]));
  assert.equal(byName.get(text.quality.bitrate), '256 kbps');
  assert.equal(byName.get(text.quality.boost), '2');
  assert.equal(byName.get(text.quality.autoMaxBitrate), '256 kbps');
  assert.equal(byName.get(text.quality.volume), '🔊 %80');
  assert.equal(byName.get(text.quality.filter), '🎛️ off');
  assert.equal(byName.get(text.quality.nodeStatus), `${text.quality.ready} (2 node)`);
  assert.equal(byName.get(text.quality.ping), '42 ms');
  assert.equal(byName.get(text.quality.encoder), 'Opus 48 kHz stereo · kalite 10');
});

test('buildQualityEmbed: kanal yoksa —, auto max kapalı, ping —', () => {
  const json = buildQualityEmbed({
    snapshot: { volume: 10, filter: 'off', connected: false },
    settings: { maxBitrate: false },
    channel: null,
    nodeStatus: { ready: false, nodes: [] },
    text,
  }).toJSON();
  const byName = new Map(json.fields.map((f) => [f.name, f.value]));
  assert.equal(byName.get(text.quality.bitrate), '—');
  assert.equal(byName.get(text.quality.boost), '—');
  assert.equal(byName.get(text.quality.autoMaxBitrate), text.quality.disabled);
  assert.equal(byName.get(text.quality.nodeStatus), `${text.quality.unavailable} (0 node)`);
  assert.equal(byName.get(text.quality.ping), '—');
  assert.equal(json.color, COLORS.warning);
});

test('buildQualityEmbed: ayar açık ama kanal yok', () => {
  const json = buildQualityEmbed({
    snapshot: {},
    settings: { maxBitrate: true },
    channel: null,
    nodeStatus: null,
    text,
  }).toJSON();
  const byName = new Map(json.fields.map((f) => [f.name, f.value]));
  assert.equal(byName.get(text.quality.autoMaxBitrate), text.quality.disabled);
});

test('buildHelpEmbed: 22 komut, Map/dizi, description sınırı', () => {
  const commands = [];
  for (let i = 0; i < 22; i++) {
    commands.push({
      name: `cmd${i}`,
      category: i < 11 ? 'music' : 'general',
      description: `Açıklama ${i}`,
    });
  }
  const json = buildHelpEmbed({ commands, text }).toJSON();
  assert.equal(json.title, text.help.title);
  for (let i = 0; i < 22; i++) {
    assert.ok(json.description.includes(`\`/${`cmd${i}`}\` — Açıklama ${i}`));
  }
  assert.ok(json.description.includes('**music**'));
  assert.ok(json.description.includes('**general**'));
  assert.ok(json.description.length <= 4096);
  const mapJson = buildHelpEmbed({
    commands: new Map(commands.map((c) => [c.name, c])),
    text,
  }).toJSON();
  assert.ok(mapJson.description.includes('`/cmd0` — Açıklama 0'));
  const dataCommand = { data: { name: 'dataCmd', description: 'Veri açıklaması' } };
  const dataJson = buildHelpEmbed({ commands: [dataCommand], text }).toJSON();
  assert.ok(dataJson.description.includes('`/dataCmd` — Veri açıklaması'));
  const huge = [{ name: 'huge', category: 'x', description: 'x'.repeat(5000) }];
  const hugeJson = buildHelpEmbed({ commands: huge, text }).toJSON();
  assert.ok(hugeJson.description.length <= 4096);
  assert.ok(hugeJson.description.includes('`/huge` — '));
});
