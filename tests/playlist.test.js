import test from 'node:test';
import assert from 'node:assert/strict';
import { createTempDb } from './helpers/tempDb.js';
import { createPlaylistService } from '../src/services/playlistService.js';
import { ValidationError } from '../src/core/errors.js';
import { text } from '../src/ui/text.js';
import { LIMITS } from '../src/config/constants.js';

const track = (i) => ({
  title: `T${i}`,
  author: `A${i}`,
  uri: `https://example.com/${i}`,
  duration: 1000 + i,
});

const expectValidation = (fn, message) => {
  assert.throws(
    fn,
    (err) => err instanceof ValidationError && err.message === message,
    `beklenen ValidationError mesajı: ${message}`,
  );
};

const playlistCount = (db) => db.prepare('SELECT COUNT(*) AS c FROM playlists').get().c;
const trackCount = (db) => db.prepare('SELECT COUNT(*) AS c FROM playlist_tracks').get().c;

test('saveTracks → get aynı parçaları sırayla döndürür, bilinmeyen ad null', () => {
  const { db, cleanup } = createTempDb();
  try {
    const service = createPlaylistService(db, { now: () => 1_000 });
    const tracks = [track(1), track(2), track(3)];
    const saved = service.saveTracks({
      userId: 'u1',
      guildId: 'g1',
      name: '  Favori  ',
      tracks,
    });
    assert.equal(typeof saved.playlist.id, 'number');
    assert.deepEqual(saved, {
      playlist: {
        id: saved.playlist.id,
        name: 'Favori',
        trackCount: 3,
        createdAt: 1_000,
        updatedAt: 1_000,
      },
      truncated: 0,
    });

    const fetched = service.get({ userId: 'u1', guildId: 'g1', name: 'favori' });
    assert.deepEqual(fetched, { playlist: saved.playlist, tracks });
    assert.deepEqual(service.get({ userId: 'u1', guildId: 'g1', name: '  FAVORI ' }), fetched);
    assert.equal(service.get({ userId: 'u1', guildId: 'g1', name: 'yok' }), null);
    assert.equal(service.get({ userId: 'u1', guildId: 'g1', name: '   ' }), null);
  } finally {
    cleanup();
  }
});

test('aynı ad büyük/küçük harf duyarsız güncellenir, kopya oluşmaz, id ve createdAt korunur', () => {
  const { db, cleanup } = createTempDb();
  try {
    let current = 1_000;
    const service = createPlaylistService(db, { now: () => current });
    const first = service.saveTracks({
      userId: 'u1',
      guildId: 'g1',
      name: 'Favori',
      tracks: [track(1)],
    });
    current = 2_000;
    const second = service.saveTracks({
      userId: 'u1',
      guildId: 'g1',
      name: 'FAVORI',
      tracks: [track(2), track(3)],
    });
    assert.equal(second.playlist.id, first.playlist.id);
    assert.equal(second.playlist.name, 'FAVORI');
    assert.equal(second.playlist.createdAt, 1_000);
    assert.equal(second.playlist.updatedAt, 2_000);
    assert.equal(second.playlist.trackCount, 2);
    assert.equal(playlistCount(db), 1);
    assert.equal(trackCount(db), 2);

    const fetched = service.get({ userId: 'u1', guildId: 'g1', name: 'favori' });
    assert.equal(fetched.playlist.name, 'FAVORI');
    assert.deepEqual(fetched.tracks, [track(2), track(3)]);
  } finally {
    cleanup();
  }
});

test('101 parça → ilk 100 kaydedilir, truncated 1 döner', () => {
  const { db, cleanup } = createTempDb();
  try {
    const service = createPlaylistService(db, { now: () => 1_000 });
    const tracks = Array.from({ length: 101 }, (_, i) => track(i));
    const saved = service.saveTracks({ userId: 'u1', guildId: 'g1', name: 'Uzun', tracks });
    assert.equal(saved.truncated, 1);
    assert.equal(saved.playlist.trackCount, 100);
    const fetched = service.get({ userId: 'u1', guildId: 'g1', name: 'Uzun' });
    assert.equal(fetched.tracks.length, 100);
    assert.deepEqual(fetched.tracks[0], track(0));
    assert.deepEqual(fetched.tracks[99], track(99));
    assert.equal(trackCount(db), 100);

    const exact = service.saveTracks({
      userId: 'u1',
      guildId: 'g1',
      name: 'Tam',
      tracks: Array.from({ length: 100 }, (_, i) => track(i)),
    });
    assert.equal(exact.truncated, 0);
    assert.equal(exact.playlist.trackCount, 100);
  } finally {
    cleanup();
  }
});

