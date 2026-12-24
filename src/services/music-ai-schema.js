export const MUSIC_AI_SCHEMA_VERSION = '1.0.0';

export const MUSIC_AI_RESPONSE_JSON_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['schemaVersion', 'title', 'artist', 'originalKey', 'chordFormKey', 'capoFret', 'theme', 'chordSheet', 'lyrics', 'sections', 'timeSignature', 'bpm', 'video', 'provenance'],
  properties: {
    schemaVersion: { type: 'string' },
    title: { type: ['string', 'null'] },
    artist: { type: ['string', 'null'] },
    originalKey: { type: ['string', 'null'] },
    chordFormKey: { type: ['string', 'null'] },
    capoFret: { type: ['integer', 'null'], minimum: 0, maximum: 12 },
    theme: {
      type: ['string', 'null'],
      description: 'Tema central da música em poucas palavras, inferido apenas quando houver evidência suficiente no conteúdo analisado.'
    },
    chordSheet: { type: ['string', 'null'] },
    lyrics: { type: ['string', 'null'] },
    sections: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['type', 'label', 'content'],
        properties: {
          type: { type: 'string', enum: ['intro', 'verse', 'pre_chorus', 'chorus', 'bridge', 'instrumental', 'outro', 'other'] },
          label: { type: ['string', 'null'] },
          content: { type: ['string', 'null'] }
        }
      }
    },
    timeSignature: { type: ['string', 'null'] },
    bpm: { type: ['integer', 'null'], minimum: 30, maximum: 260 },
    bpmSource: { type: ['string', 'null'] },
    video: {
      type: ['object', 'null'],
      additionalProperties: false,
      properties: {
        provider: { type: ['string', 'null'] },
        url: { type: ['string', 'null'] },
        videoId: { type: ['string', 'null'] }
      }
    },
    provenance: {
      type: 'object',
      additionalProperties: false,
      properties: {
        title: { type: ['string', 'null'] }, artist: { type: ['string', 'null'] }, originalKey: { type: ['string', 'null'] },
        chordFormKey: { type: ['string', 'null'] }, capoFret: { type: ['string', 'null'] }, theme: { type: ['string', 'null'] },
        chordSheet: { type: ['string', 'null'] }, lyrics: { type: ['string', 'null'] }, timeSignature: { type: ['string', 'null'] }, bpm: { type: ['string', 'null'] }, video: { type: ['string', 'null'] }
      }
    }
  }
};

// Tetos determinísticos da saída da IA: mesmo que o modelo ignore o prompt
// ou o JSON schema, nada acima destes limites atravessa a fronteira.
export const MUSIC_AI_LIMITS = Object.freeze({
  title: 160,
  artist: 160,
  theme: 120,
  chordSheet: 30000,
  lyrics: 30000,
  bpmSource: 120,
  chordSourceProvider: 80,
  sections: 24,
  sectionLabel: 80,
  sectionContent: 6000,
  provenanceEntries: 24,
  provenanceValue: 500
});

