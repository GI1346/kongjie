/**
 * 对话类站点（Gemini / DeepSeek / Grok / ChatGPT）共用的驱动骨架。
 *
 * 每个站点只给一份「选择器规格」+ 少量钩子；交互全部走原生可信输入（`tTypeInto / tClick / tKey / tSetFiles`）。
 * 结果判定：
 * - 文字：新的助手消息出现 → 停止按钮消失（或检测不到停止按钮时）文字连续稳定 → 取最后一条助手消息；
 * - 图片：新助手消息里出现已加载完的大图 → 停止生成且连续两轮不变 → 优先取原图地址（`upgradeImageUrl`）。
 */
export interface ChatSiteSpec {
  /** 中文站点名（出现在报错里） */
  name: string
  /** 输入框候选（按优先级） */
  editor: string[]
  /** 发送按钮候选（按优先级）；都找不到时 `sendFallback` 为 true 才用通用「输入框附近最右侧按钮」 */
  send: string[]
  sendFallback?: boolean
  /** 通用发送按钮兜底时要排除的按钮（aria-label / 文本正则源） */
  sendIgnore?: string
  /** 「正在生成」信号：停止按钮 / 加载指示 */
  busy: string[]
  /** 停止按钮的 aria-label / 文本（正则源，大小写不敏感） */
  stopText?: string
  /** 助手消息容器候选（按优先级，取第一组有结果的） */
  assistant: string[]
  /** 助手消息里真正的正文（排除思考过程）；为空时用整条消息 */
  markdown?: string
  /** 提取文字时跳过的子树（读屏标签、思考过程等） */
  strip?: string
  /** 找图片时向上扩到的「整轮」容器（例如 ChatGPT 的 article） */
  turn?: string
  /** 结果图地址必须匹配（正则源）；为空时只看尺寸 */
  imageHost?: string
  /** 未登录信号：选择器 */
  signedOut?: string[]
  /** 未登录信号：按钮 / 链接文字（正则源） */
  signInText?: string
  /** 回复里出现这些字样视为失败（限额、拒绝等，正则源） */
  errorText?: string
  /** 参考图上传：打开附件菜单的按钮（aria-label 正则源） */
  attachLabel?: string
}

export interface ChatSiteHooks {
  /** 应用配置的 JS 函数体（参数 `cfg, editor`，可 await），例如 DeepSeek 深度思考开关 */
  applyConfigJs?: string
  /** 图片地址 → 原图地址的 JS 函数表达式 `(src) => string` */
  upgradeImageUrlJs?: string
}

/** 纯函数：规格校验（选择器非空、正则源可编译），测试与构建时共用。 */
export function validateChatSiteSpec(spec: ChatSiteSpec): string[] {
  const problems: string[] = []
  if (spec.editor.length === 0) problems.push('editor 为空')
  if (spec.assistant.length === 0) problems.push('assistant 为空')
  if (spec.send.length === 0 && !spec.sendFallback) problems.push('send 为空且未开启兜底')
  for (const key of ['stopText', 'imageHost', 'signInText', 'errorText', 'sendIgnore', 'attachLabel'] as const) {
    const src = spec[key]
    if (!src) continue
    try {
      new RegExp(src, 'i')
    } catch {
      problems.push(`${key} 不是合法正则`)
    }
  }
  return problems
}

