# Wasty Music

Wasty Music, Discord'da yüksek ses kalitesiyle müzik çalmak için yazılmış bağımsız bir müzik botudur:
kuyruk yönetimi, ses filtreleri, kişisel çalma listeleri ve sunucu bazlı ayarlar içerir. Node.js 22+
(ESM), `discord.js` v14, Shoukaku 4 ve ayrı bir Lavalink 4 süreci üzerine kuruludur; kalıcı veriler
SQLite'ta (WAL + sürümlü migration) tutulur.

- **Sürüm:** v1.0.0
- **Çalışma şekli:** Komutlar yalnızca sunucularda çalışır; bot süreci ses kodlamaz, sesi Lavalink 48
  kHz stereo Opus kalite 10 ile kodlayıp Discord'a gönderir.

## Özellikler

- Kuyruk: sıra, loop (`off`/`track`/`queue`), shuffle, remove (autocomplete), clear, skip (1–50),
  göreli seek (`+30`/`-15`), `/play next:true` ile sıraya öne ekleme; sayfalı kuyruk (`/queue`,
  toplam süre özeti; ilk/önceki/yenile/sonraki/son sayfa butonları) ve üç satırlı, canlı ilerleyen
  now-playing kartı (10 sn'lik güncelleme, pozisyon interpolasyonu, Discord `<t:...:R>` bitiş
  sayacı, loop butonunda aktif mod, isteyen kişi). Kartta kontrol butonlarının yanında ses
  `-10`/`+10` ve favori butonu ile 12 presetli filtre seçici bulunur; `/nowplaying` yanıtı
  ephemeral olarak en fazla 14 dakika boyunca 10 saniyede bir güncellenir ve durdurulunca
  zamanlayıcısı temizlenir.
- Ses seviyesi 0–150 (varsayılan 80) ve 12 filtre preseti (`off` dahil).
- YouTube (Opus akış), SoundCloud, LavaSrc Spotify/Apple Music mirror; opsiyonel Deezer ve opsiyonel
  HTTP kaynağı (varsayılan kapalı).
- Kanal boost'una göre otomatik maksimum bitrate (`max_bitrate`, varsayılan açık) ve şeffaf `/quality`
  raporu.
- Kişisel çalma listeleri (`/playlist save|play|list|delete`, `name` autocomplete); now-playing
  kartındaki favori butonu çalan parçayı kişisel `Favoriler` listesine ekler/çıkarır (üst sınır
  100 parça, liste boşalınca silinir).
- Sunucu ayarları: DJ rolü, 24/7 kanal, varsayılan ses, otomatik maksimum bitrate.
- 24/7 modu, boş kanalda 60 saniye sonra ayrılma, yeniden başlatmada 24/7 kanallarına dönme.
- Merkezi hata sınırı, kullanıcı dostu Türkçe mesajlar (`src/ui/text.js`), tüm embed'lerde
  `Wasty Music` footer'ı.
- Operasyon araçları: `npm run doctor` (teşhis), `npm run backup` (WAL-güvenli yedek), `npm run check`
  (lint + biçim + testler).

## Mimari

Bot; ince komutlar → servisler → veri katmanı olarak ayrılmıştır. İş mantığı komut dosyalarına
gömülmez; kalıcı davranış servislerde, tekrar kullanılan sunum yardımcıları `ui/` ve `utils/`
altında yaşar.

**Veri akışı:** Etkileşim → `interactionCreate` router'ı (guild guard → izin/DJ kontrolü → hata
sınırı) → ince slash komut → `musicService` → (`integrations/lavalink.js` + `queueService` +
`settingsService` + `playlistService` + `voiceService`) → `ui/` embed/buton → yanıt. Lavalink
`end`/`exception`/`stuck`/`closed` olayları `musicService`'e bağlanır; `end` yalnız
`finished`/`loadFailed` için sonraki parçaya geçer, bayat `trackId` olayları yok sayılır.
`/play` ve `/playlist play` URL doğrulaması, DNS public adres kontrolü ve Lavalink `resolve`
çağrıları guild kilidi dışında yapılır.

**Veri modeli (`src/database/migrations/001_init.sql`):**

- `schema_migrations(version, name, applied_at)` — migration runner tarafından yönetilir.
- `guild_settings(guild_id, dj_role_id, stay_247, stay_channel_id, default_volume, max_bitrate, updated_at)`
- `playlists(id, user_id, guild_id, name, created_at, updated_at)` — `UNIQUE(user_id, guild_id, name)`.
- `playlist_tracks(playlist_id, position, title, author, uri, duration)` — playlist silinince
  `ON DELETE CASCADE` ile temizlenir.

