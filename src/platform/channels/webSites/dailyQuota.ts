export const dailySessionQuota = String.raw`
  const dailyTurnRecord = () => {
    try {
      const value = JSON.parse(localStorage.getItem(dailyTurnKey) || 'null');
      return value && typeof value.name === 'string' ? value : null;
    } catch { return null; }
  };
  const dailyNextName = () => {
    if (dailyFlow) return cfg.dailyName;
    const state = dailyTurnRecord();
    if (!cfg.forceNewWebSession && state && state.name && Number(state.turns) < DAILY_TURN_LIMIT)
      return state.name;
    if (!cfg.forceNewWebSession && !state) return cfg.dailyName;
    const serial = Math.max(1, Number(state?.serial) || 1) + 1;
    return cfg.dailyName + '-' + serial;
  };
  let dailyName = dailyNextName();
  const recordDailyTurn = () => {
    if (dailyFlow) return;
    const previous = dailyTurnRecord();
    const suffix = dailyName === cfg.dailyName ? 1
      : Number(dailyName.slice(cfg.dailyName.length + 1)) || Number(previous?.serial) || 1;
    const serial = Math.max(suffix, Number(previous?.serial) || 1);
    const turns = previous?.name === dailyName ? Number(previous.turns || 0) + 1 : 1;
    localStorage.setItem(dailyTurnKey, JSON.stringify({ name: dailyName, serial, turns }));
  };
`
