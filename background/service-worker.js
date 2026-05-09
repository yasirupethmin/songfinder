/**
 * SongFinder – Service Worker (Background)
 * Handles LRCLIB API calls, caching, active-tab tracking, and message relay.
 */

const LRCLIB_BASE = 'https://lrclib.net/api';
const CACHE_KEY = 'songfinder_lyrics_cache';

let currentSong = null;
let currentLyrics = null;
let currentPlayback = { currentTime: 0, duration: 0, isPlaying: false };
let activeTabId = null;       // Only accept messages from this tab
let syncOffset = 0;           // User-adjustable lyrics offset in seconds
let lastSongKey = '';         // Track current song to avoid resetting offset on re-detect

// ─── Active Tab Tracking ──────────────────────────────────────────
// Only listen to the tab that the user is actively viewing.

chrome.tabs.onActivated.addListener(async (activeInfo) => {
    activeTabId = activeInfo.tabId;
    // When switching tabs, request song info from the new active tab
    try {
        const response = await chrome.tabs.sendMessage(activeTabId, { type: 'GET_CURRENT_SONG' });
        if (response?.data) {
            handleSongDetected(response.data, activeTabId);
        }
    } catch (e) {
        // Tab might not have content script (e.g. chrome:// pages)
    }
});

// Track the active tab on startup
chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
    if (tabs[0]) activeTabId = tabs[0].id;
});

// Track when windows get focus
chrome.windows.onFocusChanged.addListener(async (windowId) => {
    if (windowId === chrome.windows.WINDOW_ID_NONE) return;
    try {
        const [tab] = await chrome.tabs.query({ active: true, windowId });
        if (tab) activeTabId = tab.id;
    } catch (e) { }
});

// ─── Message Handling ─────────────────────────────────────────────

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    // For content script messages: ONLY accept from the active tab
    const senderTabId = sender.tab?.id;
    const isFromActiveTab = !senderTabId || senderTabId === activeTabId;

    switch (msg.type) {
        case 'SONG_DETECTED':
            if (!isFromActiveTab) return; // Ignore non-active tabs
            handleSongDetected(msg.data, senderTabId);
            break;

        case 'PLAYBACK_UPDATE':
            if (!isFromActiveTab) return; // Ignore non-active tabs
            currentPlayback = msg.data;
            broadcastToExtension({
                type: 'PLAYBACK_POSITION',
                data: {
                    ...msg.data,
                    offset: syncOffset
                }
            });
            break;

        case 'GET_STATE':
            sendResponse({
                song: currentSong,
                lyrics: currentLyrics,
                playback: currentPlayback,
                offset: syncOffset
            });
            return true;

        case 'MANUAL_SEARCH':
            handleManualSearch(msg.query).then(result => {
                sendResponse(result);
            });
            return true;

        case 'SET_OFFSET':
            syncOffset = msg.offset;
            broadcastToExtension({
                type: 'OFFSET_CHANGED',
                data: { offset: syncOffset }
            });
            break;

        case 'OPEN_SIDEPANEL':
            if (msg.tabId && chrome.sidePanel) {
                chrome.sidePanel.open({ tabId: msg.tabId }).catch(() => {});
            }
            break;
    }
});

// ─── Song Detection Handler ───────────────────────────────────────

