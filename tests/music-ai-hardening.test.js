import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import {
  normalizeMusicAIResponse,
  normalizeMusicalKey,
  MUSIC_AI_LIMITS
} from '../src/services/music-ai-schema.js';
import {
  MusicAIService,
  classifyMusicAIInput,
  extractFirstUrlFromText,
  isRetryableProviderError
} from '../src/services/music-ai-service.js';
import { MusicAIProvider } from '../src/services/music-ai-provider.js';
import { EnhancedMusicAIService, enrichmentStageBudgetMs } from '../src/js/modules/music-ai-import.js';
import { describeReviewFields } from '../src/js/modules/music-ai-import-base.js';

class StubProvider extends MusicAIProvider {
  constructor(result = {}, onCall = null) {
    super({ provider: 'stub', model: 'stub-model' });
    this.result = result;
    this.onCall = onCall;
    this.calls = 0;
  }

  async analyzeSong(input) {
    this.calls += 1;
    if (this.onCall) return this.onCall(this.calls, input);
    return this.result;
  }
}

function providerError(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}

test('tom é canonicalizado e raiz enarmônica inválida é rejeitada', () => {
  assert.equal(normalizeMusicalKey('db'), 'Db');
  assert.equal(normalizeMusicalKey('DB'), 'Db');
  assert.equal(normalizeMusicalKey('d♭'), 'Db');
  assert.equal(normalizeMusicalKey('am'), 'Am');
  assert.equal(normalizeMusicalKey('AMIN7'), 'Am7');
  assert.equal(normalizeMusicalKey('Dbmin'), 'Dbm');
  assert.equal(normalizeMusicalKey('F#'), 'F#');
  assert.equal(normalizeMusicalKey('Bb'), 'Bb');
  assert.equal(normalizeMusicalKey('Amaj7'), 'Amaj7');
  assert.equal(normalizeMusicalKey('E#'), null);
  assert.equal(normalizeMusicalKey('Fb'), null);
  assert.equal(normalizeMusicalKey('B#'), null);
  assert.equal(normalizeMusicalKey('Cb'), null);
  assert.equal(normalizeMusicalKey('H'), null);
  assert.equal(normalizeMusicalKey({}), null);
});

test('vídeo da IA só sobrevive como YouTube canônico com ID de 11 caracteres', () => {
  const valid = normalizeMusicAIResponse({
    video: { provider: 'vimeo', url: 'https://youtu.be/HYwg0HlxBas?si=tracking', videoId: 'curto' }
  });
  assert.deepEqual(valid.video, {
    provider: 'youtube',
    url: 'https://www.youtube.com/watch?v=HYwg0HlxBas',
    videoId: 'HYwg0HlxBas'
  });

  for (const video of [
    { provider: 'youtube', url: 'https://www.cifraclub.com.br/artista/musica/', videoId: null },
    { provider: 'youtube', url: 'https://example.com/watch?v=HYwg0HlxBas', videoId: null },
    { provider: 'youtube', url: 'https://fakeyoutube.com/watch?v=HYwg0HlxBas', videoId: null },
    { provider: 'youtube', url: 'javascript:alert(1)', videoId: 'curto' },
    { provider: 'youtube', url: null, videoId: 'HYwg0HlxBa!' },
    { provider: 'youtube', url: null, videoId: 'HYwg0HlxBasExtra' }
  ]) {
    assert.equal(normalizeMusicAIResponse({ video }).video, null, JSON.stringify(video));
  }
});

