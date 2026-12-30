# What Vanta uses from others

The font is Inter (`app/inter.woff2`), under the SIL Open Font License. Its text, `app/inter-OFL.txt`, must stay with it. It's the only thing from others inside this project.

Nothing in the next table is inside this project. The installer gets it from its maker's own page, after your yes.

| What | Version | License |
|---|---|---|
| [Node.js](https://nodejs.org) | 26.15.1 | MIT |
| [Strata](https://github.com/Niko1221/Strata), which runs the chat model | 0.2.46 on Windows, 0.2.47 on a Mac | MIT |
| NVIDIA CUDA files that come with Strata | 13 | NVIDIA's own terms: [CUDA EULA](https://docs.nvidia.com/cuda/eula/) |
| [llama-swap](https://github.com/mostlygeek/llama-swap), a small program that starts and stops Strata. It contains no engine | 285 | MIT |
| Qwen4 35B Uncensored by Qwen, changed by [SC117](https://huggingface.co/SC117/Qwen4-35B-A3B-abliterated-GSQ-RCO-GGUF) or [Abiray](https://huggingface.co/Abiray/Qwen4-35B-A3B-GSQ-RCO-Uncensored-abliterated-GGUF), made smaller by ISTA-DASLab | pinned by Strata | Apache 2.0 |
| [Qwen4 35B](https://huggingface.co/strata-engine/Qwen4-35B-A3B-Strata) by Qwen, packed by Strata | pinned by Strata | Apache 2.0 |

Things you can add yourself. The installer doesn't get them:

| What | License |
|---|---|
| [Tailscale](https://tailscale.com), for your other devices | BSD 3-Clause for the open part. The Windows and Mac apps have Tailscale's own terms |
| [ComfyUI](https://github.com/comfyanonymous/ComfyUI), for pictures | GPL 3.0. Picture models have their own licenses, some only for non-commercial use |
| [Open Terminal](https://github.com/open-webui/open-terminal), for files on a Mac | MIT |
| [whisper.cpp](https://github.com/ggml-org/whisper.cpp), for talking to it | MIT |

Vanta itself is under the MIT license: see `LICENSE`. That does not cover the things in the tables above.
