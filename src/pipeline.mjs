import { fetchArticleContent, translateArticle } from './articles.mjs';
import { compactLongArticle } from './compact.mjs';
import { simplifyForNonItReaders } from './simplify.mjs';
import { publicationStatement, hnPublication } from './publications.mjs';

export async function ensureTranslationSchema(env) {
  for (const column of ['explanation TEXT', 'original_content TEXT', "translation_status TEXT DEFAULT 'legacy'", 'translation_model TEXT', 'translation_format TEXT']) {
    try { await env.DB.prepare(`ALTER TABLE news ADD COLUMN ${column}`).run(); }
    catch (error) { if (!/duplicate column|already exists/i.test(String(error?.message || error))) throw error; }
  }
}

const PARALLEL_ARTICLES = 4;

function failedTranslation(story, source, status) {
  const message = status === 'failed'
    ? '원문 전체를 번역하지 못했습니다. 원문 링크에서 기사를 확인해 주세요.'
    : '원문 본문을 불러오지 못했습니다. 원문 링크에서 기사를 확인해 주세요.';
  return {
    translated: story.title, summary: message, explanation: message,
    original_content: source, translation_status: status, models: '', format: '',
  };
}

export async function prepareNews(stories, complete, fetchImpl = fetch, { shortenOnly = false, deadlineMs = 0 } = {}) {
  const results = new Array(stories.length);
  const sources = new Array(stories.length).fill('');
  let next = 0;
  let closed = false;
  // 마감 뒤 남은 작업의 추가 AI 호출 차단
  const request = async prompt => {
    if (closed) throw new Error('Translation deadline passed');
    return complete(prompt);
  };
  async function run() {
    while (!closed && next < stories.length) {
      const index = next++;
      const story = stories[index];
      if (shortenOnly && story.previous_translation && (!story.original_content || !['full', 'summary'].includes(story.previous_translation.translation_status))) {
        results[index] = story.previous_translation;
        continue;
      }
      let source = '';
      try {
        source = story.original_content?.trim() || await fetchArticleContent(story, fetchImpl);
        if (closed) return;
        sources[index] = source;
        const fullTranslation = shortenOnly && story.previous_translation
          ? story.previous_translation : await translateArticle(story, source, request);
        let compacted = fullTranslation;
        try {
          compacted = await compactLongArticle(fullTranslation, source, request);
        } catch (error) {
          if (closed) return;
          console.error('[Article compact failed]', story.id, error.message);
        }
        const translation = await simplifyForNonItReaders(compacted, source, request);
        if (closed) return;
        results[index] = { ...translation, original_content: source, translation_status: translation.format === 'explained_summary_v1' ? 'summary' : 'full' };
      } catch (error) {
        if (closed) return;
        console.error('[Article translation failed]', story.id, error.message);
        results[index] = failedTranslation(story, source, source ? 'failed' : 'unavailable');
      }
    }
  }
  const work = Promise.all(Array.from({ length: Math.min(PARALLEL_ARTICLES, stories.length) }, run));
  if (deadlineMs > 0) {
    let timer;
    await Promise.race([work, new Promise(resolve => { timer = setTimeout(resolve, deadlineMs); })]);
    clearTimeout(timer);
    closed = true;
    // 마감까지 끝나지 않은 기사만 실패 문구로 저장
    for (let i = 0; i < stories.length; i++) {
      if (results[i]) continue;
      console.error('[Article translation deadline]', stories[i].id);
      results[i] = failedTranslation(stories[i], sources[i], 'failed');
    }
  } else {
    await work;
  }
  return results;
}

export async function storeNews(env, date, stories, translations, refresh = false) {
  await ensureTranslationSchema(env);
  const statements = [];
  if (!refresh) statements.push(env.DB.prepare('DELETE FROM news WHERE date = ?').bind(date));
  for (let i = 0; i < stories.length; i++) {
    const story = stories[i], translated = translations[i];
    if (refresh) {
      // 재번역 실패 시 이미 저장된 전체 번역 보존
      statements.push(env.DB.prepare(`UPDATE news SET translated_title = ?, summary = ?, explanation = ?,
        original_content = ?, translation_status = ?, translation_model = ?, translation_format = ? WHERE date = ? AND hn_id = ?
        AND (COALESCE(translation_status, '') NOT IN ('full', 'summary') OR ? IN ('full', 'summary'))`).bind(
        translated.translated, translated.summary, translated.explanation, translated.original_content,
        translated.translation_status, translated.models, translated.format || '', date, story.id, translated.translation_status,
      ));
    } else {
      statements.push(env.DB.prepare(`INSERT INTO news
        (hn_id, date, rank, original_title, translated_title, summary, explanation, url, score, original_content, translation_status, translation_model, translation_format)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).bind(
        story.id, date, i + 1, story.title, translated.translated, translated.summary, translated.explanation,
        story.url || `https://news.ycombinator.com/item?id=${story.id}`, story.score || 0,
        translated.original_content, translated.translation_status, translated.models, translated.format || '',
      ));
    }
    if (['full', 'summary'].includes(translated.translation_status)) {
      statements.push(publicationStatement(env.DB, hnPublication(story, translated)));
    }
  }
  if (statements.length) await env.DB.batch(statements);
}