test('saída da IA respeita tetos de texto, seções e proveniência', () => {
  const normalized = normalizeMusicAIResponse({
    title: 't'.repeat(500),
    artist: 'a'.repeat(500),
    theme: 'tema '.repeat(100),
    chordSheet: 'G '.repeat(30000),
    sections: Array.from({ length: 60 }, (_, index) => ({
      type: index === 0 ? 'inventado' : 'verse',
      label: 'l'.repeat(200),
      content: 'c'.repeat(9000)
    })),
    provenance: { title: 'p'.repeat(900), video: { nested: true } }
  });

  assert.equal(normalized.title.length, MUSIC_AI_LIMITS.title);
  assert.equal(normalized.artist.length, MUSIC_AI_LIMITS.artist);
  assert.ok(normalized.theme.length <= MUSIC_AI_LIMITS.theme);
  assert.ok(normalized.chordSheet.length <= MUSIC_AI_LIMITS.chordSheet);
  assert.equal(normalized.sections.length, MUSIC_AI_LIMITS.sections);
  assert.equal(normalized.sections[0].type, 'other');
  assert.equal(normalized.sections[0].label.length, MUSIC_AI_LIMITS.sectionLabel);
  assert.equal(normalized.sections[0].content.length, MUSIC_AI_LIMITS.sectionContent);
  assert.equal(normalized.provenance.title.length, MUSIC_AI_LIMITS.provenanceValue);
  assert.equal(normalized.provenance.video, undefined);
});

test('letra da IA só é preservada quando a fonte é texto colado pelo usuário', () => {
  const raw = { title: 'Teste', lyrics: 'letra completa' };
  assert.equal(normalizeMusicAIResponse(raw, { sourceType: 'pasted-text' }).lyrics, 'letra completa');
  for (const sourceType of ['source-url', 'youtube-url', 'song-query', null]) {
    assert.equal(normalizeMusicAIResponse(raw, { sourceType }).lyrics, null, String(sourceType));
  }
  assert.equal(normalizeMusicAIResponse(raw).lyrics, null);
});

test('fronteira do serviço descarta letra de link e mantém letra de texto colado', async () => {
  const provider = new StubProvider({
    title: 'Teste',
    artist: 'Artista',
    originalKey: 'G',
    chordSheet: 'Intro:\nG C',
    lyrics: 'letra que a IA devolveu',
    sections: [],
    video: null,
    provenance: {}
  });
  const service = new MusicAIService(provider);

  const fromLink = await service.analyze({ rawInput: 'https://www.cifraclub.com.br/artista/teste/' });
  assert.equal(fromLink.data.lyrics, null);

  const fromPasted = await service.analyze({
    rawInput: ['Intro:', 'G  C  Em  D', '', 'Estrofe:', 'G  C', 'Primeira frase da música colada'].join('\n')
  });
  assert.equal(fromPasted.data.lyrics, 'letra que a IA devolveu');
});

test('extrai primeira URL de texto curto e canonicaliza tracking e fragmento', () => {
  const classified = classifyMusicAIInput(
    'Segue a cifra: https://www.cifraclub.com.br/fernandinho/grandes-coisas?utm_source=share&fbclid=abc#refrao (confere aí)'
  );
  assert.equal(classified.sourceType, 'source-url');
  assert.equal(classified.sourceUrl, 'https://www.cifraclub.com.br/fernandinho/grandes-coisas/');
  assert.equal(classified.validationError, null);

  const youtube = classifyMusicAIInput('vídeo: https://youtu.be/HYwg0HlxBas?si=abc&t=42');
  assert.equal(youtube.sourceType, 'youtube-url');
  assert.equal(youtube.youtubeUrl, 'https://www.youtube.com/watch?v=HYwg0HlxBas');
});

test('aceita Cifra Club sem protocolo, inclusive dentro de texto', () => {
  assert.equal(
    extractFirstUrlFromText('cifraclub.com.br/fernandinho/grandes-coisas'),
    'https://www.cifraclub.com.br/fernandinho/grandes-coisas/'
  );
  const classified = classifyMusicAIInput('olha: www.cifraclub.com.br/fernandinho/grandes-coisas?utm_medium=x');
  assert.equal(classified.sourceType, 'source-url');
  assert.equal(classified.sourceUrl, 'https://www.cifraclub.com.br/fernandinho/grandes-coisas/');
});