test('20 playlist limiti: 21. yeni ad reddedilir, mevcut adı güncellemek serbest', () => {
  const { db, cleanup } = createTempDb();
  try {
    let current = 1_000;
    const service = createPlaylistService(db, { now: () => current });
    for (let i = 0; i < LIMITS.PLAYLIST_MAX_PER_USER; i += 1) {
      current += 1;
      service.saveTracks({
        userId: 'u1',
        guildId: 'g1',
        name: `Liste ${i}`,
        tracks: [track(i)],
      });
    }
    expectValidation(
      () => service.saveTracks({ userId: 'u1', guildId: 'g1', name: 'Yeni', tracks: [track(99)] }),
      text.errors.playlistLimit,
    );
    assert.equal(playlistCount(db), 20);

    current += 1;
    const updated = service.saveTracks({
      userId: 'u1',
      guildId: 'g1',
      name: 'liste 0',
      tracks: [track(50), track(51)],
    });
    assert.equal(updated.playlist.name, 'liste 0');
    assert.equal(updated.playlist.trackCount, 2);
    assert.equal(playlistCount(db), 20);

    service.saveTracks({ userId: 'u2', guildId: 'g1', name: 'Yeni', tracks: [track(1)] });
    service.saveTracks({ userId: 'u1', guildId: 'g2', name: 'Yeni', tracks: [track(1)] });
    assert.equal(playlistCount(db), 22);
  } finally {
    cleanup();
  }
});

test('ad doğrulaması: 1-32 karakter, trim, non-string reddi', () => {
  const { db, cleanup } = createTempDb();
  try {
    const service = createPlaylistService(db, { now: () => 1_000 });
    for (const name of ['', '   ', null, undefined, 'a'.repeat(33), ' ' + 'a'.repeat(33) + ' ']) {
      expectValidation(
        () => service.saveTracks({ userId: 'u1', guildId: 'g1', name, tracks: [track(1)] }),
        text.errors.playlistName,
      );
    }
    assert.equal(playlistCount(db), 0);

    const max = 'a'.repeat(32);
    const saved = service.saveTracks({
      userId: 'u1',
      guildId: 'g1',
      name: max,
      tracks: [track(1)],
    });
    assert.equal(saved.playlist.name, max);
    const long21 = 'b'.repeat(21);
    assert.equal(
      service.saveTracks({ userId: 'u1', guildId: 'g1', name: long21, tracks: [track(1)] }).playlist
        .name,
      long21,
    );
    const padded = `  ${'c'.repeat(32)}  `;
    assert.equal(
      service.saveTracks({ userId: 'u1', guildId: 'g1', name: padded, tracks: [track(1)] }).playlist
        .name,
      'c'.repeat(32),
    );
  } finally {
    cleanup();
  }
});

test('tracks doğrulaması: boş/dizi değil ve geçersiz uri reddedilir, satır yazılmaz', () => {
  const { db, cleanup } = createTempDb();
  try {
    const service = createPlaylistService(db, { now: () => 1_000 });
    for (const tracks of [[], null, undefined, 'track', {}]) {
      expectValidation(
        () => service.saveTracks({ userId: 'u1', guildId: 'g1', name: 'X', tracks }),
        text.errors.queueEmpty,
      );
    }
    for (const uri of [undefined, null, '', '   ', 123, {}, true]) {
      expectValidation(
        () =>
          service.saveTracks({
            userId: 'u1',
            guildId: 'g1',
            name: 'X',
            tracks: [{ title: 'T', uri }],
          }),
        text.errors.playlistTrack,
      );
    }
    expectValidation(
      () => service.saveTracks({ userId: 'u1', guildId: 'g1', name: 'X', tracks: [null] }),
      text.errors.playlistTrack,
    );
    // 101. parça geçersiz olsa bile ilk 100 geçerliyse kabul edilir (kırpma önce).
    const saved = service.saveTracks({
      userId: 'u1',
      guildId: 'g1',
      name: 'X',
      tracks: [...Array.from({ length: 100 }, (_, i) => track(i)), { uri: '' }],
    });
    assert.equal(saved.playlist.trackCount, 100);
    assert.equal(saved.truncated, 1);
    assert.equal(playlistCount(db), 1);
  } finally {
    cleanup();
  }
});

