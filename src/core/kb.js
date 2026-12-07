/**
 * 本地个人知识库（全学科隔离召回）：段落切分 + 按学科/标签/关键词自动召回
 * - 知识库为空时静默返回空数组，不影响拆题
 * - 指定 subject 时自动隔离其他学科笔记，绝不把物理口诀误召回进数学/英语题
 */
import { db } from './db.js';
import { inferTagsFromText, inferSubjectFromText } from './boards.js';
import { uid } from './dom.js';

export function splitParagraphs(rawText) {
  const text = String(rawText || '').replace(/\r\n?/g, '\n');
  const blocks = [];
  let buf = [];
  const flush = () => {
    const joined = buf.join('\n').trim();
    if (joined) blocks.push(joined);
    buf = [];
  };
  for (const line of text.split('\n')) {
    if (!line.trim()) {
      flush();
    } else if (/^#{1,6}\s+/.test(line)) {
      flush();
      buf.push(line.replace(/^#{1,6}\s+/, '').trim());
    } else {
      buf.push(line);
    }
  }
  flush();
  return blocks
    .filter((b) => b.length >= 4)
    .map((b, i) => ({ id: `p${i + 1}`, text: b }));
}

export function inferNoteSubject(note) {
  if (note?.subject && note.subject !== 'auto') return note.subject;
  const hay = [note?.title || '', ...(note?.tags || []), (note?.content || '').slice(0, 200)].join(' ');
  return inferSubjectFromText(hay);
}

export async function createNote({ title, subject = '', tags = [], content, source = 'manual', fileName = '' }) {
  const cleanTitle = (title || fileName || '未命名笔记').trim();
  const cleanTags = Array.from(new Set(tags.map((t) => t.trim()).filter(Boolean)));
  const resolvedSubject = subject || inferSubjectFromText(`${cleanTitle} ${cleanTags.join(' ')} ${String(content || '').slice(0, 300)}`);
  const note = {
    id: uid('note'),
    title: cleanTitle,
    subject: resolvedSubject,
    tags: cleanTags,
    content: String(content || ''),
    paragraphs: splitParagraphs(content),
    source,
    fileName,
    createdAt: Date.now(),
  };
  await db.put('notes', note);
  return note;
}

function bigrams(str) {
  const clean = String(str || '').replace(/[\s\p{P}$\\{}^_=+*/<>|~`'"]+/gu, '');
  const grams = new Set();
  for (let i = 0; i < clean.length - 1; i++) grams.add(clean.slice(i, i + 2));
  return grams;
}

function noteMatchesSubject(note, subject) {
  if (!subject || subject === 'all' || subject === 'auto') return true;
  const ns = inferNoteSubject(note);
  return ns === 'all' || ns === subject;
}

/**
 * 按学科隔离召回笔记片段
 * @param {object} q { subject?: string, tags?: string[], text?: string, limit?: number }
 */
export async function retrieveSnippets({ subject = null, tags = [], text = '', limit = 4 } = {}) {
  const allNotes = await db.getAll('notes').catch(() => []);
  const notes = allNotes.filter((n) => noteMatchesSubject(n, subject));
  if (!notes.length) return [];

  const qTags = new Set([...tags, ...inferTagsFromText(text, subject)]);
  const qTerms = String(text || '')
    .split(/[\s,，。、；;：:！？!?（）()【】\[\]]+/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 2);
  const qGrams = bigrams(text);
  const scored = [];

  for (const note of notes) {
    const tagHits = (note.tags || []).filter((t) => qTags.has(t)).length;
    const titleHit = qTerms.filter((w) => (note.title || '').includes(w)).length;
    const paras = note.paragraphs?.length ? note.paragraphs : splitParagraphs(note.content);
    for (const p of paras) {
      const termHits = qTerms.filter((w) => p.text.includes(w)).length;
      let kw = 0;
      if (qGrams.size) {
        const pg = bigrams(p.text);
        for (const g of qGrams) if (pg.has(g)) kw++;
      }
      const denom = Math.max(2, Math.min(qGrams.size, 6));
      const kwScore = qGrams.size ? Math.min((kw / denom) * 2.5, 3) : 0;
      const termScore = termHits * 1.5 + titleHit * 0.8;
      const score = tagHits * 3 + termScore + kwScore;
      if (tagHits > 0 || termHits > 0 || kw >= 2) {
        scored.push({
          noteId: note.id,
          noteTitle: note.title,
          subject: inferNoteSubject(note),
          tag: (note.tags || []).filter((t) => qTags.has(t)).join('/') || (note.tags || [])[0] || '笔记',
          paragraphId: p.id,
          content: p.text.length > 280 ? `${p.text.slice(0, 280)}…` : p.text,
          score,
        });
      }
    }
  }

  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, Math.max(2, Math.min(4, limit)));
}

export async function getKbIndex(max = 12, subject = null) {
  const allNotes = await db.getAll('notes').catch(() => []);
  return allNotes
    .filter((n) => noteMatchesSubject(n, subject))
    .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0))
    .slice(0, max)
    .map((n) => ({ id: n.id, title: n.title, subject: inferNoteSubject(n), tags: n.tags || [] }));
}

export async function getAllTags(subject = null) {
  const allNotes = await db.getAll('notes').catch(() => []);
  const map = new Map();
  for (const n of allNotes) {
    if (!noteMatchesSubject(n, subject)) continue;
    for (const t of n.tags || []) map.set(t, (map.get(t) || 0) + 1);
  }
  return Array.from(map.entries()).sort((a, b) => b[1] - a[1]);
}
