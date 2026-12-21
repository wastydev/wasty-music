import { InteractionContextType, SlashCommandBuilder } from 'discord.js';
import { respond } from '../../core/respond.js';
import { createEmbed } from '../../ui/embeds.js';
import { text } from '../../ui/text.js';
import { formatTrackLabel } from '../../ui/views.js';

const MAX_AUTOCOMPLETE = 25;
const MAX_OPTION_NAME = 100;

const data = new SlashCommandBuilder()
  .setName('remove')
  .setDescription(text.commands.remove)
  .setContexts(InteractionContextType.Guild)
  .addIntegerOption((option) =>
    option
      .setName('position')
      .setDescription(text.commands.options.position)
      .setRequired(true)
      .setMinValue(1)
      .setAutocomplete(true),
  );

export default {
  data,
  category: 'music',
  dj: true,
  async execute(interaction, ctx) {
    const t = ctx.text;
    const position = interaction.options.getInteger('position');
    const result = await ctx.music.remove(interaction.guildId, position);
    await respond(interaction, {
      embeds: [
        createEmbed({
          description: t.music.removedDone(
            formatTrackLabel(result.removed, t.music.unknownTitle),
            result.remaining,
          ),
          color: 'success',
        }),
      ],
    });
  },
  async autocomplete(interaction, ctx) {
    const t = ctx.text;
    const focused = interaction.options.getFocused(true);
    const rawValue =
      typeof focused === 'object' && focused !== null ? (focused.value ?? '') : (focused ?? '');
    const needle = String(rawValue).toLowerCase();
    const snapshot = ctx.music.getSnapshot(interaction.guildId);
    const upcoming = Array.isArray(snapshot?.upcoming) ? snapshot.upcoming : [];
    const options = [];
    for (let i = 0; i < upcoming.length && options.length < MAX_AUTOCOMPLETE; i++) {
      const track = upcoming[i];
      const label = formatTrackLabel(track, t.music.unknownTitle) ?? '';
      if (needle && !label.toLowerCase().includes(needle)) {
        continue;
      }
      const name = `${i + 1}. ${label}`;
      options.push({
        name: name.length > MAX_OPTION_NAME ? `${name.slice(0, MAX_OPTION_NAME - 1)}…` : name,
        value: String(i + 1),
      });
    }
    await interaction.respond(options);
  },
};
