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
  /** 多视频等待全部出现；至少一个视频稳定 8 秒后才允许按实际数量收口。 */
  const collectStableVideos = (cfg, snap, ctx) => {
    const wantCount = Math.max(1, Math.min(4, Number(cfg.count) || 1));
    if (!ctx.videoStableTicks) ctx.videoStableTicks = new Map();
    const ready = [...document.querySelectorAll('video')].filter((video) => {
      const url = videoUrlOf(video);
      return url && !snap.seenVideos.has(url) && video.readyState >= 1;
    });
    const readyKeys = new Set();
    const stable = [];
    for (const video of ready) {
      const key = videoUrlOf(video);
      readyKeys.add(key);
      const ticks = (ctx.videoStableTicks.get(key) || 0) + 1;
      ctx.videoStableTicks.set(key, ticks);
      if (ticks >= 2) stable.push(video);
    }
    for (const key of [...ctx.videoStableTicks.keys()]) if (!readyKeys.has(key)) ctx.videoStableTicks.delete(key);
    if (stable.length > 0 && !ctx.firstVideoAt) ctx.firstVideoAt = Date.now();
    const settled = stable.length > 0 && ctx.firstVideoAt > 0
      && (Date.now() - ctx.firstVideoAt >= 8000 || Date.now() > ctx.deadline - 15000);
    if (stable.length < wantCount && !settled) return null;
    return stable.slice(0, wantCount);
  };

  /** 新出现且连续两轮稳定的结果图；够数或首图出现 6 秒后返回，否则 null。 */
  const collectStableImages = (cfg, snap, ctx) => {
    const wantCount = Math.max(1, Math.min(4, Number(cfg.count) || 1));
    if (!ctx.imgStableTicks) ctx.imgStableTicks = new Map();
    const readFinished = () => [...document.querySelectorAll('img')].filter((img) => isFinishedResultImage(img, snap.seenImgs, cfg.siteId === 'flow'));
    const readyImgs = readFinished();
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
    const finalImgs = readFinished();
    return (finalImgs.length >= stableImgs.length ? finalImgs : stableImgs).slice(-wantCount);
  };
`
