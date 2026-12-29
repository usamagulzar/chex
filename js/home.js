// --- HOME, THE WAY AROUND, AND THE PROGRESS PAGE ------------------------------------------
Object.assign(window.ui, {
  step: 'stepHome',
  from: 'stepHome',
  STEPS: {
    stepHome: '', stepMode: 'Challenge a Friend', stepOfflineVariants: 'Play Offline', stepComputer: 'Play AI', stepReview: 'Review a Game', stepPuzzles: 'Puzzles',
    stepFamous: 'Famous Games', stepOpenings: 'Openings', stepEndgames: 'Endgames', stepVision: 'Board Vision', stepProgress: 'Progress', stepGameHistory: 'History'
  },

  // Any page of the menu. Others (waiting for a friend, a game) have no heading.
  showStep(id, from = 'stepHome') {
    document.querySelectorAll('#setupCard > .setup-step').forEach(el => { el.style.display = el.id === id ? 'block' : 'none'; });
    const title = this.STEPS[id], head = document.getElementById('stepHead');
    head.hidden = !title;
    document.getElementById('stepTitle').textContent = title || '';
    this.step = id;
    this.from = from;
    document.querySelector('.game-wrap').classList.toggle('at-home', id === 'stepHome');
    if (id === 'stepOfflineVariants') this.syncStartFromPosBtn();
    ({ stepHome: () => this.drawHome(), stepReview: () => window.games.page(), stepPuzzles: () => window.puzzles.page(), stepOpenings: () => window.openingTrainer.page(),
      stepEndgames: () => window.endgames.page(), stepVision: () => window.vision.page(), stepProgress: () => this.progressPage(), stepGameHistory: () => window.app.loadGameHistory() })[id]?.();
    this.syncBack();
  },
  goBack() { this.showStep(this.from === this.step ? 'stepHome' : this.from); },

  // The phone's back button does what the arrow on the page does
  away() { return !!window.task.now || window.app.gameState !== 'setup' || (this.step !== 'stepHome' && !!this.STEPS[this.step]); },
  syncBack() {
    if (this.away() && !history.state?.chex) history.pushState({ chex: 1 }, '');
  },
  onBack() {
    const app = window.app;
    if (window.task.now) window.task.back();
    else if (app.gameState === 'playing' && !over) this.toast('Finish or resign the game first.');
    else if (window.review.open || app.gameState === 'playing') app.leaveGame();
    else if (this.step !== 'stepHome' && this.STEPS[this.step]) this.goBack();
    this.syncBack();
  },

  setupHome() {
    document.getElementById('stepBack').addEventListener('click', () => this.goBack());
    document.getElementById('stepHome').addEventListener('click', e => {
      const b = e.target.closest('[data-step], [data-go]');
      if (b?.dataset.step) this.showStep(b.dataset.step);
      else if (b) window.puzzles.go(b.dataset.go);
    });
    document.getElementById('puzzlePage').addEventListener('click', e => {
      const level = e.target.closest('[data-level]'), go = e.target.closest('[data-go]');
      if (level) window.puzzles.setLevel(level.dataset.level);
      else if (go) window.puzzles.go(go.dataset.go, go.dataset.arg);
    });
    document.getElementById('solveBtn').addEventListener('click', () => window.puzzles.go('mix'));
    window.addEventListener('popstate', () => this.onBack());
    window.games.init();
    window.task.init();
    this.showStep('stepHome');
  },

  drawHome() {
    const el = document.getElementById('dailyNote');
    if (!el || !window.progress) return;
    const { streak, p } = window.progress, today = p.daily[dayKey()];
    el.textContent = today === 1 ? 'Solved' : today === 0 ? 'Missed' : 'New';
    const s = document.getElementById('homeStreak');
    s.hidden = !streak;
    s.lastElementChild.textContent = streak;
    s.title = `${streak} day${streak === 1 ? '' : 's'} in a row`;
  },

  // --- Progress ---
  progressPage() {
    const { p, streak, solved } = window.progress, el = document.getElementById('progressPage');
    const stat = (v, name) => `<div><b>${v}</b><small>${name}</small></div>`;
    const themes = Object.entries(p.themes).filter(([k, v]) => THEME_NAMES[k] && v[1] >= 5).map(([k, v]) => ({ k, rate: v[0] / v[1], n: v[1] })).sort((a, b) => b.rate - a.rate);
    const list = (name, items) => items.length ? `<div class="theme-group"><span class="section-label">${name}</span>${items.map(t => `<button class="bar-row" data-theme="${t.k}"><span>${THEME_NAMES[t.k]}</span>${ui$.meter(t.rate, 1)}<b>${Math.round(t.rate * 100)}%</b></button>`).join('')}</div>` : '';
    const half = Math.min(4, Math.ceil(themes.length / 2));
    // The last 15 weeks, a column each, Monday on top
    const now = new Date(), start = new Date(now.getFullYear(), now.getMonth(), now.getDate() - (now.getDay() + 6) % 7 - 14 * 7, 12), cells = [];
    for (let i = 0; i < 105; i++) {
      const d = new Date(start.getFullYear(), start.getMonth(), start.getDate() + i, 12), n = p.days[dayKey(d)] || 0;
      cells.push(d > now && dayKey(d) !== dayKey(now) ? '<i class="off"></i>' : `<i class="d${n > 20 ? 4 : n > 9 ? 3 : n > 3 ? 2 : n ? 1 : 0}" title="${d.toLocaleDateString('en', { day: 'numeric', month: 'short' })}: ${n}"></i>`);
    }
    const lines = Object.values(p.lines).filter(v => v >= KNOWN).length;
    el.innerHTML = `<div class="stat-row">${stat(p.rating, 'Puzzle rating')}${stat(solved.toLocaleString('en'), 'Solved')}${stat(streak, 'Day streak')}</div>
      ${p.curve.length > 1 ? `<div class="theme-group"><div class="label-row"><span class="section-label">Puzzle rating</span><span class="curve-note" id="curveNote"></span></div>${this.curveHtml(p.curve)}</div>` : ''}
      <div class="theme-group"><span class="section-label">Last 15 weeks</span><div class="days">${cells.join('')}</div></div>
      <div class="stat-row four">${stat(p.best.rush3 || 0, 'Rush')}${stat(p.best.streak || 0, 'Streak')}${stat(lines, 'Lines known')}${stat(`${Object.keys(p.ends).length}/${window.endgames.all.length}`, 'Endgames')}</div>
      ${list('Strongest', themes.slice(0, half))}${list('To practise', themes.slice(half).reverse().slice(0, 4))}`;
    el.onclick = e => { const b = e.target.closest('[data-theme]'); if (b) window.puzzles.go('theme', b.dataset.theme); };
    this.bindCurve(el.querySelector('.curve'), p.curve);
  },
  // One line, rating by day
  curveHtml(curve) {
    const [lo, hi] = this.curveRange(curve), first = curve[0][0], span = Math.max(1, curve[curve.length - 1][0] - first);
    const pts = curve.map(([d, r]) => `${((d - first) / span * 100).toFixed(2)},${((hi - r) / (hi - lo) * 100).toFixed(2)}`).join(' ');
    return `<div class="curve"><span>${hi}</span><span>${lo}</span><div><svg viewBox="0 0 100 100" preserveAspectRatio="none" role="img" aria-label="Puzzle rating from ${curve[0][1]} to ${curve[curve.length - 1][1]}"><path d="M0 0H100M0 100H100"/><polyline points="${pts}"/></svg><b hidden></b></div></div>`;
  },
  curveRange(curve) { const r = curve.map(c => c[1]); return [Math.floor(Math.min(...r) / 50) * 50, Math.ceil((Math.max(...r) + 1) / 50) * 50]; },
  bindCurve(el, curve) {
    if (!el) return;
    const plot = el.querySelector('div'), dot = el.querySelector('b'), note = document.getElementById('curveNote'), [lo, hi] = this.curveRange(curve), first = curve[0][0], span = Math.max(1, curve[curve.length - 1][0] - first);
    plot.onpointermove = e => {
      const box = plot.getBoundingClientRect(), day = first + (e.clientX - box.left) / box.width * span;
      const [d, r] = curve.reduce((a, b) => (Math.abs(b[0] - day) < Math.abs(a[0] - day) ? b : a));
      dot.hidden = false;
      dot.style.left = (d - first) / span * 100 + '%';
      dot.style.top = (hi - r) / (hi - lo) * 100 + '%';
      note.textContent = `${new Date(d * 86400000).toLocaleDateString('en', { day: 'numeric', month: 'short', timeZone: 'UTC' })}: ${r}`;
    };
    plot.onpointerleave = () => { dot.hidden = true; note.textContent = ''; };
  }
});