async function handleSongDetected(songInfo, tabId) {
    // Double-check this is still the active tab
    if (tabId && tabId !== activeTabId) return;

    const songKey = `${songInfo.artist}::${songInfo.title}`;

    // If same song is re-detected (e.g. after tab switch), do NOT reset offset
    if (songKey === lastSongKey) {
        currentSong = songInfo;
        // Just broadcast playback update so panel stays alive
        broadcastToExtension({
            type: 'PLAYBACK_POSITION',
            data: {
                currentTime: songInfo.currentTime || 0,
                duration: songInfo.duration || 0,
                isPlaying: songInfo.isPlaying !== false,
                offset: syncOffset
            }
        });
        return;
    }

    // Genuinely new song
    lastSongKey = songKey;
    currentSong = songInfo;
    syncOffset = 0; // Reset offset for new song

    // Notify UI about new song
    broadcastToExtension({
        type: 'SONG_CHANGED',
        data: songInfo
    });

    // Fetch lyrics with cascading search strategies
    const lyrics = await fetchLyricsWithFallback(songInfo.title, songInfo.artist, songInfo.duration);
    currentLyrics = lyrics;

    // ─── Auto-Sync: calculate intro offset ───────────────────────
    if (lyrics?.found && lyrics.syncedLyrics && lyrics.duration > 0 && songInfo.duration > 0) {
        const autoOffset = calculateAutoOffset(songInfo.duration, lyrics.duration, lyrics.syncedLyrics);
        if (autoOffset !== 0) {
            syncOffset = autoOffset;
            broadcastToExtension({
                type: 'AUTO_SYNC',
                data: { offset: autoOffset, mediaDuration: songInfo.duration, lyricsDuration: lyrics.duration }
            });
        }
    }

    // Send lyrics to UI
    broadcastToExtension({
        type: 'LYRICS_LOADED',
        data: lyrics
    });
}

/**
 * Auto-sync: intelligently calculate the offset between media and lyrics.
 * 
 * Strategy:
 * 1. If media is significantly longer than the lyrics track → intro detected
 * 2. Uses the first lyric timestamp to refine the estimate
 * 3. Rounds to nearest 0.5s for cleaner adjustment
 */
function calculateAutoOffset(mediaDuration, lyricsDuration, syncedLyrics) {
    const diff = mediaDuration - lyricsDuration;

    // Only auto-offset if media is 3+ seconds longer (likely has intro)
    if (diff < 3) return 0;

    // Parse the first lyric timestamp to understand when vocals start in the LRC
    const firstLyricTime = getFirstLyricTime(syncedLyrics);

    // The intro offset is the duration difference.
    // Most YouTube intros are at the beginning, so the full diff is the offset.
    // If the diff is very large (>60s), it might be a compilation — cap it.
    let autoOffset = Math.min(diff, 60);

    // Round to nearest 0.5s for cleaner feel
    autoOffset = Math.round(autoOffset * 2) / 2;

    return autoOffset;
}

function getFirstLyricTime(syncedLyrics) {
    const lines = syncedLyrics.split('\n');
    for (const line of lines) {
        const match = line.match(/^\[(\d+):(\d+)(?:\.(\d+))?\]\s*(.+)$/);
        if (match && match[4].trim()) {
            const min = parseInt(match[1]);
            const sec = parseInt(match[2]);
            const ms = match[3] ? parseInt(match[3].padEnd(3, '0')) : 0;
            return min * 60 + sec + ms / 1000;
        }
    }
    return 0;
}

// ─── LRCLIB API with Cascading Fallback ───────────────────────────

async function fetchLyricsWithFallback(title, artist, duration) {
    const cacheKey = `${artist}::${title}`;

    // Check cache first
    try {
        const cache = await chrome.storage.local.get(CACHE_KEY);
        const cached = cache[CACHE_KEY]?.[cacheKey];
        if (cached) return cached;
    } catch (e) { }

    // Build a list of search strategies to try
    const strategies = buildSearchStrategies(title, artist);

    for (const strategy of strategies) {
        try {
            const results = await searchLrclib(strategy.query, '');

            if (!results.length) continue;

            // Find best match — prefer synced lyrics + matching duration
            let best = null;

            if (duration > 0) {
                // First try: synced + duration match
                best = results.find(r =>
                    r.syncedLyrics && Math.abs(r.duration - duration) < 10
                );
                // Second try: synced, any duration
                if (!best) best = results.find(r => r.syncedLyrics);
                // Third try: any with duration match
                if (!best) best = results.find(r => Math.abs(r.duration - duration) < 10);
            } else {
                best = results.find(r => r.syncedLyrics);
            }

            if (!best) best = results[0];

            const lyricsData = {
                found: true,
                id: best.id,
                trackName: best.trackName,
                artistName: best.artistName,
                albumName: best.albumName,
                duration: best.duration,
                syncedLyrics: best.syncedLyrics || null,
                plainLyrics: best.plainLyrics || null,
                searchStrategy: strategy.name
            };

            // Cache it
            cacheResult(cacheKey, lyricsData);
            return lyricsData;
        } catch (err) {
            // Continue to next strategy
        }
    }

    return { found: false, syncedLyrics: null, plainLyrics: null };
}

