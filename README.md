# Vanta

A private chat app that runs on your own Windows PC. It runs its chat model with [Strata](https://github.com/Niko1221/Strata). Your PC does the work, and your Mac, phone and iPad open it through your own Tailscale network. Chats stay on your PC.

**First test version.** It has been installed on one PC so far.

## What you need

- Windows 10 or 11, 64-bit
- An NVIDIA RTX graphics card, 20 series or newer, with at least 6 GB. 12 GB or more is better
- Its driver, version 580.65 or newer, from [nvidia.com/drivers](https://www.nvidia.com/drivers)
- At least 16 GB of memory. 32 GB or more is better
- About 57 to 73 GB of free disk space for the uncensored model, depending on your graphics card, or about 42 GB for the smallest normal one

If Strata can't run on your PC, the installer says so and stops. There's no other engine to fall back to.

A Mac can't be the main computer.

## Updates

Vanta looks once a day for a newer version here on GitHub and asks before it installs one. It only uses files signed with Vanta's own key. You can turn that off in Settings.

## The chat model

The main one is an uncensored Qwen4 35B, made by [SC117](https://huggingface.co/SC117/Qwen4-35B-A3B-abliterated-GSQ-RCO-GGUF) or, for cards with 24 GB, [Abiray](https://huggingface.co/Abiray/Qwen4-35B-A3B-GSQ-RCO-Uncensored-abliterated-GGUF). It refuses much less than the normal one. It can be wrong and it has no filter, so judge its answers yourself and don't put it in front of children.

It needs a 12 GB card and 32 GB of memory. The installer also lists the normal Qwen4 35B, and picks that one by itself on a smaller PC.

## Install

1. On this page, press **Code**, then **Download ZIP**. Unpack it.
2. Double-click **Install Vanta.bat**. A window opens: it looks at your PC, lets you choose the folder and the chat model, shows what it will download and how big it is, and waits until you press **Install**.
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
