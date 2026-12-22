/**
 * 轻量词法分段（导出 Dialog 代码块高亮；无依赖）。
 *
 * DESIGN.md 只是「推荐 shiki」：本 Dialog 只有 JSON 与 TS 两种短文本，自带扫描器即可，
 * 不为一次高亮引入约 1MB 依赖（4.2「接入代码」的 TS 复用同一扫描器 + 一张关键字表）。
 *
 * 契约：纯函数，输入原文、输出有序 token 列表，**拼回的文本与原文逐字相等**
 * （含全部空白与标点）——组件只需按 kind 上色，不改写任何字符。
 * 无法识别的字符归入 plain 段，任何输入都不会抛错。
 *
 * 一门语言 = 一张规则表（关键字集 + 是否识别 `//` 行注释），两种语言共用同一扫描器：
 * JSON 规则与 4.1 一致（`highlightJson` 保留为薄包装），TS 规则多出关键字与行注释。
 */

/** token 语义分类：键 / 字符串 / 数字 / 字面量 / 关键字 / 注释 / 标点 / 原样文本 */
export type HighlightKind =
  | 'key'
  | 'string'
  | 'number'
  | 'literal'
  | 'keyword'
  | 'comment'
  | 'punctuation'
  | 'plain';

export interface HighlightToken {
  /** 原文片段（拼回即原文） */
  text: string;
  kind: HighlightKind;
}

/** 支持的语言：JSON（配置 Tab）与 TS（接入代码 Tab） */
export type HighlightLanguage = 'json' | 'ts';

/** 语言规则：两种语言只有这两处差异 */
interface LanguageRules {
  /** 关键字表（JSON 为空集） */
  readonly keywords: ReadonlySet<string>;
  /** 是否把 `//` 到行尾识别为注释（仅 TS） */
  readonly lineComment: boolean;
}

/** TS 关键字：只收接入示例里实际出现的词，不做完整关键字表（免得高亮领先于语义） */
const TS_KEYWORDS: ReadonlySet<string> = new Set(['import', 'from', 'const', 'await', 'new', 'type', 'as']);

/** 语言规则表（扫描器与「拼回原文相等」契约两种语言共用） */
const LANGUAGE_RULES: Readonly<Record<HighlightLanguage, LanguageRules>> = {
  json: { keywords: new Set<string>(), lineComment: false },
  ts: { keywords: TS_KEYWORDS, lineComment: true },
};

/** 结构标点（用集合判定，避免正则字符类里 `[` / `]` 的转义噪音） */
const PUNCTUATION = new Set(['{', '}', '[', ']', '(', ')', ',', ':', ';']);

/** 字符串定界符：JSON 只有双引号，接入代码用单引号——两种都收，且都不改写字符 */
const QUOTES = new Set(['"', "'"]);

/** 标识符首字符 / 后继字符（TS 的 $ 与 _ 单列） */
const IDENTIFIER_START = /[A-Za-z_$]/;
const IDENTIFIER_PART = /[A-Za-z0-9_$]/;
/** 数字与空白判定（逐个字符扫，不用全局正则，避免 lastIndex 共享状态） */
const DIGIT = /[0-9]/;
const WHITESPACE_PATTERN = /\s/;

/**
 * 把源码切成 `{ text, kind }[]`。
 * @param source   原文（通常为 JSON.stringify 或接入示例模板的输出）
 * @param language 词法规则：'json'（默认）| 'ts'
 */
