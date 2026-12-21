import { MessageFlags } from 'discord.js';
import { assertCanControl } from '../utils/permissions.js';
import { createEmbed } from '../ui/embeds.js';
import { respond } from '../core/respond.js';
import { buildNowPlayingEmbed } from '../ui/views.js';
import { nowPlayingComponents } from '../ui/components.js';
import { LIMITS } from '../config/constants.js';
import { QueueEmptyError, VoiceError } from '../core/errors.js';

export const match = /^music:(toggle|skip|stop|loop|shuffle|vol:(down|up))$/;

function stoppedReply(interaction, text) {
  return interaction.editReply({
    embeds: [createEmbed({ color: 'info', description: text.music.stopped })],
    components: [],
  });
}

/**
 * Music kontrol butonları: toggle, skip, stop, loop, shuffle.
 * @param {import('discord.js').Interaction} interaction
 * @param {object} ctx
 */
export async function execute(interaction, ctx) {
  const guildId = interaction.guildId;
  // 1. Doğrulama (defer'den önce): izin + ses kanalı + çalışan parça.
  assertCanControl(interaction.member, ctx.settings.get(guildId), ctx.text);
  const snapshot = ctx.music.getSnapshot(guildId);
  if (!snapshot?.connected || !snapshot?.current) {
    throw new QueueEmptyError(ctx.text.errors.nothingPlaying);
  }
  const memberChannel = interaction.member?.voice?.channel;
  if (!memberChannel) {
    throw new VoiceError(ctx.text.errors.notInVoice);
  }
  if (memberChannel.id !== snapshot.voiceChannelId) {
    throw new VoiceError(ctx.text.errors.wrongVoiceChannel);
  }

  // 2. Tıklama kilidi.
  if (!ctx.clickGuard.tryAcquire(`${interaction.message?.id}:${interaction.customId}`)) {
    await respond(interaction, {
      embeds: [createEmbed({ color: 'warning', description: ctx.text.errors.slowDown })],
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  // 3. Defer (buton güncellemesi).
  await interaction.deferUpdate();

  // 4. Eylem.
  const [, action, direction] = interaction.customId.split(':');
  if (action === 'toggle') {
    if (snapshot.paused) {
      await ctx.music.resume(guildId);
    } else {
      await ctx.music.pause(guildId);
    }
  } else if (action === 'skip') {
    await ctx.music.skip(guildId, 1);
  } else if (action === 'stop') {
    await ctx.music.stop(guildId);
  } else if (action === 'loop') {
    const next = snapshot.loop === 'off' ? 'track' : snapshot.loop === 'track' ? 'queue' : 'off';
    await ctx.music.setLoop(guildId, next);
  } else if (action === 'shuffle') {
    await ctx.music.shuffle(guildId);
  } else if (action === 'vol') {
    const step = direction === 'up' ? 10 : -10;
    const currentVolume = Number.isFinite(snapshot.volume) ? Math.trunc(snapshot.volume) : 0;
    const target = Math.min(LIMITS.VOLUME_MAX, Math.max(LIMITS.VOLUME_MIN, currentVolume + step));
    await ctx.music.setVolume(guildId, target);
  }

  // 5. Son duruma göre buton/kart güncelle.
  const snap = ctx.music.getSnapshot(guildId);
  if (action === 'skip') {
    // Yeni parça varsa servis yeni kartı nowplaying.show ile gönderdi;
    // eski mesajın butonları kapatılır (çift kart yok).
    if (snap?.current) {
      await interaction.editReply({ components: [] });
      return;
    }
    await stoppedReply(interaction, ctx.text);
    return;
  }
  if (action === 'stop') {
    await stoppedReply(interaction, ctx.text);
    return;
  }
  const current = snap?.current;
  if (!current) {
    await stoppedReply(interaction, ctx.text);
    return;
  }
  await interaction.editReply({
    embeds: [buildNowPlayingEmbed({ track: current, snapshot: snap, text: ctx.text })],
    components: nowPlayingComponents({
      paused: snap?.paused,
      loop: snap?.loop,
      filter: snap?.filter,
    }),
  });
}

export default { match, execute };
