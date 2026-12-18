// ==UserScript==
// @name         Weflab Magenta Stroke TTS 2.4.17 (Rate 0.8)
// @version      2.4.17
// @match        https://weflab.com/page/hN_G2suUlWRrZg/1*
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

    function enqueue(text) {
        if (!text) return;
        const now = Date.now();
        pruneRecent(now);

        if (text === lastText && now - lastAt < DEDUP_MS) return;
        const prev = recentMap.get(text) || 0;
        if (now - prev < RECENT_TTL_MS) return;
        if (queue.includes(text)) return;

        recentMap.set(text, now);
        lastText = text;
        lastAt = now;

        queue.push(text);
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

    function hasMagentaColor(str) {
        if (!str) return false;
        const s = str.toLowerCase().replace(/\s+/g, '');
        if (s.includes('#ff00ff') || s.includes('#f0f') || s.includes('magenta') || s.includes('fuchsia')) {
            return true;
        }
        return /rgba?\(255,0,255(?:,(?:0?\.\d+|1(?:\.0)?))?\)/.test(s);
    }

    function isMagentaTarget(el) {
        let cur = el;
        while (cur && cur.nodeType === Node.ELEMENT_NODE) {
            const cs = window.getComputedStyle(cur);
            if (
                hasMagentaColor(cs.webkitTextStrokeColor) ||
                hasMagentaColor(cs.textShadow) ||
                hasMagentaColor(cs.borderTopColor) ||
                hasMagentaColor(cs.borderRightColor) ||
                hasMagentaColor(cs.borderBottomColor) ||
                hasMagentaColor(cs.borderLeftColor) ||
                hasMagentaColor(cs.outlineColor) ||
                hasMagentaColor(cs.color)
            ) {
                return true;
            }
            cur = cur.parentElement;
        }
        return false;
    }

    function extractMagentaTexts(root) {
        const out = [];
        const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, null);
        let n;
        while ((n = walker.nextNode())) {
            const val = n.nodeValue ? n.nodeValue.trim() : '';
            const p = n.parentElement;
            if (!val || !p) continue;
            if (isMagentaTarget(p)) out.push(val);
        }
        return out.join(' ').trim();
    }

    const observer = new MutationObserver((mutations) => {
        for (const m of mutations) {
            if (m.type === 'characterData') {
                const p = m.target && m.target.parentElement;
                if (p && isMagentaTarget(p)) {
                    const t = (m.target.nodeValue || '').replace(/\s+/g, ' ').trim();
                    if (t) enqueue(t);
                }
                continue;
            }
            for (const node of m.addedNodes) {
                let t = '';
                if (node.nodeType === Node.ELEMENT_NODE) {
                    t = extractMagentaTexts(node);
                } else if (node.nodeType === Node.TEXT_NODE && node.parentElement && isMagentaTarget(node.parentElement)) {
                    t = (node.nodeValue || '').trim();
                }
                t = t.replace(/\s+/g, ' ').trim();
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
