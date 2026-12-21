import { Events } from 'discord.js';

export default {
  name: Events.ClientReady,
  once: true,
  async execute(client, ctx) {
    ctx.logger.info(
      {
        user: client?.user?.tag ?? client?.user?.id ?? null,
        guilds: client?.guilds?.cache?.size ?? 0,
      },
      'Bot hazır',
    );
    const result = await ctx.music.onClientReady(client);
    ctx.logger.info(
      { restored: result?.restored ?? [], failed: result?.failed ?? [] },
      '24/7 oturumları geri yüklendi',
    );
  },
};
