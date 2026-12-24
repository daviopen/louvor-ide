import { assertMusicAIRequest, runMusicAIRequest } from './music-ai-request.js';
import FirebaseMusicAIProvider, { buildChordSourceCandidates } from './firebase-music-ai-provider.js';
import { normalizeMusicAIResponse, normalizeBpm, extractYouTubeVideoId, stripUrlTracking } from './music-ai-schema.js';

const DUPLICATE_WINDOW_MS = 5000;
const RATE_WINDOW_MS = 60000;
const MAX_REQUESTS_PER_WINDOW = 4;
const RETRY_DELAY_MS = 1200;
const FALLBACK_MODEL = 'gemini-3.5-flash-lite';
// QUOTA entra porque a cota do Gemini é por modelo: o modelo alternativo
// pode responder mesmo com o primário limitado (falha vista em produção).
// INVALID_RESPONSE (JSON/schema/retorno vazio do modelo) também é transitório:
// repetir uma vez ou trocar de modelo costuma resolver. Erros de configuração
// (App Check, chave, serviço desabilitado) NÃO entram: repetir só repete a falha.
const RETRYABLE_PROVIDER_CODES = new Set(['UNAVAILABLE', 'TIMEOUT', 'SOURCE_UNAVAILABLE', 'QUOTA', 'INVALID_RESPONSE']);
const CONFIGURATION_ERROR_RE = /app[-\s]?check|api[-\s]?key|invalid-api-key|permission[-\s]?denied|unauthorized|forbidden|disabled|not[-\s]?configured|firebase[-\s]?not[-\s]?ready|configura/i;
let activeRequest = null;
let activeContext = null;
let lastFingerprint = '';
let lastStartedAt = 0;
const requestTimes = [];