test('cifra longa colada que apenas menciona URL continua sendo texto colado', () => {
  const pasted = [
    'Fonte: https://www.cifraclub.com.br/fernandinho/grandes-coisas/',
    'Intro:',
    'F9  G  C9  G/B  F9  G  Am7  G',
    '',
    'Estrofe:',
    'F9',
    'Grandes coisas estão por vir neste lugar de adoração e entrega total',
    'G',
    'Grandes coisas vão acontecer quando o povo se reúne para louvar',
    'C9  G/B  F9',
    'Nesse lugar, nesse lugar, nesse lugar de glória e de poder'
  ].join('\n');
  const classified = classifyMusicAIInput(pasted);
  assert.equal(classified.sourceType, 'pasted-text');
  assert.equal(classified.sourceUrl, null);
});

test('link do Cifra Club sem artista e música é rejeitado antes da IA', async () => {
  for (const rawInput of [
    'https://www.cifraclub.com.br/fernandinho/',
    'https://www.cifraclub.com.br/',
    'cifraclub.com.br/fernandinho'
  ]) {
    const classified = classifyMusicAIInput(rawInput);
    assert.match(classified.validationError, /link completo da música no Cifra Club/, rawInput);
  }

  const provider = new StubProvider({ title: 'Não deveria chamar' });
  const service = new MusicAIService(provider);
  await assert.rejects(
    () => service.analyze({ rawInput: 'https://www.cifraclub.com.br/fernandinho/' }),
    error => error.code === 'VALIDATION' && /artista e música/.test(error.message)
  );
  assert.equal(provider.calls, 0);

  const structured = service.validateInput({ sourceUrl: 'https://www.cifraclub.com.br/fernandinho/' });
  assert.ok(structured.errors.some(message => /link completo/.test(message)));
});

test('INVALID_RESPONSE usa fallback; erro de configuração não repete', async () => {
  const primary = new StubProvider({}, () => {
    throw providerError('INVALID_RESPONSE', 'A IA retornou dados incompletos.');
  });
  const fallback = new StubProvider({ title: 'Recuperada' });
  const service = new MusicAIService(primary, { fallbackProvider: fallback });
  const { raw } = await service._analyzeWithResilience({ sourceType: 'source-url', sourceUrl: 'https://example.com/x' });
  assert.equal(raw.title, 'Recuperada');
  assert.equal(primary.calls, 1);
  assert.equal(fallback.calls, 1);

  for (const error of [
    providerError('INVALID_RESPONSE', 'invalid api key'),
    providerError('APP_CHECK_CONFIG', 'App Check não configurado'),
    providerError('DISABLED', 'Importação desabilitada')
  ]) {
    assert.equal(isRetryableProviderError(error), false, error.code);
    const configPrimary = new StubProvider({}, () => { throw error; });
    const configFallback = new StubProvider({ title: 'Não deveria' });
    const configService = new MusicAIService(configPrimary, { fallbackProvider: configFallback });
    await assert.rejects(
      () => configService._analyzeWithResilience({ sourceType: 'pasted-text', pastedText: 'G C' }),
      rejected => rejected === error
    );
    assert.equal(configFallback.calls, 0);
  }
});

test('orçamento de enriquecimento deriva do prazo restante', () => {
  assert.equal(enrichmentStageBudgetMs(5000, 1), 0);
  assert.equal(enrichmentStageBudgetMs(7000, 2), 0);
  assert.equal(enrichmentStageBudgetMs(20000, 2), 9000);
  assert.equal(enrichmentStageBudgetMs(20000, 1), 18000);
  assert.equal(enrichmentStageBudgetMs(90000, 1), 30000);
});

