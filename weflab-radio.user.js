// ==UserScript==
// @name         Chzzk Studio Chat Pure Text + SFX TTS 2.4.21
// @version      2.4.21
// @match        https://chzzk.naver.com/live/df957c4ee733b527602d03ab1a1c3180/chat?studio=true*
// @updateURL    https://raw.githubusercontent.com/yeffii/weflab-sfx/main/weflab-radio.user.js
// @downloadURL  https://raw.githubusercontent.com/yeffii/weflab-sfx/main/weflab-radio.user.js
// @grant        none
// ==/UserScript==

(function () {
    'use strict';

    if (!('speechSynthesis' in window)) return;

    const DEDUP_MS = 2500;
    const RECENT_TTL_MS = 18000;
    const QUEUE_MAX = 30;
    const START_GRACE_MS = 8000;
    const SPEECH_RATE = 0.8;
    const NICK_BODY_PAUSE_MS = 450;
    const QUEUE_GAP_MS = 180;

    const SFX_GREETING_URL = 'https://raw.githubusercontent.com/yeffii/weflab-sfx/main/anyonghaseyo.mp3';
    const SFX_KK_URL = 'https://raw.githubusercontent.com/yeffii/weflab-sfx/main/zzz.mp3';

    const GREETING_WORDS = ['안녕하세요', '반가워요', '안녕하십니까'];

    const BLOCKED_PHRASES = [
        '채팅을 입력해주세요',
        '쾌적한 시청 환경을 위해 일부 메시지는 필터링 됩니다',
        '클린 라이브 채팅 문화 만들기에 동참해 주세요',
        '본인 인증 전용 채팅이 해제 되었습니다',
        '본인 인증 전용 채팅이 해제되었습니다'
    ];

    const queue = [];
    const recentMap = new Map();

    let speakingFlag = false;
    let startedAt = 0;
    let lastSig = '';
    let lastAt = 0;
    let watchdogTimer = null;
    let graceTimer = null;
    let pauseTimer = null;
    let warmed = false;
    let currentAudio = null;

    function warmup() {
        if (warmed) return;
        warmed = true;
        try {
            if (window.speechSynthesis.paused) window.speechSynthesis.resume();
            const u = new SpeechSynthesisUtterance(' ');
            u.rate = SPEECH_RATE;
            u.volume = 0;
            window.speechSynthesis.speak(u);
        } catch (_) {}

        for (const url of [SFX_GREETING_URL, SFX_KK_URL]) {
            try {
                const probe = new Audio(url);
                probe.preload = 'auto';
                probe.volume = 0;
                const p = probe.play();
                if (p && typeof p.then === 'function') {
                    p.then(() => {
                        probe.pause();
                        probe.currentTime = 0;
                    }).catch(() => {});
                }
            } catch (_) {}
        }
    }

    document.addEventListener('pointerdown', warmup, { once: true, passive: true });
    document.addEventListener('keydown', warmup, { once: true, passive: true });

    function clearTimers() {
        if (watchdogTimer !== null) {
            clearTimeout(watchdogTimer);
            watchdogTimer = null;
        }
        if (graceTimer !== null) {
            clearTimeout(graceTimer);
            graceTimer = null;
        }
        if (pauseTimer !== null) {
            clearTimeout(pauseTimer);
            pauseTimer = null;
        }
    }

    function resetState(doCancel) {
        clearTimers();
        speakingFlag = false;
        startedAt = 0;
        if (currentAudio) {
            try {
                currentAudio.pause();
                currentAudio.currentTime = 0;
            } catch (_) {}
            currentAudio = null;
        }
        if (doCancel) {
            try {
                window.speechSynthesis.cancel();
            } catch (_) {}
        }
    }

    function pruneRecent(now) {
        for (const [k, ts] of recentMap.entries()) {
            if (now - ts > RECENT_TTL_MS) {
                recentMap.delete(k);
            }
        }
    }

    function isBlockedText(text) {
        if (!text) return true;
        const norm = text.replace(/\s+/g, ' ').trim();
        if (!norm) return true;
        if (norm === '공지') return true;
        for (const phrase of BLOCKED_PHRASES) {
            if (norm.includes(phrase)) return true;
        }
        return false;
    }

    function matchSfxUrl(text) {
        const clean = (text || '').replace(/\s+/g, ' ').trim();
        if (!clean) return null;

        for (const word of GREETING_WORDS) {
            if (clean.includes(word)) {
                return SFX_GREETING_URL;
            }
        }

        if (/ㅋ{2,}/.test(clean)) {
            return SFX_KK_URL;
        }

        return null;
    }

    function splitNicknameAndBody(clean) {
        const colonMatch = clean.match(/^([^\s:：]{1,24})\s*[:：]\s*(.+)$/);
        if (colonMatch) {
            return [colonMatch[1].trim(), colonMatch[2].trim()];
        }

        const tokens = clean.split(' ').filter(Boolean);
        if (tokens.length >= 2 && tokens[0].length <= 16) {
            const nick = tokens[0];
            const body = tokens.slice(1).join(' ').trim();
            if (body) return [nick, body];
        }

        return [clean];
    }

    function pushSingleQueueItem(text, pauseAfterMs, dedupKey) {
        const clean = (text || '').replace(/\s+/g, ' ').trim();
        if (isBlockedText(clean)) return;

        const now = Date.now();
        pruneRecent(now);

        const key = dedupKey || clean;
        if (key === lastSig && now - lastAt < DEDUP_MS) return;
        const prev = recentMap.get(key) || 0;
        if (now - prev < RECENT_TTL_MS) return;

        recentMap.set(key, now);
        lastSig = key;
        lastAt = now;

        const sfxUrl = matchSfxUrl(clean);
        queue.push({
            type: sfxUrl ? 'sfx' : 'tts',
            text: clean,
            sfxUrl,
            pauseAfterMs: typeof pauseAfterMs === 'number' ? pauseAfterMs : QUEUE_GAP_MS
        });
        if (queue.length > QUEUE_MAX) queue.shift();
    }

    function enqueue(text) {
        const clean = (text || '').replace(/\s+/g, ' ').trim();
        if (isBlockedText(clean)) return;

        const matchedWhole = matchSfxUrl(clean);
        if (matchedWhole) {
            const fullKey = `sfx:${clean}:${Math.floor(Date.now() / 600)}`;
            pushSingleQueueItem(clean, QUEUE_GAP_MS, fullKey);
            drainQueue();
            return;
        }

        const parts = splitNicknameAndBody(clean);
        if (parts.length === 2) {
            const [nick, body] = parts;
            const fullKey = `${nick}::${body}::${Math.floor(Date.now() / 600)}`;
            pushSingleQueueItem(nick, NICK_BODY_PAUSE_MS, `${fullKey}:nick`);
            pushSingleQueueItem(body, QUEUE_GAP_MS, `${fullKey}:body`);
        } else {
            pushSingleQueueItem(clean, QUEUE_GAP_MS, clean);
        }

        drainQueue();
    }

    function maxWaitMs(text) {
        return Math.min(45000, Math.max(12000, Math.round((text.length * 340) / SPEECH_RATE)));
    }

    function speakNext(item) {
        if (!item) return;
        resetState(false);

        const pauseAfterMs = item.pauseAfterMs || 0;
        speakingFlag = true;
        startedAt = Date.now();

        let done = false;
        let started = false;

        const finish = () => {
            if (done) return;
            done = true;
            if (watchdogTimer !== null) {
                clearTimeout(watchdogTimer);
                watchdogTimer = null;
            }
            if (graceTimer !== null) {
                clearTimeout(graceTimer);
                graceTimer = null;
            }
            speakingFlag = false;
            startedAt = 0;
            currentAudio = null;

            if (pauseAfterMs > 0 && queue.length > 0) {
                pauseTimer = setTimeout(() => {
                    pauseTimer = null;
                    drainQueue();
                }, pauseAfterMs);
            } else {
                drainQueue();
            }
        };

        if (item.type === 'sfx' && item.sfxUrl) {
            watchdogTimer = setTimeout(() => {
                resetState(true);
                drainQueue();
            }, 12000);

            try {
                const audio = new Audio(item.sfxUrl);
                currentAudio = audio;
                audio.preload = 'auto';
                audio.onplay = () => {
                    started = true;
                };
                audio.onended = finish;
                audio.onerror = finish;

                const playPromise = audio.play();
                if (playPromise && typeof playPromise.catch === 'function') {
                    playPromise.catch(() => {
                        finish();
                    });
                }
            } catch (_) {
                finish();
            }
            return;
        }

        const text = item.text;
        if (!text) {
            finish();
            return;
        }

        const utter = new SpeechSynthesisUtterance(text);
        utter.rate = SPEECH_RATE;

        utter.onstart = () => {
            started = true;
            if (graceTimer !== null) {
                clearTimeout(graceTimer);
                graceTimer = null;
            }
        };
        utter.onend = finish;
        utter.onerror = finish;

        watchdogTimer = setTimeout(() => {
            resetState(true);
            drainQueue();
        }, maxWaitMs(text));

        graceTimer = setTimeout(() => {
            if (done || started) return;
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
        if (speakingFlag || pauseTimer !== null || queue.length === 0) return;
        speakNext(queue.shift());
    }

    function isIgnoredParent(el) {
        return !el || Boolean(el.closest('img, svg, canvas, video, audio, input, textarea, [contenteditable="true"]'));
    }

    function extractPureTexts(root) {
        if (!root) return '';
        if (root.nodeType === Node.TEXT_NODE) {
            if (isIgnoredParent(root.parentElement)) return '';
            return root.nodeValue || '';
        }
        if (root.nodeType !== Node.ELEMENT_NODE) return '';
        if (root.matches('img, svg, canvas, video, audio, input, textarea, [contenteditable="true"]')) {
            return '';
        }

        const parts = [];
        const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, null);
        let n;
        while ((n = walker.nextNode())) {
            if (isIgnoredParent(n.parentElement)) continue;
            const val = (n.nodeValue || '').trim();
            if (val) parts.push(val);
        }
        return parts.join(' ').trim();
    }

    const observer = new MutationObserver((mutations) => {
        for (const m of mutations) {
            if (m.type === 'characterData') {
                const target = m.target;
                if (target && !isIgnoredParent(target.parentElement)) {
                    const t = extractPureTexts(target);
                    if (t) enqueue(t);
                }
                continue;
            }
            for (const node of m.addedNodes) {
                const t = extractPureTexts(node);
                if (t) enqueue(t);
            }
        }
    });

    function initWatch() {
        if (!document.body) return;
        observer.observe(document.body, {
            childList: true,
            subtree: true,
            characterData: true
        });
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', initWatch);
    } else {
        initWatch();
    }

    setInterval(() => {
        try {
            if (window.speechSynthesis.paused) window.speechSynthesis.resume();
        } catch (_) {}

        if (speakingFlag && startedAt > 0 && Date.now() - startedAt > 46000) {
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
            if (speakingFlag && !window.speechSynthesis.speaking && !window.speechSynthesis.pending) {
                resetState(false);
            }
            drainQueue();
        }
    });
})();