test('parça alan varsayılanları: title ?? uri, author ?? "", geçersiz duration 0', () => {
  const { db, cleanup } = createTempDb();
  try {
    const service = createPlaylistService(db, { now: () => 1_000 });
    service.saveTracks({
      userId: 'u1',
      guildId: 'g1',
      name: 'Alanlar',
      tracks: [
        { uri: 'https://example.com/only-uri' },
        { title: null, author: null, uri: 'https://example.com/nullable', duration: Number.NaN },
        {
          title: 'T',
          author: 'A',
          uri: '  https://example.com/spaced  ',
          duration: Number.POSITIVE_INFINITY,
        },
        { title: 'S', author: 'B', uri: 'https://example.com/duration', duration: '250' },
      ],
    });
    assert.deepEqual(service.get({ userId: 'u1', guildId: 'g1', name: 'Alanlar' }).tracks, [
      {
        title: 'https://example.com/only-uri',
        author: '',
        uri: 'https://example.com/only-uri',
        duration: 0,
      },
      {
        title: 'https://example.com/nullable',
        author: '',
        uri: 'https://example.com/nullable',
        duration: 0,
      },
      { title: 'T', author: 'A', uri: 'https://example.com/spaced', duration: 0 },
      { title: 'S', author: 'B', uri: 'https://example.com/duration', duration: 0 },
    ]);
  } finally {
    cleanup();
  }
});

test('başka kullanıcı ve guild aynı adı göremez, listeleyemez, silemez', () => {
  const { db, cleanup } = createTempDb();
  try {
    let current = 1_000;
    const service = createPlaylistService(db, { now: () => current });
    const mine = service.saveTracks({
      userId: 'u1',
      guildId: 'g1',
      name: 'Favori',
      tracks: [track(1)],
    });
    current = 2_000;
    const otherUser = service.saveTracks({
      userId: 'u2',
      guildId: 'g1',
      name: 'Favori',
      tracks: [track(2)],
    });
    current = 3_000;
    const otherGuild = service.saveTracks({
      userId: 'u1',
      guildId: 'g2',
      name: 'Favori',
      tracks: [track(3)],
    });
    assert.notEqual(otherUser.playlist.id, mine.playlist.id);
    assert.notEqual(otherGuild.playlist.id, mine.playlist.id);
    assert.equal(playlistCount(db), 3);

    assert.equal(
      service.get({ userId: 'u2', guildId: 'g1', name: 'Favori' }).tracks[0].uri,
      track(2).uri,
    );
    assert.equal(
      service.get({ userId: 'u1', guildId: 'g2', name: 'Favori' }).tracks[0].uri,
      track(3).uri,
    );
    assert.equal(service.get({ userId: 'u3', guildId: 'g1', name: 'Favori' }), null);
    assert.equal(service.get({ userId: 'u1', guildId: 'g3', name: 'Favori' }), null);
    assert.deepEqual(service.list({ userId: 'u3', guildId: 'g1' }), []);
    assert.deepEqual(service.list({ userId: 'u1', guildId: 'g3' }), []);
    assert.deepEqual(service.searchNames({ userId: 'u3', guildId: 'g1', query: 'fav' }), []);
    assert.deepEqual(service.searchNames({ userId: 'u1', guildId: 'g3', query: 'fav' }), []);
    assert.equal(service.remove({ userId: 'u3', guildId: 'g1', name: 'Favori' }), false);
    assert.equal(service.remove({ userId: 'u1', guildId: 'g3', name: 'Favori' }), false);

    assert.equal(service.remove({ userId: 'u2', guildId: 'g1', name: 'favori' }), true);
    assert.equal(
      service.get({ userId: 'u1', guildId: 'g1', name: 'Favori' }).tracks[0].uri,
      track(1).uri,
    );
    assert.equal(
      service.get({ userId: 'u1', guildId: 'g2', name: 'Favori' }).tracks[0].uri,
      track(3).uri,
    );
  } finally {
    cleanup();
  }
});

test('remove true/false döner ve parçaları cascade ile siler', () => {
  const { db, cleanup } = createTempDb();
  try {
    const service = createPlaylistService(db, { now: () => 1_000 });
    const saved = service.saveTracks({
      userId: 'u1',
      guildId: 'g1',
      name: 'Silinecek',
      tracks: [track(1), track(2)],
    });
    assert.equal(trackCount(db), 2);
    assert.equal(service.remove({ userId: 'u1', guildId: 'g1', name: ' silinecek ' }), true);
    assert.equal(service.remove({ userId: 'u1', guildId: 'g1', name: 'Silinecek' }), false);
    assert.equal(service.get({ userId: 'u1', guildId: 'g1', name: 'Silinecek' }), null);
    assert.equal(playlistCount(db), 0);
    assert.equal(trackCount(db), 0);
    assert.equal(typeof saved.playlist.id, 'number');
  } finally {
    cleanup();
  }
});

