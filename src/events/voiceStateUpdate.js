import { Events } from 'discord.js';

export default {
  name: Events.VoiceStateUpdate,
  execute(oldState, newState, ctx) {
    ctx.music.handleVoiceStateUpdate(oldState, newState, ctx.client.user.id);
  },
};
