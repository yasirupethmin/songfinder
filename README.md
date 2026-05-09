# SongFinder – Real-Time Synced Lyrics

<div align="center">
  <img src="icons/icon128.png" alt="SongFinder Logo" width="128" />
  <p><b>Detect any song playing in your browser and display synced lyrics in real-time. 100% Free.</b></p>
</div>

## ✨ Features

- **Real-Time Perfect Sync:** Follows the beat with word-by-word/line-by-line synchronization.
- **Universal Detection:** Works on YouTube, YouTube Music, Spotify Web, and automatically detects media playing in any tab.
- **Smart Offset Matching:** Intelligently aligns the synced lyrics (with manual adjustment and Tap-to-Sync available).
- **Dynamic Theming:** The user interface automatically changes its color palette to match the album art of the currently playing song, featuring blurred, dynamic backgrounds.
- **Word-by-Word Gradient Animation:** Smoothly animating sweeping gradients across active lyric lines.
- **Premium Visuals:** 3-state lyrics styling (NotSung, Active, Sung), animated interlude dots, minimal/focus modes, and RTL language support.
- **LRCLIB Integration:** Fetches accurate, high-quality synced lyrics from the community-driven LRCLIB database.
- **Side Panel Integration:** Sits neatly in your browser's side panel, out of the way but always visible.

## 🚀 Installation Guide

SongFinder is compatible with all Chromium-based browsers (Chrome, Edge, Brave, Opera, Arc) and Mozilla Firefox.

### Method 1: Direct Download (From GitHub)

You can easily install the extension locally without using any web store:

1. Go to the [Releases](https://github.com/yasirupethmin/songfinder/releases) page on this repository.
2. Download the `Source code (zip)` file for the latest release.
3. Extract the downloaded `.zip` file into a folder on your computer.

#### For Chrome / Chromium / Edge / Brave:
1. Open your browser and navigate to the Extensions page:
   - Chrome/Brave: `chrome://extensions/`
   - Edge: `edge://extensions/`
2. Turn on **"Developer mode"** (usually a toggle in the top-right corner).
3. Click the **"Load unpacked"** button.
4. Select the folder where you extracted the `.zip` file.
5. Done! Pin the extension to your toolbar and click the icon to open the lyrics panel.

#### For Firefox:
1. Open Firefox and navigate to `about:debugging#/runtime/this-firefox`.
2. Click **"Load Temporary Add-on..."**.
3. Select the `manifest.json` file from the folder you extracted.
4. Done! *(Note: Firefox requires you to load temporary add-ons again if you restart the browser).*

---

### Method 2: Official Web Stores

You can install SongFinder directly from:
- [Chrome Web Store](#) *(Coming Soon)*
- [Firefox Browser Add-ons](#) *(Coming Soon)*
- [Microsoft Edge Add-ons](#) *(Coming Soon)*

## 💻 How To Use

1. Click the **SongFinder icon** in your browser toolbar to open the side panel.
2. Open any supported site (e.g., YouTube or Spotify) and start playing a song.
3. The lyrics will automatically load and sync to the playback!
4. **Sync Issues?**
   - Click **"Tap to Sync"** right when the singer starts singing the highlighted line to instantly calibrate the offset.
   - Use the `+` and `-` buttons to manually shift the lyrics by 0.5 seconds.
   - Try the **manual search bar** if the wrong song was detected.
   - Toggle **Minimal Mode** for a focused, distraction-free view.

## 🤝 Contributing

Contributions are welcome! If you find a bug or want to suggest a new feature, please open an issue or submit a pull request.

## 🙌 Acknowledgments & Credits

This extension relies on the following incredible open-source projects and free services. A huge thank you to their creators:

* [**Spicy Lyrics**](https://github.com/spikenew7774/spicy-lyrics) - A massive inspiration for the UI and UX. Many premium features like the 3-state line styling, word-by-word gradient text animation, minimal mode, dynamic backgrounds, and animated interlude dots were ported from their brilliant work.
* [**LRCLIB**](https://lrclib.net/) - A community-driven, open-source project that provides the synced lyrics. If you enjoy this extension, consider contributing lyrics to their database!
* [**iTunes Search API**](https://affiliate.itunes.apple.com/resources/documentation/itunes-store-web-service-search-api/) - Used as a fallback to fetch high-quality album artwork for color theming.

## 📄 License

This project is licensed under the **MIT License**. 

You are free to use, modify, and distribute this software for any purpose, provided that you give credit, disclose the source code, and include the original license.

See the [LICENSE](LICENSE) file for more details.
