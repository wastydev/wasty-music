import { InteractionContextType, SlashCommandBuilder } from 'discord.js';
import { respond } from '../../core/respond.js';
import { nowPlayingComponents } from '../../ui/components.js';
import { text } from '../../ui/text.js';
import { buildNowPlayingEmbed } from '../../ui/views.js';

const data = new SlashCommandBuilder()
  .setName('nowplaying')
  .setDescription(text.commands.nowplaying)
  .setContexts(InteractionContextType.Guild);

export default {
  data,
  category: 'music',
  defer: true,
  ephemeral: true,
  async execute(interaction, ctx) {
    const snapshot = await ctx.music.nowplaying(interaction.guildId);
    const track = snapshot?.current ?? null;
    const embed = buildNowPlayingEmbed({ track, snapshot, text: ctx.text });
    await respond(interaction, {
      embeds: [embed],
      components: nowPlayingComponents({
        paused: snapshot?.paused,
        loop: snapshot?.loop,
        filter: snapshot?.filter,
      }),
    });
    if (typeof ctx.nowplaying?.startEphemeral === 'function') {
      try {
        ctx.nowplaying.startEphemeral({
          interaction,
          guildId: interaction.guildId,
          getSnapshot: (guildId) => ctx.music.getSnapshot(guildId),
          text: ctx.text ?? text,
        });
      } catch (err) {
        ctx.logger?.warn?.(
          { err, guildId: interaction.guildId },
          'Ephemeral now playing yenilemesi başlatılamadı',
        );
      }
    }
  },
};
