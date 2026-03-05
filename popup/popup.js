/**
 * SongFinder – Popup Script
 */

(() => {
    'use strict';

    const cardTitle = document.getElementById('card-title');
    const cardArtist = document.getElementById('card-artist');
    const cardArtwork = document.getElementById('card-artwork');
    const cardSource = document.getElementById('card-source');
    const searchInput = document.getElementById('q-input');
    const searchBtn = document.getElementById('q-btn');
    const openPanelBtn = document.getElementById('open-panel-btn');

    // ─── Initialize ────────────────────────────────────────────
    init();

    async function init() {
        // Get current state
        try {
            const state = await chrome.runtime.sendMessage({ type: 'GET_STATE' });
            if (state?.song) {
                updateCard(state.song);
            }
        } catch (e) { }

        // Listen for updates while popup is open
        chrome.runtime.onMessage.addListener((msg) => {
            if (msg.type === 'SONG_CHANGED') {
                updateCard(msg.data);
            }
        });

        // Search
        searchBtn.addEventListener('click', doSearch);
        searchInput.addEventListener('keydown', (e) => {
            if (e.key === 'Enter') doSearch();
        });

        // Open side panel
        openPanelBtn.addEventListener('click', async () => {
            const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
            if (tab) {
                chrome.runtime.sendMessage({ type: 'OPEN_SIDEPANEL', tabId: tab.id });
            }
            window.close();
        });
    }

    function updateCard(info) {
        cardTitle.textContent = info.title || 'Unknown';
        cardArtist.textContent = info.artist || '';
        cardSource.textContent = info.source || '';

        if (info.artwork) {
            cardArtwork.src = info.artwork;
            cardArtwork.classList.add('visible');
        }
    }

    async function doSearch() {
        const query = searchInput.value.trim();
        if (!query) return;

        cardTitle.textContent = 'Searching...';
        cardArtist.textContent = query;
        cardSource.textContent = '';

        try {
            const result = await chrome.runtime.sendMessage({
                type: 'MANUAL_SEARCH',
                query
            });

            if (result?.found) {
                cardTitle.textContent = result.trackName || query;
                cardArtist.textContent = result.artistName || '';
                cardSource.textContent = 'LRCLIB';

                // Open side panel to show lyrics
                const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
                if (tab) {
                    chrome.runtime.sendMessage({ type: 'OPEN_SIDEPANEL', tabId: tab.id });
                }
            } else {
                cardTitle.textContent = 'No results found';
                cardArtist.textContent = 'Try different keywords';
            }
        } catch (e) {
            cardTitle.textContent = 'Search failed';
            cardArtist.textContent = 'Please try again';
        }

        searchInput.value = '';
    }

})();
