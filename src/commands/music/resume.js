import { InteractionContextType, SlashCommandBuilder } from 'discord.js';
import { respond } from '../../core/respond.js';
import { createEmbed } from '../../ui/embeds.js';
import { text } from '../../ui/text.js';

const data = new SlashCommandBuilder()
  .setName('resume')
  .setDescription(text.commands.resume)
  .setContexts(InteractionContextType.Guild);

export default {
  data,
  category: 'music',
  dj: true,
  async execute(interaction, ctx) {
    const t = ctx.text;
    const result = await ctx.music.resume(interaction.guildId);
    const changed = result?.changed === true;
    await respond(interaction, {
      embeds: [
        createEmbed({
          description: changed ? t.music.resumeChanged : t.music.resumeAlready,
          color: changed ? 'success' : 'info',
        }),
      ],
    });
  },
};
