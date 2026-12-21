import { InteractionContextType, SlashCommandBuilder } from 'discord.js';
import { respond } from '../../core/respond.js';
import { createEmbed } from '../../ui/embeds.js';
import { text } from '../../ui/text.js';

const data = new SlashCommandBuilder()
  .setName('shuffle')
  .setDescription(text.commands.shuffle)
  .setContexts(InteractionContextType.Guild);

export default {
  data,
  category: 'music',
  dj: true,
  async execute(interaction, ctx) {
    const t = ctx.text;
    const result = await ctx.music.shuffle(interaction.guildId);
    await respond(interaction, {
      embeds: [
        createEmbed({
          description: t.music.shuffleDone(result.count),
          color: 'success',
        }),
      ],
    });
  },
};
