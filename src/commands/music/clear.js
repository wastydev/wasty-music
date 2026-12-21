import { InteractionContextType, SlashCommandBuilder } from 'discord.js';
import { respond } from '../../core/respond.js';
import { createEmbed } from '../../ui/embeds.js';
import { text } from '../../ui/text.js';

const data = new SlashCommandBuilder()
  .setName('clear')
  .setDescription(text.commands.clear)
  .setContexts(InteractionContextType.Guild);

export default {
  data,
  category: 'music',
  dj: true,
  async execute(interaction, ctx) {
    const t = ctx.text;
    const result = await ctx.music.clear(interaction.guildId);
    const cleared = result?.cleared ?? 0;
    await respond(interaction, {
      embeds: [
        createEmbed({
          description: t.music.clearedDone(cleared),
          color: cleared > 0 ? 'success' : 'info',
        }),
      ],
    });
  },
};
