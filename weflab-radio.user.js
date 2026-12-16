// ==UserScript==
// @name         Weflab White Chat TTS Only (Plain Default)
// @namespace    http://tampermonkey.net/
// @version      2.4.8-radio-plain
// @description  위플랩 흰색 채팅 기본 TTS 단발 낭독 복귀 (에코·피치·배속 커스텀 제거)
// @match        https://weflab.com/page/*
// @updateURL    https://raw.githubusercontent.com/yeffii/weflab-sfx/main/weflab-radio.user.js
// @downloadURL  https://raw.githubusercontent.com/yeffii/weflab-sfx/main/weflab-radio.user.js
// @grant        none
// ==/UserScript==

(function() {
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
