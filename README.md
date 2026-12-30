# Vanta

A private chat app that runs on your own Windows PC. It runs its chat model with [Strata](https://github.com/Niko1221/Strata). Your PC does the work, and your Mac, phone and iPad open it through your own Tailscale network. Chats stay on your PC.

**First test version.** It has been installed on one PC so far.

## What you need

- Windows 10 or 11, 64-bit
- An NVIDIA RTX graphics card, 20 series or newer, with at least 6 GB. 12 GB or more is better
- Its driver, version 580.65 or newer, from [nvidia.com/drivers](https://www.nvidia.com/drivers)
- At least 16 GB of memory. 32 GB or more is better
- About 42 GB of free disk space for the smallest model, 55 GB for the biggest

If Strata can't run on your PC, the installer says so and stops. There's no other engine to fall back to.

A Mac can't be the main computer.

## Install

1. On this page, press **Code**, then **Download ZIP**. Unpack it.
2. Double-click **Install Vanta.bat**. It looks at your PC, shows what it will download and how big it is, and waits for your yes.
3. Open **Vanta** on your desktop and type the 8 numbers its window shows.

More help, and how to add your Mac or phone: [docs/SETUP.md](docs/SETUP.md). What it uses from others: [LICENSES.md](LICENSES.md).

## What's in it

Chats with a local model, looking at pictures you send, web search, files and commands on your PC (it asks before changing anything), folders, memory and a queue.

Making pictures and videos isn't in this version yet.

## For whoever works on it

- `app/` is the server and page, `engine/` runs one chat and its tools, `installer/` sets everything up, `tools/` has the speed test and other tests.
- `local/`, `parts/` and `models/` only exist on an installed PC. **Never share `local/`**: it holds chats, keys and settings.
- `installer/parts.json` lists what it downloads. Strata's engine and model come from Strata's own signed list and are checked by Strata.
- Tests: `node tools/install-test.mjs <path to llama-swap.exe>` and `node tools/tune-test.mjs`. Neither uses the graphics card.
