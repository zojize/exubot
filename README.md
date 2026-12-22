# Exubot

アップルパイ！🥧

## Local development

Use Node.js 24.15 or newer in the 24.x series and install ffmpeg for the dice command.

```sh
git submodule update --init --recursive
corepack enable
pnpm install --frozen-lockfile
pnpm test
```

Set `DISCORD_TOKEN` and `DISCORD_CLIENT_ID` in `.env` to connect the bot to Discord, then run `pnpm dev`. For production, run `pnpm build`, set the same variables in the service environment, and run `pnpm start` from the project directory.

The dice command uses Chrome, ffmpeg, and the online dice renderer.

The Docker image includes the game tables, Chromium, ffmpeg, Python, and Pillow. Mount a writable `/app/data` to persist recruitment progress. If mounting the entire directory, include the game data submodule and headhunting media in the mount. To use dice in Docker, run with `--init` and configure the [Chromium sandbox capability](https://pptr.dev/guides/docker).

### Command reference and private dashboard

Netlify builds the [Chinese](https://snazzy-tulumba-9472d2.netlify.app/commands/) and [English](https://snazzy-tulumba-9472d2.netlify.app/commands/en-US/) command references with `EXUBOT_PUBLIC_REFERENCE=true`. This static build excludes the bot connection, dashboard and admin APIs.

For a private dashboard, build the Node server with `EXUBOT_PRIVATE_DASHBOARD=true pnpm build` and leave `EXUBOT_PUBLIC_REFERENCE` unset. Run it with `NITRO_HOST=127.0.0.1` and set `DISCORD_DASHBOARD_ORIGIN` to the browser origin of your SSH tunnel. [Register the Discord callback](https://zojize.github.io/nuxt-discord/dashboard/#hosting-a-private-dashboard) and open `/discord/slash-commands` through the tunnel.

The private build serves `/__discord-health/live` and `/__discord-health/ready` on the same listener. The probes return only an `ok` flag and require no login. Sign in to the dashboard to inspect gateway and interaction counters at `/api/discord/health`. Run the bot under a process supervisor with backoff so it restarts if the gateway stays unavailable for two minutes.

### Command languages

English (US and UK) and Simplified Chinese share the same banners and pull history. Discord selects the language from the player's settings. Other languages use Chinese. A pack keeps the original player's language when another player opens it.

| English                | 中文                 |
| ---------------------- | -------------------- |
| `/pull banner`         | `/寻访一次 寻访卡池` |
| `/pull-ten banner`     | `/寻访十次 寻访卡池` |
| `/pull-history banner` | `/寻访记录 寻访卡池` |
| `/roll-dice count`     | `/投骰子 骰子个数`   |

To try either language in the dashboard, select **Command language** on **Commands**. After changing `discord/locales`, rebuild and sync the commands to Discord. The reply catalogs live in `discord/i18n.ts`.

### Headhunting animation

Use `/寻访一次` for a single pull or `/寻访十次` for ten. Search `寻访卡池` by banner name, ID, or featured operator. Leave it blank to use your last selection in this server. Anyone who can see the pack can press `开包`. If a friend opens it for you, their name appears on the reveal. On a ten-pull, either of you can press `→` for the next operator or `SKIP` for the full lineup. The draws count toward the player who requested the pack.

Use `/寻访记录` to see your pull history in the current server. Choose `寻访卡池` to see a single banner. Pull history, pity, and the last selected banner are tracked separately in each server. Direct messages have their own history.

The card shows how many pulls each recent six-star took on its banner. `UP` marks a featured operator and `歪` marks an off-banner result when the original rate-up is known. `十连多金` counts ten-pulls containing at least two six-stars.

#### Pull-history ratings

The titles on `/寻访记录` include ratings seen in 小黑盒 player reports. Exubot uses its own thresholds. [Sample 小黑盒 report](https://www.taptap.cn/moment/486146952447135137)

The average counts complete intervals on each banner. Pulls since your last six-star appear separately as `已垫`. The UP hit rate is the share of six-stars that were featured among results with a known UP outcome.

| Average pulls per six-star | Under 40% UP   | 40% through 70% UP | Over 70% UP  | Timing only |
| -------------------------- | -------------- | ------------------ | ------------ | ----------- |
| 35 or fewer                | 歪打正着的欧皇 | 歪打正着的欧皇     | 双层至尊欧皇 | 欧气满满    |
| Over 35 through 55         | 脱欧入非       | 薛定谔的欧洲人     | 欧气满满     | 稳扎稳打    |
| Over 55                    | 面目全非       | 脱欧入非           | 厚积薄发     | 厚积薄发    |

An average of 25 pulls or fewer with a UP hit rate of at least 90% earns `传说级欧皇`. The card shows `记录积累中` until you have three complete intervals. UP ratings also require five known outcomes covering at least 80% of eligible six-stars. Until then, the card uses the timing-only title.

Persist `data/gacha.sqlite` and `data/headhunting.sqlite` across restarts. When upgrading a bot whose previous draws all came from one server, set `EXUBOT_LEGACY_GUILD_ID` to that server’s numeric Discord ID before the first start with this version. The bot will carry the existing history and pity into that server. If the origin is mixed or unknown, leave it unset. The bot will archive the old records and start each server with a fresh history.

Install Python 3 with Pillow (FreeType and WebP support) and FFmpeg with libx264. Prepare the private media bundle from the headhunting prototype and verify it against the installed game data:

```sh
python3 headhunting/prepare_assets.py /path/to/headhunting-prototype data/headhunting
python3 headhunting/verify_assets.py
python3 headhunting/prepare_english.py headhunting/en.json
```

The English renderer reads `headhunting/en.json` locally. The preparation script uses a pinned English game snapshot and translations for operators that have only been released in China. If a new operator has no translated line yet, the reveal shows their class and rarity.

Deploy `headhunting/` and the seed bundle in `data/headhunting/` beside `.output/`. For Docker, mount the seed bundle read-only at `/app/data/headhunting`. Use `EXUBOT_HEADHUNTING_ASSETS` for a different seed location and `EXUBOT_HEADHUNTING_PYTHON` for a specific renderer interpreter.

### 惊奇幻想夜

Select `惊奇幻想夜` in `寻访卡池`, or search for the event `星星不愿入睡`. [Featured operators and rates](https://ak.hypergryph.com/news/4913.html)

The CN catalog supplies the game illustrations for 莫菲丝 and 罗兰, including when reopening older packs. On a host that only has the original seed bundle, run this command to install the promotional artwork for saved packs.

```sh
python3 headhunting/provision_practice.py data/headhunting-practice
```

Set `EXUBOT_HEADHUNTING_PRACTICE_ASSETS` if you install those files elsewhere. Draws on the released banner use its own history and pity.

### Keep CN recruitment data current

On a macOS or Linux host with Python 3.12+ and FFmpeg, create the updater environment and run the first sync from the project directory.

```sh
python3 -m venv .venv-cn
.venv-cn/bin/pip install -r headhunting/requirements-sync.txt
.venv-cn/bin/python headhunting/sync_cn.py --store data/catalog --seed data/headhunting
```

Schedule the last command every six hours with launchd or cron, using absolute paths for the interpreter, script, store, and seed. Reinstall `requirements-sync.txt` in the scheduled job’s environment when upgrading. The updater reads public CN game tables, PRTS draw rates, and operator artwork without Discord credentials. If the artwork mirror is behind, it can fetch verified PRTS illustrations and portraits and the original recruitment-token sprites from the CN client. Keep its catalog directory on persistent storage. When running Exubot in Docker, mount that directory read-only at `/app/data/catalog`. Set `EXUBOT_CN_STORE` on the bot if you use another location.

Each update verifies the artwork before activating the new catalog. Exubot picks it up on the next command, without restarting. If a download or render check fails, the current catalog stays active and the next scheduled run retries. A new banner becomes selectable once it opens and its full draw table is published. Its artwork can arrive earlier. In `current/manifest.json`, `sources.pendingPoolIds` lists banners waiting for draw tables and `sources.unsupportedRules` lists special rules the simulator does not support.

## Acknowledgement

- Made from the [Vitesse for Nuxt 3](https://github.com/antfu/vitesse-nuxt) template
- Discord bot powered by [Nuxt Discord](https://github.com/zojize/nuxt-discord)
- Credit to [prts-widgets](https://github.com/MooncellWiki/prts-widgets) for the Gacha Simulator
- Credit to [ArknightsGameResource](https://github.com/yuanyan3060/ArknightsGameResource) for the Arknights game assets
