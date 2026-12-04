import 'dotenv/config';
import express, { Request, Response } from 'express';
import fs from 'fs';
import http from 'http';
import path from 'path';
import { fileURLToPath } from 'url';
import { WebSocket, WebSocketServer } from 'ws';
import {
  GenerateContentResponse,
  GoogleGenAI,
  LiveServerMessage,
  Modality,
  Type,
} from '@google/genai';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const MODEL_FALLBACK_CHAIN = [
  'gemini-3.1-flash-lite',
  'gemini-3.5-flash',
  'gemini-4-hydrogen',
  'gemini-3.5-flash-lite',
] as const;
const LIVE_TRANSCRIBE_MODEL = 'gemini-3.5-transcribe-live';
const MODEL_COOLDOWN_MS = 5 * 60 * 1000;
const modelCooldownUntil = new Map<string, number>();

function getCandidateModels(): string[] {
  const now = Date.now();
  const ready = MODEL_FALLBACK_CHAIN.filter((m) => (modelCooldownUntil.get(m) ?? 0) <= now);
  return ready.length > 0 ? [...ready] : [...MODEL_FALLBACK_CHAIN];
}

function markModelRateLimited(model: string): void {
  modelCooldownUntil.set(model, Date.now() + MODEL_COOLDOWN_MS);
}

type LanguageMode = 'en' | 'hi' | 'bn' | 'mr';
type DetectedLangCode = 'EN' | 'HI' | 'MR' | 'BN';

const VALID_LANGUAGES = new Set<LanguageMode>(['en', 'hi', 'bn', 'mr']);

const LANGUAGE_NAMES: Record<LanguageMode, string> = {
  en: 'English',
  hi: 'Hindi (Devanagari script, हिन्दी)',
  mr: 'Marathi (Devanagari script, मराठी)',
  bn: 'Bengali (Bengali script, বাংলা)',
};

function getApiKey(): string {
  return (process.env.GEMINI_API_KEY || process.env.API_KEY || '').trim();
}

function getAiClient(): GoogleGenAI | null {
  const apiKey = getApiKey();
  if (!apiKey) return null;
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function normalizeDetectedLang(raw: unknown): DetectedLangCode {
  const upper = typeof raw === 'string' ? raw.trim().toUpperCase() : '';
  if (upper === 'HI' || upper === 'HINDI' || upper === 'HINGLISH') return 'HI';
  if (upper === 'MR' || upper === 'MARATHI') return 'MR';
  if (upper === 'BN' || upper === 'BENGALI' || upper === 'BANGLA') return 'BN';
  return 'EN';
}

function inferLangFromScript(text: string): DetectedLangCode {
  if (/[\u0980-\u09FF]/.test(text)) return 'BN';
  if (/[\u0900-\u097F]/.test(text)) {
    // Quick Marathi lexical markers vs Hindi when both use Devanagari
    if (/(आहे|आहेत|नाही|तुम्ही|माझं|आजी|संध्याकाळी|वाजता|कसे|करा|जेवण|घ्या)/.test(text)) {
      return 'MR';
    }
    return 'HI';
  }
  return 'EN';
}

function cleanText(raw: string): string {
  let cleaned = raw
    .replace(/```[\s\S]*?```/g, '')
    .replace(/\*\*/g, '')
    .replace(/\*/g, '')
    .replace(/__/g, '')
    .replace(/`/g, '')
    .replace(/\r?\n+/g, ' ')
    .replace(/^(?:gist|summary|caption|transcript|output|meaning)\s*[:\-–—]\s*/i, '')
    .replace(/^["'“”‘’]+|["'“”‘’]+$/g, '')
    .replace(/\s{2,}/g, ' ')
    .trim();

  cleaned = cleaned.replace(/^["'“”‘’]+|["'“”‘’]+$/g, '').trim();
  return cleaned;
}

function extractCleanText(response: GenerateContentResponse): string {
  const parts = response.candidates?.[0]?.content?.parts;
  let raw = '';

  if (Array.isArray(parts) && parts.length > 0) {
    raw = parts
      .filter((part) => {
        const p = part as { text?: string; thought?: boolean };
        return typeof p.text === 'string' && !p.thought;
      })
      .map((part) => (part as { text?: string }).text ?? '')
      .join(' ');
  }

  if (!raw && typeof response.text === 'string') {
    raw = response.text;
  }

  return cleanText(raw);
}

function isNoSpeechResponse(text: string): boolean {
  if (!text) return true;
  const normalized = text.replace(/[\s.,!?;:\-_"'`]/g, '').toUpperCase();
  return (
    normalized === '' ||
    normalized === 'NOSPEECH' ||
    normalized === 'NONE' ||
    normalized === 'SILENCE' ||
    normalized === 'NOAUDIO' ||
    normalized === 'INAUDIBLE' ||
    normalized === 'UNINTELLIGIBLE'
  );
}

