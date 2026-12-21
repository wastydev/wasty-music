import { InteractionContextType, PermissionFlagsBits, SlashCommandBuilder } from 'discord.js';
import { PermissionError } from '../../core/errors.js';
import { collectHealth } from '../../core/health.js';
import { respond } from '../../core/respond.js';
import { createEmbed } from '../../ui/embeds.js';
import { text } from '../../ui/text.js';
import { formatDuration } from '../../utils/format.js';

const data = new SlashCommandBuilder()
  .setName('health')
  .setDescription(text.commands.health)
  .setContexts(InteractionContextType.Guild);

function isAuthorized(interaction, ctx) {
  if (interaction.memberPermissions?.has?.(PermissionFlagsBits.ManageGuild)) {
    return true;
  }
  const ownerIds = Array.isArray(ctx.config?.ownerIds) ? ctx.config.ownerIds : [];
  return ownerIds.includes(interaction.user?.id);
}

function healthFields(health, t) {
  return [
    { name: t.health.uptime, value: formatDuration(health.uptimeSec * 1000), inline: true },
    { name: t.health.memory, value: t.health.memoryValue(health.memoryMb), inline: true },
    {
      name: t.health.database,
      value: health.dbOk ? t.health.ok : t.health.fail,
      inline: true,
    },
    {
      name: t.health.migrations,
      value: t.health.migrationValue(health.migrations.applied, health.migrations.total),
      inline: true,
    },
    {
      name: t.health.lavalink,
      value: t.health.lavalinkValue(health.lavalink.ready, health.lavalink.nodes.length),
      inline: true,
    },
    { name: t.health.guilds, value: String(health.connectedGuilds), inline: true },
    { name: t.health.activeTracks, value: String(health.activeTracks), inline: true },
    { name: t.health.queuedTracks, value: String(health.queuedTracks), inline: true },
  ];
}

export default {
  data,
  category: 'general',
  ephemeral: true,
  defer: true,
  async execute(interaction, ctx) {
    const t = ctx.text ?? text;
    if (!isAuthorized(interaction, ctx)) {
      throw new PermissionError(t.errors.forbidden);
    }
    const health = await collectHealth({
      db: ctx.db,
      config: ctx.config,
      lavalink: ctx.lavalink,
      music: ctx.music,
      startedAt: ctx.startedAt,
    });
    await respond(interaction, {
      embeds: [
        createEmbed({
          title: t.health.title,
          fields: healthFields(health, t),
          color: health.dbOk ? 'primary' : 'danger',
        }),
      ],
    });
  },
};
