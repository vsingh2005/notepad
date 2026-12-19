# Ringo's Notepad: Real-Time Universal Notepad & Link Hub

A leafy pastel green, distraction-free, blank typable notepad and link hub hosted for free on **GitHub Pages**.

Ringo's Notepad syncs automatically in real time across any browser and device: iPhone, iPad, Android, Mac, Windows, Linux, Chromebook, and all modern browsers without requiring any paid backend, external database accounts, or server configuration.

---

## Key Highlights

- **Universal Real-Time Cross-Device Sync**: Connects phones, tablets, laptops, and desktop computers simultaneously. Keystrokes and links update in real time.
- **One Shared Notepad and Link List**:
  - Every device that opens the site sees the same notes and links. There is no sign-in, so this includes anyone else who visits.
  - Notes stay on each device (IndexedDB) and are re-shared through the MQTT relay, so they're still there after every device goes offline.
  - Use passkey-protected pages for anything private: they're encrypted with your passkey before they leave the device.
- **Private Media Pairing**:
  - Photos, videos, and files move only between devices you pair with **Connect a device** (QR code or link).
  - The pairing ID lives in the link (`#room=...`), never reaches a server, and is the key that encrypts media transfers and P2P signaling.
- **Optimized for Pasting Links**:
  - Paste links one by one using <kbd>Cmd+V</kbd> or <kbd>Ctrl+V</kbd> anywhere on the page, including in your notes. Links in protected pages and dialogs stay private.
  - Automatically fetches domain badges and clean favicons.
  - **1-Click Open**: Launch links in a new tab on any device.
  - **1-Click Copy**: Copy URLs back to clipboard with instant feedback.
  - Check off links as you review them, or delete with 1-click.
  - Inline editable notes and tags for each link that sync across devices in real time.
  - Batch actions: **Open All**, **Copy All**, and **Delete All**.
- **Side-by-Side Mode by Default**:
  - The site opens in **Side-by-Side** view by default, displaying both the **Link Collector** and **Blank Notepad** on screen simultaneously for seamless typing and link management.
- **Dedicated Attachments & Media Page**:
  - Separate **Attachments** tab for uploading and organizing pictures, videos, audio clips, and documents.
  - **Drag & Drop Anywhere**: Drag files from your computer directly onto the window or dropzone to upload.
  - **Clipboard Paste**: Paste screenshots or copied images (<kbd>Cmd/Ctrl + V</kbd>) directly into attachments.
  - **WebRTC LAN P2P Transfer (Up to 500 MB)**: High-speed direct peer-to-peer streaming via WebRTC DataChannels supporting large media up to **500 MB** directly between devices.
  - **2-Device Requirement Notification**: Seamlessly notifies users that at least 2 devices must have the Attachments section open for direct peer-to-peer file transfer.
  - **Fail-Safe Fallback**: Automatic failover to 16 KB paced MQTT chunked transport if WebRTC is unavailable.
  - **Media Previews & Lightbox**: Fullscreen lightbox player for pictures and videos, audio playback controls, original file download, and customizable captions/notes.
- **Blank Typable Sheet**:
  - Switch anytime to **Blank Notepad** for freeform, collaborative text editing with debounced cloud persistence and cursor preservation.
  - **Passkey-Protected Pages**: Lock a page with a passkey. The passkey is stretched with PBKDF2 into an AES-GCM key and the page is stored only as ciphertext, so even people who share your notepad link can't read it without the passkey. (Protected pages sync as whole-page saves rather than character-by-character merges.)
  - **Custom Paper Rulings**: Blank Sheet, Lined Paper, Grid Pattern, Dot Matrix, and **Translucent Glass** (silky frosted glass letting living nature ambience shine through without sacrificing contrast or readability).
  - **Rich Typography Choices**: Clean Sans, Developer Mono, Editorial Serif, Cozy Script (handwritten), Modern Outfit, Typewriter Slab, and Comfort Dyslexic.
  - **Curated Themes**: Isometra Ember, Paper Light, Dark Slate, Warm Sepia, Cyber Neon.
- **Living Nature Ambience**:
  - Built-in soothing animated backdrop with drifting botanical leaves, glowing ambient particles, and soft sunlight rays.
  - Off by default; turn it on with the **Ambience** button.

---

## How to Deploy to GitHub Pages

1. Push this repository to your GitHub account:
   ```bash
   git init
   git add .
   git commit -m "Deploy Ringo's Notepad to GitHub Pages"
   git branch -M main
   git remote add origin https://github.com/<YOUR-USERNAME>/<REPO-NAME>.git
   git push -u origin main
   ```
2. On GitHub, go to your repository's **Settings** ➔ **Pages**.
3. Under **Build and deployment**, select **Deploy from a branch**, set Branch to `main` and folder to `/ (root)`, and click **Save**.
4. Open the generated GitHub Pages URL on any device or browser:
   ```
   https://<YOUR-USERNAME>.github.io/<REPO-NAME>/
   ```

---

## Live Universal Workflow

1. Open `https://vsingh2005.github.io/notepad/` on any devices. They all share the same notes and links in real time.
2. To share photos, videos, or files, tap **Connect a device** on one and scan the QR code (or open the link) on the other.

Upgrading from 2.8/2.9? Notes and links from that version's per-device notepad are merged into the shared one automatically the first time you open the site on that device.