### Klasör yapısı

```text
.
├─ src/
│  ├─ index.js                 ince giriş noktası (dotenv, sinyal/çıkış yönetimi)
│  ├─ app.js                   buildApp(): config → DB/migrate → istemci → servisler → yükleyiciler
│  ├─ config/                  config.js (fail-fast env), constants.js (LIMITS)
│  ├─ core/                    errors, logger, respond, client, health
│  ├─ commands/
│  │  ├─ general/              help, ping, health
│  │  └─ music/                19 müzik komutu
│  ├─ components/              musicControls.js, musicFilter.js, musicFavorite.js, queuePager.js
│  ├─ events/                  ready, interactionCreate, voiceStateUpdate, channelDelete
│  ├─ handlers/                commandHandler, eventHandler, componentHandler, interactionRouter, deployCommands
│  ├─ integrations/            lavalink.js (Shoukaku adaptörü), nowplayingUi.js
│  ├─ services/                queue, filter, settings, playlist, voice, music
│  ├─ ui/                      text.js (Türkçe metinler), embeds, components, views
│  ├─ utils/                   backup, doctor, format, query (SSRF filtresi), permissions, clickGuard
│  └─ database/                db.js, migrate.js, migrations/001_init.sql
├─ scripts/                    deploy-commands.js, doctor.js, backup-db.js, build-youtube-plugin.sh
├─ tests/                      node:test; Discord/Lavalink/Java gerektirmez (helpers/ sahte adaptörler)
├─ lavalink/                   application.example.yml, logback.xml
├─ ecosystem.config.cjs        PM2: music-bot
├─ ecosystem.lavalink.config.cjs  PM2: music-lavalink
├─ .env.example                yalnız anahtar adları (değer içermez)
└─ LICENSE                     MIT
```

## Ses kalitesi

