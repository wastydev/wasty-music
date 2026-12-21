import { InteractionContextType, SlashCommandBuilder } from 'discord.js';
import { LIMITS } from '../../config/constants.js';
import { respond } from '../../core/respond.js';
import { createEmbed } from '../../ui/embeds.js';
import { text } from '../../ui/text.js';

const data = new SlashCommandBuilder()
  .setName('volume')
  .setDescription(text.commands.volume)
  .setContexts(InteractionContextType.Guild)
  .addIntegerOption((option) =>
    option
      .setName('level')
      .setDescription(text.commands.options.level)
      .setRequired(true)
      .setMinValue(LIMITS.VOLUME_MIN)
      .setMaxValue(LIMITS.VOLUME_MAX),
  );

export default {
  data,
  category: 'music',
  dj: true,
  async execute(interaction, ctx) {
    const t = ctx.text;
    const level = interaction.options.getInteger('level');
    const result = await ctx.music.setVolume(interaction.guildId, level);
    await respond(interaction, {
      embeds: [
        createEmbed({
          description: t.music.volumeSet(result.volume),
          color: 'success',
        }),
      ],
    });
  },
};
