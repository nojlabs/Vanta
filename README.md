# Vanta

A private AI chat app that runs on your own computer. Your chats stay there.

## 1. Pick the computer that will run it

| | Windows PC | Mac |
|---|---|---|
| **You need** | NVIDIA RTX card (20 series or newer), 16 GB of memory | M1 or newer, macOS 15 or newer, 32 GB of memory |
| **Status** | First version | Test version |
| **Get it** | **[Download for Windows](https://github.com/nojlabs/vanta/archive/refs/heads/main.zip)**, then do step 2 below | **[Go to the Mac page](https://github.com/nojlabs/vanta/tree/mac#readme)** and follow it instead |

You can open Vanta from your phone, iPad and other computers later. They don't need any of this.

## 2. Install it on your Windows PC

1. Unpack the ZIP: right-click it and choose **Extract All**.
2. Open the new folder and double-click **Install Vanta.bat**. A window opens and checks your PC.
3. Pick a folder and a chat model, read the plan, and press **Install**. Nothing big downloads before that. It takes a while, because the chat model is 28 GB or more.
4. Open **Vanta** on your desktop and type the 8 numbers its window shows.

[Add your phone or another computer](docs/SETUP.md) · [What it uses from others](LICENSES.md)

## What your PC needs

- Windows 10 or 11, 64-bit
- An NVIDIA RTX graphics card, 20 series or newer, with at least 6 GB. 12 GB or more is better
- Its driver, version 580.65 or newer, from [nvidia.com/drivers](https://www.nvidia.com/drivers)
- At least 16 GB of memory. 32 GB or more is better
- About 57 to 73 GB of free disk space for the uncensored model, depending on your graphics card, or about 42 GB for the smallest normal one

If Strata can't run on your PC, the installer says so and stops. There's no other engine to fall back to.

**First test version.** It has been installed on one PC so far.

## The chat model

The main one is an uncensored Qwen4 35B, made by [SC117](https://huggingface.co/SC117/Qwen4-35B-A3B-abliterated-GSQ-RCO-GGUF) or, for cards with 24 GB, [Abiray](https://huggingface.co/Abiray/Qwen4-35B-A3B-GSQ-RCO-Uncensored-abliterated-GGUF). It refuses much less than the normal one. It can be wrong and it has no filter, so judge its answers yourself and don't put it in front of children.

It needs a 12 GB card and 32 GB of memory. The installer also lists the normal Qwen4 35B, and picks that one by itself on a smaller PC.

## Updates

Vanta looks once a day for a newer version here on GitHub and asks before it installs one. It only uses files signed with Vanta's own key. You can turn that off in Settings.

## What's in it

Chats with a local model, looking at pictures you send, web search, files and commands on your PC (it asks before changing anything), a **Files** panel to look through your PC, folders, memory, a queue, and a text size for each device.

Making pictures and videos isn't in this version yet.

## For whoever works on it

- `app/` is the server and page, `engine/` runs one chat and its tools, `installer/` sets everything up, `tools/` has the speed test and other tests.
- `local/`, `parts/` and `models/` only exist on an installed PC. **Never share `local/`**: it holds chats, keys and settings.
- `installer/parts.json` lists what it downloads. Strata's engine and model come from Strata's own signed list and are checked by Strata.
- The speed test works with any Strata model listed under `strata.models` in `local/config.json`: its id from `local/models.json`, and the path of its run settings. With more than one it asks which.
- Tests: `node tools/install-test.mjs <path to llama-swap.exe>` and `node tools/tune-test.mjs`. Neither uses the graphics card.
- The Mac version is on the `mac` branch.
