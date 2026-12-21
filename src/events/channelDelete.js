import { Events } from 'discord.js';

export default {
  name: Events.ChannelDelete,
  execute(channel, ctx) {
    if (channel?.guild?.id) {
      ctx.music.handleChannelDeleted(channel.id, channel.guild.id);
    }
  },
};
