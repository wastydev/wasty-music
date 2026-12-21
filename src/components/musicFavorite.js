import { MessageFlags } from 'discord.js';
import { respond } from '../core/respond.js';
import { createEmbed } from '../ui/embeds.js';
import { text as defaultText } from '../ui/text.js';
import { QueueEmptyError, ValidationError } from '../core/errors.js';

export const match = /^music:fav$/;

/**
 * Now playing kartındaki favori butonu: parçayı kişisel "Favoriler"
 * playlist'ine ekler/çıkarır ve ephemeral onay döner.
 * @param {import('discord.js').Interaction} interaction
 * @param {object} ctx
 */
export async function execute(interaction, ctx) {
  const t = ctx.text ?? defaultText;
  const current = ctx.music.getSnapshot(interaction.guildId)?.current ?? null;
  if (!current) {
    throw new QueueEmptyError(t.errors.nothingPlaying);
  }
  if (typeof ctx.playlists?.toggleFavorite !== 'function') {
    throw new ValidationError(t.errors.generic);
  }
  const userId =
    interaction.user?.id ?? interaction.member?.user?.id ?? interaction.member?.id ?? null;
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const result = ctx.playlists.toggleFavorite({
    userId,
    guildId: interaction.guildId,
    track: current,
  });
  const added = Boolean(result?.added);
  const count = Number(result?.trackCount) || 0;
  const name = result?.name ?? 'Favoriler';
  await respond(interaction, {
    embeds: [
      createEmbed({
        title: added ? t.music.favoriteAddedTitle : t.music.favoriteRemovedTitle,
        description: added
          ? t.music.favoriteAdded(name, count)
          : t.music.favoriteRemoved(name, count),
        color: added ? 'success' : 'info',
      }),
    ],
  });
}

export default { match, execute };
