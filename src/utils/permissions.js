import { PermissionFlagsBits } from 'discord.js';
import { PermissionError } from '../core/errors.js';

export function canControl(member, settings) {
  if (!settings || !settings.djRoleId) return true;
  if (member?.permissions?.has?.(PermissionFlagsBits.ManageGuild)) return true;
  if (member?.roles?.cache?.has?.(settings.djRoleId)) return true;
  return false;
}

export function assertCanControl(member, settings, text) {
  if (!canControl(member, settings)) {
    throw new PermissionError(text.errors.djOnly);
  }
}
