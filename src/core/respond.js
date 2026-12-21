import { MessageFlags } from 'discord.js';

function hasEphemeralFlag(flags) {
  if (!flags) return false;
  if (typeof flags.has === 'function') return flags.has(MessageFlags.Ephemeral);
  return flags === MessageFlags.Ephemeral;
}

function normalizePayload(payload) {
  if (!payload || typeof payload !== 'object') return payload;
  if (!('ephemeral' in payload) && !hasEphemeralFlag(payload.flags)) return payload;
  const result = { ...payload };
  delete result.ephemeral;
  if (payload.ephemeral === true && !hasEphemeralFlag(result.flags)) {
    result.flags = MessageFlags.Ephemeral;
  }
  return result;
}

export async function respond(interaction, payload) {
  const normalized = normalizePayload(payload);
  const method = interaction.deferred ? 'editReply' : interaction.replied ? 'followUp' : 'reply';
  return interaction[method](normalized);
}
