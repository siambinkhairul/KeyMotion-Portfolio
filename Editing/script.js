// script.js
(() => {
  const $ = (id) => document.getElementById(id);

  const els = {
    // display
    phasePill: $('phasePill'),
    timeDisplay: $('timeDisplay'),
    timeHint: $('timeHint'),
    subtitle: $('subtitle'),
    progressLabel: $('progressLabel'),
    phaseDetail: $('phaseDetail'),
    barFill: $('barFill'),

    // stats
    sessionCount: $('sessionCount'),
    completedCount: $('completedCount'),
    streakCount: $('streakCount'),

    // buttons
    quickStart: $('quickStart'),
    pauseResume: $('pauseResume'),
    reset: $('reset'),
    skipBtn: $('skipBtn'),
    cycleBtn: $('cycleBtn'),

    // settings
    workMinutes: $('workMinutes'),
    shortMinutes: $('shortMinutes'),
    longMinutes: $('longMinutes'),
    longEvery: $('longEvery'),
    autoStartBreak: $('autoStartBreak'),
    autoStartWork: $('autoStartWork'),
    gentleResume: $('gentleResume'),
    vibrateOnDone: $('vibrateOnDone'),
    soundToggle: $('soundToggle'),
    themeToggle: $('themeToggle'),

    // sound / toast
    toast: $('toast'),

    // quick presets
    oneXWork: $('1xWork'),
    preset50: $('50x10'),
    preset90: $('90x20'),

    clearStats: $('clearStats'),
  };

  // phases
  const PHASES = {
    work: 'work',
    short: 'short',
    long: 'long',
  };

  const PHASE_META = {
    [PHASES.work]: { label: 'Work', hint: 'Focus. No distractions.', detail: 'Work session' },
    [PHASES.short]: { label: 'Short break', hint: 'Breathe. Reset your brain.', detail: 'Short break' },
    [PHASES.long]: { label: 'Long break', hint: 'Walk away. Come back refreshed.', detail: 'Long break' },
  };

  // state (also persisted)
  const KEY = 'pomodoro_v2_state';
  const defaultState = {
    settings: {
      workMinutes: 25,
      shortMinutes: 5,
      longMinutes: 15,
      longEvery: 4,
      autoStartBreak: true,
      autoStartWork: true,
      gentleResume: true,
      vibrateOnDone: false,
      soundOn: true,
    },
    phase: PHASES.work,
    running: false,
    // counts
    workSessionsDone: 0,   // completed work phases
    completedPhases: 0,    // completed work+break
    streak: 0,              // consecutive completed work sessions (simple)
    // timer
    targetMs: 25 * 60 * 1000,
    remainingMs: 25 * 60 * 1000,
    // bookkeeping
    startedAt: 0,
    pausedAtRemainingMs: null,
  };

  let state = load();
  let rafId = null;
  let toastTimer = null;

  function load(){
    try{
      const raw = localStorage.getItem(KEY);
      if(!raw) return structuredClone(defaultState);
      const parsed = JSON.parse(raw);

      // Merge safely
      const merged = structuredClone(defaultState);
      if(parsed?.settings){
        merged.settings = { ...merged.settings, ...parsed.settings };
      }
      if(parsed?.phase) merged.phase = parsed.phase;
      if(typeof parsed?.workSessionsDone === 'number') merged.workSessionsDone = parsed.workSessionsDone;
      if(typeof parsed?.completedPhases === 'number') merged.completedPhases = parsed.completedPhases;
      if(typeof parsed?.streak === 'number') merged.streak = parsed.streak;

      // Timer values: if running flag was saved, don't resume automatically.
      merged.running = false;
      merged.startedAt = 0;
      merged.pausedAtRemainingMs = null;

      // Recompute remaining based on settings & phase.
      const dur = phaseDurationMs(merged.phase, merged.settings);
      merged.targetMs = dur;
      merged.remainingMs = dur;

      return merged;
    }catch{
      return structuredClone(defaultState);
    }
  }

  function save(){
    const toSave = {
      settings: state.settings,
      phase: state.phase,
      workSessionsDone: state.workSessionsDone,
      completedPhases: state.completedPhases,
      streak: state.streak
    };
    localStorage.setItem(KEY, JSON.stringify(toSave));
  }

  function clampInt(n, min, max, fallback){
    if(Number.isNaN(n)) return fallback;
    return Math.max(min, Math.min(max, Math.trunc(n)));
  }

  function readSettingsIntoState(){
    const s = state.settings;
    s.workMinutes = clampInt(Number(els.workMinutes.value), 1, 180, s.workMinutes);
    s.shortMinutes = clampInt(Number(els.shortMinutes.value), 1, 60, s.shortMinutes);
    s.longMinutes = clampInt(Number(els.longMinutes.value), 1, 90, s.longMinutes);
    s.longEvery = clampInt(Number(els.longEvery.value), 2, 20, s.longEvery);

    s.autoStartBreak = els.autoStartBreak.checked;
    s.autoStartWork = els.autoStartWork.checked;
    s.gentleResume = els.gentleResume.checked;
    s.vibrateOnDone = els.vibrateOnDone.checked;
    s.soundOn = els.soundToggle.getAttribute('aria-pressed') === 'true';
  }

  function applySettingsToUI(){
    const s = state.settings;
    els.workMinutes.value = s.workMinutes;
    els.shortMinutes.value = s.shortMinutes;
    els.longMinutes.value = s.longMinutes;
    els.longEvery.value = s.longEvery;
    els.autoStartBreak.checked = s.autoStartBreak;
    els.autoStartWork.checked = s.autoStartWork;
    els.gentleResume.checked = s.gentleResume;
    els.vibrateOnDone.checked = s.vibrateOnDone;
    els.soundToggle.textContent = `Sound: ${s.soundOn ? 'On' : 'Off'}`;
    els.soundToggle.setAttribute('aria-pressed', String(s.soundOn));
  }

  function phaseDurationMs(phase, settings){
    const m = settings;
    if(phase === PHASES.work) return m.workMinutes * 60 * 1000;
    if(phase === PHASES.short) return m.shortMinutes * 60 * 1000;
    return m.longMinutes * 60 * 1000;
  }

  function chooseNextPhase(){
    const s = state.settings;
    if(state.phase === PHASES.work){
      const nextIsLong = (state.workSessionsDone % s.longEvery) === 0;
      return nextIsLong ? PHASES.long : PHASES.short;
    }
    // after a break -> work
    return PHASES.work;
  }

  function formatMMSS(ms){
    const totalSeconds = Math.max(0, Math.floor(ms / 1000));
    const m = Math.floor(totalSeconds / 60);
    const s = totalSeconds % 60;
    return `${String(m).padStart(2,'0')}:${String(s).padStart(2,'0')}`;
  }

  function setPhase(phase, {resetTimer=true} = {}){
    state.phase = phase;
    const dur = phaseDurationMs(phase, state.settings);
    if(resetTimer){
      state.targetMs = dur;
      state.remainingMs = dur;
    }
    updateUI(true);
    save();
  }

  function updateUI(forceProgress=false){
    const meta = PHASE_META[state.phase];
    els.phasePill.textContent = meta.label;
    els.timeHint.textContent = meta.hint;
    els.phaseDetail.textContent = meta.detail;

    const remaining = state.remainingMs;
    const target = state.targetMs;

    els.timeDisplay.textContent = formatMMSS(remaining);
    els.progressLabel.textContent = `${formatMMSS(remaining)} left`;

    const ratio = target > 0 ? (target - remaining) / target : 0;
    if(forceProgress || state.running){
      const pct = Math.max(0, Math.min(1, ratio)) * 100;
      els.barFill.style.width = `${pct}%`;

      // ring
      const r = 42; // from CSS/svg
      const circumference = 2 * Math.PI * r; // ~264
      const dashOffset = circumference * (1 - ratio);
      const fg = document.querySelector('.fg');
      if(fg) fg.style.strokeDashoffset = `${dashOffset}`;
    }

    // subtitle / controls
    const runningText = state.running ? 'Running' : 'Ready';
    els.subtitle.textContent = `${runningText} · ${meta.label}`;

    els.sessionCount.textContent = String(state.workSessionsDone);
    els.completedCount.textContent = String(state.completedPhases);
    els.streakCount.textContent = String(state.streak);
  }

  function showToast(msg){
    els.toast.textContent = msg;
    els.toast.style.opacity = '1';
    els.toast.style.transform = 'translateY(0)';
    if(toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      els.toast.style.opacity = '0';
      els.toast.style.transform = 'translateY(8px)';
    }, 1300);
  }

  function playBeep(){
    if(!state.settings.soundOn) return;
    try{
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      const ctx = new AudioCtx();
      const o = ctx.createOscillator();
      const g = ctx.createGain();

      o.type = 'sine';
      o.frequency.setValueAtTime(880, ctx.currentTime);

      g.gain.setValueAtTime(0.0001, ctx.currentTime);
      g.gain.exponentialRampToValueAtTime(0.25, ctx.currentTime + 0.01);
      g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.18);

      o.connect(g);
      g.connect(ctx.destination);
      o.start();
      o.stop(ctx.currentTime + 0.2);

      setTimeout(() => ctx.close?.(), 350);
    }catch{
      // ignore
    }
  }

  function vibrate(){
    if(!state.settings.vibrateOnDone) return;
    if('vibrate' in navigator) navigator.vibrate([80, 60, 80]);
  }

  function stopTimer(){
    state.running = false;
    if(rafId) cancelAnimationFrame(rafId);
    rafId = null;

    // buttons
    els.quickStart.disabled = false;
    els.pauseResume.disabled = true;
    els.pauseResume.textContent = 'Pause';

    updateUI(true);
    save();
  }

  function startTimer(){
    if(state.running) return;

    // When resuming gently, we briefly keep the UI stable (tiny UX polish).
    const gentle = state.settings.gentleResume;

    state.running = true;
    state.startedAt = performance.now();
    if(gentle){
      els.timeDisplay.style.filter = 'blur(0px)';
    }

    els.quickStart.disabled = true;
    els.pauseResume.disabled = false;
    els.pauseResume.textContent = 'Pause';

    save();

    const tick = () => {
      const now = performance.now();
      const elapsed = now - state.startedAt;
      const next = state.remainingMs - elapsed;

      // Because we update startedAt each frame, we want a stable remaining.
      // We'll compute remaining as targetMs - (elapsed since phase start).
      // So, instead, store an anchor:
      // We'll correct by re-anchoring remaining baseline once per frame.
      // Simpler: compute from a stored start remaining anchor.
      // Implement anchor:
      // We'll set remainingMs properly at start:
      rafId = requestAnimationFrame(tick);
    };

    // Better approach: anchor with startRemaining
    const startRemaining = state.remainingMs;
    const anchorStart = performance.now();

    const step = () => {
      const now = performance.now();
      const elapsed = now - anchorStart;
      const nextRemaining = startRemaining - elapsed;

      if(nextRemaining <= 0){
        state.remainingMs = 0;
        updateUI(true);
        completePhase();
        return;
      }

      state.remainingMs = nextRemaining;
      updateUI(true);
      rafId = requestAnimationFrame(step);
    };

    rafId = requestAnimationFrame(step);
  }

  function pauseTimer(){
    if(!state.running) return;
    // capture remaining based on current animation frame progress:
    // We already update remainingMs on frames, so just stop.
    stopTimer();
    showToast('Paused');
  }

  function applyNextPhaseAuto(){
    const next = chooseNextPhase();
    const prevPhase = state.phase;

    // Update stats BEFORE transition
    state.phase = next; // set after stats in completePhase
  }

  function completePhase(){
    // one-time completion
    state.running = false;

    // counts
    state.completedPhases += 1;

    if(state.phase === PHASES.work){
      state.workSessionsDone += 1;
      state.streak += 1;
    }else{
      // a break finished does not break streak
      // (simple: streak = work sessions completed in a row, always preserved here)
    }

    vibrate();
    playBeep();

    updateUI(true);
    save();

    const finishedLabel = PHASE_META[state.phase].label;
    showToast(`${finishedLabel} done`);

    // advance
    const currentWas = state.phase;
    const next = chooseNextPhase();
    state.phase = next;

    // set timer to next phase duration
    state.targetMs = phaseDurationMs(next, state.settings);
    state.remainingMs = state.targetMs;

    updateUI(true);

    const shouldAuto =
      (currentWas === PHASES.work && state.settings.autoStartBreak) ||
      (currentWas !== PHASES.work && state.settings.autoStartWork);

    if(shouldAuto){
      // tiny delay for UX
      setTimeout(() => startTimer(), 350);
    }else{
      els.quickStart.disabled = false;
      els.pauseResume.disabled = true;
      els.pauseResume.textContent = 'Pause';
    }
  }

  function resetTimer(){
    stopTimer();
    // reset phase timer to full
    state.targetMs = phaseDurationMs(state.phase, state.settings);
    state.remainingMs = state.targetMs;

    els.quickStart.disabled = false;
    els.pauseResume.disabled = true;
    els.pauseResume.textContent = 'Pause';

    updateUI(true);
    showToast('Reset');
    save();
  }

  function skipPhase(){
    // if running, treat as completion without beeps (and without modifying streak for work? keep simple)
    stopTimer();

    // counts: if skipping a work session, don't award completion
    // We'll just transition and reset timer.
    const next = chooseNextPhase();
    state.phase = next;
    state.targetMs = phaseDurationMs(next, state.settings);
    state.remainingMs = state.targetMs;
    updateUI(true);
    save();
    showToast('Skipped');
  }

  function cyclePhase(){
    stopTimer();
    const order = [PHASES.work, PHASES.short, PHASES.long];
    const idx = order.indexOf(state.phase);
    const next = order[(idx + 1) % order.length];

    state.phase = next;
    state.targetMs = phaseDurationMs(next, state.settings);
    state.remainingMs = state.targetMs;

    updateUI(true);
    save();
    showToast('Cycled');
  }

  // settings apply logic:
  // - if paused, update current timer duration too
  // - if running, update future phases only (by not resetting remaining)
  function maybeUpdateFromInputs(){
    const wasRunning = state.running;
    readSettingsIntoState();

    if(!wasRunning){
      state.targetMs = phaseDurationMs(state.phase, state.settings);
      state.remainingMs = Math.min(state.remainingMs, state.targetMs);
      updateUI(true);
    }else{
      // do not change current remaining
      state.targetMs = phaseDurationMs(state.phase, state.settings);
    }
    updateUI(true);
    save();
  }

  function bindSettings(){
    const inputs = [
      els.workMinutes, els.shortMinutes, els.longMinutes, els.longEvery,
      els.autoStartBreak, els.autoStartWork, els.gentleResume, els.vibrateOnDone
    ];
    inputs.forEach(el => {
      el.addEventListener('input', () => {
        // only reflow UI when paused
        maybeUpdateFromInputs();
      });
      el.addEventListener('change', () => {
        maybeUpdateFromInputs();
      });
    });
  }

  function bindButtons(){
    els.quickStart.addEventListener('click', () => {
      maybeUpdateFromInputs();
      if(state.remainingMs <= 0){
        state.targetMs = phaseDurationMs(state.phase, state.settings);
        state.remainingMs = state.targetMs;
      }
      startTimer();
    });

    els.pauseResume.addEventListener('click', () => {
      if(state.running) pauseTimer();
      else startTimer();
    });

    els.reset.addEventListener('click', resetTimer);
    els.skipBtn.addEventListener('click', skipPhase);
    els.cycleBtn.addEventListener('click', cyclePhase);

    els.soundToggle.addEventListener('click', () => {
      const now = els.soundToggle.getAttribute('aria-pressed') === 'true';
      const next = String(!now);
      els.soundToggle.setAttribute('aria-pressed', next);
      els.soundToggle.textContent = `Sound: ${next === 'true' ? 'On' : 'Off'}`;
      readSettingsIntoState();
      save();
      showToast(next === 'true' ? 'Sound on' : 'Sound off');
    });

    els.themeToggle.addEventListener('click', () => {
      const current = document.documentElement.getAttribute('data-theme') || 'dark';
      const next = current === 'dark' ? 'light' : 'dark';
      document.documentElement.setAttribute('data-theme', next);
      showToast(`Theme: ${next}`);
    });

    els.oneXWork.addEventListener('click', () => {
      els.workMinutes.value = 25;
      els.shortMinutes.value = 5;
      els.longMinutes.value = 15;
      els.longEvery.value = 4;
      maybeUpdateFromInputs();
      showToast('Preset: 25/5/15');
    });

    els.preset50.addEventListener('click', () => {
      els.workMinutes.value = 50;
      els.shortMinutes.value = 10;
      els.longMinutes.value = 30;
      els.longEvery.value = 4;
      maybeUpdateFromInputs();
      showToast('Preset: 50/10/30');
    });

    els.preset90.addEventListener('click', () => {
      els.workMinutes.value = 90;
      els.shortMinutes.value = 20;
      els.longMinutes.value = 45;
      els.longEvery.value = 3;
      maybeUpdateFromInputs();
      showToast('Preset: 90/20/45');
    });

    els.clearStats.addEventListener('click', () => {
      stopTimer();
      state.workSessionsDone = 0;
      state.completedPhases = 0;
      state.streak = 0;
      updateUI(true);
      save();
      showToast('Stats cleared');
    });
  }

  function bindKeyboard(){
    document.addEventListener('keydown', (e) => {
      // ignore when typing in inputs
      const tag = (e.target?.tagName || '').toLowerCase();
      const isInput = tag === 'input' || tag === 'textarea' || tag === 'select';
      if(isInput) return;

      const key = e.key.toLowerCase();
      if(e.code === 'Space'){
        e.preventDefault();
        if(state.running) pauseTimer();
        else {
          if(state.remainingMs <= 0){
            state.targetMs = phaseDurationMs(state.phase, state.settings);
            state.remainingMs = state.targetMs;
          }
          startTimer();
        }
        return;
      }

      if(key === 'r'){
        e.preventDefault();
        resetTimer();
        return;
      }

      if(key === 's'){
        e.preventDefault();
        skipPhase();
        return;
      }

      if(key === 'c'){
        e.preventDefault();
        cyclePhase();
        return;
      }

      // Adjust minutes only while paused
      if(!state.running && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')){
        const dir = e.key === 'ArrowRight' ? 1 : -1;

        // adjust current phase duration by 1 minute
        const delta = dir * 1;
        const current = state.phase;
        const map = {
          [PHASES.work]: els.workMinutes,
          [PHASES.short]: els.shortMinutes,
          [PHASES.long]: els.longMinutes,
        };
        const inp = map[current];
        if(inp){
          const v = clampInt(Number(inp.value) + delta, 1, 180);
          inp.value = v;
          maybeUpdateFromInputs();
          // if paused: we already reset remaining cap in maybeUpdateFromInputs; do it fully:
          state.targetMs = phaseDurationMs(state.phase, state.settings);
          state.remainingMs = state.targetMs;
          updateUI(true);
          save();
        }
        e.preventDefault();
      }
    });
  }

  function init(){
    // theme default
    const prefersLight = window.matchMedia?.('(prefers-color-scheme: light)').matches;
    document.documentElement.setAttribute('data-theme', localStorage.getItem('pomodoro_theme') || (prefersLight ? 'light' : 'dark'));
    els.themeToggle.textContent = 'Theme';

    applySettingsToUI();

    // apply persisted phase to UI
    state.targetMs = phaseDurationMs(state.phase, state.settings);
    state.remainingMs = state.targetMs;

    updateUI(true);
    els.quickStart.disabled = false;
    els.pauseResume.disabled = true;

    bindSettings();
    bindButtons();
    bindKeyboard();

    // persist theme changes
    els.themeToggle.addEventListener('click', () => {
      const t = document.documentElement.getAttribute('data-theme') || 'dark';
      localStorage.setItem('pomodoro_theme', t);
    });
  }

  init();
})();
