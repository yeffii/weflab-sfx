// ==UserScript==
// @name         Weflab White Chat TTS Only (Samsung Echo)
// @namespace    http://tampermonkey.net/
// @version      2.4.7-radio
// @description  위플랩 흰색 채팅 삼성 TTS 3단 에코(피치 상향 1.15/1.25/1.32) + 장문/큐 밀림 시 에코 스킵
// @match        https://weflab.com/page/*
// @updateURL    https://raw.githubusercontent.com/yeffii/weflab-sfx/main/weflab-radio.user.js
// @downloadURL  https://raw.githubusercontent.com/yeffii/weflab-sfx/main/weflab-radio.user.js
// @grant        none
// ==/UserScript==

(function() {
    'use strict';

    if (!('speechSynthesis' in window)) return;

    const ECHO_STAGES = [
        { rate: 1.0,  pitch: 1.15, volume: 1.00, gapAfterMs: 500 },
        { rate: 0.82, pitch: 1.25, volume: 0.65, gapAfterMs: 600 },
        { rate: 0.68, pitch: 1.32, volume: 0.35, gapAfterMs: 0 }
    ];
    const LONG_TEXT_SKIP_ECHO_LEN = 28;
    const QUEUE_SKIP_ECHO_THRESHOLD = 6;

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
            null;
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

        const stages = (text.length > LONG_TEXT_SKIP_ECHO_LEN || queue.length >= QUEUE_SKIP_ECHO_THRESHOLD)
            ? [ECHO_STAGES[0]]
            : ECHO_STAGES;

        for (const st of stages) {
            queue.push({
                text,
                rate: st.rate,
                pitch: st.pitch,
                volume: st.volume,
                gapAfterMs: st.gapAfterMs
            });
            if (queue.length > QUEUE_MAX * ECHO_STAGES.length) queue.shift();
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
        utter.pitch = item.pitch;
        utter.volume = item.volume;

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
            const delay = (nextItem && nextItem.text === item.text) ? item.gapAfterMs : 0;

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
