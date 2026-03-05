/**
 * SongFinder – Content Script (Song Detector)
 * Injected into all pages. Detects currently playing song info
 * via DOM scraping and MediaSession API, then relays to background.
 * 
 * FIX: Only sends updates when this tab's document is visible (focused).
 */

(() => {
  'use strict';

  // Avoid double-injection
  if (window.__songfinderInjected) return;
  window.__songfinderInjected = true;

  let lastSongKey = '';
  let pollingInterval = null;

  // ─── Platform Detectors ─────────────────────────────────────────

  const detectors = {
    youtube: {
      match: () => location.hostname.includes('youtube.com'),
      getSongInfo: () => {
        const video = document.querySelector('video');
        if (!video || video.paused) return null;

        let title = '';
        let artist = '';

        // YouTube Music
        if (location.hostname.includes('music.youtube.com')) {
          const titleEl = document.querySelector('.title.ytmusic-player-bar');
          const artistEl = document.querySelector('.byline.ytmusic-player-bar a');
          title = titleEl?.textContent?.trim() || '';
          artist = artistEl?.textContent?.trim() || '';
        }

        // Regular YouTube – try to parse "Artist - Song" from title
        if (!title) {
          const ytTitle = document.querySelector('#title h1 yt-formatted-string')?.textContent
            || document.querySelector('.ytp-title-link')?.textContent
            || '';
          const parsed = parseArtistTitle(ytTitle);
          title = parsed.title;
          artist = parsed.artist;

          // For regular YouTube (not Music): skip non-music videos
          if (!location.hostname.includes('music.youtube.com')) {
            if (!artist && !looksLikeSong(ytTitle)) {
              return null;
            }
          }
        }

        // Fallback to MediaSession
        if (!title && navigator.mediaSession?.metadata) {
          title = navigator.mediaSession.metadata.title || '';
          artist = navigator.mediaSession.metadata.artist || '';
        }

        return title ? {
          title,
          artist,
          currentTime: video.currentTime,
          duration: video.duration || 0,
          isPlaying: !video.paused,
          artwork: navigator.mediaSession?.metadata?.artwork?.[0]?.src || getYouTubeThumbnail(),
          source: 'YouTube'
        } : null;
      }
    },

    spotify: {
      match: () => location.hostname.includes('spotify.com'),
      getSongInfo: () => {
        const meta = navigator.mediaSession?.metadata;
        if (!meta?.title) return null;

        const playBtn = document.querySelector('[data-testid="control-button-playpause"]');
        const isPlaying = playBtn?.getAttribute('aria-label')?.toLowerCase()?.includes('pause');

        const timeEl = document.querySelector('[data-testid="playback-position"]');
        const durationEl = document.querySelector('[data-testid="playback-duration"]');
        const currentTime = parseTimeString(timeEl?.textContent);
        const duration = parseTimeString(durationEl?.textContent);

        return {
          title: meta.title,
          artist: meta.artist,
          currentTime,
          duration,
          isPlaying: isPlaying !== false,
          artwork: meta.artwork?.[0]?.src || '',
          source: 'Spotify'
        };
      }
    },

    soundcloud: {
      match: () => location.hostname.includes('soundcloud.com'),
      getSongInfo: () => {
        const titleEl = document.querySelector('.playbackSoundBadge__titleLink');
        const artistEl = document.querySelector('.playbackSoundBadge__lightLink');
        if (!titleEl) return null;

        const title = titleEl.getAttribute('title') || titleEl.textContent?.trim() || '';
        const artist = artistEl?.textContent?.trim() || '';

        const timeEl = document.querySelector('.playbackTimeline__timePassed span:last-child');
        const durationEl = document.querySelector('.playbackTimeline__duration span:last-child');
        const currentTime = parseTimeString(timeEl?.textContent);
        const duration = parseTimeString(durationEl?.textContent);

        const audio = document.querySelector('audio');
        const isPlaying = audio ? !audio.paused : true;

        return title ? {
          title: cleanTitle(title),
          artist,
          currentTime,
          duration,
          isPlaying,
          artwork: '',
          source: 'SoundCloud'
        } : null;
      }
    },

    appleMusic: {
      match: () => location.hostname.includes('music.apple.com'),
      getSongInfo: () => {
        const meta = navigator.mediaSession?.metadata;
        if (!meta?.title) return null;

        const audio = document.querySelector('audio');
        return {
          title: meta.title,
          artist: meta.artist,
          currentTime: audio?.currentTime || 0,
          duration: audio?.duration || 0,
          isPlaying: audio ? !audio.paused : true,
          artwork: meta.artwork?.[0]?.src || '',
          source: 'Apple Music'
        };
      }
    },

    generic: {
      match: () => true,
      getSongInfo: () => {
        // Try MediaSession first
        const meta = navigator.mediaSession?.metadata;
        if (meta?.title) {
          const media = document.querySelector('video, audio');
          return {
            title: meta.title,
            artist: meta.artist || '',
            currentTime: media?.currentTime || 0,
            duration: media?.duration || 0,
            isPlaying: media ? !media.paused : true,
            artwork: meta.artwork?.[0]?.src || '',
            source: 'MediaSession'
          };
        }

        // Try any playing audio/video element
        const media = [...document.querySelectorAll('video, audio')].find(m => !m.paused);
        if (media) {
          const pageTitle = document.title;
          const parsed = parseArtistTitle(pageTitle);
          return {
            title: parsed.title || pageTitle,
            artist: parsed.artist || '',
            currentTime: media.currentTime,
            duration: media.duration || 0,
            isPlaying: true,
            artwork: '',
            source: 'Generic'
          };
        }

        return null;
      }
    }
  };

  // ─── Helpers ────────────────────────────────────────────────────

  function parseArtistTitle(str) {
    if (!str) return { artist: '', title: '' };
    str = str
      .replace(/\s*[-–—]\s*(YouTube|Official\s*(Music\s*)?Video|Audio|Lyrics?|HD|HQ|4K|MV).*$/gi, '')
      .replace(/\s*\(.*?(Official|Lyrics?|Audio|Video|Live).*?\)/gi, '')
      .replace(/\s*\[.*?(Official|Lyrics?|Audio|Video|Live).*?\]/gi, '')
      .trim();

    const separators = [' - ', ' – ', ' — ', ' | '];
    for (const sep of separators) {
      const idx = str.indexOf(sep);
      if (idx > 0) {
        return {
          artist: str.substring(0, idx).trim(),
          title: str.substring(idx + sep.length).trim()
        };
      }
    }
    return { artist: '', title: str };
  }

  function cleanTitle(title) {
    return title
      .replace(/\s*\(feat\..*?\)/gi, '')
      .replace(/\s*\[.*?\]/g, '')
      .trim();
  }

  /**
   * Heuristic to detect if a YouTube title looks like a song.
   * Returns false for titles like "Top 10 Strange Unexplained Internet Videos"
   * Returns true for titles like "Eminem - Lose Yourself" or "Despacito"
   */
  function looksLikeSong(title) {
    if (!title) return false;
    const lower = title.toLowerCase();

    // Non-music keywords — if title contains these, probably NOT a song
    const nonMusicPatterns = [
      /\btop\s*\d+/i,           // "Top 10", "Top 5"
      /\bhow\s+to\b/i,          // "How to..."
      /\btutorial\b/i,
      /\breact(s|ion|ing)?\b/i,  // "Reacts", "Reaction"
      /\breview(s|ing)?\b/i,
      /\bgameplay\b/i,
      /\bwalkthrough\b/i,
      /\bexplain(s|ed|ing)?\b/i,
      /\bcompilation\b/i,
      /\bpodcast\b/i,
      /\binterview\b/i,
      /\bunboxing\b/i,
      /\btimelapse\b/i,
      /\bvlog\b/i,
      /\bchallenge\b/i,
      /\bprank\b/i,
      /\bfunny\b/i,
      /\bfails?\b/i,
      /\bmemes?\b/i,
      /\bstream\b/i,
      /\blive\s*stream/i,
      /\bpart\s*\d+/i,           // "Part 1", "Part 2"
      /\bepisode\s*\d+/i,        // "Episode 3"
      /\bep\.\s*\d+/i,
      /\btest(ing|ed)?\b/i,
      /\bguide\b/i,
      /\btips\b/i,
      /\btricks\b/i,
      /\bstrange\b/i,
      /\bweird\b/i,
      /\bscariest\b/i,
      /\bcreepy\b/i,
      /\bmystery\b/i,
      /\btheory\b/i,
      /\bhistory\b/i,
      /\bdocumentary\b/i,
      /\bnews\b/i,
      /\bupdate\b/i,
      /\bvs\.?\b/i,
    ];

    for (const pat of nonMusicPatterns) {
      if (pat.test(title)) return false;
    }

    // Music indicators — if title has these, it IS a song
    const musicIndicators = /\b(official\s*(music\s*)?video|official\s*audio|lyrics?\s*video|music\s*video|lyric|audio|visualizer|mv)\b/i;
    if (musicIndicators.test(title)) return true;

    // Has a separator (Artist - Song pattern) — likely music
    if (/\s+[-–—·]\s+/.test(title)) return true;

    // Short titles (≤5 words) without non-music words are more likely songs
    const wordCount = title.replace(/[\(\[\{].*?[\)\]\}]/g, '').trim().split(/\s+/).length;
    if (wordCount <= 5) return true;

    // Long titles (>8 words) with no music cues are probably NOT songs
    if (wordCount > 8) return false;

    // Middle ground (6-8 words) — allow it, could be a song
    return true;
  }

  function parseTimeString(str) {
    if (!str) return 0;
    const parts = str.trim().split(':').map(Number);
    if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
    if (parts.length === 2) return parts[0] * 60 + parts[1];
    return parts[0] || 0;
  }

  function getYouTubeThumbnail() {
    const videoId = new URLSearchParams(location.search).get('v');
    return videoId ? `https://img.youtube.com/vi/${videoId}/mqdefault.jpg` : '';
  }

  // ─── Detection Loop ─────────────────────────────────────────────

  function detect() {
    // MULTI-TAB FIX: Only send updates if this tab is visible/active
    if (document.hidden) return;

    for (const [name, detector] of Object.entries(detectors)) {
      if (!detector.match()) continue;
      try {
        const info = detector.getSongInfo();
        if (info && info.title) {
          const songKey = `${info.artist}::${info.title}`;

          // Always send position updates (only from active tab due to guard above)
          try {
            chrome.runtime.sendMessage({
              type: 'PLAYBACK_UPDATE',
              data: {
                currentTime: info.currentTime,
                duration: info.duration,
                isPlaying: info.isPlaying
              }
            });
          } catch (e) { }

          // Only send song change if it's actually different
          if (songKey !== lastSongKey) {
            lastSongKey = songKey;
            try {
              chrome.runtime.sendMessage({
                type: 'SONG_DETECTED',
                data: info
              });
            } catch (e) { }
          }
          return;
        }
      } catch (e) {
        // Silently continue to next detector
      }
    }
  }

  // Start polling
  function startPolling() {
    if (pollingInterval) clearInterval(pollingInterval);
    detect();
    pollingInterval = setInterval(detect, 500);
  }

  // Listen for requests from popup/sidepanel/background
  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (msg.type === 'GET_CURRENT_SONG') {
      for (const [name, detector] of Object.entries(detectors)) {
        if (!detector.match()) continue;
        try {
          const info = detector.getSongInfo();
          if (info && info.title) {
            sendResponse({ data: info });
            return true;
          }
        } catch (e) { }
      }
      sendResponse({ data: null });
      return true;
    }
  });

  // Start after a short delay to let the page load
  setTimeout(startPolling, 1500);

  // Restart detection when tab becomes visible
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) {
      // Resume detection without resetting lastSongKey.
      // This way the same song won't be re-sent as SONG_DETECTED,
      // which would wipe the user's sync offset.
      detect();
    }
  });
})();
