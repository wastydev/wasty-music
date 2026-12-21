import { InteractionContextType, SlashCommandBuilder } from 'discord.js';
import { respond } from '../../core/respond.js';
import { createEmbed } from '../../ui/embeds.js';
import { text } from '../../ui/text.js';

const data = new SlashCommandBuilder()
  .setName('pause')
  .setDescription(text.commands.pause)
  .setContexts(InteractionContextType.Guild);

export default {
  data,
  category: 'music',
  dj: true,
  async execute(interaction, ctx) {
    const t = ctx.text;
    const result = await ctx.music.pause(interaction.guildId);
    const changed = result?.changed === true;
    await respond(interaction, {
      embeds: [
        createEmbed({
          description: changed ? t.music.pauseChanged : t.music.pauseAlready,
          color: changed ? 'success' : 'info',
        }),
      ],
    });
  },
};
