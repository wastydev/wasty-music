import { InteractionContextType, SlashCommandBuilder } from 'discord.js';
import { respond } from '../../core/respond.js';
import { createEmbed } from '../../ui/embeds.js';
import { text } from '../../ui/text.js';

const data = new SlashCommandBuilder()
  .setName('stop')
  .setDescription(text.commands.stop)
  .setContexts(InteractionContextType.Guild);

export default {
  data,
  category: 'music',
  dj: true,
  defer: true,
  async execute(interaction, ctx) {
    const t = ctx.text;
    await ctx.music.stop(interaction.guildId);
    await respond(interaction, {
      embeds: [createEmbed({ description: t.music.stopped, color: 'success' })],
    });
  },
};
