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

The gacha commands use the game data submodule and download pool metadata from Weedy. Keep `data/gacha.sqlite` on a persistent writable disk to retain each player’s pulls, pity, and last selected pool across restarts. The dice command uses Chrome, ffmpeg, and the online dice renderer. The task and screenshot commands need a connected MAA worker and a writable `data/` directory.

The Docker image includes the game tables, Chromium, ffmpeg, Python, and Pillow. Mount a writable `/app/data` for gacha progress, tasks, and screenshots. If mounting the entire directory, include the game data submodule and headhunting media in the mount. To use dice in Docker, run with `--init` and configure the [Chromium sandbox capability](https://pptr.dev/guides/docker).

### Headhunting animation

`/测试寻访动画` uses the renderer in `headhunting/` and a private media bundle in `data/headhunting/`. Use the optional `次数` field to choose `寻访十次`. Press `开包` to play the opening GIF. On a ten-pull, press `→` to reveal the next operator or `SKIP` to show the full lineup. Only the person who started the pull can use the buttons. Keep `data/headhunting.sqlite` on the persistent volume to retain animation packs and their pull history.

Install Python 3 with Pillow (FreeType and WebP support) and FFmpeg with libx264. To prepare the bundle from a local copy of the headhunting prototype:

```sh
python3 headhunting/prepare_assets.py /path/to/headhunting-prototype data/headhunting
```

Deploy `headhunting/` and `data/headhunting/` beside `.output/`. For Docker, mount the bundle read-only at `/app/data/headhunting`. Use `EXUBOT_HEADHUNTING_ASSETS` for a different bundle location and `EXUBOT_HEADHUNTING_PYTHON` for a specific Python interpreter.

## Acknowledgement

- Made from the [Vitesse for Nuxt 3](https://github.com/antfu/vitesse-nuxt) template
- Discord bot powered by [Nuxt Discord](https://github.com/zojize/nuxt-discord)
- Credit to [prts-widgets](https://github.com/MooncellWiki/prts-widgets) for the Gacha Simulator
- Credit to [ArknightsGameResource](https://github.com/yuanyan3060/ArknightsGameResource) for the Arknights game assets