test('list güncelleme sırasına göre döner, eşitlikte ad ASC ve şekil sabittir', () => {
  const { db, cleanup } = createTempDb();
  try {
    let current = 1_000;
    const service = createPlaylistService(db, { now: () => current });
    const chill = service.saveTracks({
      userId: 'u1',
      guildId: 'g1',
      name: 'Chill Mix',
      tracks: [track(1)],
    });
    current = 2_000;
    const rock = service.saveTracks({
      userId: 'u1',
      guildId: 'g1',
      name: 'Rock',
      tracks: [track(1), track(2)],
    });
    current = 3_000;
    const rap = service.saveTracks({
      userId: 'u1',
      guildId: 'g1',
      name: 'Chill Rap',
      tracks: [track(1)],
    });
    const pop = service.saveTracks({
      userId: 'u1',
      guildId: 'g1',
      name: 'Pop',
      tracks: [track(1)],
    });

    assert.deepEqual(service.list({ userId: 'u1', guildId: 'g1' }), [
      { id: rap.playlist.id, name: 'Chill Rap', trackCount: 1, updatedAt: 3_000 },
      { id: pop.playlist.id, name: 'Pop', trackCount: 1, updatedAt: 3_000 },
      { id: rock.playlist.id, name: 'Rock', trackCount: 2, updatedAt: 2_000 },
      { id: chill.playlist.id, name: 'Chill Mix', trackCount: 1, updatedAt: 1_000 },
    ]);

    current = 4_000;
    service.saveTracks({ userId: 'u1', guildId: 'g1', name: 'beta', tracks: [track(3)] });
    service.saveTracks({ userId: 'u1', guildId: 'g1', name: 'Alpha', tracks: [track(4)] });
    const listed = service.list({ userId: 'u1', guildId: 'g1' });
    assert.deepEqual(
      listed.map((p) => p.name),
      ['Alpha', 'beta', 'Chill Rap', 'Pop', 'Rock', 'Chill Mix'],
    );
    assert.deepEqual(Object.keys(listed[0]).sort(), ['id', 'name', 'trackCount', 'updatedAt']);

    current = 5_000;
    service.saveTracks({ userId: 'u1', guildId: 'g1', name: 'Rock', tracks: [track(5)] });
    assert.deepEqual(
      service.list({ userId: 'u1', guildId: 'g1' }).map((p) => p.name),
      ['Rock', 'Alpha', 'beta', 'Chill Rap', 'Pop', 'Chill Mix'],
    );
    assert.equal(service.list({ userId: 'u1', guildId: 'g1' })[0].trackCount, 1);
    assert.equal(service.list({ userId: 'u1', guildId: 'g1' })[0].updatedAt, 5_000);
  } finally {
    cleanup();
  }
});

test('searchNames trim + case-insensitive includes, list sırası ve limit uygular', () => {
  const { db, cleanup } = createTempDb();
  try {
    let current = 1_000;
    const service = createPlaylistService(db, { now: () => current });
    service.saveTracks({ userId: 'u1', guildId: 'g1', name: 'Chill Mix', tracks: [track(1)] });
    current = 2_000;
    service.saveTracks({ userId: 'u1', guildId: 'g1', name: 'Rock', tracks: [track(1)] });
    current = 3_000;
    service.saveTracks({ userId: 'u1', guildId: 'g1', name: 'Chill Rap', tracks: [track(1)] });
    current = 4_000;
    service.saveTracks({ userId: 'u1', guildId: 'g1', name: 'Pop', tracks: [track(1)] });

    assert.deepEqual(service.searchNames({ userId: 'u1', guildId: 'g1', query: '  CHILL ' }), [
      'Chill Rap',
      'Chill Mix',
    ]);
    assert.deepEqual(service.searchNames({ userId: 'u1', guildId: 'g1' }), [
      'Pop',
      'Chill Rap',
      'Rock',
      'Chill Mix',
    ]);
    assert.deepEqual(service.searchNames({ userId: 'u1', guildId: 'g1', query: '' }), [
      'Pop',
      'Chill Rap',
      'Rock',
      'Chill Mix',
    ]);
    assert.deepEqual(service.searchNames({ userId: 'u1', guildId: 'g1', query: 'c', limit: 2 }), [
      'Chill Rap',
      'Rock',
    ]);
    assert.deepEqual(service.searchNames({ userId: 'u1', guildId: 'g1', query: 'zzz' }), []);
    assert.deepEqual(service.searchNames({ userId: 'u1', guildId: 'g1', limit: 0 }), []);
    assert.deepEqual(
      service.searchNames({ userId: 'u1', guildId: 'g1', query: 'rock', limit: 1 }),
      ['Rock'],
    );
  } finally {
    cleanup();
  }
});

