import { InteractionContextType, SlashCommandBuilder } from 'discord.js';
import { respond } from '../../core/respond.js';
import { createEmbed } from '../../ui/embeds.js';
import { text } from '../../ui/text.js';

const data = new SlashCommandBuilder()
  .setName('loop')
  .setDescription(text.commands.loop)
  .setContexts(InteractionContextType.Guild)
  .addStringOption((option) =>
    option
      .setName('mode')
      .setDescription(text.commands.options.mode)
      .setRequired(true)
      .addChoices(
        { name: text.commands.choices.loop.off, value: 'off' },
        { name: text.commands.choices.loop.track, value: 'track' },
        { name: text.commands.choices.loop.queue, value: 'queue' },
      ),
  );

export default {
  data,
  category: 'music',
  dj: true,
  async execute(interaction, ctx) {
    const t = ctx.text;
    const mode = interaction.options.getString('mode');
    const result = await ctx.music.setLoop(interaction.guildId, mode);
    const label = t.music.loopLabels[result.loop] ?? result.loop;
    await respond(interaction, {
      embeds: [
        createEmbed({
          description: t.music.loopSet(label),
          color: 'success',
        }),
      ],
    });
  },
};
