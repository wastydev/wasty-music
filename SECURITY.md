# Güvenlik

## Desteklenen sürüm

En son etiketlenmiş sürüm güvenlik düzeltmelerini alır (`package.json` sürümü ve git tag).

## Hassas veri kuralları

- `DISCORD_TOKEN` ve `LAVALINK_PASSWORD` yalnız `.env` dosyasında tutulur; repoya, loglara veya embed'lere yazılmaz.
- Kullanıcı tarafından verilen URL'ler yalnız `https:` kabul edilir; çözümlemeden önce DNS doğrulaması yapılır (`verifyPublicUrl`).
- Lavalink yalnız `127.0.0.1:2333` üzerinden dinler; `sources.http` varsayılan olarak kapalıdır.
- Hata yanıtları kullanıcıya teknik detay (stack, `err.message`) sızdırmaz; ayrıntılar sunucu loglarında kalır.
- Yedek dosyaları `backups/` altında git dışında tutulur; `npm run backup` doğrulamalı yedek üretir.

## Açık bildirimi

Güvenlik açığı fark ederseniz public issue açmak yerine depo sahibine özel kanaldan bildirin.
