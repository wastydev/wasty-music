import { InteractionContextType, SlashCommandBuilder } from 'discord.js';
import { LIMITS } from '../../config/constants.js';
import { respond } from '../../core/respond.js';
import { createEmbed } from '../../ui/embeds.js';
import { text } from '../../ui/text.js';
import { formatTrackLabel } from '../../ui/views.js';

const data = new SlashCommandBuilder()
  .setName('skip')
  .setDescription(text.commands.skip)
  .setContexts(InteractionContextType.Guild)
  .addIntegerOption((option) =>
    option
      .setName('amount')
      .setDescription(text.commands.options.amount)
      .setRequired(false)
      .setMinValue(1)
      .setMaxValue(LIMITS.SKIP_MAX),
  );

export default {
  data,
  category: 'music',
  dj: true,
  defer: true,
  async execute(interaction, ctx) {
    const t = ctx.text;
    const amount = interaction.options.getInteger('amount') ?? 1;
    const result = await ctx.music.skip(interaction.guildId, amount);
    const next = result?.next ?? null;
    const description = next
      ? t.music.skipNext(formatTrackLabel(next, t.music.unknownTitle))
      : t.music.skipEmpty;
    await respond(interaction, {
      embeds: [
        createEmbed({
          description,
          color: next ? 'success' : 'info',
        }),
      ],
    });
  },
};
