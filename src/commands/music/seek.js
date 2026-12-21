import { InteractionContextType, SlashCommandBuilder } from 'discord.js';
import { respond } from '../../core/respond.js';
import { ValidationError } from '../../core/errors.js';
import { createEmbed } from '../../ui/embeds.js';
import { text } from '../../ui/text.js';
import { formatDuration, parseDuration } from '../../utils/format.js';

const data = new SlashCommandBuilder()
  .setName('seek')
  .setDescription(text.commands.seek)
  .setContexts(InteractionContextType.Guild)
  .addStringOption((option) =>
    option.setName('time').setDescription(text.commands.options.time).setRequired(true),
  );

/**
 * Göreli girdi (+30, -15, +1:00) mı? Başındaki +/- işaretini döndürür.
 * @param {string} time
 * @returns {{ sign: 1 | -1, value: string } | null}
 */
function parseRelative(time) {
  const raw = String(time ?? '').trim();
  if (raw.length === 0) {
    return null;
  }
  if (raw.startsWith('+') || raw.startsWith('-')) {
    return { sign: raw.startsWith('-') ? -1 : 1, value: raw.slice(1) };
  }
  return null;
}

export default {
  data,
  category: 'music',
  dj: true,
  defer: true,
  async execute(interaction, ctx) {
    const t = ctx.text;
    const time = interaction.options.getString('time');
    const relative = parseRelative(time);
    let positionMs;
    if (relative) {
      const delta = parseDuration(relative.value);
      if (delta === null) {
        throw new ValidationError(t.errors.invalidDuration);
      }
      const snapshot = ctx.music.getSnapshot(interaction.guildId);
      const base = Number(snapshot?.position);
      const current = Number.isFinite(base) ? base : 0;
      positionMs = current + relative.sign * delta;
      if (positionMs < 0) {
        positionMs = 0;
      }
    } else {
      positionMs = parseDuration(time);
      if (positionMs === null) {
        throw new ValidationError(t.errors.invalidDuration);
      }
    }
    const result = await ctx.music.seek(interaction.guildId, positionMs);
    const position = result?.position ?? positionMs;
    await respond(interaction, {
      embeds: [
        createEmbed({
          description: t.music.seekDone(formatDuration(position)),
          color: 'success',
        }),
      ],
    });
  },
};