/** 生成对话类站点的 `const site = {...}` 运行时片段。 */
export function buildChatSiteRuntime(spec: ChatSiteSpec, hooks: ChatSiteHooks = {}): string {
  const problems = validateChatSiteSpec(spec)
  if (problems.length) throw new Error(`对话站点规格无效（${spec.name}）：${problems.join('；')}`)
  return `
  const SPEC = ${JSON.stringify(spec)};
  const reOf = (src) => (src ? new RegExp(src, 'i') : null);
  const STOP_RE = reOf(SPEC.stopText);
  const ERROR_RE = reOf(SPEC.errorText);
  const HOST_RE = reOf(SPEC.imageHost);
  const SIGNIN_RE = reOf(SPEC.signInText);
  const upgradeImageUrl = ${hooks.upgradeImageUrlJs || '(src) => src'};
  const usable = (el) => { const r = el.getBoundingClientRect(); return r.width > 60 && r.height > 10 && el.getAttribute('aria-hidden') !== 'true'; };
  const chatEditor = () => {
    for (const sel of SPEC.editor) { const hit = [...document.querySelectorAll(sel)].find(usable); if (hit) return hit; }
    return null;
  };
  const enabledBtn = (b) => visible(b) && !b.disabled && b.getAttribute('aria-disabled') !== 'true';
  const chatSendButton = (editor) => {
    for (const sel of SPEC.send) { const hit = [...document.querySelectorAll(sel)].filter(enabledBtn).pop(); if (hit) return hit; }
    if (SPEC.sendFallback && editor) return findSendButtonNear(editor, reOf(SPEC.sendIgnore)).sendBtn;
    return null;
  };
  const chatBusy = () => SPEC.busy.some((sel) => [...document.querySelectorAll(sel)].some(visible))
    || Boolean(STOP_RE && [...document.querySelectorAll('button, [role="button"]')].some((b) => visible(b) && STOP_RE.test(((b.getAttribute('aria-label') || '') + ' ' + normText(b)).trim())));
  const chatSignedOut = () => {
    if ((SPEC.signedOut || []).some((sel) => [...document.querySelectorAll(sel)].some(visible))) return true;
    return Boolean(SIGNIN_RE && [...document.querySelectorAll('a, button')].some((el) => visible(el) && SIGNIN_RE.test(normText(el))));
  };
  const chatAssistants = () => {
    for (const sel of SPEC.assistant) { const list = [...document.querySelectorAll(sel)]; if (list.length) return list; }
    return [];
  };
  const BLOCK_TAGS = new Set(['P', 'DIV', 'LI', 'PRE', 'TR', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'BLOCKQUOTE', 'TABLE', 'UL', 'OL']);
  const textSkipping = (root, skipSel) => {
    let out = '';
    const walk = (node) => {
      if (node.nodeType === 3) { out += node.nodeValue; return; }
      if (node.nodeType !== 1) return;
      if (skipSel && node.matches(skipSel)) return;
      if (/^(SCRIPT|STYLE|BUTTON|SVG|TEXTAREA)$/i.test(node.tagName)) return;
      if (node.tagName === 'BR') { out += '\\n'; return; }
      for (const child of node.childNodes) walk(child);
      if (BLOCK_TAGS.has(node.tagName)) out += '\\n';
    };
    walk(root);
    return out.replace(/[ \\t]+\\n/g, '\\n').replace(/\\n{3,}/g, '\\n\\n').trim();
  };
  const chatTextOf = (node) => {
    let src = node;
    if (SPEC.markdown) {
      const mds = node.matches(SPEC.markdown) ? [node] : [...node.querySelectorAll(SPEC.markdown)];
      const md = mds.filter((m) => !SPEC.strip || !m.closest(SPEC.strip)).pop();
      if (md) src = md;
    }
    return SPEC.strip ? textSkipping(src, SPEC.strip) : String(src.innerText || src.textContent || '').trim();
  };
  const chatImagesIn = (node, snap) => {
    const scope = (SPEC.turn && node.closest(SPEC.turn)) || node;
    const seen = new Set();
    return [...scope.querySelectorAll('img')].filter((img) => {
      const src = img.currentSrc || img.src || '';
      if (!src || seen.has(src) || snap.imgs.has(src)) return false;
      if (HOST_RE && !HOST_RE.test(src) && !/^(blob|data):/i.test(src)) return false;
      if (!img.complete || img.naturalWidth < 256 || img.naturalHeight < 256) return false;
      const st = window.getComputedStyle(img);
      if (st.display === 'none' || st.visibility === 'hidden' || (st.filter && /blur/i.test(st.filter))) return false;
      seen.add(src);
      return true;
    });
  };
  const newAssistant = (snap) => {
    const list = chatAssistants();
    if (!list.length) return null;
    const last = list[list.length - 1];
    if (list.length > snap.count) return last;
    const t = chatTextOf(last);
    return t && t !== snap.lastText ? last : null;
  };
  const attachChatInputs = async (editor, inputs) => {
    if (!Array.isArray(inputs) || inputs.length === 0) return;
    const form = editor.closest('form') || editor.parentElement?.parentElement?.parentElement || document.body;
    const count = () => form.querySelectorAll('img, [aria-label*="Remove"], [aria-label*="移除"], [aria-label*="删除"]').length;
    const before = count();
    let input = pickFileInput(form) || pickFileInput();
    const ATTACH_RE = reOf(SPEC.attachLabel);
    if (!input && ATTACH_RE) {
      const btn = [...document.querySelectorAll('button, [role="button"]')].find((b) => visible(b) && ATTACH_RE.test((b.getAttribute('aria-label') || '') + ' ' + normText(b)));
      if (btn) { await tClick(btn); await sleep(450); input = pickFileInput(); }
    }
    if (!input) throw new Error(SPEC.name + ' 页面里没找到图片上传入口（不会模拟系统选文件），请在项目浏览器里手动添加参考图后重试');
    const r = await tSetFiles(input, inputs);
    if (!r.ok) throw new Error(SPEC.name + ' 参考图上传失败：' + r.err);
    const end = Date.now() + 10000;
    while (Date.now() < end) { if (count() > before) break; await sleep(250); }
    if (document.querySelector('[role="menu"]')) { await tEscape(); await sleep(150); }
    if (count() <= before) throw new Error('参考图未能挂入 ' + SPEC.name + ' 输入框，已中止本次生成以防漏带参考图');
    await sleep(600);
  };
  const site = {
    prepare: async () => (chatSignedOut() && !chatEditor() ? { status: 'needs-auth', message: SPEC.name + ' 尚未登录，请在项目浏览器标签页完成登录' } : null),
    findEditor: async () => {
      for (let i = 0; i < 30; i += 1) { const ed = chatEditor(); if (ed) return ed; await sleep(300); }
      return null;
    },
    applyConfig: async (cfg, editor) => {
      if (chatSignedOut()) throw Object.assign(new Error(SPEC.name + ' 尚未登录，请在项目浏览器标签页完成登录'), { qhStatus: 'needs-auth' });
      ${hooks.applyConfigJs || ''}
    },
    attachInputs: attachChatInputs,
    snapshot: () => {
      const list = chatAssistants();
      return { count: list.length, lastText: list.length ? chatTextOf(list[list.length - 1]) : '', imgs: new Set([...document.querySelectorAll('img')].map((i) => i.currentSrc || i.src).filter(Boolean)) };
    },
    submit: async (editor, prompt, cfg) => {
      await tTypeInto(editor, prompt);
      const perfBefore = perfLen();
      let send = null;
      const end = Date.now() + (cfg.inputs && cfg.inputs.length ? 20000 : 4000);
      while (Date.now() < end) { send = chatSendButton(editor); if (send) break; await sleep(250); }
      let btn = 'Enter';
      if (send) { btn = send.getAttribute('aria-label') || send.getAttribute('data-testid') || 'send'; await tClick(send); }
      else await tKey('Enter');
      await sleep(900);
      if (editorHas(editor, prompt) && !chatBusy() && countPerfReqsSince(perfBefore) === 0) { await tKey('Enter'); await sleep(500); }
      return { btn, diagBtns: '', perfBefore, nativeClicked: true, nativeErr: '', topHit: 'trusted' };
    },
    failure: () => null,
    collect: async (cfg, snap, ctx) => {
      const notSubmitted = checkSubmitted(cfg, ctx);
      if (notSubmitted) return notSubmitted;
      const busy = chatBusy();
      const node = newAssistant(snap);
      if (!node) return null;
      const text = chatTextOf(node);
      if (text && text === ctx.lastChat) ctx.stableTicks = (ctx.stableTicks || 0) + 1;
      else { ctx.lastChat = text; ctx.stableTicks = 0; }
      if (!busy && ERROR_RE && text && ERROR_RE.test(text) && ctx.stableTicks >= 1) return { status: 'error', message: SPEC.name + ' 回复：' + text.slice(0, 160) };
      if (cfg.kind === 'image') {
        const imgs = chatImagesIn(node, snap);
        const key = imgs.map((i) => i.currentSrc || i.src).join('|');
        if (key && key === ctx.lastImgKey) ctx.imgTicks = (ctx.imgTicks || 0) + 1; else { ctx.lastImgKey = key; ctx.imgTicks = 0; }
        if (imgs.length && !busy && ctx.imgTicks >= 2) {
          const want = Math.max(1, Math.min(4, Number(cfg.count) || imgs.length));
          const assets = [];
          for (const img of imgs.slice(-want)) {
            const src = img.currentSrc || img.src || '';
            const orig = upgradeImageUrl(src) || src;
            let media = await toDataUrl(orig, null);
            let used = orig;
            if (!media && orig !== src) { media = await toDataUrl(src, img); used = src; }
            if (media?.dataUrl || /^https?:[/]{2}/i.test(used)) {
              assets.push({ url: used, dataUrl: media?.dataUrl || '', mime: media?.mime || 'image/png', width: img.naturalWidth || undefined, height: img.naturalHeight || undefined });
            }
          }
          if (assets.length) return { status: 'ok', assets };
        }
        if (!imgs.length && !busy && text && ctx.stableTicks >= 8) return { status: 'error', message: SPEC.name + ' 没有生成图片，网站回复：' + text.slice(0, 160) };
        return null;
      }
      if (!text || text === cfg.prompt) return null;
      if (!busy && ctx.stableTicks >= 2 && Date.now() - ctx.submittedAt > 2500) return { status: 'ok', text };
      return null;
    },
    onTimeout: (cfg, snap, ctx) => (cfg.kind === 'chat' && ctx.lastChat ? { status: 'ok', text: ctx.lastChat } : null),
  };
`
}

