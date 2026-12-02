import { CHAT_NATIVE_CONTROLS } from './chatNativeControls'

/**
 * 对话类站点（Gemini / DeepSeek / Grok / ChatGPT）共用的驱动骨架：原生可信输入与文字/图片收集。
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
  /** 为 true 时（如 Grok 动态出图）不截断多于预期数量的本轮新图，全部回收。 */
  collectAllImages?: boolean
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
  /** 在上传文件前只切换网页所需模式，完整参数仍由 applyConfig 负责。 */
  prepareUploadJs?: string
  /** 定义 configureChatSite(cfg, editor, verifyOnly)，读取实时控件状态或应用配置。 */
  controlsJs?: string
  /** 图片地址 → 原图地址的 JS 函数表达式 `(src) => string` */
  upgradeImageUrlJs?: string
  /** 图片原图提取钩子：`async (img, origUrl, rawUrl) => asset | null` */
  resolveImageAssetJs?: string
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
  const [STOP_RE, ERROR_RE, HOST_RE, SIGNIN_RE] = [SPEC.stopText, SPEC.errorText, SPEC.imageHost, SPEC.signInText].map(reOf);
  const upgradeImageUrl = ${hooks.upgradeImageUrlJs || '(src) => src'};
  const resolveImageAsset = ${hooks.resolveImageAssetJs || 'async () => null'};
  let appendPromptAfterMode = false;
  const usable = (el) => { const r = el.getBoundingClientRect(); return r.width > 60 && r.height > 10 && el.getAttribute('aria-hidden') !== 'true'; };
  const chatEditor = () => {
    for (const sel of SPEC.editor) { const hit = [...document.querySelectorAll(sel)].find(usable); if (hit) return hit; }
    return null;
  };
  const enabledBtn = canSend;
  const chatSendButton = (editor) => {
    for (const sel of SPEC.send) { const hit = [...document.querySelectorAll(sel)].filter(enabledBtn).pop(); if (hit) return hit; }
    if (SPEC.sendFallback && editor) {
      const candidate = findSendButtonNear(editor, reOf(SPEC.sendIgnore)).sendBtn;
      if (candidate?.matches('[type="submit"]') || /发送|send|submit/i.test(candidate?.getAttribute('aria-label') || '')) return candidate;
    }
    for (const sel of SPEC.send) { const hit = [...document.querySelectorAll(sel)].filter(visible).pop(); if (hit) return hit; }
    return null;
  };
  const chatBusy = () => SPEC.busy.some((sel) => [...document.querySelectorAll(sel)].some(visible))
    || Boolean(STOP_RE && [...document.querySelectorAll('button, [role="button"]')].some((b) => visible(b) && STOP_RE.test(((b.getAttribute('aria-label') || '') + ' ' + normText(b)).trim())));
  const chatSignedOut = () => {
    if ((SPEC.signedOut || []).some((sel) => [...document.querySelectorAll(sel)].some(visible))) return true;
    return Boolean(SIGNIN_RE && [...document.querySelectorAll('a, button')].some((el) => visible(el) && SIGNIN_RE.test(normText(el))));
  };
  const USER_SKIP = '[data-message-author-role="user"],[data-turn="user"],[data-testid="send_message"],[data-testid="user-message"],nav,aside,header,footer,form';
  const chatAssistants = () => {
    for (const sel of SPEC.assistant) {
      const list = [...document.querySelectorAll(sel)].filter((el) => !el.matches('[data-message-author-role="user"],[data-turn="user"]') && !el.querySelector('[data-message-author-role="user"],[data-turn="user"]'));
      if (list.length) return list;
    }
    return [];
  };
  const BLOCK_TAGS = new Set(['P', 'DIV', 'LI', 'PRE', 'TR', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'BLOCKQUOTE', 'TABLE', 'UL', 'OL']);
  const textSkipping = (root, skipSel) => {
    let out = '';
    const walk = (node) => {
      if (node.nodeType === 3) { out += node.nodeValue; return; }
      if (node.nodeType !== 1 || (skipSel && node.matches(skipSel)) || /^(SCRIPT|STYLE|BUTTON|SVG|TEXTAREA)$/i.test(node.tagName)) return;
      if (node.tagName === 'BR') { out += '\\n'; return; }
      for (const child of node.childNodes) walk(child);
      if (BLOCK_TAGS.has(node.tagName)) out += '\\n';
    };
    walk(root);
    return out.replace(/[ \\t]+\\n/g, '\\n').replace(/\\n{3,}/g, '\\n\\n').trim();
  };
  const readText = (el) => (SPEC.strip ? textSkipping(el, SPEC.strip) : String(el.innerText || el.textContent || '').trim());
  const chatTextOf = (node) => {
    if (SPEC.markdown) {
      const mdsOf = (scope) => (scope.matches(SPEC.markdown) ? [scope] : [...scope.querySelectorAll(SPEC.markdown)]).filter((m) => !SPEC.strip || !m.closest(SPEC.strip));
      let parts = mdsOf(node).map(readText).filter(Boolean);
      if (!parts.length && SPEC.turn && node.closest(SPEC.turn)) parts = mdsOf(node.closest(SPEC.turn)).map(readText).filter(Boolean);
      if (parts.length) return parts.join('\\n\\n');
    }
    return readText(node);
  };
  const chatImagesIn = (node, snap) => {
    const scope = (SPEC.turn && node.closest(SPEC.turn)) || node;
    const seen = new Set();
    return [...scope.querySelectorAll('img')].filter((img) => {
      const src = img.currentSrc || img.src || '';
      const key = upgradeImageUrl(src);
      if (!src || seen.has(key) || snap.imgs.has(key)) return false;
      if (HOST_RE && !HOST_RE.test(src) && !/^(blob|data):/i.test(src)) return false;
      if (!img.complete || img.naturalWidth < 256 || img.naturalHeight < 256) return false;
      const st = window.getComputedStyle(img);
      if (st.display === 'none' || st.visibility === 'hidden' || (st.filter && /blur/i.test(st.filter))) return false;
      seen.add(key);
      return true;
    });
  };
  /** 图片回复不一定创建新的 assistant 文本节点，图片也可以全局扫描最近的 chat 主区域。 */
  const chatImagesNew = (snap) => {
    const byKey = new Map();
    for (const img of document.querySelectorAll('img')) {
      const src = img.currentSrc || img.src || '';
      const key = upgradeImageUrl(src);
      if (!src || !key || snap.imgs.has(key)) continue;
      if (HOST_RE && !HOST_RE.test(src) && !/^(blob|data):/i.test(src)) continue;
      if (img.closest('nav,aside,header,footer,form,[contenteditable="true"],[data-testid*="composer"],[data-testid*="conversation-list"],[data-testid*="attachment"],[data-message-author-role="user"],[data-testid="send_message"],[data-testid="user-message"],.agent-chat__list__item--human,.agent-chat__bubble--human,.agent-chat__list__item--user,user-query,.user-query,[data-role="user"],[class*="human-message" i],[class*="user-message" i]')) continue;
      const avatarHit = img.closest('[class*="avatar" i]');
      if (avatarHit && avatarHit !== document.body && avatarHit !== document.documentElement) continue;
      if (!img.complete || img.naturalWidth < 256 || img.naturalHeight < 256) continue;
      const st = window.getComputedStyle(img);
      if (st.display === 'none' || st.visibility === 'hidden' || (st.filter && /blur/i.test(st.filter))) continue;
      const previous = byKey.get(key);
      if (!previous || previous.naturalWidth < img.naturalWidth) byKey.set(key, img);
    }
    return [...byKey.values()];
  };
  const chatImageAssets = async (images, cfg, allowPartial = false) => {
    const reqCount = Number(cfg.count) > 0 ? Number(cfg.count) : images.length;
    const want = SPEC.collectAllImages ? images.length : reqCount;
    if (!allowPartial && !SPEC.collectAllImages && images.length < reqCount) return [];
    const picked = (!allowPartial && !SPEC.collectAllImages && Number(cfg.count) > 0)
      ? images.slice(-Math.min(want, images.length))
      : images;
    const assets = [];
    for (const img of picked) {
      const src = img.currentSrc || img.src || '';
      const orig = upgradeImageUrl(src) || src;
      const custom = await resolveImageAsset(img, orig, src);
      if (custom && (custom.nativeFile || custom.dataUrl || /^https?:[/]{2}/i.test(custom.url || ''))) { assets.push(custom); continue; }
      let media = await toDataUrl(orig, orig === src ? img : null);
      let used = orig;
      if (!media && orig !== src) { media = await toDataUrl(src, img); used = src; }
      if (media?.dataUrl || /^https?:[/]{2}/i.test(used)) {
        assets.push({ url: used, dataUrl: media?.dataUrl || '', mime: media?.mime || 'image/png', width: img.naturalWidth || undefined, height: img.naturalHeight || undefined });
      }
    }
    if (!assets.length) return [];
    return allowPartial ? assets : (assets.length === picked.length ? assets : []);
  };
  const mdNodes = () => [...document.querySelectorAll(SPEC.markdown || '.markdown')].filter((el) => !el.closest(USER_SKIP) && (!SPEC.strip || !el.closest(SPEC.strip)));
  const mainLines = () => {
    const root = document.querySelector('main, [role="main"]') || document.body;
    const skip = (SPEC.strip ? SPEC.strip + ',' : '') + USER_SKIP + ',[contenteditable="true"],[role="dialog"],[role="menu"]';
    return root ? textSkipping(root, skip).split('\\n').map((s) => s.trim()).filter(Boolean) : [];
  };
  const CHROME_RE = /^(?:你说[：:]?|You said[：:]?|ChatGPT\\s*(?:说|said)[：:]?|ChatGPT|内容由\\s*AI\\s*生成.*|ChatGPT\\s*(?:can|可能会).*|正在思考.*|思考中.*|Thought for.*)$/i;
  const fallbackChatText = (snap, prompt) => {
    const md = mdNodes().map(readText).filter((t) => t && t !== prompt && !(snap.seenMd && snap.seenMd.has(t))).at(-1);
    if (md) return md;
    const ps = squash(prompt), pLines = new Set([ps, ...String(prompt || '').split(/\\r?\\n/).map(squash).filter(Boolean)]);
    return mainLines().filter((l) => {
      if ((snap.seenLines && snap.seenLines.has(l)) || CHROME_RE.test(l)) return false;
      const sl = squash(l);
      return Boolean(sl) && !pLines.has(sl) && !(sl.length >= 4 && ps.includes(sl));
    }).join('\\n\\n');
  };
  const newAssistant = (snap) => {
    const list = chatAssistants();
    if (!list.length) return null;
    if (list.length > snap.count) return list.slice(snap.count).filter((el) => chatTextOf(el)).pop() || list[list.length - 1];
    for (let i = list.length - 1; i >= Math.max(0, list.length - 3); i -= 1) {
      const t = chatTextOf(list[i]);
      if (t && t !== snap.lastText && t !== snap.prevText) return list[i];
    }
    return null;
  };
  const attachChatInputs = async (editor, inputs) => {
    if (!Array.isArray(inputs) || inputs.length === 0) return;
    const form = chatComposer(editor);
    if (chatAttachmentState(editor).images.length) throw new Error('参考图校验失败：输入框中存在其他草稿图片');
    const multi = inputs.length > 1;
    let input = pickFileInput(form, multi) || pickFileInput(document, multi);
    if (input) { const r = await tSetFiles(input, inputs); if (!r.ok) throw new Error(SPEC.name + ' 参考图上传失败：' + r.err); return; }
    const ATTACH_RE = reOf(SPEC.attachLabel);
    const pickAttachBtn = (scope) => scope ? [...scope.querySelectorAll('button, [role="button"]')].find((b) => visible(b) && (ATTACH_RE.test((b.getAttribute('aria-label') || '') + ' ' + normText(b)) || normText(b) === '+')) : null;
    const btn = ATTACH_RE && (pickAttachBtn(form) || pickAttachBtn(document));
    const tryChoose = async (el) => {
      const chosen = await tChooseFiles(el, inputs);
      if (!chosen.ok) return false;
      if (document.querySelector('[role="menu"]')) await tEscape();
      return true;
    };
    if (btn) {
      if (typeof tChooseFiles === 'function') { if (await tryChoose(btn)) return; }
      else await tClick(btn);
      await sleep(350);
      input = pickFileInput(form, multi) || pickFileInput(document, multi);
      if (!input && typeof tChooseFiles === 'function') {
        const MENU_RE = /上传图片|上传照片|上传参考图|上传文件|本地上传|从本地上传|添加参考图|添加图片|添加照片|添加文件|upload\\s*(?:image|photo|file)|add\\s*photos?/i;
        const menuItem = [...document.querySelectorAll('[role="menu"] button, [role="menu"] [role^="menuitem"], [role="listbox"] [role="option"], [data-radix-popper-content-wrapper] button, [popover] button, .t-popup__content button, .t-popup__content li, .yb-dropdown button, .yb-dropdown li, [class*="popover" i] button, [class*="dropdown" i] li')]
          .find((el) => visible(el) && MENU_RE.test((el.getAttribute('aria-label') || '') + ' ' + normText(el)));
        if (menuItem) { if (await tryChoose(menuItem)) return; await sleep(300); input = pickFileInput(form, multi) || pickFileInput(document, multi); }
      }
    }
    if (!input) throw new Error(SPEC.name + ' 页面里没找到图片上传入口（已尝试原生拦截），请在项目浏览器里手动添加参考图后重试');
    const r = await tSetFiles(input, inputs);
    if (!r.ok) throw new Error(SPEC.name + ' 参考图上传失败：' + r.err);
    if (document.querySelector('[role="menu"]')) await tEscape();
  };
  ${hooks.controlsJs ? CHAT_NATIVE_CONTROLS + hooks.controlsJs : ''}
  const site = {
    prepare: async () => (chatSignedOut() ? { status: 'needs-auth', message: SPEC.name + ' 尚未登录，请在项目浏览器标签页完成登录' } : null),
    findEditor: async () => {
      for (let i = 0; i < 60; i += 1) {
        const ed = chatEditor();
        if (ed) {
          const scope = ed.closest('form, .agent-chat__input-box, [data-testid*="composer"], [class*="composer" i]') || ed.parentElement;
          const hydrated = !scope || scope.querySelectorAll('button, [role="button"]').length > 0;
          if (hydrated || i >= 20) return ed;
        }
        await sleep(300);
      }
      return null;
    },
    ${hooks.prepareUploadJs ? `prepareUpload: async (cfg, editor) => { ${hooks.prepareUploadJs} },` : 'prepareUpload: async () => null,'}
    applyConfig: async (cfg, editor) => {
      if (chatSignedOut()) throw Object.assign(new Error(SPEC.name + ' 尚未登录，请在项目浏览器标签页完成登录'), { qhStatus: 'needs-auth' });
      ${hooks.controlsJs ? 'await configureChatSite(cfg, editor, false);' : ''}
      await tTypeInto(chatEditor() || editor, cfg.prompt, appendPromptAfterMode);
    },
    ${hooks.controlsJs ? 'verifyConfig: (cfg, editor) => configureChatSite(cfg, editor, true),' : ''}
    attachInputs: attachChatInputs,
    snapshot: () => {
      const list = chatAssistants();
      return { count: list.length, lastText: list.length ? chatTextOf(list[list.length - 1]) : '', prevText: list.length > 1 ? chatTextOf(list[list.length - 2]) : '', seenMd: new Set(mdNodes().map(readText).filter(Boolean)), seenLines: new Set(mainLines()), imgs: new Set([...document.querySelectorAll('img')].map((i) => upgradeImageUrl(i.currentSrc || i.src)).filter(Boolean)) };
    },
    submit: async (editor, prompt, cfg) => {
      let current = chatEditor() || editor;
      if (!promptState(editorText(current), prompt).core) await tTypeInto(current, prompt, appendPromptAfterMode);
      if (!canSend(chatSendButton(current))) {
        await sleep(250);
        current = chatEditor() || current;
        if (!canSend(chatSendButton(current)) && chatSendButton(current)) {
          current.focus?.(); moveCaretToEnd(current);
          await nativeCall({ kind: 'type', text: ' ' }, 2000); await tKey('Backspace'); await sleep(200);
        }
      }
      const expected = cfg.inputs?.length ?? 0;
      let uploadErrTicks = 0;
      const verified = await verifyWebSubmission(chatEditor, prompt, chatSendButton,
        () => site.verifyConfig?.(cfg, chatEditor()), ed => {
          const attachments = chatAttachmentState(ed);
          if (expected > 0 && attachments.images.length < expected && attachments.uploadError) {
            uploadErrTicks += 1;
            const hint = /目前处理上传内容时遇到问题|trouble processing/i.test(attachments.uploadError) ? '（若为免费版账号可能已达 24 小时上传限额，请稍后重试或切换账号）' : '';
            return { ok: false, fatal: uploadErrTicks >= 8, reason: '参考图上传失败：' + attachments.uploadError + hint };
          }
          uploadErrTicks = 0;
          const ok = attachments.ready && (expected === 0 ? attachments.images.length === 0 : attachments.images.length >= expected);
          return ok ? { ok: true }
            : { ok: false, reason: '参考图仍在上传或预览未完成（期望 ' + expected + '，当前 ' + attachments.images.length + (attachments.ready ? '' : '，上传中') + '）' };
        });
      const { send, warnings } = verified;
      const perfBefore = perfLen();
      const btn = send.getAttribute('aria-label') || send.getAttribute('data-testid') || 'send';
      await tClick(send);
      return { btn, diagBtns: '', perfBefore, nativeClicked: true, nativeErr: '', topHit: 'trusted', warnings };
    },
    failure: () => null,
    collect: async (cfg, snap, ctx) => {
      const notSubmitted = checkSubmitted(cfg, ctx);
      if (notSubmitted) return notSubmitted;
      const busy = chatBusy();
      const node = newAssistant(snap);
      let text = node ? chatTextOf(node) : '';
      const fromFallback = cfg.kind === 'chat' && !text;
      if (fromFallback) text = fallbackChatText(snap, cfg.prompt);
      if (text && text === ctx.lastChat) ctx.stableTicks = (ctx.stableTicks || 0) + 1;
      else { ctx.lastChat = text; ctx.stableTicks = 0; }
      if (!busy && ERROR_RE && text && ERROR_RE.test(text) && ctx.stableTicks >= 1) {
        return { status: 'error', ...(/当前版本过低/.test(text) ? { code: 'yuanbao-stale-bundle' } : {}), message: SPEC.name + ' 回复：' + text.slice(0, 160) };
      }
      if (cfg.kind === 'image') {
        if (node && !busy) {
          const scope = (SPEC.turn && node.closest(SPEC.turn)) || node;
          for (const pending of scope.querySelectorAll('img')) {
            if (!pending.complete || pending.naturalWidth === 0) pending.scrollIntoView?.({ inline: 'nearest', block: 'nearest' });
          }
        }
        const imgs = node ? chatImagesIn(node, snap) : [];
        if (!imgs.length) {
          for (const img of chatImagesNew(snap)) {
            const key = upgradeImageUrl(img.currentSrc || img.src);
            if (!imgs.some((item) => upgradeImageUrl(item.currentSrc || item.src) === key)) imgs.push(img);
          }
        }
        const key = imgs.map((i) => upgradeImageUrl(i.currentSrc || i.src)).join('|');
        if (key && key === ctx.lastImgKey) ctx.imgTicks = (ctx.imgTicks || 0) + 1; else { ctx.lastImgKey = key; ctx.imgTicks = 0; }
        if (imgs.length && !busy && ctx.imgTicks >= 2) {
          let assets = await chatImageAssets(imgs, cfg, false);
          if (!assets.length && ctx.imgTicks >= 6) assets = await chatImageAssets(imgs, cfg, true);
          if (assets.length) return { status: 'ok', assets };
        }
        if (!imgs.length && !busy && text && ctx.stableTicks >= 8) return { status: 'error', message: SPEC.name + ' 没有生成图片，网站回复：' + text.slice(0, 160) };
        return null;
      }
      if (!text || text === cfg.prompt) return null;
      if (!busy && ctx.stableTicks >= (fromFallback ? 4 : 2) && Date.now() - ctx.submittedAt > 2500) return { status: 'ok', text };
      return null;
    },
    onTimeout: async (cfg, snap, ctx) => {
      if (cfg.kind === 'image') { const assets = await chatImageAssets(chatImagesNew(snap), cfg, true); return assets.length ? { status: 'ok', assets } : null; }
      return cfg.kind === 'chat' && ctx.lastChat ? { status: 'ok', text: ctx.lastChat } : null;
    },
    diag: (snap) => 'A=' + chatAssistants().length + '/' + (snap?.count ?? 0) + ',B=' + (chatBusy() ? 1 : 0) + ',M=' + mainLines().length + ',U=' + location.pathname,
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