/**
 * Build smart search queries using English-only word extraction.
 * Handles titles like "Ayeshmantha · Rikthayak (රික්තයක්) | RUDEBOYRAY [Official Video]"
 * by extracting only meaningful English/ASCII words and using separator logic.
 */
function buildSearchStrategies(title, artist) {
    const strategies = [];
    const NOISE = /^(official|video|audio|music|lyrics?|live|remix|hd|hq|4k|8k|mv|visualizer|vevo|remastered|version|edit|ft|feat|full|song|extended|original|cover|acoustic|instrumental|karaoke|slowed|reverb|bass|boosted|prod|by|the|a|an|and|or|with|from|clip|radio|clean|explicit|deluxe|bonus|track|premiere|teaser|trailer|trailer)$/i;

    // Extract English/Latin words only (no Sinhala, CJK, Arabic, etc.)
    function englishOnly(str) {
        return (str.match(/[a-zA-Z0-9']+/g) || []).filter(w => !NOISE.test(w) && w.length > 1);
    }

    // Clean title: remove [...], (...), and everything after |
    let cleanTitle = (title || '')
        .replace(/\[.*?\]/g, '')
        .replace(/\(.*?\)/g, '')
        .replace(/\|.*$/g, '')
        .replace(/\s+/g, ' ')
        .trim();

    // Check for separator: -, –, —, · (middle dot used by YouTube)
    const sepMatch = cleanTitle.match(/\s*[-–—·]\s*/);
    if (sepMatch) {
        const idx = cleanTitle.indexOf(sepMatch[0]);
        const beforeSep = cleanTitle.slice(0, idx).trim();
        const afterSep = cleanTitle.slice(idx + sepMatch[0].length).trim();
        const beforeWords = englishOnly(beforeSep);
        const afterWords = englishOnly(afterSep);

        // Best: combined from both sides (e.g. "Ayeshmantha Rikthayak")
        if (beforeWords.length > 0 && afterWords.length > 0) {
            const combined = [...beforeWords, ...afterWords.slice(0, 2)].join(' ');
            strategies.push({ name: 'smart-combined', query: combined });
        }
        // Try after-separator words (usually the song name)
        if (afterWords.length >= 1) {
            strategies.push({ name: 'smart-after', query: afterWords.slice(0, 3).join(' ') });
        }
        // Try before-separator words (usually the artist)
        if (beforeWords.length >= 2) {
            strategies.push({ name: 'smart-before', query: beforeWords.slice(0, 2).join(' ') });
        }
    } else {
        // No separator — use first 2-3 English words from title
        const titleWords = englishOnly(cleanTitle);
        if (titleWords.length >= 2) {
            strategies.push({ name: 'smart-title', query: titleWords.slice(0, 2).join(' ') });
        }
        if (titleWords.length >= 3) {
            strategies.push({ name: 'smart-title-3', query: titleWords.slice(0, 3).join(' ') });
        }
        if (titleWords.length === 1) {
            strategies.push({ name: 'smart-single', query: titleWords[0] });
        }
    }

    // If artist provided and not already in the first query, prepend it
    if (artist) {
        // Clean @mentions and brackets from artist
        const cleanArtist = (artist || '')
            .replace(/@\S+/g, '')
            .replace(/\[.*?\]/g, '')
            .replace(/\(.*?\)/g, '')
            .replace(/\|/g, ' ')
            .replace(/\s+/g, ' ')
            .trim();
        const artistWords = englishOnly(cleanArtist);
        if (artistWords.length > 0 && strategies.length > 0) {
            const first = strategies[0].query.toLowerCase();
            const artistStr = artistWords.join(' ').toLowerCase();
            if (!first.includes(artistStr)) {
                strategies.unshift({ name: 'smart-artist-combined', query: `${cleanArtist} ${strategies[0].query}` });
            }
        } else if (artistWords.length > 0) {
            strategies.push({ name: 'artist-only', query: artistWords.slice(0, 2).join(' ') });
        }
    }

    // Fallback: also try extracting words from artist field itself
    // This handles swapped title/artist (e.g. song name ended up in artist field)
    if (artist) {
        const cleanArtistOnly = (artist || '')
            .replace(/@\S+/g, '')
            .replace(/\[.*?\]/g, '')
            .replace(/\(.*?\)/g, '')
            .replace(/\|/g, ' ')
            .replace(/\s+/g, ' ')
            .trim();
        const artistOnlyWords = englishOnly(cleanArtistOnly);
        if (artistOnlyWords.length >= 2) {
            const fallback = artistOnlyWords.slice(0, 2).join(' ');
            if (!strategies.some(s => s.query.toLowerCase() === fallback.toLowerCase())) {
                strategies.push({ name: 'smart-artist-words', query: fallback });
            }
        }
    }

    // Deduplicate
    const seen = new Set();
    return strategies.filter(s => {
        const key = s.query.toLowerCase().trim();
        if (seen.has(key) || key.length < 2) return false;
        seen.add(key);
        return true;
    });
}

async function searchLrclib(query, artist) {
    const searchQ = artist ? `${artist} ${query}` : query;
    const url = `${LRCLIB_BASE}/search?q=${encodeURIComponent(searchQ)}`;

    const response = await fetch(url, {
        headers: {
            'Lrclib-Client': 'SongFinder-Extension/1.0.0 (https://github.com/songfinder)'
        }
    });

    if (!response.ok) {
        throw new Error(`LRCLIB API returned ${response.status}`);
    }

    return response.json();
}

function cacheResult(key, data) {
    chrome.storage.local.get(CACHE_KEY).then(cache => {
        const existing = cache[CACHE_KEY] || {};
        existing[key] = data;

        const keys = Object.keys(existing);
        if (keys.length > 100) {
            for (let i = 0; i < keys.length - 100; i++) {
                delete existing[keys[i]];
            }
        }

        chrome.storage.local.set({ [CACHE_KEY]: existing });
    }).catch(() => { });
}

// ─── Manual Search Handler ────────────────────────────────────────

async function handleManualSearch(query) {
    try {
        const results = await searchLrclib(query, '');
        if (!results.length) {
            return { found: false };
        }

        const best = results.find(r => r.syncedLyrics) || results[0];

        const lyricsData = {
            found: true,
            id: best.id,
            trackName: best.trackName,
            artistName: best.artistName,
            albumName: best.albumName,
            duration: best.duration,
            syncedLyrics: best.syncedLyrics || null,
            plainLyrics: best.plainLyrics || null
        };

        // Try to find album artwork via iTunes Search API (free, no key needed)
        let artworkUrl = '';
        try {
            const itunesQuery = `${best.artistName} ${best.trackName}`.trim();
            const itunesResp = await fetch(
                `https://itunes.apple.com/search?term=${encodeURIComponent(itunesQuery)}&media=music&limit=3`
            );
            if (itunesResp.ok) {
                const itunesData = await itunesResp.json();
                if (itunesData.results?.length > 0) {
                    // Get high-res artwork (600x600)
                    artworkUrl = itunesData.results[0].artworkUrl100?.replace('100x100', '600x600') || '';
                }
            }
        } catch (e) { }

        currentSong = {
            title: best.trackName,
            artist: best.artistName,
            source: 'Manual Search',
            artwork: artworkUrl
        };
        currentLyrics = lyricsData;
        syncOffset = 0;

        broadcastToExtension({ type: 'SONG_CHANGED', data: currentSong });
        broadcastToExtension({ type: 'LYRICS_LOADED', data: lyricsData });

        return lyricsData;
    } catch (err) {
        return { found: false, error: err.message };
    }
}

// ─── Broadcast Helper ─────────────────────────────────────────────

function broadcastToExtension(message) {
    chrome.runtime.sendMessage(message).catch(() => {
        // Side panel or popup might not be open — that's fine
    });
}

// ─── Side Panel Behavior ──────────────────────────────────────────

if (chrome.sidePanel && chrome.sidePanel.setPanelBehavior) {
    chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: false }).catch(() => { });
}