const SECTION_TYPES = new Set(['intro', 'verse', 'pre_chorus', 'chorus', 'bridge', 'instrumental', 'outro', 'other']);
// Raízes enarmônicas que não são tons usuais (E#, Fb, B#, Cb) são rejeitadas
// em vez de mapeadas silenciosamente: o campo vira null e a revisão mostra
// "não identificado", sem inventar um tom equivalente que a fonte não declarou.
const VALID_KEY_ROOTS = new Set(['C', 'C#', 'Db', 'D', 'D#', 'Eb', 'E', 'F', 'F#', 'Gb', 'G', 'G#', 'Ab', 'A', 'A#', 'Bb', 'B']);
const KEY_RE = /^([A-Ga-g])(#|b)?(menor|maior|maj|min|sus|dim|aug|m)?(\d{0,2})?$/i;
const KEY_SUFFIX_CANONICAL = Object.freeze({ menor: 'm', min: 'm', m: 'm', maior: 'maj', maj: 'maj', sus: 'sus', dim: 'dim', aug: 'aug' });

export function normalizeMusicalKey(value) {
  if (typeof value !== 'string') return null;
  const key = value.trim().replace(/\s+/g, '').replace(/♯/g, '#').replace(/♭/g, 'b');
  const match = key.match(KEY_RE);
  if (!match) return null;
  const root = `${match[1].toUpperCase()}${match[2] ? (match[2] === '#' ? '#' : 'b') : ''}`;
  if (!VALID_KEY_ROOTS.has(root)) return null;
  const suffix = match[3] ? KEY_SUFFIX_CANONICAL[match[3].toLowerCase()] : '';
  return `${root}${suffix}${match[4] || ''}`;
}

function textOrNull(value, maxLength) {
  if (typeof value === 'number' && Number.isFinite(value)) value = String(value);
  if (typeof value !== 'string') return null;
  const text = value.trim().slice(0, maxLength).trim();
  return text || null;
}

export const YOUTUBE_VIDEO_ID_RE = /^[A-Za-z0-9_-]{11}$/;

export function isValidYouTubeVideoId(value) {
  return typeof value === 'string' && YOUTUBE_VIDEO_ID_RE.test(value.trim());
}

export function normalizeCapoFret(value) {
  if (value === null || value === undefined || value === '') return null;
  const fret = Number(value);
  return Number.isInteger(fret) && fret >= 0 && fret <= 12 ? fret : null;
}

export function normalizeBpm(value) {
  if (value === null || value === undefined || value === '') return null;
  const bpm = Number(value);
  return Number.isInteger(bpm) && bpm >= 30 && bpm <= 260 ? bpm : null;
}

export function extractYouTubeVideoId(url) {
  if (!url || typeof url !== 'string') return null;
  try {
    const parsed = new URL(url.trim());
    if (!['http:', 'https:'].includes(parsed.protocol)) return null;
    const hostname = parsed.hostname.toLowerCase();
    if (hostname === 'youtu.be') return parsed.pathname.slice(1).split('/')[0] || null;
    if (hostname === 'youtube.com' || hostname.endsWith('.youtube.com')) {
      return parsed.searchParams.get('v') || parsed.pathname.match(/\/(?:shorts|embed|live)\/([^/?]+)/)?.[1] || null;
    }
    if (hostname === 'ytimg.com' || hostname.endsWith('.ytimg.com')) {
      return parsed.pathname.match(/\/(?:vi|vi_webp)\/([^/?]+)\//)?.[1] || null;
    }
  } catch {}
  return null;
}

export function normalizeYouTubeVideoUrl(url) {
  const videoId = extractYouTubeVideoId(url);
  return isValidYouTubeVideoId(videoId) ? `https://www.youtube.com/watch?v=${videoId.trim()}` : null;
}

const TRACKING_PARAMS = new Set(['fbclid', 'gclid', 'dclid', 'msclkid', 'igsh', 'igshid', 'mc_cid', 'mc_eid', 'si', 'feature']);

export function stripUrlTracking(value) {
  try {
    const url = new URL(String(value));
    if (!['http:', 'https:'].includes(url.protocol)) return null;
    url.hash = '';
    for (const key of [...url.searchParams.keys()]) {
      if (key.toLowerCase().startsWith('utm_') || TRACKING_PARAMS.has(key.toLowerCase())) url.searchParams.delete(key);
    }
    return url.toString();
  } catch {
    return null;
  }
}

function normalizeHttpUrl(value) {
  if (!value || typeof value !== 'string') return null;
  return stripUrlTracking(value.trim());
}

// Vídeo da IA só sobrevive como YouTube canônico com ID de 11 caracteres.
// URL de outro provedor, ID inventado/curto ou link da própria página de
// cifra viram null em vez de preencher o campo de referência do formulário.
function sanitizeAiVideo(rawVideo) {
  if (!rawVideo || typeof rawVideo !== 'object') return null;
  const declaredId = typeof rawVideo.videoId === 'string' ? rawVideo.videoId.trim() : null;
  const extractedId = extractYouTubeVideoId(typeof rawVideo.url === 'string' ? rawVideo.url.trim() : null);
  const videoId = isValidYouTubeVideoId(declaredId) ? declaredId : (isValidYouTubeVideoId(extractedId) ? extractedId : null);
  if (!videoId) return null;
  return { provider: 'youtube', url: `https://www.youtube.com/watch?v=${videoId}`, videoId };
}

function sanitizeSections(rawSections) {
  if (!Array.isArray(rawSections)) return [];
  return rawSections
    .filter(section => section && typeof section === 'object')
    .slice(0, MUSIC_AI_LIMITS.sections)
    .map(section => ({
      type: SECTION_TYPES.has(String(section.type || '').trim().toLowerCase())
        ? String(section.type).trim().toLowerCase()
        : 'other',
      label: textOrNull(section.label, MUSIC_AI_LIMITS.sectionLabel),
      content: textOrNull(section.content, MUSIC_AI_LIMITS.sectionContent)
    }));
}

function sanitizeProvenance(rawProvenance) {
  if (!rawProvenance || typeof rawProvenance !== 'object' || Array.isArray(rawProvenance)) return {};
  const provenance = {};
  for (const [key, value] of Object.entries(rawProvenance).slice(0, MUSIC_AI_LIMITS.provenanceEntries)) {
    const cleanKey = String(key).trim().slice(0, 80);
    const cleanValue = textOrNull(value, MUSIC_AI_LIMITS.provenanceValue);
    if (cleanKey && cleanValue) provenance[cleanKey] = cleanValue;
  }
  return provenance;
}

/**
 * Fronteira de sanitização da saída da IA.
 * `sourceType` é o tipo de entrada conhecido por quem chama: a letra só é
 * preservada quando veio de texto colado pelo usuário ('pasted-text').
 * Sem fonte conhecida, a letra é descartada por segurança (não reproduzir
 * letra obtida de página remota, vídeo ou conhecimento do modelo).
 */
export function normalizeMusicAIResponse(raw = {}, { sourceType = null } = {}) {
  const data = raw && typeof raw === 'object' ? raw : {};
  return {
    schemaVersion: MUSIC_AI_SCHEMA_VERSION,
    title: textOrNull(data.title, MUSIC_AI_LIMITS.title),
    artist: textOrNull(data.artist, MUSIC_AI_LIMITS.artist),
    originalKey: normalizeMusicalKey(data.originalKey),
    chordFormKey: normalizeMusicalKey(data.chordFormKey),
    capoFret: normalizeCapoFret(data.capoFret),
    theme: textOrNull(data.theme, MUSIC_AI_LIMITS.theme),
    chordSheet: textOrNull(data.chordSheet, MUSIC_AI_LIMITS.chordSheet),
    lyrics: sourceType === 'pasted-text' ? textOrNull(data.lyrics, MUSIC_AI_LIMITS.lyrics) : null,
    sections: sanitizeSections(data.sections),
    timeSignature: /^\d{1,2}\/\d{1,2}$/.test(String(data.timeSignature || '').trim()) ? String(data.timeSignature).trim() : null,
    bpm: normalizeBpm(data.bpm),
    bpmSource: textOrNull(data.bpmSource, MUSIC_AI_LIMITS.bpmSource),
    video: sanitizeAiVideo(data.video),
    chordSourceUrl: normalizeHttpUrl(data.chordSourceUrl),
    chordSourceProvider: textOrNull(data.chordSourceProvider, MUSIC_AI_LIMITS.chordSourceProvider),
    provenance: sanitizeProvenance(data.provenance)
  };
}
