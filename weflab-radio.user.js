// ==UserScript==
// @name         Weflab White Chat TTS Only (Triple Echo + Fallback)
// @namespace    http://tampermonkey.net/
// @version      2.4.5-radio
// @description  위플랩 흰색 채팅 3단 에코 + ko-KR 미탐지 시 기본 TTS 엔진 폴백
// @match        https://weflab.com/page/*
// @updateURL    https://raw.githubusercontent.com/yeffii/weflab-sfx/main/weflab-radio.user.js
// @downloadURL  https://raw.githubusercontent.com/yeffii/weflab-sfx/main/weflab-radio.user.js
// @grant        none
// ==/UserScript==

(function() {
    'use strict';

    if (!('speechSynthesis' in window)) return;

    const RATES = [1.0, 0.8, 0.6];
    const ECHO_GAP_MS = 600;

    const DEDUP_MS = 2500;
    const RECENT_CHAT_TTL_MS = 15000;
    const QUEUE_MAX = 30;
    const START_GRACE_MS = 8000; // 커스텀 엔진 콜드스타트 여유

    const queue = [];
    const recentChatMap = new Map();

    let isSpeaking = false;
    let speakStartedAt = 0;
    let lastEnqueuedText = '';
    let lastEnqueuedAt = 0;
    let watchdogId = null;
    let graceId = null;
    let gapTimerId = null;
    let warmedUp = false;
    let cachedKoVoice = null;

    function pickKoreanVoice() {
        if (cachedKoVoice) return cachedKoVoice;
        const voices = window.speechSynthesis.getVoices() || [];
        if (!voices.length) return null;
        cachedKoVoice =
            voices.find((v) => /ko(-|_)?KR/i.test(v.lang)) ||
            voices.find((v) => /^ko\b/i.test(v.lang)) ||
            null; // 못 찾으면 null -> 기본 엔진 강제 사용
        return cachedKoVoice;
    }

    if (typeof window.speechSynthesis.addEventListener === 'function') {
        window.speechSynthesis.addEventListener('voiceschanged', () => {
            cachedKoVoice = null;
            pickKoreanVoice();
        });
    }

    function warmupSpeech() {
        if (warmedUp) return;
        warmedUp = true;
        try {
            pickKoreanVoice();
            if (window.speechSynthesis.paused) window.speechSynthesis.resume();
            const probe = new SpeechSynthesisUtterance(' ');
            probe.lang = 'ko-KR';
            probe.volume = 0;
            window.speechSynthesis.speak(probe);
        } catch (_) {}
    }

    document.addEventListener('pointerdown', warmupSpeech, { once: true, passive: true });
    document.addEventListener('keydown', warmupSpeech, { once: true, passive: true });

    function clearTimers() {
        if (watchdogId !== null) {
            clearTimeout(watchdogId);
            watchdogId = null;
        }
        if (graceId !== null) {
            clearTimeout(graceId);
            graceId = null;
        }
        if (gapTimerId !== null) {
            clearTimeout(gapTimerId);
            gapTimerId = null;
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

    function enqueue(text) {
        if (!text) return;
        const now = Date.now();
        pruneRecent(now);

        if (text === lastEnqueuedText && now - lastEnqueuedAt < DEDUP_MS) return;
        const prev = recentChatMap.get(text) || 0;
        if (now - prev < RECENT_CHAT_TTL_MS) return;
        if (queue.some((item) => item.text === text)) return;

        recentChatMap.set(text, now);
        lastEnqueuedText = text;
        lastEnqueuedAt = now;

        for (const rate of RATES) {
            queue.push({ text, rate });
            if (queue.length > QUEUE_MAX * RATES.length) queue.shift();
        }

        drainQueue();
    }

    function estimateMaxMs(text, rate) {
        const speedFactor = 0.8 / Math.max(0.4, rate);
        return Math.min(35000, Math.max(10000, Math.round(text.length * 340 * speedFactor)));
    }

    function speakNext(item) {
        if (!item || !item.text) return;
        resetState({ cancelEngine: false });

        isSpeaking = true;
        speakStartedAt = Date.now();

        const utter = new SpeechSynthesisUtterance(item.text);
        utter.lang = 'ko-KR';
        utter.rate = item.rate;

        // ko-KR 보이스가 있을 때만 지정; 없으면 시스템 기본 엔진으로 그대로 재생
        const voice = pickKoreanVoice();
        if (voice) {
            utter.voice = voice;
        }

        let settled = false;
        let started = false;

        const finish = () => {
            if (settled) return;
            settled = true;
            resetState({ cancelEngine: false });

            const nextItem = queue[0];
            const delay = nextItem && nextItem.text === item.text ? ECHO_GAP_MS : 0;

            if (delay > 0) {
                gapTimerId = setTimeout(() => {
                    gapTimerId = null;
                    drainQueue();
                }, delay);
            } else {
                drainQueue();
            }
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
            resetState({ cancelEngine: true });
            drainQueue();
        }, estimateMaxMs(item.text, item.rate));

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
        if (isSpeaking || gapTimerId !== null || queue.length === 0) return;
        speakNext(queue.shift());
    }

    function isWhiteText(el) {
        if (!el || el.nodeType !== Node.ELEMENT_NODE) return false;
        const m = window.getComputedStyle(el).color.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/);
        return m && +m[1] >= 220 && +m[2] >= 220 && +m[3] >= 220;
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
            if (m.type === 'characterData') {
                const parent = m.target && m.target.parentElement;
                if (parent && isWhiteText(parent)) {
                    const text = (m.target.nodeValue || '').replace(/\s+/g, ' ').trim();
                    if (text) enqueue(text);
                }
                continue;
            }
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
            observer.observe(document.body, {
                childList: true,
                subtree: true,
                characterData: true
            });
        }
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', startWatch);
    }
