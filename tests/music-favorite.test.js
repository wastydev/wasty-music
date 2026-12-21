import test from 'node:test';
import assert from 'node:assert/strict';
import { MessageFlags } from 'discord.js';
import musicFavorite from '../src/components/musicFavorite.js';
import { createTempDb } from './helpers/tempDb.js';
import { createPlaylistService } from '../src/services/playlistService.js';
import { createClickGuard } from '../src/utils/clickGuard.js';
import { QueueEmptyError, ValidationError } from '../src/core/errors.js';
import { text } from '../src/ui/text.js';
import { makeInteraction } from './helpers/fakeInteraction.js';

const TRACK = {
  title: 'Favori Şarkı',
  author: 'Artist',
  uri: 'https://example.com/fav',
  duration: 60000,
};

function makeCtx({ playlists, snapshot } = {}) {
  return {
    text,
    music: {
      getSnapshot: () =>
        snapshot ?? {
          connected: true,
          current: TRACK,
        },
    },
    playlists,
    settings: { get: () => ({ djRoleId: null }) },
    clickGuard: createClickGuard(),
    logger: { warn() {} },
  };
}

test('musicFavorite: parçayı Favoriler listesine ekler ve ikinci tıklamada çıkarır', async (t) => {
  const { db, cleanup } = createTempDb();
  t.after(cleanup);
  const playlists = createPlaylistService(db, { now: () => 1_000 });
  const ctx = makeCtx({ playlists });

  const added = makeInteraction({ type: 'button', customId: 'music:fav', userId: 'u1' });
  await musicFavorite.execute(added.interaction, ctx);
  assert.equal(added.deferredReplies.length, 1);
  assert.equal(added.deferredReplies[0].flags, MessageFlags.Ephemeral);
  assert.equal(added.edits.length, 1);
  const addedJson = added.edits[0].embeds[0].toJSON();
  assert.equal(addedJson.title, text.music.favoriteAddedTitle);
  assert.ok(addedJson.description.includes('Favoriler'));
  assert.ok(addedJson.description.includes('1'));
  assert.deepEqual(playlists.get({ userId: 'u1', guildId: 'guild-1', name: 'Favoriler' }).tracks, [
    TRACK,
  ]);

  const removed = makeInteraction({ type: 'button', customId: 'music:fav', userId: 'u1' });
  await musicFavorite.execute(removed.interaction, ctx);
  const removedJson = removed.edits[0].embeds[0].toJSON();
  assert.equal(removedJson.title, text.music.favoriteRemovedTitle);
  assert.ok(removedJson.description.includes('çıkarıldı'));
  assert.equal(playlists.get({ userId: 'u1', guildId: 'guild-1', name: 'Favoriler' }), null);
});

test('musicFavorite: çalan parça yoksa QueueEmptyError, defer edilmez', async () => {
  const { db, cleanup } = createTempDb();
  try {
    const playlists = createPlaylistService(db);
    const ctx = makeCtx({
      playlists,
      snapshot: { connected: false, current: null },
    });
    const f = makeInteraction({ type: 'button', customId: 'music:fav', userId: 'u1' });
    await assert.rejects(musicFavorite.execute(f.interaction, ctx), QueueEmptyError);
    assert.equal(f.deferredReplies.length, 0);
    assert.equal(f.edits.length, 0);
  } finally {
    cleanup();
  }
});

test('musicFavorite: playlist servisi yoksa ValidationError', async () => {
  const ctx = makeCtx({ playlists: null });
  const f = makeInteraction({ type: 'button', customId: 'music:fav', userId: 'u1' });
  await assert.rejects(musicFavorite.execute(f.interaction, ctx), ValidationError);
  assert.equal(f.deferredReplies.length, 0);
});
