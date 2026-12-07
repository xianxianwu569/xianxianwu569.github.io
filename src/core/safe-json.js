/**
 * LaTeX 防御型 JSON 解析器（APP_SPEC §10.1）
 * 1. 自动剥离 markdown 代码块围栏与前后杂文
 * 2. 截取首个平衡大括号对象
 * 3. 修复字符串内单反斜杠 LaTeX 命令（如 \frac \theta \beta \nu \rho \times \text \right 等）导致的非法转义或控制字符误转义
 * 4. 清理对象/数组尾逗号
 */
import { normalizeProblem } from './schema.js';

// 以 b/f/n/r/t 开头、会与 JSON 控制字符转义冲突的 LaTeX 命令（整词匹配）
const LATEX_WORDS = new Set([
  'frac', 'forall', 'flat',
  'theta', 'times', 'text', 'tfrac', 'tan', 'tau', 'tilde', 'to', 'top', 'triangle', 'therefore', 'tag', 'textbf', 'textit',
  'beta', 'binom', 'bar', 'begin', 'big', 'bigg', 'bigl', 'bigr', 'boldsymbol', 'bot', 'bullet', 'because', 'bmod',
  'nu', 'nabla', 'neq', 'ne', 'neg', 'not', 'notin', 'newline', 'nolimits',
  'rho', 'right', 'rangle', 'rightarrow', 'rfloor', 'rceil', 'rm', 'rightharpoonup',
]);

function stripCodeFence(raw) {
  let s = String(raw ?? '').trim();
  const fenceMatch = s.match(/```(?:json|JSON)?\s*([\s\S]*?)```/);
  if (fenceMatch && fenceMatch[1]) {
    s = fenceMatch[1].trim();
  }
  return s;
}

function extractBalancedObject(s) {
  const start = s.indexOf('{');
  if (start === -1) return s;
  let depth = 0;
  let inStr = false;
  let esc = false;
  for (let i = start; i < s.length; i++) {
    const ch = s[i];
    if (inStr) {
      if (esc) {
        esc = false;
      } else if (ch === '\\') {
        esc = true;
      } else if (ch === '"') {
        inStr = false;
      }
      continue;
    }
    if (ch === '"') {
      inStr = true;
    } else if (ch === '{') {
      depth++;
    } else if (ch === '}') {
      depth--;
      if (depth === 0) return s.slice(start, i + 1);
    }
  }
  return s.slice(start);
}

/**
 * 扫描 JSON 字符串字面量，修复单反斜杠 LaTeX 命令冲突
 */
function repairBackslashesInStrings(jsonText) {
  let out = '';
  let inStr = false;
  let i = 0;
  const n = jsonText.length;

  while (i < n) {
    const ch = jsonText[i];
    if (!inStr) {
      if (ch === '"') inStr = true;
      out += ch;
      i++;
      continue;
    }
    // 字符串内部
    if (ch === '"') {
      inStr = false;
      out += ch;
      i++;
      continue;
    }
    if (ch === '\n') {
      out += '\\n';
      i++;
      continue;
    }
    if (ch === '\r') {
      i++;
      continue;
    }
    if (ch === '\\') {
      const next = jsonText[i + 1];
      if (next === undefined) {
        out += '\\\\';
        i++;
        continue;
      }
      // 已经是双反斜杠：保留两个
      if (next === '\\') {
        out += '\\\\';
        i += 2;
        continue;
      }
      // 合法的引号或斜杠或 unicode 转义
      if (next === '"' || next === '/') {
        out += '\\' + next;
        i += 2;
        continue;
      }
      if (next === 'u' && /^[0-9a-fA-F]{4}/.test(jsonText.slice(i + 2, i + 6))) {
        out += jsonText.slice(i, i + 6);
        i += 6;
        continue;
      }
      // 控制字符字母 b f n r t：判断后面是否跟着 LaTeX 命令（如 \frac, \theta, \text, \beta, \rho, \nu）
      if (next === 'b' || next === 'f' || next === 'n' || next === 'r' || next === 't') {
        const wordMatch = /^[a-zA-Z]+/.exec(jsonText.slice(i + 1));
        const hitLatex = wordMatch ? LATEX_WORDS.has(wordMatch[0]) : false;
        if (hitLatex) {
          out += '\\\\' + next;
          i += 2;
          continue;
        }
        // 普通 \n \t 等合法转义
        out += '\\' + next;
        i += 2;
        continue;
      }
      // 其他任意非标准转义（如 \alpha, \Delta, \cdot, \sqrt, \, 等）：补全为双反斜杠
      out += '\\\\' + next;
      i += 2;
      continue;
    }
    out += ch;
    i++;
  }
  return out;
}

function stripTrailingCommas(jsonText) {
  let out = '';
  let inStr = false;
  let esc = false;
  for (let i = 0; i < jsonText.length; i++) {
    const ch = jsonText[i];
    if (inStr) {
      out += ch;
      if (esc) esc = false;
      else if (ch === '\\') esc = true;
      else if (ch === '"') inStr = false;
      continue;
    }
    if (ch === '"') {
      inStr = true;
      out += ch;
      continue;
    }
    if (ch === ',') {
      let j = i + 1;
      while (j < jsonText.length && /\s/.test(jsonText[j])) j++;
      if (jsonText[j] === '}' || jsonText[j] === ']') {
        continue;
      }
    }
    out += ch;
  }
  return out;
}

export function safeParsePhysicsJSON(rawText) {
  const raw = String(rawText ?? '');
  if (!raw.trim()) {
    return { ok: false, error: '内容为空，请粘贴完整的题目 JSON。', raw };
  }

  const stripped = extractBalancedObject(stripCodeFence(raw));

  // 先做反斜杠修复再解析：单反斜杠的 \theta / \frac 等对 JSON.parse 是「合法」转义（制表符/换页符），
  // 直接解析会静默损坏公式，所以修复版必须排在最前。
  const candidates = [
    stripTrailingCommas(repairBackslashesInStrings(stripped)),
    stripped,
    stripTrailingCommas(stripped),
  ];

  let parsed = null;
  let lastErr = null;
  for (const cand of candidates) {
    try {
      parsed = JSON.parse(cand);
      if (parsed && typeof parsed === 'object') break;
    } catch (e) {
      lastErr = e;
    }
  }

  if (!parsed || typeof parsed !== 'object') {
    return {
      ok: false,
      error: `JSON 解析失败：${lastErr?.message || '格式不合法'}。请检查是否完整复制了花括号内容。`,
      raw,
    };
  }

  const checked = normalizeProblem(parsed);
  if (!checked.ok) {
    return {
      ok: false,
      error: `题目结构校验未通过：${checked.errors.join('；')}`,
      raw,
    };
  }

  return {
    ok: true,
    data: checked.data,
    warnings: checked.warnings,
    raw,
  };
}
