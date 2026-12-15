// ==UserScript==
// @name         Weflab Chat Radio TTS Minimal
// @namespace    http://tampermonkey.net/
// @version      2.4.0-radio
// @description  위플랩 채팅 TTS + 정각/30분 시간 시보 (미니멀 모드)
// @match        https://weflab.com/page/*
// @updateURL    https://raw.githubusercontent.com/yeffii/weflab-sfx/main/weflab-radio.user.js
// @downloadURL  https://raw.githubusercontent.com/yeffii/weflab-sfx/main/weflab-radio.user.js
// @grant        none
// ==/UserScript==

(function() {
    'use strict';

    if (!('speechSynthesis' in window)) return;

    const RATE = 0.8;
    const DEDUP_MS = 2500;
    const RECENT_CHAT_TTL_MS = 6000;
    const PENDING_QUEUE_MAX = 30;
    const TTS_START_GRACE_MS = 4500;

    const queue = [];
    const recentChatMap = new Map();

    let isSpeaking = false;
    let speakStartedAt = 0;
    let lastSpokenText = '';
    let lastSpokenAt = 0;
    let lastChimeKey = '';
    let watchdogId = null;
    let startGraceId = null;
    let cachedKoVoice = null;

    function pickKoreanVoice() {
        if (cachedKoVoice) return cachedKoVoice;
        const voices = window.speechSynthesis.getVoices() || [];
        cachedKoVoice = voices.find((v) => /ko(-|_)?KR/i.test(v.lang)) || null;
        return cachedKoVoice;
    }

    if (typeof window.speechSynthesis.addEventListener === 'function') {
        window.speechSynthesis.addEventListener('voiceschanged', () => {
            cachedKoVoice = null;
            pickKoreanVoice();
        });
    }

    function clearTimers() {
        if (watchdogId !== null) {
            clearTimeout(watchdogId);
            watchdogId = null;
        }
        if (startGraceId !== null) {
            clearTimeout(startGraceId);
            startGraceId = null;
        }
    }

    function resetState({ cancelEngine = false } = {}) {
        clearTimers();
        isSpeaking = false;
        speakStartedAt = 0;
        if (cancelEngine) {
            try {
                window.speechSynthesis.cancel();
            } catch (_) {}
        }
    }

    function pruneRecent(now) {
        for (const [text, ts] of recentChatMap.entries()) {
            if (now - ts > RECENT_CHAT_TTL_MS) {
                recentChatMap.delete(text);
            }
        }
    }

    function enqueue(text, { priority = false } = {}) {
        if (!text) return;
        const now = Date.now();
        pruneRecent(now);

        if (!priority) {
            if (text === lastSpokenText && now - lastSpokenAt < DEDUP_MS) return;
            const prev = recentChatMap.get(text) || 0;
            if (now - prev < RECENT_CHAT_TTL_MS) return;
            if (queue.includes(text)) return;
            recentChatMap.set(text, now);
            queue.push(text);
            if (queue.length > PENDING_QUEUE_MAX) queue.shift();
        } else {
            queue.unshift(text);
        }

        drainQueue();
    }

    function estimateMaxMs(text) {
        return Math.min(25000, Math.max(9000, text.length * 320));
    }

    function speakText(text) {
        if (!text) return;
        resetState({ cancelEngine: false });

        isSpeaking = true;
        speakStartedAt = Date.now();
        lastSpokenText = text;
        lastSpokenAt = speakStartedAt;

        const utter = new SpeechSynthesisUtterance(text);
        utter.lang = 'ko-KR';
        utter.rate = RATE;
        const voice = pickKoreanVoice();
        if (voice) utter.voice = voice;

        let settled = false;
        let started = false;

        const finish = () => {
            if (settled) return;
            settled = true;
            lastSpokenAt = Date.now();
            resetState({ cancelEngine: false });
            drainQueue();
        };

        utter.onstart = () => {
            started = true;
            if (startGraceId !== null) {
                clearTimeout(startGraceId);
                startGraceId = null;
            }
        };
        utter.onend = finish;
        utter.onerror = finish;

        watchdogId = setTimeout(() => {
            resetState({ cancelEngine: true });
            lastSpokenAt = Date.now();
            drainQueue();
        }, estimateMaxMs(text));

        startGraceId = setTimeout(() => {
            if (settled || started) return;
            if (!window.speechSynthesis.speaking && !window.speechSynthesis.pending) {
                finish();
            }
        }, TTS_START_GRACE_MS);

        try {
            if (window.speechSynthesis.paused) window.speechSynthesis.resume();
            window.speechSynthesis.speak(utter);
        } catch (_) {
            finish();
        }
    }

    function drainQueue() {
        if (isSpeaking || queue.length === 0) return;
        const next = queue.shift();
        speakText(next);
    }

    function formatTimeChime(now) {
        const min = now.getMinutes();
        if (min !== 0 && min !== 30) return null;

        const h24 = now.getHours();
        const period = h24 < 12 ? '오전' : '오후';
        const h12 = h24 % 12 === 0 ? 12 : h24 % 12;

        if (min === 0) return `${period} ${h12}시 정각입니다.`;
        return `${period} ${h12}시 30분입니다.`;
    }

    function checkTimeChime() {
        const now = new Date();
        const min = now.getMinutes();
        const sec = now.getSeconds();
        if ((min !== 0 && min !== 30) || sec > 2) return;

        const key = `${now.getFullYear()}-${now.getMonth() + 1}-${now.getDate()} ${now.getHours()}:${min}`;
        if (key === lastChimeKey) return;
        lastChimeKey = key;

        const msg = formatTimeChime(now);
        if (!msg) return;

        resetState({ cancelEngine: true });
        enqueue(msg, { priority: true });
    }

    function isWhiteText(el) {
        if (!el || el.nodeType !== Node.ELEMENT_NODE) return false;
        const m = window.getComputedStyle(el).color.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/);
        return m && +m[1] >= 235 && +m[2] >= 235 && +m[3] >= 235;
    }

    function extractWhiteTexts(root) {
        const out = [];
        const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, null);
        let node;
        while ((node = walker.nextNode())) {
            const val = node.nodeValue ? node.nodeValue.trim() : '';
            if (val && node.parentElement && isWhiteText(node.parentElement)) {
                out.push(val);
            }
        }
        return out.join(' ').trim();
    }

    const observer = new MutationObserver((mutations) => {
        for (const m of mutations) {
            for (const node of m.addedNodes) {
                let text = '';
                if (node.nodeType === Node.ELEMENT_NODE) {
                    text = extractWhiteTexts(node);
                } else if (node.nodeType === Node.TEXT_NODE && node.parentElement && isWhiteText(node.parentElement)) {
                    text = (node.nodeValue || '').trim();
                }
                text = text.replace(/\s+/g, ' ').trim();
                if (text) enqueue(text);
            }
        }
    });

    function startWatch() {
        if (document.body) {
            observer.observe(document.body, { childList: true, subtree: true });
        }
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', startWatch);
    } else {
        startWatch();
    }

    setInterval(() => {
        try {
            if (window.speechSynthesis.paused) window.speechSynthesis.resume();
        } catch (_) {}

        if (isSpeaking && speakStartedAt > 0 && Date.now() - speakStartedAt > 26000) {
            resetState({ cancelEngine: true });
            lastSpokenAt = Date.now();
            drainQueue();
            return;
        }
        drainQueue();
    }, 3000);

    document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') {
            try {
                if (window.speechSynthesis.paused) window.speechSynthesis.resume();
            } catch (_) {}
            if (isSpeaking && !window.speechSynthesis.speaking && !window.speechSynthesis.pending) {
                resetState({ cancelEngine: false });
            }
            drainQueue();
        }
    });

    setInterval(checkTimeChime, 1000);
    checkTimeChime();
})();
