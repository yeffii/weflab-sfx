// ==UserScript==
// @name         Weflab Chat Radio TTS 0.8x / All-Read
// @namespace    http://tampermonkey.net/
// @version      2.3.4-radio
// @description  위플랩 채팅 0.8x 전량리딩 + 우회욕방지(what_the_burger) + 정치종교차단(yametekudasai) + 쌍숫자분(00/11/22/33/44/55) + 오랜만 자동응답 + 레어(애교오니쨩10m/소림승15m) + 키워드 효과음 + 5분 일·한 인사 콤보 + 5분 아라쨩 낭독 + 10분 비영리 후원안내 + 단계동 기온·체감온도 시보 + 안드FF 안전장치
// @match        https://weflab.com/page/*
// @updateURL    https://raw.githubusercontent.com/yeffii/weflab-sfx/main/weflab-radio.user.js
// @downloadURL  https://raw.githubusercontent.com/yeffii/weflab-sfx/main/weflab-radio.user.js
// @grant        none
// ==/UserScript==

(function() {
    'use strict';

    if (!('speechSynthesis' in window)) return;

    const COOLDOWN_MS = 0;
    const SYSTEM_GAP_MS = 2500;
    const RATE = 0.8;
    const DEDUP_MS = 2500;
    const RECENT_CHAT_TTL_MS = 6000;
    const AUDIO_VOLUME = 1.0;
    const AUDIO_FALLBACK_MS = 2500;
    const TTS_START_GRACE_MS = 4500;
    const PENDING_QUEUE_MAX = 30;
    const AUDIO_VER = '20261214_10';

    const WEATHER_LABEL = '단계동';
    const WEATHER_LAT = 37.3422;
    const WEATHER_LON = 127.9202;
    const WEATHER_REFRESH_MS = 15 * 60 * 1000;

    const DOUBLE_MINUTE_SET = new Set([0, 11, 22, 33, 44, 55]);
    const DOUBLE_MINUTE_AUDIO = {
        name: 'double_minute_ganbari',
        label: '간바리마스 이브',
        url: 'https://raw.githubusercontent.com/yeffii/weflab-sfx/main/ganbarimasu_eve.mp3',
        volume: 1.0
    };

    const RETRO_ARA_INTERVAL_MS = 5 * 60 * 1000;
    const RETRO_ARA_INITIAL_DELAY_MS = 2.5 * 60 * 1000;
    const RETRO_ARA_AUDIO = {
        name: 'retro_ara',
        label: 'retro lover 아라쨩 낭독',
        url: 'https://raw.githubusercontent.com/yeffii/weflab-sfx/main/sexy_retro_ara.mp3',
        volume: 1.0
    };

    const BAEKWON_SPONSOR_INTERVAL_MS = 10 * 60 * 1000;
    const BAEKWON_SPONSOR_INITIAL_DELAY_MS = 5 * 60 * 1000;
    const BAEKWON_SPONSOR_AUDIO = {
        name: 'baekwon_sponsor_notice',
        label: '비영리 후원안내 (백원 스폰서 공지)',
        url: 'https://raw.githubusercontent.com/yeffii/weflab-sfx/main/baekwon_sponsor_notice.mp3',
        volume: 1.0
    };

    const TIME_GREETING_INTERVAL_MS = 5 * 60 * 1000;
    const KOREA_BONUS_GREETING_URL = 'https://raw.githubusercontent.com/yeffii/weflab-sfx/main/anyonghaseyo.mp3';

    const RARE_AUDIO_RULES = [
        {
            name: 'aegyo_onii',
            label: '고오급 일본어 애교철철 칭얼거림',
            pattern: /안녕하세요|안녕하세용|안녕하십니까|안녕|ㅎㅇ|꾸벅|어솨|어서오|뉴비|처음/,
            url: 'https://raw.githubusercontent.com/yeffii/weflab-sfx/main/aegyo_onii.mp3',
            cooldownMs: 10 * 60 * 1000,
            chance: 0.45
        },
        {
            name: 'shaolin_rare',
            label: '소림승 엄근진 소개',
            pattern: /안녕하세요|안녕하세용|안녕하십니까|안녕|ㅎㅇ|꾸벅|어솨|어서오/,
            url: 'https://raw.githubusercontent.com/yeffii/weflab-sfx/main/shaolin_monk_medium.mp3',
            cooldownMs: 15 * 60 * 1000,
            chance: 0.35
        }
    ];

    const SHIELD_COMPACT_PATTERN = /ㅅㅂ|시팔꺼|십팔꺼|시팔|씨팔|좃나|ㅈㄴ|존나|조옷물|조옺물|좃물|좆물|좃|좆|좉|십물|씹물|씨입물|씻|씹|ㅄ|ㅂㅅ|빙신|병신|뵹신|븅신|붕신|봉신|빙시|핑시|빙구|띠리|얼빵|띨빵|모자른|멍청|닥쳐|주둥이|아가리|후장|똥꼬|자지|보지|색스|섹스|쌕쓰|쎅쓰|쎅스|쌕스|오럴|오랄|커링|사까시|후까시|시오후키|야동|ㅗ|凸/;
    const SHIELD_EN_WORD_PATTERN = /\b(?:sex|oral|jav)\b/i;

    const POLITICS_RELIGION_KEYWORDS = [
        '이승만', '윤보선', '박정희', '최규하', '전두환', '노태우',
        '김영삼', '김대중', '노무현', '이명박', '박근혜', '문재인', '윤석열',
        '이재명', '한동훈', '조국혁신당', '이준석', '홍준표', '안철수', '오세훈',
        '김종인', '유승민', '심상정', '안희정', '김경수', '추미애', '나경원',
        '김기현', '권성동', '정청래', '박찬대', '우원식',
        '김일성', '김정일', '김정은', '김여정',

        '대통령', '국회의원', '국회', '여당', '야당',
        '민주당', '국민의힘', '국힘', '개혁신당', '정의당',
        '정치인', '정치', '탄핵', '계엄', '내란', '총선', '지방선거',
        '좌파', '우파', '수구', '극우', '극좌', '빨갱이', '토착왜구', '종북', '친일파', '독재',

        '트럼프', '바이든', '오바마', '해리스', '푸틴', '시진핑',
        '기시다', '이시바', '아베신조', '다카이치', '젤렌스키',
        '네타냐후', '하메네이', '모디', '마크롱', '숄츠', '스타머',
        '히틀러', '스탈린', '마오쩌둥',

        '기독교', '개신교', '천주교', '가톨릭', '예수님', '예수', '그리스도',
        '하나님', '하느님', '성경', '복음', '십자가', '교회', '성당',
        '목사', '전도사', '신부님', '수녀님', '주기도문', '할렐루야', '아멘',

        '불교', '부처님', '부처', '석가모니', '스님', '사찰',
        '불경', '반야심경', '금강경', '나무아미타불', '관세음보살', '연등',

        '힌두교', '브라만', '비슈누', '시바신', '크리슈나', '카스트', '베다', '우파니샤드',
        '유대교', '야훼', '여호와', '토라', '탈무드', '랍비', '시나고그', '시오니즘', '안식일',
        '이슬람교', '이슬람', '무슬림', '알라신', '알라', '꾸란', '코란',
        '무함마드', '마호메트', '모스크', '지하드', '할랄', '라마단', '메카', '수니파', '시아파'
    ];

    const POLITICS_RELIGION_COMPACT_PATTERN = new RegExp(
        POLITICS_RELIGION_KEYWORDS
            .map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
            .join('|')
    );

    const POLITICS_RELIGION_EN_PATTERN = /\b(?:trump|biden|obama|harris|putin|xi\s*jinping|zelensky|zelenskyy|netanyahu|khamenei|modi|macron|scholz|starmer|kim\s*jong\s*un|hitler|stalin|mao|president|politics|christian|christianity|catholic|jesus|christ|bible|church|pastor|buddhism|buddha|hindu|hinduism|brahman|vishnu|judaism|torah|talmud|rabbi|zionism|islam|muslim|allah|quran|koran|muhammad|mosque|jihad|halal)\b/i;

    const AUDIO_RULES = [
        {
            name: 'profanity_shield',
            label: '왓 더 버거!',
            pattern: SHIELD_COMPACT_PATTERN,
            url: 'https://raw.githubusercontent.com/yeffii/weflab-sfx/main/what_the_burger.mp3',
            volume: 1.0
        },
        {
            name: 'politics_religion_shield',
            label: '야메떼 쿠다사이!',
            pattern: POLITICS_RELIGION_COMPACT_PATTERN,
            url: 'https://raw.githubusercontent.com/yeffii/weflab-sfx/main/yametekudasai.mp3',
            volume: 1.0
        },
        {
            name: 'welcome_back',
            label: '오히사시부리 요코소',
            pattern: /오랜만이에요|오랜만입니다|오랜만이죠|오랜만이요/,
            url: 'https://raw.githubusercontent.com/yeffii/weflab-sfx/main/ohisashiburi_youkoso.mp3',
            volume: 1.0
        },
        {
            name: 'cute',
            label: '으에에에엣! 초카와이!',
            pattern: /귀엽|귀여워|귀여운|귀여움|귀여웠|카와이/,
            url: 'https://raw.githubusercontent.com/yeffii/weflab-sfx/main/chokawaii.mp3'
        },
        {
            name: 'greeting',
            pattern: /안녕하세요|안녕하세용|안녕하십니까|안녕|ㅎㅇ|꾸벅/,
            urls: [
                'https://raw.githubusercontent.com/yeffii/weflab-sfx/main/hi.mp3',
                'https://raw.githubusercontent.com/yeffii/weflab-sfx/main/wellcome.mp3',
                'https://raw.githubusercontent.com/yeffii/weflab-sfx/main/irasshaimase_cute.mp3'
            ]
        },
        {
            name: 'thanks',
            pattern: /감사/,
            urls: [
                'https://raw.githubusercontent.com/yeffii/weflab-sfx/main/arigatou_ara.mp3',
                'https://raw.githubusercontent.com/yeffii/weflab-sfx/main/arigatou_iris.mp3'
            ]
        },
        {
            name: 'laugh',
            pattern: /[ㅋ]{3,}|[ㅎ]{3,}/,
            url: 'https://raw.githubusercontent.com/yeffii/weflab-sfx/main/zzz.mp3'
        }
    ];

    const lastUrlByRule = {};
    const lastRarePlayedAt = {};
    const recentChatMap = new Map();

    const pendingQueue = [];
    let lastSpokenText = '';
    let lastSpokenAt = 0;
    let lastSystemAt = 0;
    let speakStartedAt = 0;
    let speakWatchdogId = null;
    let ttsStartTimerId = null;
    let timerId = null;
    let retroAraTimerId = null;
    let baekwonSponsorTimerId = null;
    let timeGreetingTimerId = null;
    let isSpeaking = false;
    let activeAudio = null;
    let lastChimeKey = '';
    let lastDoubleMinKey = '';
    let pendingDoubleMinKey = '';
    let cachedKoVoice = null;
    let cachedWeatherTail = '';

    function pruneRecentChats(now) {
        for (const [k, ts] of recentChatMap.entries()) {
            if (now - ts > RECENT_CHAT_TTL_MS) {
                recentChatMap.delete(k);
            }
        }
    }

    function enqueueChatText(text) {
        if (!text) return;
        const now = Date.now();
        pruneRecentChats(now);

        if (text === lastSpokenText && now - lastSpokenAt < Math.max(DEDUP_MS, RECENT_CHAT_TTL_MS)) return;
        const prevTs = recentChatMap.get(text) || 0;
        if (now - prevTs < RECENT_CHAT_TTL_MS) return;
        if (pendingQueue.includes(text)) return;

        recentChatMap.set(text, now);
        pendingQueue.push(text);
        if (pendingQueue.length > PENDING_QUEUE_MAX) {
            pendingQueue.shift();
        }
    }

    function normalizeShieldText(text) {
        if (!text) return '';
        return String(text)
            .normalize('NFKC')
            .toLowerCase()
            .replace(/[\s\u200b-\u200f\ufeff._\-~*•·/\\|@#$%^&()[\]{}<>!?'"`+,=:;]+/g, '');
    }

    function isProfanityShieldText(text) {
        if (!text) return false;
        if (SHIELD_EN_WORD_PATTERN.test(text)) return true;
        const compact = normalizeShieldText(text);
        return SHIELD_COMPACT_PATTERN.test(compact);
    }

    function isPoliticsReligionText(text) {
        if (!text) return false;
        if (POLITICS_RELIGION_EN_PATTERN.test(text)) return true;
        const compact = normalizeShieldText(text);
        return POLITICS_RELIGION_COMPACT_PATTERN.test(compact);
    }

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

    function clearSpeakWatchdog() {
        if (speakWatchdogId !== null) {
            clearTimeout(speakWatchdogId);
            speakWatchdogId = null;
        }
        if (ttsStartTimerId !== null) {
            clearTimeout(ttsStartTimerId);
            ttsStartTimerId = null;
        }
    }

    function stopActiveAudio() {
        if (!activeAudio) return;
        try {
            activeAudio.pause();
            activeAudio.src = '';
        } catch (_) {}
        activeAudio = null;
    }

    function resetSpeechState({ cancelEngine = false } = {}) {
        clearSpeakWatchdog();
        stopActiveAudio();
        isSpeaking = false;
        speakStartedAt = 0;
        if (cancelEngine) {
            try {
                window.speechSynthesis.cancel();
            } catch (_) {}
        }
    }

    function estimateMaxSpeechMs(text) {
        return Math.min(25000, Math.max(9000, text.length * 320));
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

    function matchAudioRule(text) {
        for (const rule of AUDIO_RULES) {
            if (rule.name === 'profanity_shield' || rule.name === 'politics_religion_shield') continue;
            if (rule.pattern.test(text)) return rule;
        }
        return null;
    }

    function pickAudioRule(text) {
        if (!text) return null;
        if (isProfanityShieldText(text)) {
            return AUDIO_RULES.find((r) => r.name === 'profanity_shield') || null;
        }
        if (isPoliticsReligionText(text)) {
            return AUDIO_RULES.find((r) => r.name === 'politics_religion_shield') || null;
        }
        const directRule = matchAudioRule(text);
        if (directRule && directRule.name === 'welcome_back') {
            return directRule;
        }
        const now = Date.now();
        for (const rare of RARE_AUDIO_RULES) {
            if (!rare.pattern.test(text)) continue;
            const lastAt = lastRarePlayedAt[rare.name] || 0;
            if (now - lastAt >= rare.cooldownMs && Math.random() < rare.chance) {
                lastRarePlayedAt[rare.name] = now;
                return rare;
            }
        }
        return directRule;
    }

    function withAudioVersion(url, cacheBust = false) {
        if (!url) return '';
        const sep = url.includes('?') ? '&' : '?';
        if (cacheBust) return `${url}${sep}t=${Date.now()}`;
        return `${url}${sep}v=${encodeURIComponent(AUDIO_VER)}`;
    }

    function pickAudioUrl(rule) {
        if (!rule) return '';
        if (Array.isArray(rule.urls) && rule.urls.length > 0) {
            const lastUrl = lastUrlByRule[rule.name];
            const candidates = rule.urls.length > 1
                ? rule.urls.filter((u) => u !== lastUrl)
                : rule.urls;
            const pool = candidates.length > 0 ? candidates : rule.urls;
            const chosen = pool[Math.floor(Math.random() * pool.length)];
            lastUrlByRule[rule.name] = chosen;
            return chosen;
        }
        return rule.url || '';
    }

    function speakTtsNow(text, { ignoreDedup = false } = {}) {
        if (!text) return;
        const now = Date.now();
        if (!ignoreDedup && text === lastSpokenText && now - lastSpokenAt < DEDUP_MS) return;

        resetSpeechState({ cancelEngine: true });

        lastSpokenText = text;
        lastSpokenAt = now;
        speakStartedAt = now;
        isSpeaking = true;

        const utter = new SpeechSynthesisUtterance(text);
        utter.lang = 'ko-KR';
        utter.rate = RATE;
        const koVoice = pickKoreanVoice();
        if (koVoice) utter.voice = koVoice;

        let settled = false;
        let hasStarted = false;

        const finish = () => {
            if (settled) return;
            settled = true;
            lastSpokenAt = Date.now();
            resetSpeechState({ cancelEngine: false });
            scheduleNext();
        };

        utter.onstart = () => {
            hasStarted = true;
            if (ttsStartTimerId !== null) {
                clearTimeout(ttsStartTimerId);
                ttsStartTimerId = null;
            }
        };
        utter.onend = finish;
        utter.onerror = finish;

        speakWatchdogId = setTimeout(() => {
            resetSpeechState({ cancelEngine: true });
            lastSpokenAt = Date.now();
            scheduleNext();
        }, estimateMaxSpeechMs(text));

        ttsStartTimerId = setTimeout(() => {
            if (settled || hasStarted) return;
            if (!activeAudio && !window.speechSynthesis.speaking && !window.speechSynthesis.pending) {
                finish();
            }
        }, TTS_START_GRACE_MS);

        try {
            if (window.speechSynthesis.paused) {
                window.speechSynthesis.resume();
            }
            window.speechSynthesis.speak(utter);
        } catch (_) {
            finish();
        }
    }

    function playAudioSequence(rules, { ignoreDedup = true, fallbackLabel = '효과음' } = {}) {
        const queue = (rules || []).filter((r) => r && r.url);
        if (!queue.length) return;

        resetSpeechState({ cancelEngine: true });
        const firstName = queue[0].name || 'audio_seq';
        const now = Date.now();
        if (!ignoreDedup && firstName === lastSpokenText && now - lastSpokenAt < DEDUP_MS) return;

        lastSpokenText = firstName;
        lastSpokenAt = now;
        lastSystemAt = now;
        speakStartedAt = now;
        isSpeaking = true;

        let idx = 0;

        const finishAll = () => {
            const doneAt = Date.now();
            lastSpokenAt = doneAt;
            lastSystemAt = doneAt;
            resetSpeechState({ cancelEngine: true });
            scheduleNext();
        };

        const playNext = () => {
            if (idx >= queue.length) {
                finishAll();
                return;
            }
            const rule = queue[idx++];
            const audio = new Audio(withAudioVersion(rule.url, false));
            audio.volume = typeof rule.volume === 'number' ? rule.volume : AUDIO_VOLUME;
            activeAudio = audio;

            let stepDone = false;
            let startedPlaying = false;

            const handleStepFallback = () => {
                if (stepDone) return;
                stepDone = true;
                stopActiveAudio();
                if (idx === 1) {
                    resetSpeechState({ cancelEngine: true });
                    speakTtsNow(fallbackLabel, { ignoreDedup: true });
                } else {
                    playNext();
                }
            };

            const handleStepEnded = () => {
                if (stepDone) return;
                stepDone = true;
                clearSpeakWatchdog();
                stopActiveAudio();
                playNext();
            };

            clearSpeakWatchdog();
            speakWatchdogId = setTimeout(() => {
                if (!startedPlaying) {
                    handleStepFallback();
                } else {
                    handleStepEnded();
                }
            }, AUDIO_FALLBACK_MS);

            audio.addEventListener('playing', () => {
                startedPlaying = true;
                clearSpeakWatchdog();
                speakWatchdogId = setTimeout(handleStepEnded, 25000);
            }, { once: true });

            audio.addEventListener('ended', handleStepEnded, { once: true });
            audio.addEventListener('error', handleStepFallback, { once: true });

            audio.play().catch(() => {
                handleStepFallback();
            });
        };

        playNext();
    }

    function speakNow(text, { ignoreDedup = false, allowAudio = true } = {}) {
        if (!text) return;
        const now = Date.now();
        if (!ignoreDedup && text === lastSpokenText && now - lastSpokenAt < DEDUP_MS) return;

        const rule = allowAudio ? pickAudioRule(text) : null;
        const rawUrl = rule ? pickAudioUrl(rule) : '';
        if (!rule || !rawUrl) {
            speakTtsNow(text, { ignoreDedup });
            return;
        }

        const isShieldRule = rule.name === 'profanity_shield' || rule.name === 'politics_religion_shield';
        const safeFallback = isShieldRule
            ? (rule.label || '야메떼 쿠다사이!')
            : (rule.label || text);

        playAudioSequence([{
            name: rule.name,
            label: safeFallback,
            url: rawUrl,
            volume: typeof rule.volume === 'number' ? rule.volume : AUDIO_VOLUME
        }], {
            ignoreDedup: true,
            fallbackLabel: safeFallback
        });
    }

    function flushPendingDoubleMinute() {
        if (!pendingDoubleMinKey) return false;
        if (isSpeaking) return false;
        if (Date.now() - lastSystemAt < SYSTEM_GAP_MS) return false;

        pendingDoubleMinKey = '';
        playAudioSequence([DOUBLE_MINUTE_AUDIO], {
            ignoreDedup: true,
            fallbackLabel: DOUBLE_MINUTE_AUDIO.label
        });
        return true;
    }

    function checkDoubleMinuteChime() {
        const now = new Date();
        const min = now.getMinutes();
        const sec = now.getSeconds();
        if (!DOUBLE_MINUTE_SET.has(min) || sec > 2) return;

        const key = `${now.getFullYear()}-${now.getMonth() + 1}-${now.getDate()} ${now.getHours()}:${min}`;
        if (key === lastDoubleMinKey || key === pendingDoubleMinKey) return;

        lastDoubleMinKey = key;
        pendingDoubleMinKey = key;
        flushPendingDoubleMinute();
    }

    function scheduleNext() {
        if (timerId !== null) return;
        if (!pendingQueue.length && !pendingDoubleMinKey) return;
        const elapsed = Date.now() - lastSpokenAt;
        const wait = Math.max(0, COOLDOWN_MS - elapsed);

        timerId = setTimeout(() => {
            timerId = null;
            if (isSpeaking) {
                scheduleNext();
                return;
            }
            if (flushPendingDoubleMinute()) return;
            if (pendingQueue.length > 0) {
                const pick = pendingQueue.shift();
                speakNow(pick);
                if (pendingQueue.length > 0) scheduleNext();
            }
        }, wait);
    }

    function scheduleRetroAra(delayMs = RETRO_ARA_INTERVAL_MS) {
        if (retroAraTimerId !== null) clearTimeout(retroAraTimerId);

        retroAraTimerId = setTimeout(() => {
            retroAraTimerId = null;
            if (!isSpeaking && Date.now() - lastSystemAt >= SYSTEM_GAP_MS) {
                playAudioSequence([RETRO_ARA_AUDIO], {
                    ignoreDedup: true,
                    fallbackLabel: RETRO_ARA_AUDIO.label
                });
            }
            scheduleRetroAra(RETRO_ARA_INTERVAL_MS);
        }, delayMs);
    }

    function scheduleBaekwonSponsor(delayMs = BAEKWON_SPONSOR_INTERVAL_MS) {
        if (baekwonSponsorTimerId !== null) clearTimeout(baekwonSponsorTimerId);

        baekwonSponsorTimerId = setTimeout(() => {
            baekwonSponsorTimerId = null;
            if (!isSpeaking && Date.now() - lastSystemAt >= SYSTEM_GAP_MS) {
                playAudioSequence([BAEKWON_SPONSOR_AUDIO], {
                    ignoreDedup: true,
                    fallbackLabel: BAEKWON_SPONSOR_AUDIO.label
                });
            }
            scheduleBaekwonSponsor(BAEKWON_SPONSOR_INTERVAL_MS);
        }, delayMs);
    }

    function getTimeGreetingRule(now = new Date()) {
        const hour = now.getHours();
        if (hour >= 5 && hour < 10) {
            return {
                name: 'jp_morning',
                label: '오하요 인사',
                url: 'https://raw.githubusercontent.com/yeffii/weflab-sfx/main/ohayo.mp3',
                volume: 1.0
            };
        }
        if (hour >= 10 && hour < 17) {
            return {
                name: 'jp_afternoon',
                label: '곤니치와 인사',
                url: 'https://raw.githubusercontent.com/yeffii/weflab-sfx/main/gonnichwa.mp3',
                volume: 1.0
            };
        }
        return {
            name: 'jp_evening',
            label: '곰방와 인사',
            url: 'https://raw.githubusercontent.com/yeffii/weflab-sfx/main/gombangwaa.mp3',
            volume: 1.0
        };
    }

    function scheduleTimeGreeting(delayMs = TIME_GREETING_INTERVAL_MS) {
        if (timeGreetingTimerId !== null) clearTimeout(timeGreetingTimerId);

        timeGreetingTimerId = setTimeout(() => {
            timeGreetingTimerId = null;
            if (!isSpeaking && Date.now() - lastSystemAt >= SYSTEM_GAP_MS) {
                const jpRule = getTimeGreetingRule(new Date());
                const bonusRule = {
                    name: 'kr_bonus_greeting',
                    label: '한국어 보너스 인사',
                    url: KOREA_BONUS_GREETING_URL,
                    volume: 1.0
                };
                playAudioSequence([jpRule, bonusRule], {
                    ignoreDedup: true,
                    fallbackLabel: jpRule.label
                });
            }
            scheduleTimeGreeting(TIME_GREETING_INTERVAL_MS);
        }, delayMs);
    }

    function formatKoreanTemp(tempC) {
        if (typeof tempC !== 'number' || Number.isNaN(tempC)) return '';
        const rounded = Math.round(tempC);
        if (rounded < 0) return `영하 ${Math.abs(rounded)}도`;
        return `${rounded}도`;
    }

    async function refreshWeatherTemp() {
        try {
            const url = `https://api.open-meteo.com/v1/forecast?latitude=${WEATHER_LAT}&longitude=${WEATHER_LON}&current=temperature_2m,apparent_temperature&timezone=Asia%2FSeoul`;
            const res = await fetch(url, { cache: 'no-store' });
            if (!res.ok) return;
            const data = await res.json();

            const tempText = formatKoreanTemp(data?.current?.temperature_2m);
            const feelsText = formatKoreanTemp(data?.current?.apparent_temperature);

            if (tempText && feelsText) {
                cachedWeatherTail = ` ${WEATHER_LABEL} 현재 기온은 ${tempText}, 체감온도는 ${feelsText}입니다.`;
            } else if (tempText) {
                cachedWeatherTail = ` ${WEATHER_LABEL} 현재 기온은 ${tempText}입니다.`;
            }
        } catch (_) {}
    }

    function formatRadioChime(now) {
        const month = now.getMonth() + 1;
        const date = now.getDate();
        const weekdays = ['일요일', '월요일', '화요일', '수요일', '목요일', '금요일', '토요일'];
        const weekday = weekdays[now.getDay()];

        const h24 = now.getHours();
        const min = now.getMinutes();
        const period = h24 < 12 ? '오전' : '오후';
        const h12 = h24 % 12 === 0 ? 12 : h24 % 12;

        if (min === 0) {
            return `${month}월 ${date}일 ${weekday} ${period} ${h12}시 정각입니다.${cachedWeatherTail}`;
        }
        if (min === 30) {
            return `${period} ${h12}시 30분입니다.${cachedWeatherTail}`;
        }
        return null;
    }

    function checkRadioChime() {
        const now = new Date();
        const min = now.getMinutes();
        const sec = now.getSeconds();
        if ((min !== 0 && min !== 30) || sec > 2) return;

        const key = `${now.getFullYear()}-${now.getMonth() + 1}-${now.getDate()} ${now.getHours()}:${min}`;
        if (key === lastChimeKey) return;
        lastChimeKey = key;

        const msg = formatRadioChime(now);
        if (!msg) return;

        resetSpeechState({ cancelEngine: true });
        speakNow(msg, { ignoreDedup: true, allowAudio: false });
    }

    setInterval(() => {
        try {
            if (window.speechSynthesis.paused) {
                window.speechSynthesis.resume();
            }
        } catch (_) {}

        if (isSpeaking && speakStartedAt > 0 && Date.now() - speakStartedAt > 26000) {
            resetSpeechState({ cancelEngine: true });
            lastSpokenAt = Date.now();
            scheduleNext();
            return;
        }

        if (!isSpeaking) {
            if (flushPendingDoubleMinute()) return;
            if (pendingQueue.length > 0 && Date.now() - lastSpokenAt >= COOLDOWN_MS) {
                const pick = pendingQueue.shift();
                speakNow(pick);
            }
        }
    }, 3000);

    document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') {
            try {
                if (window.speechSynthesis.paused) {
                    window.speechSynthesis.resume();
                }
            } catch (_) {}
            if (isSpeaking && !activeAudio && !window.speechSynthesis.speaking && !window.speechSynthesis.pending) {
                resetSpeechState({ cancelEngine: false });
                scheduleNext();
            } else if (!isSpeaking) {
                flushPendingDoubleMinute();
            }
            scheduleRetroAra(RETRO_ARA_INTERVAL_MS);
            scheduleBaekwonSponsor(BAEKWON_SPONSOR_INTERVAL_MS);
            scheduleTimeGreeting(TIME_GREETING_INTERVAL_MS);
            refreshWeatherTemp();
        }
    });

    scheduleRetroAra(RETRO_ARA_INITIAL_DELAY_MS);
    scheduleBaekwonSponsor(BAEKWON_SPONSOR_INITIAL_DELAY_MS);
    scheduleTimeGreeting(TIME_GREETING_INTERVAL_MS);
    refreshWeatherTemp();
    setInterval(refreshWeatherTemp, WEATHER_REFRESH_MS);

    setInterval(() => {
        checkRadioChime();
        checkDoubleMinuteChime();
    }, 1000);
    checkRadioChime();
    checkDoubleMinuteChime();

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
                if (!text) continue;

                enqueueChatText(text);
                if (!isSpeaking && Date.now() - lastSpokenAt >= COOLDOWN_MS) {
                    const pick = pendingQueue.shift();
                    if (pick) speakNow(pick);
                } else {
                    scheduleNext();
                }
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
})();
