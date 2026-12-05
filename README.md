# BrowserPet 🐾

**Turn your real pet into an animated companion inside Chrome, Opera & Safari — walks seamlessly across side-by-side browser windows, 100% free, 100% offline, and zero API keys required.**

> Also available as native desktop apps: **[MacPet (macOS)](https://github.com/3v1lTwn/MacPet)** & **[WinPet (Windows)](https://github.com/3v1lTwn/WinPet)**!

<p align="center">
  <a href="https://github.com/3v1lTwn/BrowserPet/releases/latest">
    <img src="https://img.shields.io/badge/Download-Chrome%20%26%20Opera%20Extension-4285F4?style=for-the-badge&logo=googlechrome&logoColor=white" alt="Download BrowserPet" />
  </a>
  <a href="https://github.com/sponsors/3v1lTwn">
    <img src="https://img.shields.io/badge/Sponsor-GitHub%20Sponsors-EA4AAA?style=for-the-badge&logo=githubsponsors&logoColor=white" alt="GitHub Sponsors" />
  </a>
  <a href="https://buymeacoffee.com/3v1lTwn">
    <img src="https://img.shields.io/badge/Buy%20Me%20a%20Coffee-Support-FFDD00?style=for-the-badge&logo=buymeacoffee&logoColor=black" alt="Buy Me a Coffee" />
  </a>
</p>

<p align="center">
  <a href="https://github.com/3v1lTwn/BrowserPet/actions/workflows/ci.yml">
    <img src="https://github.com/3v1lTwn/BrowserPet/actions/workflows/ci.yml/badge.svg" alt="CI" />
  </a>
  <img src="https://img.shields.io/badge/Browsers-Chrome%20%7C%20Opera%20%7C%20Safari-22c55e" alt="Chrome Opera Safari" />
  <img src="https://img.shields.io/badge/Manifest-V3-blue" alt="Manifest V3" />
  <img src="https://img.shields.io/badge/API%20Keys-None-22c55e" alt="Zero API Keys" />
  <img src="https://img.shields.io/badge/License-MIT-blue" alt="MIT License" />
</p>

<p align="center">
  <img src="docs/demo.gif" alt="BrowserPet Side-by-Side Browser Demo" width="760" />
</p>

---

## ✨ Features

- **Walk Across Side-by-Side Browser Windows**: Open two browser windows next to each other — when your pet walks to the right or left edge of one window, BrowserPet detects the adjacent window's screen coordinates (`chrome.windows.getAll`) and seamlessly hands your pet off into the neighboring window at the same height and speed!
- **Living Mode & Webpage Element Climbing**: Your pet leaps onto floating cards, video players, and headers, climbs up their edges, and hops back down to chase toys or treats.
- **Standard 4×3 (12-Pose) Sprite Sheet Slicer**: Generate a 4×3 sprite sheet of your pet using any free AI tool (**Gemini**, **ChatGPT**, **Claude**), drop it into **BrowserPet Studio**, and it automatically slices all 12 poses, removes the white background locally (preserving white fur!), and normalizes body height.
- **Cross-Platform Pet Archives**: Import & export `.browserpet`, `.macpet`, and `.winpet` pet files seamlessly across Chrome, Opera, Safari, macOS, and Windows.
- **Throwable Tennis Ball & Biscuit Treat**: Toss a shaded bouncing ball (`🎾`) — grab and throw it with your mouse — or drop a biscuit treat (`🦴`) straight from the extension popup.
- **100% Free, 100% Offline, Zero API Keys**: All sprite slicing, physics, and storage stay strictly in your browser (`storage.local`).

---

## 🛠️ Install

### Chrome & Opera (1 Minute)

1. Download **`BrowserPet-chrome-opera-v1.0.0.zip`** from **[Releases](https://github.com/3v1lTwn/BrowserPet/releases/latest)** and unzip it.
2. Open **`chrome://extensions`** (Chrome) or **`opera://extensions`** (Opera).
3. Enable **Developer Mode** (top-right toggle).
4. Click **Load unpacked** and select the unzipped folder (`extension/`).

### Safari (macOS)

```bash
git clone https://github.com/3v1lTwn/BrowserPet.git
cd BrowserPet
chmod +x scripts/build-safari.sh
./scripts/build-safari.sh
```

Open the generated Xcode project in `safari-project/`, click **Run**, and enable **BrowserPet** in **Safari → Settings → Extensions**.

---

## 🧪 Run Tests

```bash
npm test
```

## 📄 License

MIT License — see [LICENSE](LICENSE).
