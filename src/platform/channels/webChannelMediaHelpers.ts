/**
 * 网页渠道注入脚本的通用「结果收集」片段（各站点驱动共用）。
 *
 * 与 `WEB_CHANNEL_DOM_HELPERS`、桥接运行时拼入同一 IIFE：复用 `sleep / visible / normText / toDataUrl /
 * isFinishedResultImage / perfLen / countPerfReqsSince / editorText / squash / tClick / pickFileInput`。
 * 旧版参考图注入（合成事件 / 改原型）在 `webChannelLegacyHelpers`，只拼给非严格站点（豆包）。
 */
export const WEB_CHANNEL_MEDIA_HELPERS = `
  const baseSnapshot = () => ({
    seenImgs: new Set([...document.querySelectorAll('img')].map((i) => i.currentSrc || i.src).filter(Boolean)),
    seenVideos: new Set([...document.querySelectorAll('video, video source')].map((v) => v.currentSrc || v.src).filter(Boolean)),
    seenTexts: new Set([...document.querySelectorAll('[data-testid*="message"], article, .markdown-body')].map((n) => (n.textContent || '').trim()).filter(Boolean)),
  });

  /** 提交后 12 秒内页面毫无动静（没有新请求、输入框也没清空）就报「未触发提交」。 */
  const checkSubmitted = (cfg, ctx) => {
    const newReqCount = countPerfReqsSince(ctx.submitInfo.perfBefore);
    if (newReqCount > 0 || !squash(editorText(ctx.editor)).includes(squash(cfg.prompt).slice(0, 6))) ctx.sawActivity = true;
    if (!ctx.sawActivity && Date.now() - ctx.submittedAt > 12000) {
      const s = ctx.submitInfo;
      return {
        status: 'error',
        message: '网页未触发提交（vis=' + document.visibilityState + '，native=' + s.nativeClicked + (s.nativeErr ? '[' + s.nativeErr + ']' : '') + '，top=' + s.topHit + '，已点：' + s.btn + '，RES=' + newReqCount + '，候选：' + (s.diagBtns || '无') + '）',
      };
    }
    return null;
  };

  const videoUrlOf = (v) => v.currentSrc || (v.querySelector('source') && v.querySelector('source').src) || '';
  const collectNewVideo = (snap) => {
    const vids = [...document.querySelectorAll('video')].filter((v) => { const u = videoUrlOf(v); return u && !snap.seenVideos.has(u); });
    return vids.length > 0 ? vids[vids.length - 1] : null;
  };

  /** 新出现且连续两轮稳定的结果图；够数或首图出现 6 秒后返回，否则 null。 */
  const collectStableImages = (cfg, snap, ctx) => {
    const wantCount = Math.max(1, Math.min(4, Number(cfg.count) || 1));
    if (!ctx.imgStableTicks) ctx.imgStableTicks = new Map();
    const readyImgs = [...document.querySelectorAll('img')].filter((img) => isFinishedResultImage(img, snap.seenImgs));
    const readyKeys = new Set();
    const stableImgs = [];
    for (const img of readyImgs) {
      const key = img.currentSrc || img.src || '';
      readyKeys.add(key);
      const ticks = (ctx.imgStableTicks.get(key) || 0) + 1;
      ctx.imgStableTicks.set(key, ticks);
      if (ticks >= 2) stableImgs.push(img);
    }
    for (const k of [...ctx.imgStableTicks.keys()]) if (!readyKeys.has(k)) ctx.imgStableTicks.delete(k);
    if (stableImgs.length > 0 && !ctx.firstImgAt) ctx.firstImgAt = Date.now();
    const settledMulti = stableImgs.length > 0 && ctx.firstImgAt > 0 && (Date.now() - ctx.firstImgAt >= 6000 || Date.now() > ctx.deadline - 12000);
    if (stableImgs.length < wantCount && !settledMulti) return null;
    const finalImgs = [...document.querySelectorAll('img')].filter((img) => isFinishedResultImage(img, snap.seenImgs));
    return (finalImgs.length >= stableImgs.length ? finalImgs : stableImgs).slice(-wantCount);
  };

  /** 旧版对话结果：新出现的 message / article / markdown 文本连续 3 轮不变即完成。 */
  const collectLegacyChat = (cfg, snap, ctx) => {
    const blocks = [...document.querySelectorAll('[data-testid*="message"], article, .markdown-body')].map((n) => (n.textContent || '').trim()).filter((t) => t && !snap.seenTexts.has(t));
    const candidate = blocks[blocks.length - 1] || '';
    if (candidate && candidate !== cfg.prompt) {
      if (candidate === ctx.lastChat) ctx.stableTicks = (ctx.stableTicks || 0) + 1;
      else { ctx.lastChat = candidate; ctx.stableTicks = 0; }
      if (ctx.stableTicks >= 3) return { status: 'ok', text: candidate };
    }
    return null;
  };

`
