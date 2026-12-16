// ==UserScript==
// @name         Weflab TTS 2.4.9
// @version      2.4.9
// @match        https://weflab.com/page/*
// @grant        none
// ==/UserScript==

(function () {
    'use strict';

    if (!('speechSynthesis' in window)) return;

    const DEDUP_MS = 2500;
    const RECENT_CHAT_TTL_MS = 18000;
    const QUEUE_MAX = 30;
    const START_GRACE_MS = 8000;

    const queue = [];
    const recentChatMap = new Map();

    let isSpeaking = false;
    let speakStartedAt = 0;
    let lastEnqueuedText = '';
    let lastEnqueuedAt = 0;
    let watchdogId = null;
    let graceId = null;
    let warmedUp = false;
    let cachedKoVoice = null;

    function pickKoreanVoice() {
        if (cachedKoVoice) return cachedKoVoice;
        const voices = window.speechSynthesis.getVoices() || [];
        if (!voices.length) return null;
        cachedKoVoice =
            voices.find((v) => /ko(-|_)?KR/i.test(v.lang)) ||
            voices.find((v) => /^ko\b/i.test(v.lang)) ||
            null;
        return cachedKoVoice;
    }

    if (typeof window.speechSynthesis.addEventListener === 'function') {
        window.speechSynthesis.addEventListener('voiceschanged', () => {
            cachedKoVoice = null;
            pickKoreanVoice();
        });
    }

    function warmupSpeech(forceSpeak) {
        if (warmedUp && !forceSpeak) return;
        warmedUp = true;
        try {
            pickKoreanVoice();
            if (window.speechSynthesis.paused) window.speechSynthesis.resume();
            const probe = new SpeechSynthesisUtterance(forceSpeak ? 'TTS 테스트' : ' ');
            probe.lang = 'ko-KR';
            if (!forceSpeak) probe.volume = 0;
            const voice = pickKoreanVoice();
            if (voice) probe.voice = voice;
            window.speechSynthesis.speak(probe);
        } catch (_) {}
    }

    document.addEventListener('pointerdown', () => warmupSpeech(false), { once: true, passive: true });
    document.addEventListener('keydown', () => warmupSpeech(false), { once: true, passive: true });

    function clearTimers() {
        if (watchdogId !== null) {
            clearTimeout(watchdogId);
            watchdogId = null;
        }
        if (graceId !== null) {
            clearTimeout(graceId);
            graceId = null;
        }
    }

    function resetState(cancelEngine) {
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

    function enqueue(text) {
        if (!text) return;
        const now = Date.now();
        pruneRecent(now);

        if (text === lastEnqueuedText && now - lastEnqueuedAt < DEDUP_MS) return;
        const prev = recentChatMap.get(text) || 0;
        if (now - prev < RECENT_CHAT_TTL_MS) return;
        if (queue.includes(text)) return;

        recentChatMap.set(text, now);
        lastEnqueuedText = text;
        lastEnqueuedAt = now;

        queue.push(text);
        if (queue.length > QUEUE_MAX) queue.shift();

        drainQueue();
    }

    function estimateMaxMs(text) {
        return Math.min(35000, Math.max(10000, Math.round(text.length * 340)));
    }

    function speakNext(text) {
        if (!text) return;
        resetState(false);

        isSpeaking = true;
        speakStartedAt = Date.now();

        const utter = new SpeechSynthesisUtterance(text);
        utter.lang = 'ko-KR';

        const voice = pickKoreanVoice();
        if (voice) utter.voice = voice;

        let settled = false;
        let started = false;

        const finish = () => {
            if (settled) return;
            settled = true;
            resetState(false);
            drainQueue();
        };

        utter.onstart = () => {
            started = true;
            if (graceId !== null) {
                clearTimeout(graceId);
                graceId = null;
            }
        };
        utter.onend = finish;
        utter.onerror = finish;

        watchdogId = setTimeout(() => {
            resetState(true);
            drainQueue();
        }, estimateMaxMs(text));

        graceId = setTimeout(() => {
            if (settled || started) return;
            if (!window.speechSynthesis.speaking && !window.speechSynthesis.pending) {
                finish();
            }
        }, START_GRACE_MS);

        try {
            if (window.speechSynthesis.paused) window.speechSynthesis.resume();
            window.speechSynthesis.speak(utter);
        } catch (_) {
            finish();
        }
    }

    function drainQueue() {
        if (isSpeaking || queue.length === 0) return;
        speakNext(queue.shift());
    }

    function isChatLightText(el) {
        if (!el || el.nodeType !== Node.ELEMENT_NODE) return false;
        const color = window.getComputedStyle(el).color;
        const m = color.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?/);
        if (!m) return false;
        const alpha = m[4] === undefined ? 1 : parseFloat(m[4]);
        return alpha > 0.2 && +m[1] >= 180 && +m[2] >= 180 && +m[3] >= 180;
    }

    function extractLightTexts(root) {
        const out = [];
        const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, null);
        let node;
        while ((node = walker.nextNode())) {
            const val = node.nodeValue ? node.nodeValue.trim() : '';
            if (val && node.parentElement && isChatLightText(node.parentElement)) {
                out.push(val);
            }
        }
        return out.join(' ').trim();
    }

    const observer = new MutationObserver((mutations) => {
        for (const m of mutations) {
            if (m.type === 'characterData') {
                const parent = m.target && m.target.parentElement;
                if (parent && isChatLightText(parent)) {
                    const text = (m.target.nodeValue || '').replace(/\s+/g, ' ').trim();
                    if (text) enqueue(text);
                }
                continue;
            }
            for (const node of m.addedNodes) {
                let text = '';
                if (node.nodeType === Node.ELEMENT_NODE) {
                    if (node.dataset && node.dataset.weflabTtsUi === '1') continue;
                    text = extractLightTexts(node);
                } else if (node.nodeType === Node.TEXT_NODE && node.parentElement && isChatLightText(node.parentElement)) {
                    text = (node.nodeValue || '').trim();
                }
                text = text.replace(/\s+/g, ' ').trim();
                if (text) enqueue(text);
            }
        }
    });

    function mountTestButton() {
        if (document.getElementById('weflab-tts-test-btn')) return;
        const btn = document.createElement('button');
        btn.id = 'weflab-tts-test-btn';
        btn.dataset.weflabTtsUi = '1';
        btn.textContent = 'TTS';
        btn.style.cssText = [
            'position:fixed',
            'right:10px',
            'bottom:14px',
            'z-index:99999',
            'padding:6px 10px',
            'font-size:12px',
            'border-radius:8px',
            'border:1px solid rgba(255,255,255,0.35)',
            'background:rgba(20,20,20,0.75)',
            'color:#fff'
        ].join(';');
        btn.addEventListener('click', () => {
            resetState(true);
            warmupSpeech(true);
        });
        document.body.appendChild(btn);
    }

    function startWatch() {
        if (!document.body) return;
        mountTestButton();
        observer.observe(document.body, {
            childList: true,
            subtree: true,
            characterData: true
        });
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

        if (isSpeaking && speakStartedAt > 0 && Date.now() - speakStartedAt > 36000) {
            resetState(true);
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
                resetState(false);
            }
            drainQueue();
        }
    });
})();
