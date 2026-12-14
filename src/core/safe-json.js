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

/**
 * 仅在 JSON 结构位（非 ASCII 字符串内部）温和修复外部 AI 偶发输出的中文全角符号：
 * - 结构位全角引号 “ ” → "（保护 ASCII 双引号字符串内部合法的中文引号如 "“以地事秦”"）
 * - 结构位全角冒号 ： → :、全角逗号 ， → ,
 */
function normalizeStructuralChinesePunctuation(input) {
  const s = String(input ?? '');
  let out = '';
  let inAsciiStr = false;
  let inSmartStr = false;
  let esc = false;

  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (inAsciiStr) {
      out += ch;
      if (esc) esc = false;
      else if (ch === '\\') esc = true;
      else if (ch === '"') inAsciiStr = false;
      continue;
    }
    if (inSmartStr) {
      if (ch === '”' || ch === '"') {
        // 向前看下一个非空白字符，若是 JSON 结构分隔符则视为闭合引号
        let j = i + 1;
        while (j < s.length && /\s/.test(s[j])) j++;
        const nxt = s[j];
        if (!nxt || nxt === ':' || nxt === '：' || nxt === ',' || nxt === '，' || nxt === '}' || nxt === ']') {
          inSmartStr = false;
          out += '"';
          continue;
        }
      }
      out += ch === '"' ? '\\"' : ch;
      continue;
    }
    if (ch === '"') {
      inAsciiStr = true;
      out += '"';
    } else if (ch === '“') {
      inSmartStr = true;
      out += '"';
    } else if (ch === '：') {
      out += ':';
    } else if (ch === '，') {
      out += ',';
    } else {
      out += ch;
    }
  }
  return out;
}

/**
 * 栈平衡截取首个合法 JSON 对象或数组，返回截取片段与闭合诊断信息。
 */
function extractBalancedJsonToken(s, expect = 'object') {
  const objIdx = s.indexOf('{');
  const arrIdx = s.indexOf('[');
  let start = -1;
  let openChar = '{';
  let closeChar = '}';

  if (expect === 'object') {
    start = objIdx;
  } else if (expect === 'array') {
    start = arrIdx;
    openChar = '[';
    closeChar = ']';
  } else {
    if (objIdx >= 0 && (arrIdx < 0 || objIdx < arrIdx)) {
      start = objIdx;
      openChar = '{';
      closeChar = '}';
    } else if (arrIdx >= 0) {
      start = arrIdx;
      openChar = '[';
      closeChar = ']';
    }
  }

  if (start === -1) {
    return { found: false, text: s, unclosed: 0, openChar, closeChar };
  }

  let depth = 0;
  let inStr = false;
  let esc = false;
  for (let i = start; i < s.length; i++) {
    const ch = s[i];
    if (inStr) {
      if (esc) esc = false;
      else if (ch === '\\') esc = true;
      else if (ch === '"') inStr = false;
      continue;
    }
    if (ch === '"') {
      inStr = true;
    } else if (ch === openChar) {
      depth++;
    } else if (ch === closeChar) {
      depth--;
      if (depth === 0) {
        return { found: true, text: s.slice(start, i + 1), unclosed: 0, openChar, closeChar };
      }
    }
  }
  return { found: true, text: s.slice(start), unclosed: Math.max(1, depth), openChar, closeChar };
}

function extractBalancedObject(s) {
  const res = extractBalancedJsonToken(s, 'object');
  return res.found ? res.text : s;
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

/**
 * 全仓通用容错 JSON 解析器（供物理 / 数学 / 文言文 / 现代文免 API 与 API 回填共用）：
 * 1. 自动剥离 ```json 围栏与首尾中文解释废话；
 * 2. 兼容修复结构位中文全角引号/冒号/逗号（保护字符串内部合法中文引号）；
 * 3. 栈平衡提取完整对象/数组，拦截截断粘贴并明确提示缺少几个闭合括号；
 * 4. 修复 LaTeX 单反斜杠转义、裸换行与尾逗号；
 * 5. 返回具体清晰的中文诊断报错，绝不返回模糊的「加载失败」。
 */
export function parseTolerantJson(rawText, { expect = 'object', label = 'JSON' } = {}) {
  const raw = String(rawText ?? '').trim();
  if (!raw) {
    return { ok: false, error: `内容为空，请先粘贴外部 AI 返回的 ${label}` };
  }

  const unfenced = stripCodeFence(raw);
  const attempts = [unfenced, normalizeStructuralChinesePunctuation(unfenced)];

  let lastUnclosed = null;
  let lastErr = null;
  let foundAnyToken = false;

  for (const textSrc of attempts) {
    const tok = extractBalancedJsonToken(textSrc, expect);
    if (!tok.found) continue;
    foundAnyToken = true;
    if (tok.unclosed > 0) {
      lastUnclosed = tok;
    }
    const stripped = tok.text;
    const candidates = [
      stripTrailingCommas(repairBackslashesInStrings(stripped)),
      stripTrailingCommas(stripped),
      stripped,
    ];
    for (const cand of candidates) {
      try {
        const parsed = JSON.parse(cand);
        if (expect === 'object' && (!parsed || typeof parsed !== 'object' || Array.isArray(parsed))) {
          lastErr = new Error('期望 JSON 对象 {...}，但解析得到非对象类型');
          continue;
        }
        if (expect === 'array' && !Array.isArray(parsed)) {
          lastErr = new Error('期望 JSON 数组 [...]，但解析得到非数组类型');
          continue;
        }
        if (!parsed || typeof parsed !== 'object') {
          lastErr = new Error('解析结果不是合法 JSON 对象或数组');
          continue;
        }
        return { ok: true, data: parsed, raw };
      } catch (e) {
        lastErr = e;
      }
    }
  }

  if (!foundAnyToken) {
    const need = expect === 'array' ? '中括号 [...]' : expect === 'any' ? '大括号 {...} 或中括号 [...]' : '大括号 {...}';
    return {
      ok: false,
      error: `未检测到合法的 ${label}（缺少起始 ${need}）。请确认粘贴的是 AI 输出的 JSON 内容而非纯文字说明。`,
    };
  }
  if (lastUnclosed && lastUnclosed.unclosed > 0) {
    return {
      ok: false,
      error: `${label} 粘贴不完整，疑似被截断（缺少 ${lastUnclosed.unclosed} 个闭合符号「${lastUnclosed.closeChar}」），请回到外部 AI 重新完整复制。`,
    };
  }
  const msg = String(lastErr?.message || '语法错误');
  return {
    ok: false,
    error: `${label} 解析失败（${msg}）。请检查引号、逗号是否配对，或重新复制完整 JSON。`,
  };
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
