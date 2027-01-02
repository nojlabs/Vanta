# Vanta for Mac (test version)

> **On a Windows PC?** Go to [Vanta for Windows](https://github.com/NojLabs/vanta) instead.

A private AI chat app that runs on your own Mac. Your chats stay there.

**You're early.** It installs on macOS 15 and macOS 26, but nobody has used it on a real Mac with the chat model yet. It may be slow or stop.

## 1. Check your Mac

Click the Apple menu, then **About This Mac**. You need:

- An Apple chip, M1 or newer. Intel Macs don't work
- macOS 15 or newer. On macOS 15 it reads long messages about 10 times slower than on macOS 26 or newer
- 32 GB of memory or more. It also installs with 16 or 24 GB, but it may be slow there or stop now and then
- About 60 GB of free disk space for the uncensored model, or about 40 GB for the smallest normal one

If Strata can't run on your Mac, the installer says so and stops. There's no other engine to fall back to.

## 2. Install it

1. Open **Terminal**: press Command and Space, type `Terminal`, press Return.
2. Paste this line and press Return:

   ```bash
   bash -c "$(curl -fsSL https://raw.githubusercontent.com/NojLabs/vanta/mac/installer/mac/install.sh)"
   ```

3. Click **Go on**. The installer opens in your browser.
4. Press **Next**, keep the model it picked, read the plan, and press **Install**. Nothing big downloads before that. The model for a 32 GB Mac is about 38 GB, so keep Terminal open and your Mac plugged in.
5. Open **Vanta** on your desktop and type the 8 numbers its window shows.

If it stops, paste the line again. It goes on where it was.

[Add your phone or another computer](docs/SETUP.md) · [What it uses from others](LICENSES.md)

## If something goes wrong

Take a screenshot and get the file `engine.log` from the `local` folder in your `Vanta` folder. Don't share anything else from `local`, because your chats are in there.

**To remove it:** close Vanta's window, then delete the `Vanta` folder in your home folder and `Vanta.command` on your desktop.

## The chat model

The main one is an uncensored Qwen4 35B, made by [SC117](https://huggingface.co/SC117/Qwen4-35B-A3B-abliterated-GSQ-RCO-GGUF) or, for Macs with 48 GB or more, [Abiray](https://huggingface.co/Abiray/Qwen4-35B-A3B-GSQ-RCO-Uncensored-abliterated-GGUF). It refuses much less than the normal one. It can be wrong and it has no filter, so judge its answers yourself and don't put it in front of children.

It needs 32 GB of memory, or 24 GB for its small version. The installer also lists the normal Qwen4 35B, and picks its smallest version by itself on a Mac with less than 32 GB.

## Updates

Vanta looks once a day for a newer version here on GitHub and asks before it installs one. It only uses files signed with Vanta's own key. You can turn that off in Settings. Mac updates are separate from the Windows ones.

**Do you have Vanta 1.1?** It can't update by itself yet. Close Vanta, paste the install line again, and pick the same folder. Your chats, settings and model stay.

## What's in it

Chats with a local model, looking at pictures you send, web search, files and commands on your Mac (it asks before changing anything), a **Files** panel to look through your Mac, folders, memory, a queue, and a text size and font for each device. **Find fastest settings** tests which settings run your model fastest on your Mac.

Making pictures and videos isn't in this version yet.

## For whoever works on it

- `app/` is the server and page, `engine/` runs one chat and its tools, `installer/` sets everything up, `tools/` has the speed test and other tests.
- `local/`, `parts/` and `models/` only exist where Vanta is installed. **Never share `local/`**: it holds chats, keys and settings.
- `installer/parts.json` lists what it downloads on Windows, and `installer/mac-parts.json` on a Mac. An update has the same files for both, so its name rules in `app/update.mjs` count for both: no start files for Macs in the main folder. Strata's engine and model come from Strata's own signed list and are checked by Strata.
- Tests: `node tools/install-test.mjs <path to llama-swap.exe>` and `node tools/tune-test.mjs`. Neither uses the graphics card. For the Mac version: `node tools/mac-test.mjs <path to llama-swap>` and `node tools/mac-window-test.mjs <path to llama-swap> <path to Chrome>`, on Linux or a Mac.
