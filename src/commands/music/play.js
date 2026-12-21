import { InteractionContextType, SlashCommandBuilder } from 'discord.js';
import { respond } from '../../core/respond.js';
import { createEmbed } from '../../ui/embeds.js';
import { text } from '../../ui/text.js';
import { buildQueuedTracksEmbed, buildStartedTrackEmbed } from '../../ui/views.js';

const data = new SlashCommandBuilder()
  .setName('play')
  .setDescription(text.commands.play)
  .setContexts(InteractionContextType.Guild)
  .addStringOption((option) =>
    option
      .setName('query')
      .setDescription(text.commands.options.query)
      .setRequired(true)
      .setMinLength(1),
  )
  .addBooleanOption((option) =>
    option.setName('next').setDescription(text.commands.options.next).setRequired(false),
  );

export default {
  data,
  category: 'music',
  defer: true,
  async execute(interaction, ctx) {
    const t = ctx.text;
    const query = interaction.options.getString('query');
    const next = interaction.options.getBoolean('next') ?? false;
    const result = await ctx.music.play({
      guild: interaction.guild,
      member: interaction.member,
      textChannelId: interaction.channelId,
      query,
      next,
    });
    const added = result?.added ?? 0;
    const skipped = result?.skipped ?? 0;
    const addedTracks = Array.isArray(result?.addedTracks) ? result.addedTracks : [];

    if (result?.startedTrack) {
      await respond(interaction, {
        embeds: [
          buildStartedTrackEmbed({
            track: result.startedTrack,
            queueSize: result?.queueSize ?? 0,
            skipped,
            text: t,
          }),
        ],
      });
      return;
    }

    if (added > 0) {
      await respond(interaction, {
        embeds: [
          buildQueuedTracksEmbed({
            tracks: addedTracks,
            added,
            skipped,
            current: result?.current ?? null,
            queueSize: result?.queueSize ?? 0,
            position: result?.position ?? result?.queueSize,
            text: t,
          }),
        ],
      });
      return;
    }

    const skippedField =
      skipped > 0 ? [{ name: t.common.info, value: t.music.playSkipped(skipped) }] : [];
    await respond(interaction, {
      embeds: [
        createEmbed({
          description: t.music.playNothingAdded,
          fields: skippedField,
          color: 'warning',
        }),
      ],
    });
  },
};
