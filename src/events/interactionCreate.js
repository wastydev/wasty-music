import { Events } from 'discord.js';

export default {
  name: Events.InteractionCreate,
  async execute(interaction, ctx) {
    return ctx.handleInteraction(interaction);
  },
};