const CHORD_TOKEN_RE = /^(?:[A-G](?:#|b)?)(?:(?:m|maj|min|dim|aug|sus|add|M)?(?:\d{0,2})?(?:[#b+\-º°()]*)?)(?:\/[A-G](?:#|b)?)?$/u;
const MUSIC_METADATA_RE = /^(?:tom|capotraste|afina[cç][aã]o|bpm|compasso|tuning|key)\s*:/iu;

function compactText(value, max = 30000) {
  return String(value || '').trim().slice(0, max);
}

function looksLikeSongQuery(value) {
  const text = compactText(value, 500);
  if (!text || text.length > 180) return false;
  const lines = text.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  if (lines.length > 2) return false;
  if (/\b(?:intro|estrofe|refr[aã]o|ponte|instrumental|final|tom|capotraste)\s*:/iu.test(text)) return false;
  if (/\b[A-G](?:#|b)?(?:m|maj|min|sus|dim|aug)?(?:\d{0,2})?(?:\/[A-G](?:#|b)?)?\b.*\b[A-G](?:#|b)?/u.test(text)) return false;
  return true;
}

export function parseSongQueryIdentity(value) {
  const text = compactText(value, 300).replace(/\s+/g, ' ');
  if (!text) return null;

  for (const separator of [' — ', ' – ', ' - ']) {
    const index = text.lastIndexOf(separator);
    if (index > 0) {
      const title = text.slice(0, index).trim();
      const artist = text.slice(index + separator.length).trim();
      if (title && artist) return { title, artist };
    }
  }

  const commaIndex = text.lastIndexOf(',');
  if (commaIndex > 0) {
    const title = text.slice(0, commaIndex).trim();
    const artist = text.slice(commaIndex + 1).trim();
    if (title && artist && artist.split(/\s+/).length <= 6) return { title, artist };
  }
  return null;
}

function normalizeChordToken(token) {
  const normalized = String(token || '')
    .trim()
    .replace(/^[\[({|]+/, '')
    .replace(/[\])},;:|]+$/, '');
  return CHORD_TOKEN_RE.test(normalized) ? normalized : null;
}

function isChordOnlyLine(line) {
  const tokens = String(line || '').trim().split(/\s+/).filter(Boolean);
  if (!tokens.length) return false;
  const meaningful = tokens.filter(token => !/^[|()\[\]{},;:\-]+$/.test(token));
  return Boolean(meaningful.length) && meaningful.every(token => normalizeChordToken(token));
}

function countChordTokens(value) {
  return String(value || '')
    .split(/\s+/)
    .map(normalizeChordToken)
    .filter(Boolean)
    .length;
}

export function hasUsefulChordDetail(data = {}) {
  const sections = Array.isArray(data.sections) ? data.sections : [];
  const detailedSections = sections
    .map(section => countChordTokens(section?.content))
    .filter(count => count > 0);

  if (detailedSections.length) {
    const total = detailedSections.reduce((sum, count) => sum + count, 0);
    return total >= 8 && detailedSections.length >= 2;
  }

  return countChordTokens(data.chordSheet) >= 8;
}

export function extractLyricsFromPastedMusicText(value) {
  const text = compactText(value);
  if (!text) return null;
  const output = [];
  let previousBlank = false;

  for (const rawLine of text.replace(/\r\n?/g, '\n').split('\n')) {
    const line = rawLine.trim();
    if (!line) {
      if (output.length && !previousBlank) output.push('');
      previousBlank = true;
      continue;
    }
    if (isChordOnlyLine(line) || MUSIC_METADATA_RE.test(line)) continue;
    output.push(line);
    previousBlank = false;
  }

  while (output.length && !output.at(-1)) output.pop();
  const lyrics = output.join('\n').replace(/\n{3,}/g, '\n\n').trim();
  return lyrics || null;
}

const URL_IN_TEXT_RE = /https?:\/\/[^\s<>"']+/i;
const BARE_CIFRACLUB_RE = /\b(?:www\.|m\.)?cifraclub\.com\.br(?:\/[^\s<>"']*)?/i;
// Texto ao redor do link além disto é tratado como cifra/letra colada que
// apenas menciona uma URL, não como um link compartilhado com uma frase curta.
const MAX_TEXT_AROUND_EXTRACTED_URL = 160;

function trimUrlPunctuation(candidate) {
  let url = String(candidate || '').trim();
  while (url && /[.,;:!?]$/.test(url)) url = url.slice(0, -1);
  for (const [open, close] of [['(', ')'], ['[', ']'], ['{', '}']]) {
    while (url.endsWith(close) && url.split(close).length > url.split(open).length) url = url.slice(0, -1);
  }
  return url;
}

export function isCifraClubHost(hostname) {
  const host = String(hostname || '').toLowerCase().replace(/^www\./, '');
  return host === 'cifraclub.com.br' || host.endsWith('.cifraclub.com.br');
}

/**
 * Canonicaliza uma URL de entrada: remove fragmento e parâmetros de tracking,
 * força https/www no Cifra Club e reduz o YouTube ao watch canônico quando o
 * ID é válido. Retorna null para qualquer coisa que não seja http/https.
 */
export function canonicalizeMusicAIUrl(value) {
  const candidate = trimUrlPunctuation(value);
  const withProtocol = candidate && !/^https?:\/\//i.test(candidate) && BARE_CIFRACLUB_RE.test(candidate)
    ? `https://${candidate}`
    : candidate;
  const cleaned = stripUrlTracking(withProtocol);
  if (!cleaned) return null;
  try {
    const url = new URL(cleaned);
    if (isCifraClubHost(url.hostname)) {
      url.protocol = 'https:';
      url.hostname = 'www.cifraclub.com.br';
      if (url.pathname !== '/' && !url.pathname.endsWith('/') && !/\.[a-z0-9]+$/i.test(url.pathname)) url.pathname += '/';
      return url.toString();
    }
    const videoId = extractYouTubeVideoId(cleaned);
    if (videoId && /^[A-Za-z0-9_-]{11}$/.test(videoId)) {
      return `https://www.youtube.com/watch?v=${videoId}`;
    }
    return cleaned;
  } catch {
    return null;
  }
}

export const CIFRACLUB_LINK_HINT = 'Informe o link completo da música no Cifra Club, com artista e música (ex.: https://www.cifraclub.com.br/artista/musica/). Links só do artista ou da página inicial não têm a cifra para analisar.';

/** Erro acionável quando o link do Cifra Club não aponta para uma música. */
export function cifraClubLinkError(value) {
  if (!value) return null;
  try {
    const url = new URL(value);
    if (!isCifraClubHost(url.hostname)) return null;
    const segments = url.pathname.split('/').filter(Boolean);
    return segments.length >= 2 ? null : CIFRACLUB_LINK_HINT;
  } catch {
    return null;
  }
}

/**
 * Extrai a primeira URL de um texto curto ("segue o link: …") e aceita
 * Cifra Club sem protocolo ("cifraclub.com.br/artista/musica").
 */
export function extractFirstUrlFromText(value) {
  const text = String(value || '');
  const urlMatch = text.match(URL_IN_TEXT_RE);
  const bareMatch = text.match(BARE_CIFRACLUB_RE);
  const match = urlMatch && bareMatch
    ? (urlMatch.index <= bareMatch.index ? urlMatch : bareMatch)
    : (urlMatch || bareMatch);
  if (!match) return null;
  const candidate = trimUrlPunctuation(match[0]);
  const surrounding = `${text.slice(0, match.index)} ${text.slice(match.index + match[0].length)}`.trim();
  if (surrounding.length > MAX_TEXT_AROUND_EXTRACTED_URL) return null;
  const withProtocol = /^https?:\/\//i.test(candidate) ? candidate : `https://${candidate}`;
  return canonicalizeMusicAIUrl(withProtocol);
}

export function classifyMusicAIInput(value) {
  const rawInput = compactText(value);
  if (!rawInput) {
    return {
      rawInput: '',
      pastedText: '',
      sourceUrl: null,
      youtubeUrl: null,
      manualBpm: null,
      sourceType: null,
      songQuery: null,
      songIdentity: null,
      validationError: null
    };
  }

  const detectedUrl = extractFirstUrlFromText(rawInput);
  if (detectedUrl) {
    const youtubeVideoId = extractYouTubeVideoId(detectedUrl);
    const sourceUrl = youtubeVideoId ? null : detectedUrl;
    return {
      rawInput,
      pastedText: '',
      sourceUrl,
      youtubeUrl: youtubeVideoId ? detectedUrl : null,
      manualBpm: null,
      sourceType: youtubeVideoId ? 'youtube-url' : 'source-url',
      songQuery: null,
      songIdentity: null,
      validationError: cifraClubLinkError(sourceUrl)
    };
  }

  const sourceType = looksLikeSongQuery(rawInput) ? 'song-query' : 'pasted-text';
  const songQuery = sourceType === 'song-query' ? rawInput : null;
  return {
    rawInput,
    pastedText: rawInput,
    sourceUrl: null,
    youtubeUrl: null,
    manualBpm: null,
    sourceType,
    songQuery,
    songIdentity: songQuery ? parseSongQueryIdentity(songQuery) : null,
    validationError: null
  };
}

function fingerprint(input) {
  return JSON.stringify([
    input.rawInput,
    input.pastedText,
    input.sourceUrl,
    input.youtubeUrl,
    input.manualBpm,
    input.sourceType,
    input.songQuery
  ]);
}

function enrichNormalizedData(data, input) {
  const enriched = { ...data };
  // Defesa em profundidade: letra só existe a partir de texto colado.
  if (input.sourceType !== 'pasted-text') enriched.lyrics = null;
  if (input.sourceType === 'song-query' && input.songIdentity) {
    enriched.title ||= input.songIdentity.title;
    enriched.artist ||= input.songIdentity.artist;
    enriched.provenance = {
      ...(enriched.provenance || {}),
      ...(!data.title ? { title: 'informado pelo usuário' } : {}),
      ...(!data.artist ? { artist: 'informado pelo usuário' } : {})
    };
  }
  if (!enriched.lyrics && input.sourceType === 'pasted-text') {
    const lyrics = extractLyricsFromPastedMusicText(input.pastedText);
    if (lyrics) {
      enriched.lyrics = lyrics;
      enriched.provenance = {
        ...(enriched.provenance || {}),
        lyrics: 'extraída do conteúdo colado pelo usuário'
      };
    }
  }
  return enriched;
}

function discardSparseChord(data, input) {
  if (input.sourceType !== 'song-query' || hasUsefulChordDetail(data)) return data;
  return {
    ...data,
    chordSheet: null,
    sections: [],
    provenance: {
      ...(data.provenance || {}),
      chordSheet: 'estrutura harmônica insuficiente; cifra não aplicada'
    }
  };
}

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

function notifyProgress(input, stage, message) {
  if (typeof input?.onProgress !== 'function') return;
  try {
    input.onProgress({ stage, message });
  } catch {}
}

export function isRetryableProviderError(error) {
  if (!RETRYABLE_PROVIDER_CODES.has(String(error?.code || '').toUpperCase())) return false;
  // Um INVALID_RESPONSE cuja causa é configuração (ex.: chave inválida
  // classificada como "invalid") não deve repetir nem trocar de modelo.
  const detail = `${error?.code || ''} ${error?.message || ''} ${error?.cause?.code || ''} ${error?.cause?.message || ''}`;
  return !CONFIGURATION_ERROR_RE.test(detail);
}

export class MusicAIService {
  constructor(provider = new FirebaseMusicAIProvider(), { fallbackProvider = null } = {}) {
    this.provider = provider;
    this.fallbackProvider = fallbackProvider;
    this.useDefaultFallback = !fallbackProvider && provider?.constructor === FirebaseMusicAIProvider;
  }

  validateInput(input = {}) {
    if (Object.prototype.hasOwnProperty.call(input, 'rawInput')) {
      const normalized = classifyMusicAIInput(input.rawInput);
      const errors = [];
      if (!normalized.rawInput) errors.push('Informe o nome da música, artista, link do YouTube, link da cifra ou cole a cifra.');
      if (normalized.validationError) errors.push(normalized.validationError);
      return { errors, normalized };
    }

    const pastedText = compactText(input.pastedText);
    const sourceUrl = canonicalizeMusicAIUrl(input.sourceUrl);
    const youtubeUrl = canonicalizeMusicAIUrl(input.youtubeUrl);
    const manualBpm = normalizeBpm(input.manualBpm);
    const errors = [];

    if (!pastedText && !sourceUrl && !youtubeUrl) errors.push('Cole uma cifra/texto ou informe uma URL de referência.');
    if (input.sourceUrl && !sourceUrl) errors.push('A URL de cifra/referência não é válida.');
    if (input.youtubeUrl && !youtubeUrl) errors.push('A URL do YouTube não é válida.');
    if (youtubeUrl && !extractYouTubeVideoId(youtubeUrl)) errors.push('Informe uma URL válida do YouTube.');
    const linkError = cifraClubLinkError(sourceUrl);
    if (linkError) errors.push(linkError);
    if (input.manualBpm && !manualBpm) errors.push('O BPM deve ser um número inteiro entre 30 e 260.');

    return {
      errors,
      normalized: {
        rawInput: pastedText || sourceUrl || youtubeUrl || '',
        pastedText,
        sourceUrl,
        youtubeUrl,
        manualBpm,
        sourceType: sourceUrl ? 'source-url' : (youtubeUrl ? 'youtube-url' : 'pasted-text'),
        songQuery: null,
        songIdentity: null,
        validationError: linkError
      }
    };
  }

  async _analyzeWithResilience(providerInput) {
    assertMusicAIRequest(providerInput);
    const resilientInput = providerInput.sourceType === 'source-url'
      ? { ...providerInput, deferSourceFallback: true }
      : providerInput;

    try {
      const raw = await this.provider.analyzeSong(resilientInput);
      return { raw, provider: this.provider };
    } catch (firstError) {
      assertMusicAIRequest(providerInput);
      if (!isRetryableProviderError(firstError)) throw firstError;

      const firstCode = String(firstError?.code || '').toUpperCase();

      // Explicitly injected fallbacks (tests/custom providers) preserve the old contract:
      // switch immediately. The production Firebase path uses the default fallback and
      // retries the primary model once for transient transport/model failures.
      // Só repete o primário em entrada simples (timeout curto). Em URL/vídeo,
      // repetir o primário consome o orçamento global de 90s e o modelo
      // alternativo nunca chega a rodar; em QUOTA, repetir o mesmo modelo
      // só bate na mesma cota. Nesses casos vai direto ao fallback.
      const shouldRetryPrimary = !this.fallbackProvider
        && firstCode !== 'SOURCE_UNAVAILABLE'
        && firstCode !== 'QUOTA'
        && providerInput.sourceType !== 'source-url'
        && providerInput.sourceType !== 'youtube-url';
      if (shouldRetryPrimary) {
        notifyProgress(providerInput, 'retry', 'O serviço de IA respondeu com instabilidade. Tentando novamente…');
        await sleep(RETRY_DELAY_MS);
        assertMusicAIRequest(providerInput);
        try {
          const raw = await this.provider.analyzeSong(resilientInput);
          return { raw, provider: this.provider };
        } catch (retryError) {
          assertMusicAIRequest(providerInput);
          if (!isRetryableProviderError(retryError)) throw retryError;
        }
      }

      if (this.useDefaultFallback) {
        this.fallbackProvider = new FirebaseMusicAIProvider({ model: FALLBACK_MODEL });
      }
      if (this.fallbackProvider) {
        notifyProgress(providerInput, 'fallback-model', 'Tentando um modelo alternativo para concluir a análise…');
        const fallbackInput = providerInput.sourceType === 'source-url'
          ? { ...providerInput, deferSourceFallback: false }
          : providerInput;
        const raw = await this.fallbackProvider.analyzeSong(fallbackInput);
        return { raw, provider: this.fallbackProvider };
      }

      throw firstError;
    }
  }

  async _analyzeSongQuery(normalized, onProgress, requestContext) {
    const candidates = buildChordSourceCandidates(normalized.songIdentity || {});
    let bestFallback = null;

    for (const candidate of candidates) {
      assertMusicAIRequest({ requestContext });
      const providerInput = {
        ...normalized,
        requestContext,
        sourceUrl: candidate.url,
        sourceType: 'source-url',
        ...(typeof onProgress === 'function' ? { onProgress } : {})
      };
      notifyProgress(providerInput, 'song-query-source', `Procurando uma cifra detalhada em ${candidate.label}…`);

      try {
        const { raw, provider } = await this._analyzeWithResilience(providerInput);
        const data = enrichNormalizedData(normalizeMusicAIResponse(raw, { sourceType: normalized.sourceType }), normalized);
        if (!bestFallback) bestFallback = { data, provider };
        if (!hasUsefulChordDetail(data)) continue;

        data.chordSourceUrl ||= candidate.url;
        data.chordSourceProvider ||= candidate.provider;
        data.provenance = {
          ...(data.provenance || {}),
          chordSheet: `${candidate.label}: ${candidate.url}`
        };
        return { data, provider };
      } catch (error) {
        console.warn(`Busca de cifra por nome/artista indisponível (${candidate.label}):`, error?.code || error?.message || error);
      }
    }

    notifyProgress(
      { ...(typeof onProgress === 'function' ? { onProgress } : {}) },
      'song-query-fallback',
      'Não encontrei uma cifra detalhada confirmada. Mantendo somente os dados confiáveis da música.'
    );

    if (bestFallback) {
      return { data: discardSparseChord(bestFallback.data, normalized), provider: bestFallback.provider };
    }

    const providerInput = { ...normalized, onProgress, requestContext };
    const { raw, provider } = await this._analyzeWithResilience(providerInput);
    const data = discardSparseChord(enrichNormalizedData(normalizeMusicAIResponse(raw, { sourceType: normalized.sourceType }), normalized), normalized);
    return { data, provider };
  }

  analyze(input = {}) {
    return runMusicAIRequest(input, scoped => this._analyze(scoped));
  }

  async _analyze(input = {}) {
    const { errors, normalized } = this.validateInput(input);
    if (errors.length) {
      const error = new Error(errors.join(' '));
      error.code = 'VALIDATION';
      throw error;
    }

    const now = Date.now();
    while (requestTimes.length && now - requestTimes[0] > RATE_WINDOW_MS) requestTimes.shift();
    if (requestTimes.length >= MAX_REQUESTS_PER_WINDOW) {
      const error = new Error('Muitas análises em sequência. Aguarde um pouco ou continue pelo cadastro manual.');
      error.code = 'CLIENT_RATE_LIMIT';
      throw error;
    }

    const nextFingerprint = fingerprint(normalized);
    if (activeRequest && !activeContext?.closed && nextFingerprint === lastFingerprint && now - lastStartedAt < DUPLICATE_WINDOW_MS) return activeRequest;

    activeContext = input.requestContext;
    lastFingerprint = nextFingerprint;
    lastStartedAt = now;
    requestTimes.push(now);

    if (normalized.sourceType === 'song-query' && normalized.songIdentity) {
      const request = this._analyzeSongQuery(normalized, input.onProgress, input.requestContext)
        .then(({ data, provider }) => ({ data, provider: provider.getMetadata(), input: normalized }))
        .finally(() => { if (activeRequest === request) activeRequest = null; });
      activeRequest = request;
      return request;
    }

    const providerInput = { ...normalized, onProgress: input.onProgress, requestContext: input.requestContext };

    const request = this._analyzeWithResilience(providerInput)
      .then(({ raw, provider }) => {
        const data = enrichNormalizedData(normalizeMusicAIResponse(raw, { sourceType: normalized.sourceType }), normalized);
        return { data, provider: provider.getMetadata(), input: normalized };
      })
      .finally(() => { if (activeRequest === request) activeRequest = null; });
    activeRequest = request;
    return request;
  }
}

export default MusicAIService;