test('toggleFavorite: ekler, mevcut parçayı çıkarır, liste boşalınca silinir', () => {
  const { db, cleanup } = createTempDb();
  try {
    const service = createPlaylistService(db, { now: () => 1_000 });
    const first = service.toggleFavorite({ userId: 'u1', guildId: 'g1', track: track(1) });
    assert.deepEqual(first, { added: true, name: 'Favoriler', trackCount: 1 });

    const second = service.toggleFavorite({ userId: 'u1', guildId: 'g1', track: track(2) });
    assert.deepEqual(second, { added: true, name: 'Favoriler', trackCount: 2 });
    const fetched = service.get({ userId: 'u1', guildId: 'g1', name: 'favoriler' });
    assert.equal(fetched.playlist.name, 'Favoriler');
    assert.deepEqual(
      fetched.tracks.map((entry) => entry.uri),
      [track(1).uri, track(2).uri],
    );

    const removed = service.toggleFavorite({ userId: 'u1', guildId: 'g1', track: track(1) });
    assert.deepEqual(removed, { added: false, name: 'Favoriler', trackCount: 1 });
    assert.deepEqual(service.get({ userId: 'u1', guildId: 'g1', name: 'Favoriler' }).tracks, [
      track(2),
    ]);

    const empty = service.toggleFavorite({ userId: 'u1', guildId: 'g1', track: track(2) });
    assert.deepEqual(empty, { added: false, name: 'Favoriler', trackCount: 0 });
    assert.equal(service.get({ userId: 'u1', guildId: 'g1', name: 'Favoriler' }), null);
    assert.equal(playlistCount(db), 0);
    assert.equal(trackCount(db), 0);
  } finally {
    cleanup();
  }
});

test('toggleFavorite: kullanıcı/sunucu izolasyonu ve geçersiz track doğrulaması', () => {
  const { db, cleanup } = createTempDb();
  try {
    const service = createPlaylistService(db, { now: () => 1_000 });
    service.toggleFavorite({ userId: 'u1', guildId: 'g1', track: track(1) });
    assert.equal(service.get({ userId: 'u2', guildId: 'g1', name: 'Favoriler' }), null);
    assert.equal(service.get({ userId: 'u1', guildId: 'g2', name: 'Favoriler' }), null);
    expectValidation(
      () => service.toggleFavorite({ userId: 'u1', guildId: 'g1', track: null }),
      text.errors.playlistTrack,
    );
    expectValidation(
      () => service.toggleFavorite({ userId: 'u1', guildId: 'g1', track: { title: 'x' } }),
      text.errors.playlistTrack,
    );
    expectValidation(
      () => service.toggleFavorite({ userId: 'u1', guildId: 'g1', track: { uri: '   ' } }),
      text.errors.playlistTrack,
    );
  } finally {
    cleanup();
  }
});

test('toggleFavorite: 100 parça sınırında yeni ekleme reddedilir, mevcut çıkarma çalışır', () => {
  const { db, cleanup } = createTempDb();
  try {
    const service = createPlaylistService(db, { now: () => 1_000 });
    service.saveTracks({
      userId: 'u1',
      guildId: 'g1',
      name: 'Favoriler',
      tracks: Array.from({ length: LIMITS.PLAYLIST_TRACKS_MAX }, (_, i) => track(i + 1)),
    });
    expectValidation(
      () =>
        service.toggleFavorite({
          userId: 'u1',
          guildId: 'g1',
          track: track(999),
        }),
      text.errors.playlistLimit,
    );
    assert.equal(
      service.get({ userId: 'u1', guildId: 'g1', name: 'Favoriler' }).tracks.length,
      LIMITS.PLAYLIST_TRACKS_MAX,
    );
    const removed = service.toggleFavorite({ userId: 'u1', guildId: 'g1', track: track(1) });
    assert.deepEqual(removed, {
      added: false,
      name: 'Favoriler',
      trackCount: LIMITS.PLAYLIST_TRACKS_MAX - 1,
    });
  } finally {
    cleanup();
  }
});