| Katman                | Ayar                                                                                                                                                                                                                                                                 |
| --------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Lavalink encoder      | `opusEncodingQuality: 10`, `resamplingQuality: HIGH`, 48 kHz stereo                                                                                                                                                                                                  |
| Tampon                | `bufferDurationMs: 400`, `frameBufferDurationMs: 5000`                                                                                                                                                                                                               |
| Discord kanal bitrate | `max_bitrate` (otomatik maksimum bitrate, varsayılan `1` = açık): boost 0 → 96 kbps, 1 → 128 kbps, 2 → 256 kbps, 3 → 384 kbps. Botun `ManageChannels` izni yoksa atlanır; yalnızca artırır, düşürmez                                                                 |
| Kaynaklar             | youtube-source (`ANDROID_VR` + `TV` istemcileri, OAuth TV+VR ile; Opus akış), SoundCloud, LavaSrc Spotify/Apple Music mirror (ses YouTube'dan alınır), opsiyonel Deezer (ARL zorunlu, varsayılan kapalı), opsiyonel HTTP kaynağı (`sources.http`, varsayılan kapalı) |
| Ses seviyesi          | 0–150 (varsayılan 80) doğrudan Lavalink player `volume` yüzdesidir (`80 → 80`, `150 → 150`; ×10 yok). `setFilterVolume`/`filters.volume` kullanılmaz                                                                                                                 |
| Filtreler             | `off`, `bassboost`, `pop`, `rock`, `soft`, `nightcore`, `vaporwave`, `8d`, `karaoke`, `tremolo`, `vibrato`, `lowpass` (12 preset). Her preset tam `FilterOptions` gönderir; `off` `{}` ile `clearFilters()` sıfırlar; filtre uygulamak ses seviyesine dokunmaz       |
| Görünürlük            | `/quality`: kanal bitrate, boost, hedef bitrate, otomatik bitrate durumu, filtre, ses, node ping ve "Opus 48 kHz stereo · kalite 10"                                                                                                                                 |

### Dürüst sınırlar

- **Boost 0 kanalda Discord 96 kbps üstüne izin vermez.** Bot bu sınırı aşamaz; `/quality` gerçek
  durumu gösterir.
- **Spotify için ücretsiz Spotify Developer app bilgileri gerekir** (`SPOTIFY_CLIENT_ID`,
  `SPOTIFY_CLIENT_SECRET`). Bu bilgiler verilmezse Spotify kaynağı kapalıdır ve Spotify linkleri
  çözülemez; bu bir hata değil, dokümante edilmiş sınırdır. Spotify sesi doğrudan Spotify'dan değil,
  LavaSrc mirror'ı üzerinden YouTube'dan alınır.
- **Deezer opsiyoneldir ve varsayılan kapalıdır;** LavaSrc 4'te `DEEZER_ARL` zorunludur.
- **Tidal/Qobuz v1 kapsamı dışındadır** (`application.example.yml` içinde kapalı kalır).
- **`sources.http` varsayılan olarak kapalıdır** (`http: false`). Açılırsa Lavalink kullanıcı
  URL'lerini kendi sürecinde çözer ve HTTP yönlendirmelerini izleyebilir; bu SSRF/redirect riski
  taşır. Açmak gerekirse VPS egress kısıtı (özel/link-local aralıklara ve metadata uç noktasına
  çıkışı engelleme) gerekir. Kaynak kapalıyken FLAC/WAV/ALAC gibi doğrudan HTTP linkleri
  desteklenmez.
- **YouTube için OAuth zorunludur.** youtube-source resmi 1.18.2 sürümü Android VR OAuth akışını
  içermediğinden `scripts/build-youtube-plugin.sh` ile upstream main'deki düzeltmeden (commit
  `7e11ffa`, PR #258) derlenen `youtube-plugin-1.18.2.jar` kullanılır. `plugins.youtube.oauth.enabled: true`
  ile iki ayrı refresh token gerekir: **TV** (`oauth.tv.refreshToken` → `YOUTUBE_TV_REFRESH_TOKEN`)
  ve **Android VR** (`oauth.vr.refreshToken` → `YOUTUBE_VR_REFRESH_TOKEN`). Token'lar cihaz-kodu
  akışıyla burner bir Google hesabından alınır (ana hesap kullanılmamalıdır). Token'lar geçersiz
  olursa veya Google istemci kurallarını değiştirirse YouTube oynatma durabilir; bu, YouTube
  tarafındaki bir sınırdır. poToken/bgutil sunucusu bu akışta gerekmez.
- **DNS kontrolü resolve öncesidir.** `verifyPublicUrl` hostname'i bot tarafında çözer ve özel/reserved
  adresleri reddeder; Lavalink URL'yi kendi sürecinde yeniden çözebilir (TOCTOU/DNS rebinding). Bu
  nedenle `sources.http` kapalıdır.
- **Komutlar yalnızca sunucularda çalışır** (`InteractionContextType.Guild` + router guild guard;
  DM'de "Bu komut yalnızca sunucularda." hatası döner).
- **Yerel dosyalar desteklenmez** (`sources.local: false`); ses kodlaması tamamen Lavalink'tedir, bot
  sürecinde `ffmpeg` veya `@discordjs/opus` yoktur.

## Gereksinimler

- Node.js `>=22.13.0` (ESM, `node:test`)
- Java 21 (Lavalink 4.3.0 çalışma zamanı; YouTube plugin'ini derlemek için JDK 21 gerekir)
- PM2 (VPS'te süreç yönetimi için)
- `git` + internet erişimi (YouTube plugin derlemesi ve Lavalink/eklenti jar'ları ilk kurulumda)

## Kurulum

### 1. Bağımlılıklar

```bash
npm ci
```

### 2. Ortam dosyası

`.env.example` dosyasını `.env` olarak kopyalayın ve değerleri doldurun. Gerçek değerleri
`.env.example` dosyasına veya repoya yazmayın; `.env` `.gitignore` içindedir.

| Anahtar                                      | Zorunlu | Açıklama                                                                                                                      |
| -------------------------------------------- | ------- | ----------------------------------------------------------------------------------------------------------------------------- |
| `DISCORD_TOKEN`                              | evet    | Bot token'ı                                                                                                                   |
| `CLIENT_ID`                                  | evet    | Discord uygulama (snowflake) kimliği                                                                                          |
| `DEV_GUILD_ID`                               | hayır   | Tanımlıysa `npm run deploy:commands` komutları bu guild'e dağıtır; yoksa global dağıtım yapılır                               |
| `BOT_OWNER_IDS`                              | hayır   | Virgülle ayrılmış snowflake listesi; bu kullanıcılar `/health` komutunu kullanabilir                                          |
| `LAVALINK_HOST`                              | hayır   | Varsayılan `127.0.0.1`                                                                                                        |
| `LAVALINK_PORT`                              | hayır   | Varsayılan `2333` (1–65535)                                                                                                   |
| `LAVALINK_PASSWORD`                          | evet    | Lavalink sunucu şifresi; güçlü rastgele bir değer seçin. `application.yml` içindeki `${LAVALINK_PASSWORD}` ile aynı olmalıdır |
| `LAVALINK_NODE_NAME`                         | hayır   | Varsayılan `music-lavalink`                                                                                                   |
| `DB_PATH`                                    | hayır   | Varsayılan `data/bot.db`                                                                                                      |
| `LOG_LEVEL`                                  | hayır   | `debug`, `info`, `warn` veya `error`; varsayılan `info`                                                                       |
| `SPOTIFY_CLIENT_ID`, `SPOTIFY_CLIENT_SECRET` | hayır   | Spotify kaynağı için ücretsiz Spotify Developer app bilgileri; Lavalink sürecinin ortamında bulunmalıdır                      |
| `DEEZER_ARL`                                 | hayır   | Deezer kaynağı açılırsa gerekir; kaynak varsayılan kapalıdır                                                                  |
| `BACKUP_DIR`                                 | hayır   | `npm run backup` hedef klasörü; varsayılan `backups`                                                                          |

`loadConfig` eksik, boş veya örnek/yer tutucu değerlerde botu başlatmayı reddeder (fail-fast).

### 3. Lavalink

1. `lavalink/application.example.yml` dosyasını `lavalink/application.yml` olarak kopyalayın. Gerçek
   dosya `.gitignore` içindedir.
2. **Lavalink 4.3.0 `Lavalink.jar` repoda yoktur** (`.gitignore`'da). Lavalink'in resmi GitHub
   sürüm sayfasından (`lavalink-devs/Lavalink` releases) 4.3.0 sürümündeki `Lavalink.jar` dosyasını
   indirip `lavalink/Lavalink.jar` olarak koyun.
3. Eklentiler: `application.yml` içindeki `lavalink.plugins` listesi **LavaSrc 4.8.3** ve
   **youtube-source 1.18.2** bağımlılıklarını içerir; `pluginsDir: ./plugins` nedeniyle ilk açılışta
   Lavalink bu jar'ları `lavalink/plugins/` altına indirir (internet erişimi gerekir).
   **YouTube için:** resmi 1.18.2 jar'ı Android VR OAuth içermediğinden plugin'i upstream main'deki
   düzeltmeyle (commit `7e11ffa`) derleyin; bu, `lavalink/plugins/youtube-plugin-1.18.2.jar`
   dosyasını oluşturur ve Lavalink yerel jar'ı kullanır:

   ```bash
   bash scripts/build-youtube-plugin.sh
   ```

   Script `git`, JDK 21 (`javac`) ve Gradle/Maven indirmeleri için internet erişimi ister.
   `lavalink/plugins/` git dışındadır.

4. `application.yml` içindeki `${LAVALINK_PASSWORD}`, `${SPOTIFY_CLIENT_ID:}`,
   `${SPOTIFY_CLIENT_SECRET:}`, `${DEEZER_ARL:}`, `${YOUTUBE_TV_REFRESH_TOKEN:}` ve
   `${YOUTUBE_VR_REFRESH_TOKEN:}` yer tutucuları Lavalink sürecinin ortam değişkenlerinden
   çözülür; Lavalink `.env` dosyasını otomatik okumaz (`.env` bot tarafında `dotenv` ile okunur).
   Gerçek değerleri `application.yml` dosyasına yazmak yerine Lavalink sürecini başlatmadan önce
   ortam değişkenlerini kabuğa aktarın:

   ```bash
   set -a; . ./.env; set +a
   ```

   (İlgili değerleri `export` ile tek tek kabuğa vermek de aynı sonucu verir.) Ardından Lavalink
   sürecini başlatın: `pm2 start ecosystem.lavalink.config.cjs`. Süreç zaten çalışıyorsa ortamı
   yenilemek için `pm2 restart ecosystem.lavalink.config.cjs --update-env` kullanın; ortam
   gelmeden başlatılmış bir süreçte `application.yml` içindeki `${LAVALINK_PASSWORD}` literal
   kalmışsa süreci `pm2 delete music-lavalink` ile silip yeni ortamla yeniden başlatın.

5. **YouTube OAuth (TV + Android VR):** YouTube oynatma için iki ayrı refresh token gerekir.
   `application.example.yml` içinde `oauth.enabled: true` ve `oauth.tv` / `oauth.vr` bölümleri
   hazırdır. Token'ları almak için:

   1. İlk açılışta `YOUTUBE_TV_REFRESH_TOKEN` ve `YOUTUBE_VR_REFRESH_TOKEN` boş kalsın (örnek
      dosyadaki `${...:}` yer tutucuları boş çözülür). Lavalink'i başlatın.
   2. `pm2 logs music-lavalink` (veya `lavalink` log dosyası) çıktısında iki kod satırı görünür:
      `OAUTH INTEGRATION (TV): ... enter code XXXX` ve `OAUTH INTEGRATION (VR): ... enter code YYYY`.
   3. Tarayıcıda `https://www.google.com/device` adresini açın, **ana hesabınızı değil burner bir
      Google hesabını kullanın**, kodları girin ve onaylayın.
   4. Loglarda `OAUTH INTEGRATION (TV|VR): Token retrieved successfully ... (1//...)` satırı düşer;
      TV token'ını `YOUTUBE_TV_REFRESH_TOKEN`, VR token'ını `YOUTUBE_VR_REFRESH_TOKEN` olarak
      `.env` dosyasına yazın.
   5. Ortamı yenileyip Lavalink'i yeniden başlatın (`pm2 restart ecosystem.lavalink.config.cjs
--update-env`). Bir sonraki açılışta loglarda `YouTube access token refreshed successfully`
      görünür; oynatma OAuth üzerinden çalışır. Token'lar parola gibi saklanır; commit edilmez ve
      sürekli DEBUG log açık bırakılmaz (debug logları erişim token'ını yazabilir).

6. `application.example.yml` varsayılanları: `server.address: 127.0.0.1`, `port: 2333`,
   `sources.http: false`, `sources.local: false`, Deezer/Tidal/Qobuz kapalı, YouTube istemcileri
   `ANDROID_VR` + `TV`, OAuth açık, `opusEncodingQuality: 10`, `resamplingQuality: HIGH`.

### 4. Komutları dağıtma

```bash
npm run deploy:commands
```

`DEV_GUILD_ID` tanımlıysa komutlar o sunucuya (geliştirme), tanımlı değilse global olarak dağıtılır.
Script `.env` değerlerini doğrular; eksik/geçersiz yapılandırmada çalışmayı reddeder.

### 5. Çalıştırma

Geliştirmede:

```bash
npm start
```

VPS'te PM2 ile (ayrıntılar için [PM2 ve RAM bütçesi](#pm2-ve-ram-bütçesi)):

```bash
pm2 start ecosystem.lavalink.config.cjs
pm2 start ecosystem.config.cjs
```

Önce Lavalink'in ortam değişkenleri kabuk ortamında hazır olmalıdır (yukarıdaki 4. adım); bot
tarafı `.env` dosyasını `dotenv` ile okur.

## Komutlar

Toplam 22 komut vardır; tümü yalnızca sunucularda çalışır. Komut ve seçenek adları İngilizcedir,
açıklamalar ve yanıtlar Türkçedir.

| Komut                                         | Yetki                    | Açıklama                                                                                               |
| --------------------------------------------- | ------------------------ | ------------------------------------------------------------------------------------------------------ |
| `/play <query> [next]`                        | herkes                   | URL veya arama; ses kanalına katılır, kuyruğa ekler, gerekirse başlatır; `next:true` sıraya öne ekler  |
| `/pause`                                      | DJ                       | Çalmayı duraklatır                                                                                     |
| `/resume`                                     | DJ                       | Çalmayı sürdürür                                                                                       |
| `/skip [amount]`                              | DJ                       | Sıradaki 1–50 parçayı atlar                                                                            |
| `/stop`                                       | DJ                       | Çalmayı durdurur, kuyruğu ve loop'u sıfırlar                                                           |
| `/seek <time>`                                | DJ                       | `mm:ss`, `hh:mm:ss`, saniye veya göreli (`+30`, `-15`, `+1:00`) değere atlar; canlı yayında reddedilir |
| `/volume <level>`                             | DJ                       | Ses seviyesini ayarlar (0–150)                                                                         |
| `/loop <mode>`                                | DJ                       | Tekrar modunu değiştirir (`off`, `track`, `queue`)                                                     |
| `/shuffle`                                    | DJ                       | Sırayı karıştırır (çalan parça sabit kalır)                                                            |
| `/remove <position>`                          | DJ                       | Sıradan 1 tabanlı parçayı çıkarır (parça adıyla autocomplete)                                          |
| `/clear`                                      | DJ                       | Sırayı temizler (çalan parça devam eder)                                                               |
| `/nowplaying`                                 | herkes                   | Şu an çalan kartı ve butonlarını gösterir                                                              |
| `/queue [page]`                               | herkes                   | Kuyruğu sayfa sayfa listeler (10 parça/sayfa, toplam süre, butonlu pager)                              |
| `/filter <preset>`                            | DJ                       | Filtre presetini uygular (`off` dahil 12 preset)                                                       |
| `/quality`                                    | herkes                   | Ses kalitesi raporunu gösterir                                                                         |
| `/playlist save\|play\|list\|delete`          | herkes (kişisel)         | Kişisel çalma listelerini yönetir; `name` için autocomplete vardır                                     |
| `/247 [off]`                                  | ManageGuild              | 24/7 modunu açar (kanal, komutu kullananın o anki ses kanalıdır) veya `off` ile kapatır                |
| `/dj [role]`                                  | ManageGuild              | DJ rolünü atar; `role` verilmezse DJ rolünü kaldırır                                                   |
| `/settings view\|default-volume\|max-bitrate` | ManageGuild              | Sunucu ayarlarını görüntüler/düzenler                                                                  |
| `/help`                                       | herkes                   | Komut listesini gösterir                                                                               |
| `/ping`                                       | herkes                   | Bot gecikmesini ve çalışma süresini gösterir                                                           |
| `/health`                                     | ManageGuild / bot sahibi | Ephemeral sağlık özetini gösterir (uptime, DB/migration, node, player/kuyruk sayıları)                 |

### DJ rolü kuralı

`guild_settings.dj_role_id` tanımlıysa kontrol komutları (`DJ` yetkili satırlar) `ManageGuild` izni
veya DJ rolü ister. DJ rolü tanımlı değilse herkes bu komutları kullanabilir. `/dj <role>` ile rol
atanır, `/dj` (rolsüz) ile kaldırılır.

Now-playing kartındaki butonlar (`music:toggle`, `music:skip`, `music:stop`, `music:loop`,
`music:shuffle`, `music:vol:down`, `music:vol:up`, `music:fav`) ve filtre seçici (`music:filter`)
da DJ kuralına tabidir ve kullanıcının botla aynı ses kanalında olmasını ister; yetki/kanal
hatasında ephemeral uyarı döner. Favori butonu kişiseldir ve ephemeral onay verir. Butonlarda kısa
çift tıklama kilidi vardır.

## 24/7 ve boş kanal davranışı

- `/247` (ManageGuild), 24/7 modunu komutu kullananın bulunduğu ses kanalında açar; komut kullanıcısı
  ses kanalında değilse hata döner. `/247 off:true` modu kapatır. Açma sırasında kanala bağlanma
  başarısız olursa `stay_247`/`stay_channel_id` ayarları önceki değerine geri alınır ve hata döner.
- 24/7 kapalıyken kanal boşalırsa bot 60 saniye sonra kanaldan ayrılır; bu süre içinde insan
  katılırsa sayaç iptal edilir.
- 24/7 açıkken bot kanalda bekler.
- Yeniden başlatmada `stay_247` açık ve kanalı hâlâ duran sunucuların ses kanallarına otomatik
  bağlanılır; kuyruk bellekte tutulduğu için sıfırdan başlar.
- Bot kanaldan atılır veya kanal silinirse kuyruk temizlenir, player yok edilir; 24/7 ayarı korunur
  ve otomatik yeniden bağlanma denenmez (yeniden başlatmada dönülür).
- Bot başka bir kanala taşınırsa `voiceChannelId` güncellenir ve ses kalitesi yeni kanala uygulanır.
- Kullanıcı ses kanalında değilse, canlı (Stage) kanaldaysa veya bot başka bir kanaldaysa hata
  döner; bot hiç kanalda değilse kullanıcının kanalına katılır.

## Limitler

Değerler `src/config/constants.js` içindeki `LIMITS` sabitlerinden gelir:

| Ayar                                                | Değer                                                        |
| --------------------------------------------------- | ------------------------------------------------------------ |
| Kuyruk üst sınırı (`QUEUE_MAX`)                     | 500 parça (sığan kadar eklenir, kalan atlanır ve raporlanır) |
| Kuyruk sayfa boyutu (`QUEUE_PAGE_SIZE`)             | 10 parça                                                     |
| `/skip` üst sınırı (`SKIP_MAX`)                     | 50                                                           |
| Kullanıcı başına playlist (`PLAYLIST_MAX_PER_USER`) | 20                                                           |
| Playlist başına parça (`PLAYLIST_TRACKS_MAX`)       | 100 (aşan kısım kaydedilmez ve raporlanır)                   |
| Playlist adı (`PLAYLIST_NAME_MAX`)                  | 1–32 karakter (trim sonrası)                                 |
| Ses seviyesi (`VOLUME_MIN`–`VOLUME_MAX`)            | 0–150, varsayılan 80 (`VOLUME_DEFAULT`)                      |
| Boş kanal bekleme (`EMPTY_LEAVE_MS`)                | 60 saniye                                                    |
| Buton çift tıklama kilidi (`CLICK_LOCK_MS`)         | 1,5 saniye                                                   |

Playlist kuralları: aynı adla kaydetmek mevcut playlist'i parçalarıyla değiştirir; playlist'ler
`user_id + guild_id` ile izole edilir; sahiplik kontrolleri uygulama tarafında yapılır.
`/playlist save` çalan parçayı ve sıradaki parçaları kaydeder.

## Güvenlik

- **Sırlar repoda değil:** `.env`, `data/`, `logs/`, `backups/`, gerçek `lavalink/application.yml`,
  `lavalink/plugins/` ve `lavalink/Lavalink.jar` `.gitignore` içindedir. Repoda yalnız
  `.env.example` (değersiz anahtar adları) ve `lavalink/application.example.yml` bulunur.
- **Lavalink yalnız localhost'ta dinler:** `server.address: 127.0.0.1`, `port: 2333`. UFW'de 2333
  portu dışarı açılmaz. `LAVALINK_PASSWORD` güçlü ve rastgele olmalıdır.
- **Kullanıcı URL'leri yalnız HTTPS:** `src/utils/query.js` `http:`, `file:`, `javascript:`, `data:`
  gibi scheme'leri reddeder; `localhost`, `.local`, loopback/private/link-local/CGNAT/reserved
  adresler (IPv4 kısa/ondalık/hex biçimleri ve IPv6 gömülü IPv4 dahil) engellenir. Ardından
  `verifyPublicUrl` hostname'i DNS ile çözer; adreslerden biri özel/reserved ise veya DNS
  hata/zaman aşımına uğrarsa Lavalink `resolve` çağrılmadan istek reddedilir (fail-closed).
- **`sources.http` varsayılan kapalı:** Açılırsa Lavalink kullanıcı URL'lerini kendi sürecinde
  çözer ve yönlendirmeleri izleyebilir; SSRF/redirect riski için VPS egress kısıtı gerekir.
- **Hata mesajlarında sır yok:** Kullanıcıya dönen hatalar iç detay/token göstermez; loglara token,
  Lavalink şifresi, Spotify/Deezer bilgileri yazılmaz. `npm run doctor` çıktısı da şifreyi basmaz.
- **YouTube refresh token'ları sırdır:** `YOUTUBE_TV_REFRESH_TOKEN` ve `YOUTUBE_VR_REFRESH_TOKEN`
  `.env` / ortam dışında commit edilmez; `lavalink/application.yml` ve `.env` git dışıdır.
  `dev.lavalink.youtube` DEBUG logu erişim/refresh token'ını log dosyasına yazabildiği için DEBUG
  seviyesi sürekli açık bırakılmaz.
- **Playlist sahipliği:** Tüm playlist işlemleri `user_id + guild_id` ile kontrol edilir.
- **Yedekler:** `npm run backup` yalnızca `backups/` (veya `BACKUP_DIR`) altındaki `.db` dosyalarını
  yönetir; `backups/` git dışındadır ve yedekler de secret içerebileceğinden paylaşılmamalıdır.

## Operasyon

### PM2 ve RAM bütçesi

İki ayrı PM2 yapılandırması vardır; ikisi de `fork`, `instances: 1`, `watch: false` çalışır:

| Süreç            | Config                          | Komut / ayar                                                                                       | Bellek                                            |
| ---------------- | ------------------------------- | -------------------------------------------------------------------------------------------------- | ------------------------------------------------- |
| `music-bot`      | `ecosystem.config.cjs`          | `node src/index.js`                                                                                | `max_memory_restart: '350M'`                      |
| `music-lavalink` | `ecosystem.lavalink.config.cjs` | `java -Xms128m -Xmx384m -XX:+UseG1GC -XX:MaxGCPauseMillis=50 -jar Lavalink.jar` (`cwd: lavalink/`) | JVM heap 384 MB; PM2 `max_memory_restart: '600M'` |

4 GB RAM'li VPS'te toplam bellek üst sınırı **2,8 GB**'ı aşmamalıdır. Bot (350 MB) ve Lavalink
(600 MB PM2 tavanı) bu bütçenin 950 MB'ını kullanır; diğer süreçlerle birlikte `free -m` ve
`pm2 list` çıktısı 2,8 GB'ı aşacaksa deploy edilmez ve durum raporlanır.

**Asla `pm2 restart all` kullanmayın** (VPS'teki diğer botları da etkiler). Yalnızca kendi
süreçlerinizi yönetin:

```bash
pm2 start ecosystem.lavalink.config.cjs
pm2 start ecosystem.config.cjs
pm2 startOrReload ecosystem.config.cjs --only music-bot
pm2 startOrReload ecosystem.lavalink.config.cjs --only music-lavalink
pm2 logs music-bot
pm2 logs music-lavalink
```

Deploy disiplini: yerelde `npm run check` yeşil → VPS'te `npm ci --omit=dev` → yalnızca kendi
süreçlerini başlat/yenile → `free -m` + `pm2 list` ile RAM bütçesini doğrula → `pm2 logs` ve
Discord'da `/health` ile doğrula. Loglar `logs/` altında ayrı dosyalardadır.

### Teşhis: `npm run doctor`

`npm run doctor` (`scripts/doctor.js` → `src/utils/doctor.js`) bot çalışmadan da çalışır ve dört
kontrol yapar:

1. `config` — `loadConfig` ile ortam değişkenlerini doğrular (eksik/geçersizse `error`).
2. `database` — `DB_PATH` (varsayılan `data/bot.db`) dosyasını salt-okunur açar ve
   `PRAGMA integrity_check` sonucunun `ok` olduğunu doğrular; dosya yoksa `warn`, açılamaz/bozuksa
   `error`.
3. `migrations` — `schema_migrations` durumunu okur; tablo yoksa veya bekleyen migration varsa
   `warn`, hepsi uygulanmışsa `ok` (`uygulanan/toplam`).
4. `lavalink` — önce kimlik doğrulamasız `GET http://LAVALINK_HOST:LAVALINK_PORT/version` ile
   erişilebilirliği ölçer; erişilebilirse `Authorization` başlığında `LAVALINK_PASSWORD` ile
   `GET /v4/info` çağırır ve yetki/erişimi doğrular. Erişilemezlik veya 401/403 dahil başarısız yanıt
   `warn`, başarılı yanıt `ok` olur. Çıktıda şifre veya URL kimlik bilgisi yazılmaz.
   İstekler 2 saniyelik zaman aşımı kullanır.

Çıktı satırları `[OK|WARN|ERROR] ad: mesaj` biçimindedir ve son bir sonuç satırıyla biter. Çıkış
kodu: herhangi bir `error` varsa `1`, yoksa herhangi bir `warn` varsa `2`, tümü `ok` ise `0`.

### Yedekleme: `npm run backup`

`npm run backup` (`scripts/backup-db.js` → `src/utils/backup.js`):

- `DB_PATH` (varsayılan `data/bot.db`) dosyası yoksa anlaşılır bir hata yazıp çıkış kodu `1` ile
  sonlanır; `DISCORD_TOKEN` gerektirmez.
- SQLite bağlantısı üzerinden `VACUUM INTO` ile WAL-güvenli anlık görüntü alır (bot çalışırken de
  güvenlidir; canlı `data/bot.db` dosyasını `cp`/kopyalama ile yedeklemeyin).
- Hedef dosya adı UTC zaman damgasıdır: `bot-YYYYMMDD-HHmmss-SSS.db`. Varsayılan hedef klasör
  `backups/` (`BACKUP_DIR` ile değiştirilebilir).
- Oluşan dosyayı salt-okunur açıp `PRAGMA integrity_check` ile doğrular; doğrulama başarısızsa
  dosyayı siler ve hata fırlatır.
- Yalnızca hedef klasördeki `.db` uzantılı normal dosyalara dokunur (dizinlere ve `.txt` gibi diğer
  dosyalara dokunmaz); mtime'ı en yeni olanlar önce olmak üzere (eşitlikte isim azalan) en yeni 7
  `.db` dosyasını korur (yeni yedek dahil), kalanları siler ve silinen adları raporlar.

Zamanlanmış yedek için cron/systemd timer ile `npm run backup` çalıştırılabilir.

### Kalite kontrolü ve testler

```bash
npm run check
```

`npm run check` sırasıyla `lint` (`eslint .`), `format:check` (`prettier --check .`) ve `test`
(`node --test`) çalıştırır. Testler **Discord, Lavalink, Java veya gerçek ağ erişimi gerektirmez**:
geçici SQLite dosyaları, sahte Discord/Lavalink adaptörleri, sahte `fetch` ve sahte saat kullanılır.
29 test dosyasında 528 test bulunur. CI (`.github/workflows/ci.yml`) Node 22.13.0 üzerinde `npm ci`,
`lint`, `format:check` ve `test` adımlarını çalıştırır.

### Migration disiplini

- Migration'lar `src/database/migrations/` altındaki numaralı SQL dosyalarıdır (`001_init.sql`).
- Uygulanmış bir migration dosyası **asla düzenlenmez**; şema değişikliği yeni numaralı dosyayla
  eklenir.
- Her migration ve `schema_migrations` kaydı tek transaction içinde uygulanır; yarıda kalan
  migration geri alınır. Runner idempotenttir.
- Yıkıcı değişikliklerden (DROP/veri dönüşümü) ve migration'lı deploy'dan önce `npm run backup` ile
  yedek alın.
- Deploy sonrası `npm run doctor` ile `migrations` kontrolünün `ok` olduğunu doğrulayın.