export function highlightCode(source: string, language: HighlightLanguage = 'json'): HighlightToken[] {
  const rules = LANGUAGE_RULES[language];
  const tokens: HighlightToken[] = [];
  const push = (text: string, kind: HighlightKind): void => {
    // 空片段不入列：组件按 token 渲染 span，保留空白块只会增加无意义节点
    if (text.length > 0) tokens.push({ text, kind });
  };
  // cursor 指向「尚未成 token 的原文起点」，index 是扫描游标
  let cursor = 0;
  let index = 0;
  /** 把 [cursor, index) 原样收为 plain 段，并把 cursor 推到切分点 */
  const flushPlain = (end: number): void => {
    push(source.slice(cursor, end), 'plain');
    cursor = end;
  };

  while (index < source.length) {
    const char = source[index];

    // `//` 行注释（仅 TS）：到行尾且不含换行，换行留在后段 plain 里
    if (rules.lineComment && char === '/' && source[index + 1] === '/') {
      flushPlain(index);
      let end = index + 2;
      while (end < source.length && source[end] !== '\n') end += 1;
      push(source.slice(index, end), 'comment');
      cursor = end;
      index = end;
      continue;
    }

    // 字符串（含转义）：键与值的区分沿用「跳过空白后紧跟冒号即键」
    if (QUOTES.has(char)) {
      flushPlain(index);
      const end = scanString(source, index);
      push(source.slice(index, end), classifyString(source, end));
      cursor = end;
      index = end;
      continue;
    }

    // 数字（含负号 / 小数 / 指数）
    if (DIGIT.test(char) || (char === '-' && DIGIT.test(source[index + 1] ?? ''))) {
      flushPlain(index);
      const end = scanNumber(source, index);
      push(source.slice(index, end), 'number');
      cursor = end;
      index = end;
      continue;
    }

    // 标识符：关键字 / 字面量 / 普通标识符（普通标识符不着色，交给容器前景色）
    if (IDENTIFIER_START.test(char)) {
      flushPlain(index);
      let end = index + 1;
      while (end < source.length && IDENTIFIER_PART.test(source[end])) end += 1;
      const word = source.slice(index, end);
      push(word, classifyWord(word, rules));
      cursor = end;
      index = end;
      continue;
    }

    // 结构标点
    if (PUNCTUATION.has(char)) {
      flushPlain(index);
      push(char, 'punctuation');
      index += 1;
      cursor = index;
      continue;
    }

    // 其余字符（空白、孤立的 `/` 等）留给 plain 段
    index += 1;
  }
  // 尾段（空白或未识别内容）
  flushPlain(source.length);
  return tokens;
}

/**
 * JSON 专用薄包装：等于 highlightCode(source, 'json')；保留作对外便捷入口（当前组件统一走 highlightCode）。
 * @param source 原文（通常为 JSON.stringify 的输出）
 */
export function highlightJson(source: string): HighlightToken[] {
  return highlightCode(source, 'json');
}

/** 扫描一格字符串，返回结束下标（不含）；未闭合时吞到行尾，保持「拼回原文相等」 */
function scanString(source: string, start: number): number {
  const quote = source[start];
  let index = start + 1;
  while (index < source.length) {
    const char = source[index];
    if (char === '\\') {
      // 转义：连同被转义字符一起跳过（`\"` 不算闭合）
      index += 2;
      continue;
    }
    if (char === quote) return index + 1;
    index += 1;
  }
  return source.length;
}

/** 扫描一格数字（`-12` / `0.03` / `1e-3` 同构），返回结束下标（不含） */
function scanNumber(source: string, start: number): number {
  let index = start;
  if (source[index] === '-') index += 1;
  while (index < source.length && DIGIT.test(source[index])) index += 1;
  if (source[index] === '.') {
    index += 1;
    while (index < source.length && DIGIT.test(source[index])) index += 1;
  }
  if (source[index] === 'e' || source[index] === 'E') {
    // 指数只有在真的跟着数字时才吞，避免把 `1e` 这类残缺片段整体着色
    let exponentStart = index + 1;
    if (source[exponentStart] === '+' || source[exponentStart] === '-') exponentStart += 1;
    if (exponentStart < source.length && DIGIT.test(source[exponentStart])) {
      index = exponentStart;
      while (index < source.length && DIGIT.test(source[index])) index += 1;
    }
  }
  return index;
}

/** 字符串分类：跳过空白后紧跟冒号即对象键，否则为普通字符串值 */
function classifyString(source: string, end: number): HighlightKind {
  let index = end;
  while (index < source.length && WHITESPACE_PATTERN.test(source[index])) index += 1;
  return source[index] === ':' ? 'key' : 'string';
}

/** 标识符分类：true/false/null（及 undefined）为字面量，命中关键字表为关键字 */
function classifyWord(word: string, rules: LanguageRules): HighlightKind {
  if (word === 'true' || word === 'false' || word === 'null' || word === 'undefined') return 'literal';
  return rules.keywords.has(word) ? 'keyword' : 'plain';
}