function isNoiseOrFillerTranscript(transcript: string): boolean {
  const trimmed = transcript.trim();
  if (!trimmed) return true;

  // Reject purely bracketed/parenthesized sound descriptions like "[silence]", "(cough)", "[background noise]"
  const strippedTags = trimmed.replace(/[\[(][^\]\)]*[\])]/g, '').trim();
  const lettersOnly = strippedTags.replace(/[^\p{L}\p{N}]/gu, '');
  if (lettersOnly.length < 2) return true;

  // Reject single isolated non-speech fillers / noise artifacts
  if (/^(uh+|um+|hmm+|hm+|ah+|oh+|shh+|mm+|huh|tsk|ha|sigh|cough|noise|silence|static|inaudible|music)$/i.test(strippedTags)) {
    return true;
  }

  return false;
}

/**
 * Inspects a 16kHz 16-bit mono PCM WAV buffer on the server and rejects
 * silent, ultra-quiet, or pure ambient-noise clips before invoking Gemini.
 */
function hasSufficientWavSpeechEnergy(audioBase64: string): boolean {
  try {
    const buf = Buffer.from(audioBase64, 'base64');
    if (buf.length < 44 + 11200) {
      // Less than ~350ms of 16kHz 16-bit mono PCM (16000 * 2 * 0.35 = 11200 bytes)
      return false;
    }

    const totalSamples = Math.floor((buf.length - 44) / 2);
    const frameSamples = 320; // 20ms at 16kHz
    const totalFrames = Math.floor(totalSamples / frameSamples);
    if (totalFrames < 10) return false;

    let maxPeak = 0;
    let activeFrames = 0;

    for (let f = 0; f < totalFrames; f++) {
      let sumSq = 0;
      const baseByte = 44 + f * frameSamples * 2;
      for (let i = 0; i < frameSamples; i++) {
        const sample = buf.readInt16LE(baseByte + i * 2) / 32768;
        const abs = Math.abs(sample);
        if (abs > maxPeak) maxPeak = abs;
        sumSq += sample * sample;
      }
      const frameRms = Math.sqrt(sumSq / frameSamples);
      if (frameRms >= 0.018) {
        activeFrames += 1;
      }
    }

    // Require both an audible vocal peak AND at least ~200ms (10 frames) of active speech energy
    return maxPeak >= 0.032 && activeFrames >= 10;
  } catch {
    return false;
  }
}

