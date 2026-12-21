import { InteractionContextType, SlashCommandBuilder } from 'discord.js';
import { LIMITS } from '../../config/constants.js';
import { respond } from '../../core/respond.js';
import { queuePagerButtons } from '../../ui/components.js';
import { text } from '../../ui/text.js';
import { buildQueueEmbed } from '../../ui/views.js';

const data = new SlashCommandBuilder()
  .setName('queue')
  .setDescription(text.commands.queue)
  .setContexts(InteractionContextType.Guild)
  .addIntegerOption((option) =>
    option
      .setName('page')
      .setDescription(text.commands.options.page)
      .setRequired(false)
      .setMinValue(1),
  );

export default {
  data,
  category: 'music',
  async execute(interaction, ctx) {
    const snapshot = ctx.music.getSnapshot(interaction.guildId);
    const built = buildQueueEmbed({
      current: snapshot?.current ?? null,
      upcoming: snapshot?.upcoming ?? [],
      page: interaction.options.getInteger('page') ?? 1,
      pageSize: LIMITS.QUEUE_PAGE_SIZE,
      loop: snapshot?.loop,
      text: ctx.text,
    });
    await respond(interaction, {
      embeds: [built.embed],
      components: [queuePagerButtons(built.page, built.totalPages)],
    });
  },
};
