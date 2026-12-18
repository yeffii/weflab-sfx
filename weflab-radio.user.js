// ==UserScript==
// @name         Chzzk Studio Chat Pure Text TTS 2.4.18
// @version      2.4.18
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
    let lastText = '';
    let lastAt = 0;
    let watchdogTimer = null;
    let graceTimer = null;
    let warmed = false;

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
    }

    function resetState(doCancel) {
        clearTimers();
        speakingFlag = false;
        startedAt = 0;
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

    function enqueue(text) {
        const clean = (text || '').replace(/\s+/g, ' ').trim();
        if (isBlockedText(clean)) return;

        const now = Date.now();
        pruneRecent(now);

        if (clean === lastText && now - lastAt < DEDUP_MS) return;
        const prev = recentMap.get(clean) || 0;
        if (now - prev < RECENT_TTL_MS) return;
        if (queue.includes(clean)) return;

        recentMap.set(clean, now);
        lastText = clean;
        lastAt = now;

        queue.push(clean);
        if (queue.length > QUEUE_MAX) queue.shift();

        drainQueue();
    }

    function maxWaitMs(text) {
        return Math.min(45000, Math.max(12000, Math.round((text.length * 340) / SPEECH_RATE)));
    }

    function speakNext(text) {
        if (!text) return;
        resetState(false);

        speakingFlag = true;
        startedAt = Date.now();

        const utter = new SpeechSynthesisUtterance(text);
        utter.rate = SPEECH_RATE;

        let done = false;
        let started = false;

        const finish = () => {
            if (done) return;
            done = true;
            resetState(false);
            drainQueue();
        };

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
        if (speakingFlag || queue.length === 0) return;
        speakNext(queue.shift());
    }

    function extractPureTexts(root) {
        if (!root) return '';
        if (root.nodeType === Node.TEXT_NODE) {
            const p = root.parentElement;
            if (!p || p.closest('img, svg, canvas, video, audio, input, textarea, [contenteditable="true"]')) {
                return '';
            }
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
            const p = n.parentElement;
            if (!p || p.closest('img, svg, canvas, video, audio, input, textarea, [contenteditable="true"]')) {
                continue;
            }
            const val = (n.nodeValue || '').trim();
            if (val) parts.push(val);
        }
        return parts.join(' ').trim();
    }

    const observer = new MutationObserver((mutations) => {
        for (const m of mutations) {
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
            subtree: true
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
