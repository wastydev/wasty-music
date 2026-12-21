import { MessageFlags } from 'discord.js';
import { assertCanControl } from '../utils/permissions.js';
import { createEmbed } from '../ui/embeds.js';
import { respond } from '../core/respond.js';
import { buildNowPlayingEmbed } from '../ui/views.js';
import { nowPlayingComponents } from '../ui/components.js';
import { QueueEmptyError, VoiceError } from '../core/errors.js';

export const match = /^music:filter$/;

async function stoppedReply(interaction, ctx) {
  await interaction.editReply({
    embeds: [createEmbed({ color: 'info', description: ctx.text.music.stopped })],
    components: [],
  });
}

/**
 * Now playing kartındaki filtre seçici (`music:filter`).
 * @param {import('discord.js').Interaction} interaction
 * @param {object} ctx
 */
export async function execute(interaction, ctx) {
  const guildId = interaction.guildId;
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
  if (!ctx.clickGuard.tryAcquire(`${interaction.message?.id}:${interaction.customId}`)) {
    await respond(interaction, {
      embeds: [createEmbed({ color: 'warning', description: ctx.text.errors.slowDown })],
      flags: MessageFlags.Ephemeral,
    });
    return;
  }
  const value = Array.isArray(interaction.values) ? interaction.values[0] : undefined;
  await interaction.deferUpdate();
  await ctx.music.setFilter(guildId, value);
  const snap = ctx.music.getSnapshot(guildId);
  const current = snap?.current;
  if (!current) {
    await stoppedReply(interaction, ctx);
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
