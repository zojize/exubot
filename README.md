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

### Headhunting animation

Use `/寻访一次` for a single pull or `/寻访十次` for ten. Search `寻访卡池` by banner name, ID, or featured operator. Leave it blank to use your last selection. The reply shows the banner and your pull count for it. Press `开包` to open the bag. On a ten-pull, press `→` for the next operator or `SKIP` for the full lineup. Only the player who drew the pack can use its buttons. Persist `data/gacha.sqlite` and `data/headhunting.sqlite` to keep pull history and interactive replies across restarts.

Install Python 3 with Pillow (FreeType and WebP support) and FFmpeg with libx264. Prepare the private media bundle from the headhunting prototype and verify it against the installed game data:

```sh
python3 headhunting/prepare_assets.py /path/to/headhunting-prototype data/headhunting
python3 headhunting/verify_assets.py
```

Deploy `headhunting/` and the seed bundle in `data/headhunting/` beside `.output/`. For Docker, mount the seed bundle read-only at `/app/data/headhunting`. Use `EXUBOT_HEADHUNTING_ASSETS` for a different seed location and `EXUBOT_HEADHUNTING_PYTHON` for a specific renderer interpreter.

### 惊奇幻想夜

Select `惊奇幻想夜` in `寻访卡池`, or search for the event `星星不愿入睡`. [Featured operators and rates](https://ak.hypergryph.com/news/4913.html)

Install the artwork for 莫菲丝 and 罗兰 on the bot host.

```sh
python3 headhunting/provision_practice.py data/headhunting-practice
```

Saved packs use the synced game artwork when it becomes available. Set `EXUBOT_HEADHUNTING_PRACTICE_ASSETS` to its directory if you install it elsewhere.

### Keep CN recruitment data current

On a macOS or Linux host with Python 3.12+ and FFmpeg, create the updater environment and run the first sync from the project directory.

```sh
python3 -m venv .venv-cn
.venv-cn/bin/pip install -r headhunting/requirements-sync.txt
.venv-cn/bin/python headhunting/sync_cn.py --store data/catalog --seed data/headhunting
```

Schedule the last command every six hours with launchd or cron, using absolute paths for the interpreter, script, store, and seed. The updater reads public CN game tables, PRTS draw rates, and operator artwork without Discord credentials. Keep its catalog directory on persistent storage. When running Exubot in Docker, mount that directory read-only at `/app/data/catalog`. Set `EXUBOT_CN_STORE` on the bot if you use another location.

Each update verifies the artwork before activating the new catalog. Exubot picks it up on the next command, without restarting. If a download or render check fails, the current catalog stays active and the next scheduled run retries. Future banners become selectable at their CN opening time. The active catalog’s `current/manifest.json` records the source revisions, banner count, and any special rules the simulator does not support.

## Acknowledgement

- Made from the [Vitesse for Nuxt 3](https://github.com/antfu/vitesse-nuxt) template
- Discord bot powered by [Nuxt Discord](https://github.com/zojize/nuxt-discord)
- Credit to [prts-widgets](https://github.com/MooncellWiki/prts-widgets) for the Gacha Simulator
- Credit to [ArknightsGameResource](https://github.com/yuanyan3060/ArknightsGameResource) for the Arknights game assets
