import { InteractionContextType, SlashCommandBuilder } from 'discord.js';
import { respond } from '../../core/respond.js';
import { text } from '../../ui/text.js';
import { buildQualityEmbed } from '../../ui/views.js';

const data = new SlashCommandBuilder()
  .setName('quality')
  .setDescription(text.commands.quality)
  .setContexts(InteractionContextType.Guild);

export default {
  data,
  category: 'music',
  defer: true,
  async execute(interaction, ctx) {
    const guildId = interaction.guildId;
    const snapshot = ctx.music.getSnapshot(guildId);
    const settingsRow = ctx.settings.get(guildId);
    const channel = snapshot?.voiceChannelId
      ? (interaction.guild?.channels?.cache?.get?.(snapshot.voiceChannelId) ?? null)
      : null;
    let nodeStatus;
    try {
      nodeStatus = await ctx.lavalink.getStatus();
    } catch {
      nodeStatus = { ready: false, nodes: [] };
    }
    const embed = buildQualityEmbed({
      snapshot,
      settings: settingsRow,
      channel,
      nodeStatus,
      text: ctx.text,
    });
    await respond(interaction, { embeds: [embed] });
  },
};
