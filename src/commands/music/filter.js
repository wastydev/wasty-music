import { InteractionContextType, SlashCommandBuilder } from 'discord.js';
import { respond } from '../../core/respond.js';
import { FILTER_NAMES } from '../../services/filterService.js';
import { createEmbed } from '../../ui/embeds.js';
import { text } from '../../ui/text.js';

const data = new SlashCommandBuilder()
  .setName('filter')
  .setDescription(text.commands.filter)
  .setContexts(InteractionContextType.Guild)
  .addStringOption((option) =>
    option
      .setName('preset')
      .setDescription(text.commands.options.preset)
      .setRequired(true)
      .setChoices(...FILTER_NAMES.map((name) => ({ name, value: name }))),
  );

export default {
  data,
  category: 'music',
  dj: true,
  async execute(interaction, ctx) {
    const t = ctx.text;
    const preset = interaction.options.getString('preset');
    const result = await ctx.music.setFilter(interaction.guildId, preset);
    const label = t.music.filterLabels[result.filter] ?? result.filter;
    await respond(interaction, {
      embeds: [
        createEmbed({
          description: t.music.filterSet(label),
          color: 'success',
        }),
      ],
    });
  },
};
