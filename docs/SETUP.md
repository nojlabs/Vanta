# Setting up Vanta

On a Mac as the main computer? Go to [On a Mac](#on-a-mac).

## 1. On the Windows PC

1. Unpack the ZIP and double-click **Install Vanta.bat**.
   Windows may say it doesn't know this file. That's normal for a small project. Only go on if you downloaded it from Vanta's own GitHub page: press **More info**, then **Run anyway**.
2. A window opens and shows your PC. Keep the folder it suggests, or choose another one. If Strata can't run on your PC, it says why and stops here.
3. Choose the chat model. The best one for your PC is already picked.
4. Read what it will download, then press **Install**. Nothing is downloaded before that. The model is the big part. If your internet drops or you press **Stop**, open the installer again and it goes on where it stopped.
5. Last comes the **speed test**. It tries the chat model with different settings and measures which ones answer fastest on your PC, and only tries settings that can't change the answers. It tells you how long it takes, usually about 10 to 20 minutes. Close games and other heavy programs first, or the result may be unclear. You can skip it. When it's done, it shows the result and asks before using the new settings.
   To run it later, or to go back to the standard settings, open **Find fastest settings.bat** in Vanta's folder.
6. Press **Open Vanta**. A black window opens, and then the page. Type the 8 numbers from the black window. Next time, open **Vanta** from your desktop.

Keep the black window open while you use Vanta. Closing it turns Vanta off. The first answer takes longer, because the model has to load.

Want to look first? Open PowerShell in the unpacked folder and run this. It shows what fits your PC, the sizes and every step. It downloads and installs nothing, and the folder it asks for is only for showing the plan. With `-Text` instead of `-DryRun` it installs without the window:

```powershell
& '.\Install Vanta.bat' -DryRun
```

## 2. On your Mac, phone or iPad (optional)

This uses [Tailscale](https://tailscale.com/download), a private network between your own devices. Use your own account, not a friend's.

1. Install Tailscale on the PC and sign in.
2. In Vanta's folder on the PC, double-click **Connect my devices.bat** and type `yes`. It shows your own address. If Tailscale shows a link about HTTPS, open it, allow it, and start this again.
3. Close Vanta's window on the PC and open it again.
4. Install Tailscale on the other device and sign in to the **same account**.
5. Open your address there:
   - **Mac:** in Safari, then **File**, **Add to Dock**.
   - **iPhone or iPad:** in Safari, then **Share**, **Add to Home Screen**. Open Vanta from that icon.
6. Tap **Ask to join**, then allow the device on the PC in Vanta under **Settings**, **Devices**.

To undo it, open PowerShell in Vanta's folder and run:

```powershell
& '.\Connect my devices.bat' --off
```

## On a Mac

1. Open **Terminal** and paste the line from the [front page](../README.md#2-install-it). If you have Vanta's folder already, this does the same, with the right path: `bash ~/Downloads/vanta-mac/installer/mac/install.sh`
2. It says what it needs first (Node, 58 MB) and asks. macOS may also ask if Terminal may open your Downloads or Desktop folder. Allow it, or it can't put Vanta on your desktop.
3. The installer opens in your browser. Keep the Terminal window open until it's done. Choose the folder and the chat model, read the plan, and press **Install**. If it stops, start it again and it goes on where it was.
4. Keep the Mac plugged in and open meanwhile.
5. The **speed test** at the end is the same as on Windows. Later: **Find fastest settings.command** in Vanta's folder.
6. Press **Open Vanta** and type the 8 numbers from its window. Next time, open **Vanta** from your desktop. Closing its window turns Vanta off.

- **Folder:** not in Desktop or Documents. iCloud can move files away from there while they're in use.
- **Your phone, iPad or another Mac:** install Tailscale on this Mac, then open **Connect my devices.command** in Vanta's folder and follow the steps under 2 above.
- **Only looking:** add `--dry` to the line from step 1 (`bash ~/Downloads/vanta-mac/installer/mac/install.sh --dry`). It shows the plan and installs nothing.
- **Drafting is off:** Strata has a faster way of answering that can stop the chat model on Macs right now. Vanta leaves it off until Strata fixes it.
- **Removing it:** close Vanta, then delete its folder and **Vanta.command** on your desktop. That also deletes your chats. If you connected devices, undo that first with `bash ~/Vanta/installer/mac/connect.sh --off`.

## Good to know

- **Updating:** once a day Vanta asks its GitHub page whether there's a newer version. If there is, **Update available** shows in the sidebar. Open Vanta on the PC or Mac it runs on, press it, then press **Update**. Your chats, settings and model stay. If the new version doesn't start, Vanta puts the old one back by itself. You can turn the daily look off, or go back to the version before, in **Settings**, **Updates**.
- **If it says an update needs the installer:** download the new ZIP and run its installer with the same folder. On a Mac, close Vanta and paste the install line again, with the same folder. Your chats, settings and model stay then too. A Vanta without **Updates** in its Settings needs this once.
- **Text size and font:** in **Settings**, **Look**. Each device keeps its own. A Mac starts with small text.
- **Looking through your files:** press **Files** at the top. It only looks, and never changes, renames or deletes anything. **Add to chat** puts a copy in your message. Names that look private, like passwords and keys, ask first.
- **Trying another model:** run the installer again and pick another one from the list. The earlier one stays in the `models` folder until you delete it.
- **Your private things** are in the `local` folder inside Vanta's folder. Don't send that folder to anyone.
- **Removing it:** if you connected devices, undo that first. Then close Vanta and delete its folder and the desktop shortcut. That also deletes your chats.

## If something goes wrong

| What you see | What to do |
|---|---|
| No NVIDIA graphics card was found, or its driver is too old | Install the newest driver from nvidia.com/drivers, restart, try again |
| Strata can't run on this PC | Vanta needs an NVIDIA RTX card, 20 series or newer, with 6 GB, and 16 GB of memory. There's no way around that |
| Strata needs Microsoft's Visual C++ files | Install them from the link it shows, then start the installer again |
| Mac: the chat model stops in the middle of an answer | Send it again. If it keeps happening, close other programs, or run the installer again and pick a smaller model |
| Mac: the first answer takes minutes | On macOS 15 that's normal for long messages. macOS 26 or newer is much faster |
| Can't reach your PC | Is the PC awake, Vanta's window open and Tailscale connected on both? |
| Answers are slow, or it runs out of memory | Close games and other heavy programs. Then use **Find fastest settings.bat**, or pick a smaller model |
