import { LIMITS } from '../config/constants.js';
import { buildQueueEmbed } from '../ui/views.js';
import { queuePagerButtons } from '../ui/components.js';

export const match = /^queue:(prev|next|first|last|refresh):(\d+)$/;

/**
 * Kuyruk sayacı butonları: ilk/önceki/yenile/sonraki/son.
 * @param {import('discord.js').Interaction} interaction
 * @param {object} ctx
 */
export async function execute(interaction, ctx) {
  const customIdMatch = match.exec(interaction.customId);
  const action = customIdMatch[1];
  const rawPage = Number(customIdMatch[2]);
  const snap = ctx.music.getSnapshot(interaction.guildId);
  const upcoming = snap?.upcoming ?? [];
  let targetPage = rawPage;
  if (action === 'first') {
    targetPage = 1;
  } else if (action === 'last') {
    targetPage = Math.max(1, Math.ceil(upcoming.length / LIMITS.QUEUE_PAGE_SIZE));
  }
  const built = buildQueueEmbed({
    current: snap?.current,
    upcoming,
    page: targetPage,
    loop: snap?.loop,
    text: ctx.text,
  });
  await interaction.update({
    embeds: [built.embed],
    components: [queuePagerButtons(built.page, built.totalPages)],
  });
}

export default { match, execute };