/** 对话类站点的登录探测片段：有输入框且看不到「登录 / 注册」入口才算已登录（ChatGPT / Grok / Gemini 未登录也有输入框）。 */
export function buildChatProbe(spec: ChatSiteSpec): string {
  return `
  const signInRe = ${spec.signInText ? `new RegExp(${JSON.stringify(spec.signInText)}, 'i')` : 'null'};
  const signedOutSel = ${JSON.stringify(spec.signedOut ?? [])};
  const signInVisible = signedOutSel.some((sel) => [...document.querySelectorAll(sel)].some(visibleEl))
    || Boolean(signInRe && [...document.querySelectorAll('a, button')].some((el) => visibleEl(el) && signInRe.test((el.textContent || '').trim())));
  const editorSel = ${JSON.stringify(spec.editor)};
  const editorFound = editorSel.some((sel) => [...document.querySelectorAll(sel)].some(visibleEl));
  if (hasPw || /login|sign_in|signin|auth/.test(path) || host.includes('accounts.google')) {
    return { loggedIn: false, reason: ${JSON.stringify(spec.name)} + ' 尚未登录，请在项目浏览器中完成登录。' };
  }
  if (signInVisible) return { loggedIn: false, reason: ${JSON.stringify(spec.name)} + ' 尚未登录（页面上有登录入口），请在项目浏览器中完成登录。' };
  return editorFound ? { loggedIn: true } : { loggedIn: false, reason: '没找到 ' + ${JSON.stringify(spec.name)} + ' 的输入框，请在项目浏览器中打开对话页确认已登录。' };
`
}

/** 生图提示词：没写「画 / 生成图片」之类字样时补上前缀，并把比例 / 张数写进提示词（这些站点没有独立的比例开关）。 */
export function formatChatImagePrompt(prompt: string, opts: { count?: number; ratio?: string }, prefix: string): string {
  const trimmed = prompt.trim()
  if (!trimmed) return ''
  const hasVerb = /(画|绘制|生成.{0,6}(图|图片|图像|照片)|draw|generate an? image|create an? image|image of)/i.test(trimmed)
  const extras: string[] = []
  if (opts.ratio && /^\d+:\d+$/.test(opts.ratio)) extras.push(`画面比例 ${opts.ratio}`)
  if (opts.count && opts.count > 1 && opts.count <= 4) extras.push(`生成 ${opts.count} 张`)
  const body = hasVerb ? trimmed : `${prefix}${trimmed}`
  return extras.length ? `${body}（${extras.join('，')}）` : body
}