function getErrorStatus(err: unknown): number {
  if (!err || typeof err !== 'object') return 500;
  const e = err as { status?: number; code?: number; statusCode?: number; message?: string };
  if (typeof e.status === 'number' && e.status >= 100) return e.status;
  if (typeof e.statusCode === 'number' && e.statusCode >= 100) return e.statusCode;
  if (typeof e.code === 'number' && e.code >= 100 && e.code < 600) return e.code;

  const msg = String(e.message ?? '');
  if (/404|NOT_FOUND/i.test(msg)) return 404;
  if (/429|RESOURCE_EXHAUSTED|RATE_LIMIT/i.test(msg)) return 429;
  if (/401|UNAUTHENTICATED/i.test(msg)) return 401;
  if (/403|PERMISSION_DENIED/i.test(msg)) return 403;
  if (/400|INVALID_ARGUMENT|API_KEY_INVALID/i.test(msg)) return 400;
  if (/503|UNAVAILABLE/i.test(msg)) return 503;
  return 500;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function buildGistSystemInstruction(languageMode: LanguageMode, isAudio: boolean): string {
  const antiHallucinationRules = isAudio
    ? [
        'CRITICAL ZERO-HALLUCINATION & NOISE REJECTION RULE:',
        '- Transcribe ONLY clearly audible, unmistakable human words actually spoken directly into the microphone.',
        '- If the audio contains silence, ambient room noise, fan/AC hum, breathing, sighs, coughs, keyboard clicks, mic bumps, rustling, faint distant TV/chatter, or unintelligible mumbling, you MUST return noSpeech=true, speechConfidence=0, transcript="", gist="", caption="".',
        '- NEVER invent, guess, autocomplete, or fabricate random phrases (such as household requests, time checks, greetings, or examples) when no clear human speech is present. When in doubt, ALWAYS return noSpeech=true.',
      ]
    : [];

  if (languageMode === 'en') {
    return [
      'You are a strict speech-to-gist engine for smart glasses.',
      'Understand spoken English, Hindi, Hinglish, Marathi (मराठी), and Bengali (বাংলা), including natural code-switching.',
      ...antiHallucinationRules,
      'OUTPUT LANGUAGE RULES (DEFAULT ENGLISH / HINGLISH MODE):',
      '- If the speaker speaks HINDI or HINGLISH: output in natural, everyday HINGLISH written in clean Latin/Roman script (NOT Devanagari script and NOT stiff English translation).',
      '- If the speaker speaks ENGLISH: output in crisp, everyday English.',
      '- If the speaker speaks MARATHI: translate and output in crisp, everyday English.',
      '- If the speaker speaks BENGALI: translate and output in crisp, everyday English.',
      'GIST COMPRESSION RULE: Distill ONLY what was actually spoken into 3 to 6 punchy, action-first words (zero filler words, zero invented details).',
      'Always follow the exact same language rule for both gist and caption (Hinglish in Latin script for Hindi speech; English for English, Marathi, and Bengali speech).',
      'First populate `transcript` with the exact verbatim words heard, set `speechConfidence` (0.0 to 1.0), and detect `detectedLang` as one of: "EN", "HI", "MR", or "BN".',
    ].join('\n');
  }

  return [
    'You are a strict speech-to-gist engine for smart glasses.',
    'Understand spoken English, Hindi, Hinglish, Marathi (मराठी), and Bengali (বাংলা), including natural code-switching.',
    ...antiHallucinationRules,
    `OUTPUT LANGUAGE: Always translate and output in crisp, bold, everyday ${LANGUAGE_NAMES[languageMode]}.`,
    'GIST COMPRESSION RULE: Distill ONLY what was actually spoken into 3 to 6 punchy, action-first words (zero filler words, zero invented details).',
    'Also provide a clean, faithful full-sentence caption translation in the same Output Language.',
    'First populate `transcript` with the exact verbatim words heard, set `speechConfidence` (0.0 to 1.0), and detect `detectedLang` as one of: "EN", "HI", "MR", or "BN".',
  ].join('\n');
}

interface StructuredDistillResult {
  gist: string;
  caption: string;
  detectedLang: DetectedLangCode;
  noSpeech: boolean;
}

async function callStructuredDistill(
  ai: GoogleGenAI,
  model: string,
  parts: Array<{ text: string } | { inlineData: { mimeType: string; data: string } }>,
  languageMode: LanguageMode,
  isAudio: boolean,
): Promise<StructuredDistillResult> {
  const isGemini4 = model.startsWith('gemini-4-');
  const config: Record<string, unknown> = {
    systemInstruction: buildGistSystemInstruction(languageMode, isAudio),
    responseMimeType: 'application/json',
    responseSchema: {
      type: Type.OBJECT,
      properties: {
        noSpeech: { type: Type.BOOLEAN },
        speechConfidence: {
          type: Type.NUMBER,
          description: '0.0 to 1.0 confidence that clear, intelligible human speech was actually spoken',
        },
        transcript: {
          type: Type.STRING,
          description: 'Exact verbatim words heard in the audio, or empty string if silent/noise/unclear',
        },
        detectedLang: { type: Type.STRING, description: 'One of EN, HI, MR, BN' },
        gist: { type: Type.STRING, description: '3 to 6 punchy action-first words in target output language, or empty string if noSpeech' },
        caption: { type: Type.STRING, description: 'Clean faithful translated full sentence in target output language, or empty string if noSpeech' },
      },
      required: ['noSpeech', 'speechConfidence', 'transcript', 'detectedLang', 'gist', 'caption'],
    },
  };
  if (!isGemini4) {
    config.temperature = 0.05;
  }

  const response = await ai.models.generateContent({
    model,
    contents: [{ role: 'user', parts }],
    config,
  });

  const rawJson = (response.text ?? '{}').trim();
  const parsed = JSON.parse(rawJson) as {
    noSpeech?: boolean;
    speechConfidence?: number;
    transcript?: string;
    detectedLang?: string;
    gist?: string;
    caption?: string;
  };

  const cleanedTranscript = cleanText(parsed.transcript ?? '');
  const cleanedGist = cleanText(parsed.gist ?? '');
  const cleanedCaption = cleanText(parsed.caption ?? cleanedGist);
  const confidence = typeof parsed.speechConfidence === 'number' ? parsed.speechConfidence : 0;

  const noSpeech = isAudio
    ? Boolean(parsed.noSpeech) ||
      confidence < 0.74 ||
      isNoiseOrFillerTranscript(cleanedTranscript) ||
      isNoSpeechResponse(cleanedGist)
    : Boolean(parsed.noSpeech) || isNoSpeechResponse(cleanedGist);

  return {
    gist: noSpeech ? '' : cleanedGist,
    caption: noSpeech ? '' : cleanedCaption,
    detectedLang: normalizeDetectedLang(parsed.detectedLang),
    noSpeech,
  };
}

async function distillWithFallbackAndRetry(
  ai: GoogleGenAI,
  parts: Array<{ text: string } | { inlineData: { mimeType: string; data: string } }>,
  languageMode: LanguageMode,
  isAudio: boolean,
): Promise<{ result: StructuredDistillResult; modelUsed: string }> {
  const candidates = getCandidateModels();
  let lastError: unknown;

  for (let i = 0; i < candidates.length; i++) {
    const model = candidates[i];
    try {
      const result = await callStructuredDistill(ai, model, parts, languageMode, isAudio);
      return { result, modelUsed: model };
    } catch (err) {
      lastError = err;
      const status = getErrorStatus(err);
      if (status === 429) {
        markModelRateLimited(model);
      }
      if (status === 500 || status === 503) {
        await sleep(450);
        try {
          const retryResult = await callStructuredDistill(ai, model, parts, languageMode, isAudio);
          return { result: retryResult, modelUsed: model };
        } catch (retryErr) {
          lastError = retryErr;
        }
      }
      if ((status === 404 || status === 429 || status === 503) && i < candidates.length - 1) {
        continue;
      }
      throw lastError;
    }
  }

  throw lastError;
}

function needsLiveTranslation(text: string, targetLang: LanguageMode): boolean {
  const hasDevanagari = /[\u0900-\u097F]/.test(text);
  const hasBengali = /[\u0980-\u09FF]/.test(text);
  const hasOtherNonLatin = /[^\u0000-\u024F\u2000-\u206F]/.test(text);

  if (targetLang === 'en') {
    return hasDevanagari || hasBengali || hasOtherNonLatin;
  }
  if (targetLang === 'bn') {
    return !hasBengali;
  }
  if (targetLang === 'hi' || targetLang === 'mr') {
    return !hasDevanagari;
  }
  return false;
}

function trimRollingWords(text: string, maxWords = 22): string {
  const words = text.trim().split(/\s+/).filter(Boolean);
  if (words.length <= maxWords) return words.join(' ');
  return words.slice(-maxWords).join(' ');
}

async function translateLiveCaptionFast(
  ai: GoogleGenAI,
  text: string,
  targetLang: LanguageMode,
): Promise<string> {
  const candidates = getCandidateModels();
  for (let i = 0; i < candidates.length; i++) {
    const model = candidates[i];
    try {
      const isGemini4 = model.startsWith('gemini-4-');
      const systemInstruction =
        targetLang === 'en'
          ? 'Convert this live spoken caption cleanly: if it is Hindi or Hinglish (including Devanagari Hindi), write it in natural everyday Hinglish using the Latin/Roman alphabet (do NOT translate Hindi into pure English). If it is Marathi or Bengali, translate it accurately and naturally into everyday English. If it is already English or Romanized Hinglish, keep it clean and natural. Output ONLY the resulting text—no quotes, no markdown, no explanations.'
          : `Translate this live spoken caption accurately and naturally into ${LANGUAGE_NAMES[targetLang]}. Output ONLY the translated text—no quotes, no markdown, no explanations.`;
      const config: Record<string, unknown> = {
        systemInstruction,
      };
      if (!isGemini4) config.temperature = 0.1;
      const response = await ai.models.generateContent({
        model,
        contents: text,
        config,
      });
      return extractCleanText(response) || text;
    } catch (err) {
      const status = getErrorStatus(err);
      if (status === 429) markModelRateLimited(model);
      if ((status === 404 || status === 429 || status === 503) && i < candidates.length - 1) {
        continue;
      }
      return text;
    }
  }
  return text;
}

function attachLiveCaptionWebSocket(server: http.Server): void {
  const wss = new WebSocketServer({ noServer: true });

  server.on('upgrade', (request, socket, head) => {
    const reqUrl = new URL(request.url || '/', `http://${request.headers.host || 'localhost'}`);
    if (reqUrl.pathname !== '/api/live-caption') {
      return;
    }
    wss.handleUpgrade(request, socket, head, (ws) => {
      wss.emit('connection', ws, request, reqUrl);
    });
  });

  wss.on('connection', async (clientWs: WebSocket, _req: http.IncomingMessage, reqUrl: URL) => {
    const ai = getAiClient();
    if (!ai) {
      clientWs.send(
        JSON.stringify({
          type: 'error',
          message: 'Add GEMINI_API_KEY in Settings > Secrets for live captions',
        }),
      );
      clientWs.close();
      return;
    }

    const initialLangParam = reqUrl.searchParams.get('lang') || 'en';
    let targetLang: LanguageMode = VALID_LANGUAGES.has(initialLangParam as LanguageMode)
      ? (initialLangParam as LanguageMode)
      : 'en';

    let closed = false;
    let sessionReady = false;
    let liveSession: Awaited<ReturnType<typeof ai.live.connect>> | null = null;

    let committedText = '';
    let lastActivityMs = Date.now();
    let translateSeq = 0;
    let lastTranslateDispatchMs = 0;
    let translateTimer: ReturnType<typeof setTimeout> | null = null;

    const sendSafe = (payload: Record<string, unknown>) => {
      if (!closed && clientWs.readyState === WebSocket.OPEN) {
        clientWs.send(JSON.stringify(payload));
      }
    };

    const emitCaptionText = (combinedRaw: string, isFinal: boolean) => {
      const displaySource = trimRollingWords(combinedRaw, 22);
      if (!displaySource) return;

      const detectedLang = inferLangFromScript(displaySource);

      if (!needsLiveTranslation(displaySource, targetLang)) {
        sendSafe({ type: 'caption', text: displaySource, isFinal, detectedLang });
        return;
      }

      const activeTarget = targetLang;
      const runTranslate = async () => {
        translateSeq += 1;
        const mySeq = translateSeq;
        lastTranslateDispatchMs = Date.now();
        try {
          const translated = await translateLiveCaptionFast(ai, displaySource, activeTarget);
          if (!closed && mySeq === translateSeq && translated) {
            sendSafe({
              type: 'caption',
              text: trimRollingWords(translated, 22),
              isFinal,
              detectedLang,
            });
          }
        } catch {
          if (!closed && mySeq === translateSeq) {
            sendSafe({ type: 'caption', text: displaySource, isFinal, detectedLang });
          }
        }
      };

      if (translateTimer) {
        clearTimeout(translateTimer);
        translateTimer = null;
      }

      const elapsed = Date.now() - lastTranslateDispatchMs;
      if (isFinal || elapsed >= 340) {
        void runTranslate();
      } else {
        translateTimer = setTimeout(() => {
          translateTimer = null;
          void runTranslate();
        }, 340 - elapsed);
      }
    };

    try {
      liveSession = await ai.live.connect({
        model: LIVE_TRANSCRIBE_MODEL,
        config: {
          responseModalities: [Modality.TEXT],
          inputAudioTranscription: {
            languageCodes: [],
          },
        },
        callbacks: {
          onopen: () => {
            sessionReady = true;
            sendSafe({ type: 'ready' });
          },
          onmessage: (message: LiveServerMessage) => {
            const content = message.serverContent;
            if (!content) return;

            const now = Date.now();
            if (now - lastActivityMs > 2800) {
              committedText = '';
            }

            const interim = content.interimInputTranscription?.text?.trim() ?? '';
            const finalPiece = content.inputTranscription?.text?.trim() ?? '';

            if (finalPiece) {
              lastActivityMs = now;
              committedText = committedText ? `${committedText} ${finalPiece}` : finalPiece;
              committedText = trimRollingWords(committedText, 26);
              emitCaptionText(committedText, true);
            } else if (interim) {
              lastActivityMs = now;
              const combined = committedText ? `${committedText} ${interim}` : interim;
              emitCaptionText(combined, false);
            }
          },
          onerror: (err: unknown) => {
            console.error('[live-caption] Gemini Live error:', err);
            sendSafe({ type: 'error', message: 'Live caption stream interrupted — reconnecting' });
          },
          onclose: () => {
            sessionReady = false;
            if (!closed) {
              sendSafe({ type: 'closed' });
            }
          },
        },
      });
    } catch (err) {
      console.error('[live-caption] Failed to connect Gemini Live:', err);
      sendSafe({ type: 'error', message: 'Could not start live captions' });
      clientWs.close();
      return;
    }

    clientWs.on('message', (raw) => {
      if (closed) return;
      try {
        const msg = JSON.parse(raw.toString()) as {
          type?: string;
          data?: string;
          lang?: string;
        };

        if (msg.type === 'lang' && typeof msg.lang === 'string') {
          if (VALID_LANGUAGES.has(msg.lang as LanguageMode)) {
            targetLang = msg.lang as LanguageMode;
            committedText = '';
          }
          return;
        }

        if (msg.type === 'reset') {
          committedText = '';
          return;
        }

        if (msg.type === 'audio' && typeof msg.data === 'string' && liveSession && sessionReady) {
          liveSession.sendRealtimeInput({
            audio: {
              data: msg.data,
              mimeType: 'audio/pcm;rate=16000',
            },
          });
        }
      } catch {
        // Ignore malformed messages
      }
    });

    clientWs.on('close', () => {
      closed = true;
      sessionReady = false;
      if (translateTimer) {
        clearTimeout(translateTimer);
        translateTimer = null;
      }
      try {
        liveSession?.close();
      } catch {
        // Ignore close errors
      }
      liveSession = null;
    });
  });
}

async function startServer() {
  const app = express();

  app.use(express.json({ limit: '15mb' }));

  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({ ok: true, configured: Boolean(getApiKey()) });
  });

  // Live audio distillation -> returns 3–6 punchy word gist + full caption + detected input language
  app.post('/api/distill', async (req: Request, res: Response) => {
    try {
      const ai = getAiClient();
      if (!ai) {
        res.status(503).json({
          error: 'Add GEMINI_API_KEY in Settings > Secrets to enable live gists',
          code: 'MISSING_API_KEY',
        });
        return;
      }

      const body = req.body as {
        audioBase64?: unknown;
        languageMode?: unknown;
      };
      const audioBase64 = typeof body?.audioBase64 === 'string' ? body.audioBase64.trim() : '';
      const rawLang = typeof body?.languageMode === 'string' ? body.languageMode : 'en';
      const languageMode: LanguageMode = VALID_LANGUAGES.has(rawLang as LanguageMode)
        ? (rawLang as LanguageMode)
        : 'en';

      if (!audioBase64 || audioBase64.length < 64) {
        res.status(400).json({ error: 'Invalid or empty audio payload.', code: 'BAD_AUDIO' });
        return;
      }

      if (audioBase64.length > 10_000_000) {
        res.status(413).json({ error: 'Audio payload too large.', code: 'AUDIO_TOO_LARGE' });
        return;
      }

      if (!hasSufficientWavSpeechEnergy(audioBase64)) {
        res.json({ gist: null, caption: null, detectedLang: 'EN', noSpeech: true, model: 'pcm-gate' });
        return;
      }

      const { result, modelUsed } = await distillWithFallbackAndRetry(
        ai,
        [
          {
            inlineData: {
              mimeType: 'audio/wav',
              data: audioBase64,
            },
          },
          {
            text: 'Listen strictly to this audio clip. If there are NO clearly audible, intelligible human words spoken (only silence, fan/AC hum, background room noise, breathing, or clicks), you MUST return noSpeech=true, speechConfidence=0, transcript="", gist="", caption="". Only if clear human speech is genuinely heard, transcribe it verbatim in transcript and distill ONLY what was spoken into gist and caption.',
          },
        ],
        languageMode,
        true,
      );

      if (result.noSpeech) {
        res.json({ gist: null, caption: null, detectedLang: result.detectedLang, noSpeech: true, model: modelUsed });
        return;
      }

      res.json({
        gist: result.gist,
        caption: result.caption,
        detectedLang: result.detectedLang,
        noSpeech: false,
        model: modelUsed,
      });
    } catch (err) {
      const status = getErrorStatus(err);
      const message = err instanceof Error ? err.message : 'Unexpected server error';
      console.error('[api/distill] Error:', status, message);

      if (status === 429) {
        res.status(429).json({ error: 'Rate limit reached — retrying next turn', code: 'RATE_LIMIT' });
        return;
      }
      if (status === 400 || status === 401 || status === 403) {
        res.status(status).json({ error: 'Invalid Gemini API key — check Settings > Secrets', code: 'AUTH_ERROR' });
        return;
      }
      if (status === 503) {
        res.status(503).json({ error: 'Service temporarily busy — retrying next turn', code: 'UNAVAILABLE' });
        return;
      }
      res.status(500).json({ error: 'Distillation error — listening continues', code: 'INTERNAL_ERROR' });
    }
  });

  // Jury backup demo hotkey pipeline (injects English/Hindi/Marathi/Bengali spoken text into the exact same live multilingual Gist + Caption engine)
  app.post('/api/distill-text', async (req: Request, res: Response) => {
    try {
      const ai = getAiClient();
      if (!ai) {
        res.status(503).json({
          error: 'Add GEMINI_API_KEY in Settings > Secrets to enable live gists',
          code: 'MISSING_API_KEY',
        });
        return;
      }

      const body = req.body as {
        text?: unknown;
        sourceLang?: unknown;
        languageMode?: unknown;
      };
      const text = typeof body?.text === 'string' ? body.text.trim().slice(0, 500) : '';
      const rawLang = typeof body?.languageMode === 'string' ? body.languageMode : 'en';
      const languageMode: LanguageMode = VALID_LANGUAGES.has(rawLang as LanguageMode)
        ? (rawLang as LanguageMode)
        : 'en';
      const forcedSourceLang =
        typeof body?.sourceLang === 'string' ? normalizeDetectedLang(body.sourceLang) : null;

      if (!text) {
        res.status(400).json({ error: 'Text is required' });
        return;
      }

      const { result, modelUsed } = await distillWithFallbackAndRetry(
        ai,
        [
          {
            text: `Spoken utterance${forcedSourceLang ? ` (source language: ${forcedSourceLang})` : ''}: "${text}"\nReturn JSON with noSpeech=false, speechConfidence=1, transcript set to the utterance, detectedLang, a punchy 3–6 word action-first gist in the requested output language, and a clean translated full caption in the requested output language.`,
          },
        ],
        languageMode,
        false,
      );

      res.json({
        gist: result.gist,
        caption: result.caption,
        detectedLang: forcedSourceLang ?? result.detectedLang,
        noSpeech: false,
        model: modelUsed,
      });
    } catch (err) {
      const status = getErrorStatus(err);
      console.error('[api/distill-text] Error:', status, err instanceof Error ? err.message : err);
      res.status(status >= 400 ? status : 500).json({ error: 'Could not process demo utterance' });
    }
  });

  // Multi-face Family Circle recognition (1–4 live cropped faces vs local enrolled family circle)
  app.post('/api/recognize-faces', async (req: Request, res: Response) => {
    try {
      const ai = getAiClient();
      if (!ai) {
        res.status(503).json({ matches: [], error: 'API key not configured' });
        return;
      }

      const body = req.body as {
        faces?: Array<{ trackId?: unknown; imageBase64?: unknown }>;
        family?: Array<{ id?: unknown; name?: unknown; relation?: unknown; imageBase64?: unknown }>;
      };

      const rawFaces = Array.isArray(body?.faces) ? body.faces.slice(0, 4) : [];
      const rawFamily = Array.isArray(body?.family) ? body.family.slice(0, 12) : [];

      const faces = rawFaces
        .filter(
          (f): f is { trackId: number; imageBase64: string } =>
            typeof f?.trackId === 'number' &&
            typeof f?.imageBase64 === 'string' &&
            f.imageBase64.length > 64,
        )
        .map((f) => ({
          trackId: f.trackId,
          imageBase64: f.imageBase64.replace(/^data:image\/\w+;base64,/, ''),
        }));

      const family = rawFamily
        .filter(
          (m): m is { id: string; name: string; relation?: string; imageBase64: string } =>
            typeof m?.id === 'string' &&
            typeof m?.name === 'string' &&
            typeof m?.imageBase64 === 'string' &&
            m.imageBase64.length > 64,
        )
        .map((m) => ({
          id: m.id,
          name: m.name.slice(0, 48),
          relation: typeof m.relation === 'string' ? m.relation.slice(0, 32) : '',
          imageBase64: m.imageBase64.replace(/^data:image\/\w+;base64,/, ''),
        }));

      if (faces.length === 0 || family.length === 0) {
        res.json({ matches: [] });
        return;
      }

      const parts: Array<{ text: string } | { inlineData: { mimeType: string; data: string } }> = [
        { text: 'REFERENCE FAMILY CIRCLE PHOTOS (enrolled people):' },
      ];

      for (const member of family) {
        parts.push({
          text: `Family Member ID="${member.id}" Name="${member.name}"${member.relation ? ` Relation="${member.relation}"` : ''}:`,
        });
        parts.push({
          inlineData: { mimeType: 'image/jpeg', data: member.imageBase64 },
        });
      }

      parts.push({ text: 'LIVE CAMERA FACES TO IDENTIFY:' });

      for (const face of faces) {
        parts.push({ text: `Live Face trackId=${face.trackId}:` });
        parts.push({
          inlineData: { mimeType: 'image/jpeg', data: face.imageBase64 },
        });
      }

      parts.push({
        text: 'Match each Live Face (by trackId) to the enrolled Family Member ID ONLY if it is genuinely the same person based on facial geometry (eyes, nose, mouth, jawline, brows). Two different live faces in the same frame cannot be the same Family Member ID. If a live face does not clearly match any enrolled family member, return matchedMemberId as empty string "" and confidence 0.',
      });

      const candidates = getCandidateModels();
      let response: GenerateContentResponse | null = null;
      let lastFaceErr: unknown;
      for (let i = 0; i < candidates.length; i++) {
        const model = candidates[i];
        try {
          const isGemini4 = model.startsWith('gemini-4-');
          const config: Record<string, unknown> = {
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                matches: {
                  type: Type.ARRAY,
                  items: {
                    type: Type.OBJECT,
                    properties: {
                      trackId: { type: Type.INTEGER },
                      matchedMemberId: { type: Type.STRING },
                      confidence: { type: Type.NUMBER },
                    },
                    required: ['trackId', 'matchedMemberId', 'confidence'],
                  },
                },
              },
              required: ['matches'],
            },
          };
          if (!isGemini4) config.temperature = 0.1;

          response = await ai.models.generateContent({
            model,
            contents: [{ role: 'user', parts }],
            config,
          });
          break;
        } catch (err) {
          lastFaceErr = err;
          const status = getErrorStatus(err);
          if (status === 429) markModelRateLimited(model);
          if ((status === 404 || status === 429 || status === 503) && i < candidates.length - 1) {
            continue;
          }
          throw err;
        }
      }
      if (!response) throw lastFaceErr;

      const parsed = JSON.parse((response.text ?? '{"matches":[]}').trim()) as {
        matches?: Array<{ trackId: number; matchedMemberId: string; confidence: number }>;
      };

      const validMemberIds = new Set(family.map((m) => m.id));
      const usedMemberIds = new Set<string>();
      const cleanedMatches: Array<{ trackId: number; memberId: string | null; confidence: number }> = [];

      const sortedRaw = [...(parsed.matches ?? [])].sort(
        (a, b) => (b.confidence ?? 0) - (a.confidence ?? 0),
      );

      for (const item of sortedRaw) {
        const conf = typeof item.confidence === 'number' ? item.confidence : 0;
        const candidateId =
          typeof item.matchedMemberId === 'string' && validMemberIds.has(item.matchedMemberId)
            ? item.matchedMemberId
            : null;

        if (candidateId && conf >= 0.62 && !usedMemberIds.has(candidateId)) {
          usedMemberIds.add(candidateId);
          cleanedMatches.push({ trackId: item.trackId, memberId: candidateId, confidence: conf });
        } else {
          cleanedMatches.push({ trackId: item.trackId, memberId: null, confidence: conf });
        }
      }

      res.json({ matches: cleanedMatches });
    } catch (err) {
      console.error('[api/recognize-faces] Error:', err instanceof Error ? err.message : err);
      res.status(500).json({ matches: [] });
    }
  });

  const isProd = process.env.NODE_ENV === 'production';

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.use((_req: Request, res: Response) => {
      const indexFile = path.join(distPath, 'index.html');
      if (fs.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        res.status(404).send('Build output not found.');
      }
    });
  }

  const httpServer = http.createServer(app);
  attachLiveCaptionWebSocket(httpServer);

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`Meta Ray-Ban Display HUD Simulator running on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