test('enriquecimento divide o prazo, não inicia sem tempo e preserva o principal em falha', async () => {
  const data = {
    title: 'Teste',
    artist: 'Artista',
    theme: 'Adoração',
    originalKey: 'G',
    chordSheet: 'G  C',
    sections: [{ type: 'verse', label: 'Estrofe', content: 'G  C  Em  D' }],
    video: null,
    provenance: {}
  };
  const input = { sourceType: 'source-url', sourceUrl: 'https://www.cifraclub.com.br/artista/teste/' };
  const enhanced = new EnhancedMusicAIService({
    analyze: async () => ({ data: { ...data }, input, provider: { provider: 'stub', model: 'stub' } })
  });
  const budgets = {};
  enhanced.recoverVocalCues = async (current, scoped) => {
    budgets.vocal = scoped.requestContext.deadline - Date.now();
    return current;
  };
  enhanced.recoverVideo = async (current, scoped) => {
    budgets.video = scoped.requestContext.deadline - Date.now();
    throw new Error('busca de vídeo falhou');
  };

  const result = await enhanced.analyzeWithinDeadline({
    requestContext: { deadline: Date.now() + 20000, closed: false },
    onProgress: () => {}
  });
  assert.ok(budgets.vocal > 7000 && budgets.vocal <= 9000, `vocal=${budgets.vocal}`);
  assert.ok(budgets.video > budgets.vocal, `video=${budgets.video}`);
  assert.equal(result.data.title, 'Teste');
  assert.equal(result.data.theme, 'Adoração');

  const rushed = new EnhancedMusicAIService({
    analyze: async () => ({ data: { ...data }, input, provider: { provider: 'stub', model: 'stub' } })
  });
  rushed.recoverVocalCues = () => assert.fail('não deveria iniciar sem tempo');
  rushed.recoverVideo = () => assert.fail('não deveria iniciar sem tempo');
  const rushedResult = await rushed.analyzeWithinDeadline({
    requestContext: { deadline: Date.now() + 7000, closed: false },
    onProgress: () => {}
  });
  assert.equal(rushedResult.data.title, 'Teste');
});

test('revisão lista campos preenchidos e substituídos antes de aplicar', () => {
  const summary = describeReviewFields(
    {
      title: 'Novo nome',
      artist: 'Artista',
      originalKey: 'G',
      theme: 'Adoração',
      canonicalChordSheet: 'Intro:\nG  C',
      lyrics: null,
      video: { url: 'https://www.youtube.com/watch?v=HYwg0HlxBas' }
    },
    { sourceUrl: 'https://www.cifraclub.com.br/artista/teste/' },
    { titulo: 'Nome antigo', artista: 'Artista', tom: '', tema: '', cifra: '', letra: '', link: '' },
    true
  );
  assert.match(summary, /serão preenchidos: tom original, tema, cifra, link do vídeo/);
  assert.match(summary, /serão substituídos: nome/);
  assert.doesNotMatch(summary, /substituídos: nome, artista/);
});

test('revisão mostra tema e prévia recolhível, com foco e aria acessíveis', async () => {
  const source = await readFile(new URL('../src/js/modules/music-ai-import-base.js', import.meta.url), 'utf8');
  assert.match(source, /Tema: \$\{data\.theme/);
  assert.match(source, /ai-import__chord-preview/);
  assert.match(source, /Prévia da cifra/);
  assert.match(source, /overflow-wrap:anywhere/);
  assert.match(source, /aria-describedby="ai-import-hint"/);
  assert.match(source, /id="ai-import-hint"/);
  assert.match(source, /ai-import__review" hidden tabindex="-1"/);
  assert.match(source, /review\.focus\(\)/);
  assert.match(source, /setAttribute\('aria-invalid', 'true'\)/);
  assert.match(source, /removeAttribute\('aria-invalid'\)/);
});

test('formulário só aceita link de referência http ou https', async () => {
  const source = await readFile(new URL('../src/js/pages/song-form.js', import.meta.url), 'utf8');
  assert.match(source, /\['http:', 'https:'\]\.includes\(linkUrl\.protocol\)/);
});
