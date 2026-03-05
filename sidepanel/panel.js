/**
 * SongFinder – Side Panel (Lyrics Display + Sync Engine)
 * 
 * Sync modes:
 *  - Auto ⚡: duration-based offset for intros
 *  - Tap-to-Sync 🎯: click the line you're HEARING → perfect offset
 *  - Manual ±: fine-tune 0.5s steps
 */

(() => {
    'use strict';

    // ─── DOM ─────────────────────────────────────────────────────
    const appEl = document.getElementById('app');
    const artwork = document.getElementById('artwork');
    const songTitle = document.getElementById('song-title');
    const songArtist = document.getElementById('song-artist');
    const songSource = document.getElementById('song-source');
    const progressFill = document.getElementById('progress-fill');
    const timeCurrent = document.getElementById('time-current');
    const timeDuration = document.getElementById('time-duration');
    const searchInput = document.getElementById('search-input');
    const searchBtn = document.getElementById('search-btn');
    const lyricsLines = document.getElementById('lyrics-lines');
    const lyricsScroll = document.getElementById('lyrics-scroll');
    const tapSyncBtn = document.getElementById('tap-sync-btn');
    const offsetMinus = document.getElementById('offset-minus');
    const offsetPlus = document.getElementById('offset-plus');
    const offsetLabel = document.getElementById('offset-label');
    const stateDetecting = document.getElementById('state-detecting');
    const stateLoading = document.getElementById('state-loading');
    const stateNoResults = document.getElementById('state-noresults');
    const stateLyrics = document.getElementById('state-lyrics');

    // ─── State ───────────────────────────────────────────────────
    let parsedLyrics = [];
    let currentLineIndex = -1;
    let isSynced = false;
    let syncOffset = 0;
    let syncMode = 'none';       // 'none' | 'auto' | 'tap' | 'manual'
    let tapSyncActive = false;   // Sync-mode: clicking a line sets offset
    let currentSongInfo = null;
    let lastPlaybackTime = 0;

    const OFFSET_STEP = 0.5;

    // ─── Init ────────────────────────────────────────────────────
    init();

    async function init() {
        try {
            const state = await chrome.runtime.sendMessage({ type: 'GET_STATE' });
            if (state?.song) { currentSongInfo = state.song; updateSongInfo(state.song); }
            if (state?.lyrics) { handleLyricsLoaded(state.lyrics); }
            if (state?.playback) { lastPlaybackTime = state.playback.currentTime; updatePlayback(state.playback); }
            if (state?.offset && state.offset !== 0) { syncOffset = state.offset; syncMode = 'auto'; updateOffsetDisplay(); }
        } catch (e) { }

        chrome.runtime.onMessage.addListener((msg) => {
            switch (msg.type) {
                case 'SONG_CHANGED':
                    currentSongInfo = msg.data;
                    updateSongInfo(msg.data);
                    showState('loading');
                    resetSync();
                    break;
                case 'LYRICS_LOADED':
                    handleLyricsLoaded(msg.data);
                    break;
                case 'PLAYBACK_POSITION':
                    lastPlaybackTime = msg.data.currentTime;
                    updatePlayback(msg.data);
                    break;
                case 'AUTO_SYNC':
                    if (syncMode === 'none') {
                        syncOffset = msg.data.offset;
                        syncMode = 'auto';
                        updateOffsetDisplay();
                    }
                    break;
            }
        });

        searchBtn.addEventListener('click', doSearch);
        searchInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') doSearch(); });
        offsetMinus.addEventListener('click', () => adjustOffset(-OFFSET_STEP));
        offsetPlus.addEventListener('click', () => adjustOffset(OFFSET_STEP));
        offsetLabel.addEventListener('click', resetSync);
        tapSyncBtn.addEventListener('click', toggleTapSync);

        // ── Visibility-change: re-fetch full state when panel becomes visible ──
        // This fixes the bug where sync drifts after switching tabs and back.
        document.addEventListener('visibilitychange', async () => {
            if (document.hidden) return;
            try {
                const state = await chrome.runtime.sendMessage({ type: 'GET_STATE' });
                if (state?.playback) {
                    lastPlaybackTime = state.playback.currentTime;
                    updatePlayback(state.playback);
                }
                if (state?.offset !== undefined) {
                    syncOffset = state.offset;
                    if (syncOffset !== 0 && syncMode === 'none') syncMode = 'auto';
                    updateOffsetDisplay();
                }
            } catch (e) { }
        });
    }

    // ─── SYNC RESET ──────────────────────────────────────────────
    function resetSync() {
        syncOffset = 0;
        syncMode = 'none';
        tapSyncActive = false;
        updateTapSyncUI();
        updateOffsetDisplay();
        chrome.runtime.sendMessage({ type: 'SET_OFFSET', offset: 0 }).catch(() => { });
    }

    // ═══════════════════════════════════════════════════════════════
    // TAP-TO-SYNC
    //
    // Correct approach:
    //   1. User clicks "Tap to Sync" → ALL lyric lines become clickable
    //   2. User scrolls to find the line they're CURRENTLY HEARING
    //   3. User clicks THAT line
    //   4. offset = clickedLine.time - currentPlaybackTime
    //   5. Lyrics are now perfectly synced
    //
    // This works for intros, outros, AND mid-song clips because
    // the user picks the correct line themselves.
    // ═══════════════════════════════════════════════════════════════

    function toggleTapSync() {
        tapSyncActive = !tapSyncActive;
        updateTapSyncUI();
    }

    function handleLyricLineClick(index) {
        if (!tapSyncActive) return;
        if (index < 0 || index >= parsedLyrics.length) return;

        // The user says: "I am hearing line [index] RIGHT NOW"
        // So: playbackTime + offset should equal this line's time
        // offset = lineTime - playbackTime
        const lineTime = parsedLyrics[index].time;
        const newOffset = lineTime - lastPlaybackTime;

        // Round to nearest 0.5s
        syncOffset = Math.round(newOffset * 2) / 2;
        syncMode = 'tap';
        tapSyncActive = false;

        updateTapSyncUI();
        updateOffsetDisplay();
        chrome.runtime.sendMessage({ type: 'SET_OFFSET', offset: syncOffset }).catch(() => { });

        // Flash success
        tapSyncBtn.classList.add('synced');
        setTimeout(() => tapSyncBtn.classList.remove('synced'), 2000);

        // Immediately re-sync display
        syncLyrics(lastPlaybackTime + syncOffset);
    }

    function updateTapSyncUI() {
        const label = tapSyncBtn.querySelector('span');
        if (tapSyncActive) {
            tapSyncBtn.classList.add('active');
            tapSyncBtn.classList.remove('synced');
            label.textContent = '👆 Click the line you hear!';
            lyricsLines.classList.add('tap-mode');
        } else {
            tapSyncBtn.classList.remove('active');
            label.textContent = 'Tap to Sync';
            lyricsLines.classList.remove('tap-mode');
        }
    }

    // ─── Offset fine-tune ─────────────────────────────────────────
    function adjustOffset(delta) {
        syncOffset = Math.round((syncOffset + delta) * 10) / 10;
        syncMode = 'manual';
        tapSyncActive = false;
        updateTapSyncUI();
        updateOffsetDisplay();
        chrome.runtime.sendMessage({ type: 'SET_OFFSET', offset: syncOffset }).catch(() => { });
    }

    function updateOffsetDisplay() {
        const sign = syncOffset > 0 ? '+' : '';
        let tag = '', cls = '';
        if (syncMode === 'auto') { tag = ' ⚡'; cls = 'offset-auto'; }
        else if (syncMode === 'tap') { tag = ' 🎯'; cls = 'offset-tap'; }
        else if (syncOffset > 0) { cls = 'offset-positive'; }
        else if (syncOffset < 0) { cls = 'offset-negative'; }
        offsetLabel.textContent = `${sign}${syncOffset.toFixed(1)}s${tag}`;
        offsetLabel.className = cls;
    }

    // ─── UI States ────────────────────────────────────────────────
    function showState(name) {
        [stateDetecting, stateLoading, stateNoResults, stateLyrics].forEach(el => el.classList.remove('active'));
        const map = { detecting: stateDetecting, loading: stateLoading, noresults: stateNoResults, lyrics: stateLyrics };
        if (map[name]) map[name].classList.add('active');
    }

    function updateSongInfo(info) {
        songTitle.textContent = info.title || 'Unknown Title';
        songArtist.textContent = info.artist || 'Unknown Artist';
        songSource.textContent = info.source || '';
        if (info.artwork) {
            setArtwork(info.artwork);
        } else {
            // No artwork provided — try to fetch it
            fetchArtworkFallback(info.title, info.artist);
        }
    }

    function setArtwork(url) {
        artwork.crossOrigin = 'anonymous';
        artwork.src = url;
        artwork.classList.add('visible');
        artwork.onload = () => extractAndApplyColors(artwork);
        artwork.onerror = () => {
            artwork.classList.remove('visible');
            resetArtColors();
        };
    }

    async function fetchArtworkFallback(title, artist) {
        // 1. Try iTunes Search API
        try {
            const q = `${artist || ''} ${title || ''}`.trim();
            if (q) {
                const resp = await fetch(
                    `https://itunes.apple.com/search?term=${encodeURIComponent(q)}&media=music&limit=3`
                );
                if (resp.ok) {
                    const data = await resp.json();
                    if (data.results?.length > 0) {
                        const artUrl = data.results[0].artworkUrl100?.replace('100x100', '600x600');
                        if (artUrl) { setArtwork(artUrl); return; }
                    }
                }
            }
        } catch (e) { }

        // 2. Try YouTube thumbnail from current tab URL
        try {
            const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
            if (tab?.url) {
                const url = new URL(tab.url);
                let videoId = null;
                if (url.hostname.includes('youtube.com')) {
                    videoId = url.searchParams.get('v');
                } else if (url.hostname.includes('youtu.be')) {
                    videoId = url.pathname.slice(1);
                }
                if (videoId) {
                    setArtwork(`https://img.youtube.com/vi/${videoId}/hqdefault.jpg`);
                    return;
                }
            }
        } catch (e) { }

        // 3. No artwork found
        artwork.classList.remove('visible');
        resetArtColors();
    }

    // ─── Cover Art Color Extraction ──────────────────────────────

    function extractAndApplyColors(img) {
        try {
            const canvas = document.createElement('canvas');
            const ctx = canvas.getContext('2d', { willReadFrequently: true });
            const size = 64; // down-sample for speed
            canvas.width = size;
            canvas.height = size;
            ctx.drawImage(img, 0, 0, size, size);
            const data = ctx.getImageData(0, 0, size, size).data;

            // Collect saturated, non-dark/non-white pixels
            const buckets = [];
            for (let i = 0; i < data.length; i += 16) { // sample every 4th pixel
                const r = data[i], g = data[i + 1], b = data[i + 2];
                const max = Math.max(r, g, b), min = Math.min(r, g, b);
                const lum = (r * 0.299 + g * 0.587 + b * 0.114);
                const sat = max === 0 ? 0 : (max - min) / max;
                // Skip very dark, very bright, or very desaturated
                if (lum < 30 || lum > 240 || sat < 0.15) continue;
                buckets.push([r, g, b]);
            }

            if (buckets.length < 5) { resetArtColors(); return; }

            // Simple k-means with k=2 to find two dominant colors
            const [c1, c2] = kMeans2(buckets);

            // Ensure c1 is the more vibrant one
            const vib1 = colorVibrance(c1), vib2 = colorVibrance(c2);
            const primary = vib1 >= vib2 ? c1 : c2;
            const secondary = vib1 >= vib2 ? c2 : c1;

            // Build a lighter tint of primary
            const light = primary.map(v => Math.min(255, v + 80));

            appEl.style.setProperty('--art-primary', `rgb(${primary.join(',')})`);
            appEl.style.setProperty('--art-secondary', `rgb(${secondary.join(',')})`);
            appEl.style.setProperty('--art-light', `rgb(${light.join(',')})`);
            appEl.style.setProperty('--art-primary-alpha', `rgba(${primary.join(',')},0.25)`);
            appEl.style.setProperty('--art-secondary-alpha', `rgba(${secondary.join(',')},0.18)`);
        } catch (e) {
            resetArtColors();
        }
    }

    function resetArtColors() {
        appEl.style.removeProperty('--art-primary');
        appEl.style.removeProperty('--art-secondary');
        appEl.style.removeProperty('--art-light');
        appEl.style.removeProperty('--art-primary-alpha');
        appEl.style.removeProperty('--art-secondary-alpha');
    }

    function colorVibrance([r, g, b]) {
        const max = Math.max(r, g, b), min = Math.min(r, g, b);
        return (max - min) + max * 0.3;
    }

    function kMeans2(pixels) {
        // Pick two initial centroids far apart
        let c1 = pixels[0];
        let maxDist = 0;
        let c2 = pixels[1];
        for (const p of pixels) {
            const d = colorDist(c1, p);
            if (d > maxDist) { maxDist = d; c2 = p; }
        }

        for (let iter = 0; iter < 8; iter++) {
            const g1 = [], g2 = [];
            for (const p of pixels) {
                if (colorDist(p, c1) <= colorDist(p, c2)) g1.push(p);
                else g2.push(p);
            }
            if (g1.length > 0) c1 = centroid(g1);
            if (g2.length > 0) c2 = centroid(g2);
        }
        return [c1.map(Math.round), c2.map(Math.round)];
    }

    function colorDist(a, b) {
        return (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2;
    }

    function centroid(group) {
        const len = group.length;
        const sum = [0, 0, 0];
        for (const p of group) { sum[0] += p[0]; sum[1] += p[1]; sum[2] += p[2]; }
        return [sum[0] / len, sum[1] / len, sum[2] / len];
    }

    // ─── Lyrics ───────────────────────────────────────────────────
    function handleLyricsLoaded(lyrics) {
        if (!lyrics || !lyrics.found) {
            if (currentSongInfo && !lyrics?._autoRetried) { autoRetrySearch(); return; }
            showState('noresults');
            return;
        }
        if (lyrics.syncedLyrics) {
            parsedLyrics = parseLRC(lyrics.syncedLyrics);
            isSynced = true;
            renderSyncedLyrics();
            showState('lyrics');
        } else if (lyrics.plainLyrics) {
            isSynced = false;
            renderPlainLyrics(lyrics.plainLyrics);
            showState('lyrics');
        } else {
            if (currentSongInfo && !lyrics?._autoRetried) { autoRetrySearch(); return; }
            showState('noresults');
        }
    }

    /**
     * Smarter auto-retry: extract English/numeric words only,
     * try first 2 words, handle dash-separated titles.
     */
    async function autoRetrySearch() {
        if (!currentSongInfo) return;
        showState('loading');
        songArtist.textContent = 'Auto-retrying search...';

        const rawTitle = currentSongInfo.title || '';
        const artist = currentSongInfo.artist || '';

        // Build a list of queries to try in order
        const queries = buildSmartQueries(rawTitle, artist);

        for (const q of queries) {
            try {
                const result = await chrome.runtime.sendMessage({ type: 'MANUAL_SEARCH', query: q });
                if (result?.found) {
                    songTitle.textContent = result.trackName || currentSongInfo.title;
                    songArtist.textContent = result.artistName || artist;
                    result._autoRetried = true;
                    handleLyricsLoaded(result);
                    return;
                }
            } catch (e) { }
        }

        // All queries failed
        songArtist.textContent = artist;
        showState('noresults');
    }

    /**
     * Build smart search queries following these exact rules:
     * 1. Only use English/numeric words (ignore other scripts)
     * 2. If there's a dash: combine both sides first (most specific),
     *    then try before-dash, then after-dash as fallbacks
     * 3. If no dash: search the first 2 English words
     * 4. Never let a single generic word be the FIRST query
     */
    function buildSmartQueries(title, artist) {
        const queries = [];

        // Extract only English/numeric words (2+ chars), skip noise words
        const noiseWords = new Set(['official', 'video', 'audio', 'music', 'lyrics', 'lyric',
            'live', 'remix', 'hd', 'hq', 'mv', 'visualizer', 'vevo', 'full', 'version',
            'remastered', 'original', 'extended', 'edit', 'radio', 'explicit']);

        const englishOnly = (str) =>
            (str.match(/[a-zA-Z0-9']+/g) || [])
                .filter(w => w.length > 1 && !noiseWords.has(w.toLowerCase()));

        // Clean parenthetical/bracket noise first
        const cleaned = title
            .replace(/[\(\[].*?[\)\]]/g, '')
            .replace(/\|.*$/g, '')
            .trim();

        // Check for separator: -, –, —, · (middle dot used by YouTube)
        const dashMatch = cleaned.match(/^(.+?)\s*[-–—·]\s*(.+)$/);

        if (dashMatch) {
            const wordsBefore = englishOnly(dashMatch[1].trim());
            const wordsAfter = englishOnly(dashMatch[2].trim());

            // BEST: Combine both sides → most specific query (e.g. "Eminem Lose Yourself")
            const combined = [...wordsBefore.slice(0, 2), ...wordsAfter.slice(0, 2)];
            if (combined.length >= 2) {
                queries.push(combined.join(' '));
            }

            // Then try before-dash (first 2 words)
            if (wordsBefore.length >= 2) {
                queries.push(wordsBefore.slice(0, 2).join(' '));
            }

            // Then try after-dash (first 2 words)
            if (wordsAfter.length >= 2) {
                queries.push(wordsAfter.slice(0, 2).join(' '));
            }

            // Last resort: single words (only if nothing else worked)
            if (queries.length === 0) {
                if (wordsBefore.length === 1) queries.push(wordsBefore[0]);
                if (wordsAfter.length === 1) queries.push(wordsAfter[0]);
            }
        } else {
            // No dash — just extract first 2 English words
            const words = englishOnly(cleaned);
            if (words.length >= 2) {
                queries.push(words.slice(0, 2).join(' '));
            } else if (words.length === 1) {
                queries.push(words[0]);
            }
        }

        // If we have artist info, add one artist-combined query at the top
        // but ONLY if we have song words to combine with
        if (artist && queries.length > 0) {
            const cleanArtist = artist
                .replace(/@\S+/g, '')
                .replace(/\|/g, ' ')
                .replace(/\s+/g, ' ')
                .trim();
            const songWords = englishOnly(cleaned);
            if (songWords.length >= 1) {
                const artistWords = englishOnly(cleanArtist);
                // Don't duplicate if artist words are already in the first query
                const first = queries[0].toLowerCase();
                const artistStr = artistWords.join(' ').toLowerCase();
                if (artistStr && !first.includes(artistStr)) {
                    queries.unshift(`${cleanArtist} ${songWords.slice(0, 2).join(' ')}`);
                }
            }
        }

        // Fallback: try words from artist field itself (handles swapped title/artist)
        if (artist) {
            const cleanArtist = artist
                .replace(/@\S+/g, '')
                .replace(/[\(\[].*?[\)\]]/g, '')
                .replace(/\|/g, ' ')
                .replace(/\s+/g, ' ')
                .trim();
            const artistOnlyWords = englishOnly(cleanArtist);
            if (artistOnlyWords.length >= 2) {
                const fallback = artistOnlyWords.slice(0, 2).join(' ');
                if (!queries.includes(fallback)) {
                    queries.push(fallback);
                }
            }
        }

        // Deduplicate
        return [...new Set(queries)].filter(q => q.length > 0);
    }

    function parseLRC(lrcText) {
        const result = [];
        for (const line of lrcText.split('\n')) {
            const m = line.match(/^\[(\d{1,3}):(\d{2})(?:\.(\d{1,3}))?\]\s*(.*)$/);
            if (m) {
                const time = parseInt(m[1]) * 60 + parseInt(m[2]) + (m[3] ? parseInt(m[3].padEnd(3, '0')) / 1000 : 0);
                result.push({ time, text: m[4].trim() });
            }
        }
        return result.sort((a, b) => a.time - b.time);
    }

    // ─── Render ───────────────────────────────────────────────────
    function renderSyncedLyrics() {
        lyricsLines.innerHTML = '';
        currentLineIndex = -1;

        parsedLyrics.forEach((line, i) => {
            const el = document.createElement('div');
            el.classList.add('lyric-line');
            el.dataset.index = i;

            if (!line.text || line.text === '♪' || line.text === '...') {
                el.classList.add('instrumental');
                el.textContent = '';
            } else {
                el.textContent = line.text;
            }

            // THIS IS THE KEY: clicking a line in tap-sync mode sets the offset
            el.addEventListener('click', () => {
                if (tapSyncActive) {
                    handleLyricLineClick(i);
                }
            });

            lyricsLines.appendChild(el);
        });
    }

    function renderPlainLyrics(text) {
        lyricsLines.innerHTML = '';
        const el = document.createElement('div');
        el.classList.add('plain-lyrics');
        el.textContent = text;
        lyricsLines.appendChild(el);
    }

    // ─── Playback ─────────────────────────────────────────────────
    function updatePlayback(data) {
        const { currentTime, duration } = data;
        if (duration > 0) progressFill.style.width = `${Math.min(currentTime / duration * 100, 100)}%`;
        timeCurrent.textContent = formatTime(currentTime);
        if (duration > 0) timeDuration.textContent = formatTime(duration);
        if (isSynced && parsedLyrics.length > 0) syncLyrics(currentTime + syncOffset);
    }

    // ─── Sync Engine ──────────────────────────────────────────────
    function syncLyrics(adjustedTime) {
        let idx = -1;
        for (let i = parsedLyrics.length - 1; i >= 0; i--) {
            if (adjustedTime >= parsedLyrics[i].time - 0.2) { idx = i; break; }
        }
        if (idx !== currentLineIndex) highlightLine(idx);
    }

    function highlightLine(index) {
        const allLines = lyricsLines.querySelectorAll('.lyric-line');
        allLines.forEach((el, i) => {
            el.classList.remove('active', 'past');
            if (i < index) el.classList.add('past');
        });
        if (index >= 0 && index < allLines.length) {
            const el = allLines[index];
            el.classList.add('active');
            // Don't auto-scroll when user is in tap-sync mode (they're scrolling manually)
            if (!tapSyncActive) {
                const scrollTo = el.offsetTop - lyricsScroll.clientHeight / 3 + el.offsetHeight / 2;
                lyricsScroll.scrollTo({ top: Math.max(0, scrollTo), behavior: 'smooth' });
            }
            currentLineIndex = index;
        }
    }

    // ─── Manual Search ────────────────────────────────────────────
    async function doSearch() {
        const query = searchInput.value.trim();
        if (!query) return;
        showState('loading');
        songTitle.textContent = query;
        songArtist.textContent = 'Searching...';
        songSource.textContent = 'MANUAL';
        try {
            const result = await chrome.runtime.sendMessage({ type: 'MANUAL_SEARCH', query });
            if (result?.found) {
                songTitle.textContent = result.trackName || query;
                songArtist.textContent = result.artistName || '';
                result._autoRetried = true;
                handleLyricsLoaded(result);
            } else {
                songTitle.textContent = query;
                songArtist.textContent = '';
                showState('noresults');
            }
        } catch (e) { showState('noresults'); }
        searchInput.value = '';
    }

    function formatTime(s) {
        if (!s || isNaN(s)) return '0:00';
        return `${Math.floor(s / 60)}:${Math.floor(s % 60).toString().padStart(2, '0')}`;
    }

})();
