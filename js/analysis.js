// --- CHESSOLOGY STOCKFISH ANALYSIS ------------------------------------------

window.analysis = {
  worker: null,
  active: false,
  bestMove: null, // format: { fromRow, fromCol, toRow, toCol }
  currentFen: null,
  // A fixed depth instead of 'go infinite', so the engine stops using a CPU core once it has an answer
  MAX_DEPTH: 22,

  init() {
    if (this.worker) return;
    try {
      this.worker = new Worker('js/stockfish-19-lite-single.js');
      this.worker.onmessage = this.onMessage.bind(this);
      // If the engine crashes, drop it: the next position starts a fresh one
      this.worker.onerror = (e) => {
        e.preventDefault();
        console.warn('Analysis engine stopped, it will restart:', e.message);
        this.worker.terminate();
        this.worker = null;
        this.active = false;
        this.currentFen = null;
        this.pendingFen = null;
      };
      this.worker.postMessage('uci');
    } catch(e) {
      console.error('Failed to load Stockfish worker:', e);
    }
  },

  pendingFen: null,

  lines: [],       // the best lines, for the analysis board: { cp or mate from White's side, pv, depth }
  wanted: 1,

  analyze(fen) {
    const wanted = window.app.gameState === 'analysis' ? 3 : 1;
    if (this.currentFen === fen && this.wanted === wanted) return;
    this.currentFen = fen;
    this.wanted = wanted;
    this.lines = [];

    if (!this.worker) this.init();
    if (!this.worker) return;

    // Clear old best move immediately so it doesn't linger on screen
    this.bestMove = null;
    this.clearArrow();


    if (this.active) {
      // Queue the new position and stop the current search.
      // The new search starts when the engine replies with 'bestmove'.
      this.pendingFen = fen;
      this.worker.postMessage('stop');
    } else {
      this.active = true;
      this.worker.postMessage(`setoption name MultiPV value ${this.wanted}`);
      this.worker.postMessage(`position fen ${fen}`);
      this.worker.postMessage(`go depth ${this.MAX_DEPTH}`);
    }
  },

  stop() {
    if (this.active && this.worker) {
      this.worker.postMessage('stop');
    }
    // `active` stays true until the engine confirms with 'bestmove'; a new
    // position sent before that would hit an engine that is still searching.
    this.currentFen = null;
    this.pendingFen = null;
    this.bestMove = null;
    this.clearArrow();
    const evalBar = document.getElementById('evalBar');
    if (evalBar) evalBar.style.display = 'none';
  },

  onMessage(event) {
    const line = event.data;
    if (typeof line !== 'string') return;
    // Stopped: ignore what is left of the old search, except its closing 'bestmove'
    if (this.currentFen === null && !line.startsWith('bestmove ')) return;

    if (line.startsWith('info depth')) {
      // Ignore old search info if a new FEN is pending
      if (this.pendingFen !== null) return;

      const depthMatch = line.match(/info depth (\d+)/);
      const depth = depthMatch ? parseInt(depthMatch[1], 10) : 0;

      // Ignore aspiration window bounds (these cause wild inaccurate evaluation jumps)
      if (line.includes('upperbound') || line.includes('lowerbound')) return;

      const nth = +(line.match(/ multipv (\d+)/)?.[1] || 1), pv = line.match(/ pv (.+)$/);
      if (this.wanted > 1 && pv && depth >= 6) {
        const [, kind, n] = line.match(/score (cp|mate) (-?\d+)/);
        this.lines[nth - 1] = { [kind]: n * (this.currentFen.split(' ')[1] === 'w' ? 1 : -1), pv: pv[1].split(' '), depth };
        window.analysisBoard.linesChanged();
      }
      if (nth > 1) return;

      const cpMatch = line.match(/score cp (-?\d+)/);
      const mateMatch = line.match(/score mate (-?\d+)/);

      if ((depth >= 8 || mateMatch) && (cpMatch || mateMatch)) {
        // FIX: Extract turn information directly from the FEN string being evaluated 
        // to prevent UI-mismatch bugs when the global 'turn' state shifts rapidly.
        const fenTurn = this.currentFen ? this.currentFen.split(' ')[1] : (typeof turn !== 'undefined' ? turn : 'w');
        // UCI score is relative to side to move - convert to absolute (+ is White, - is Black)
        const sign = fenTurn === 'w' ? 1 : -1;
        const n = parseInt((mateMatch || cpMatch)[1], 10);
        // mate 0: already checkmate, the side to move has lost
        this.showScore(mateMatch ? (n === 0 ? { won: fenTurn === 'w' ? 'b' : 'w' } : { mate: n * sign }) : { cp: n * sign });
      }
      // Skip pv lines from a search we already asked to stop (they belong to the previous position)
      if (line.includes(' pv ') && this.pendingFen === null) {
        const pvMatch = line.match(/pv\s+([a-h][1-8][a-h][1-8])/);
        if (pvMatch && pvMatch[1]) {
          this.updateBestMove(pvMatch[1]);
        }
      }
    } else if (line.startsWith('bestmove ')) {
      const match = line.match(/bestmove\s+([a-h][1-8][a-h][1-8])/);

      const isOldSearch = (this.pendingFen !== null || this.currentFen === null);
      if (!isOldSearch && match && match[1]) {
        this.updateBestMove(match[1]);
      }

      this.active = false;

      // If another analysis was queued while stopping, start it now
      if (this.pendingFen) {
        const fenToAnalyze = this.pendingFen;
        this.pendingFen = null;
        this.active = true;
        this.worker.postMessage(`setoption name MultiPV value ${this.wanted}`);
        this.worker.postMessage(`position fen ${fenToAnalyze}`);
        this.worker.postMessage(`go depth ${this.MAX_DEPTH}`);
      }
    }
  },

  // The evaluation bar. score, from White's side: { cp }, { mate }, { won: 'w' | 'b' } or { draw }
  showScore(score) {
    const evalBar = document.getElementById('evalBar');
    const evalFill = document.getElementById('evalFill');
    const evalText = document.getElementById('evalText');
    if (!evalBar || !evalFill || !evalText || !window.app || !window.app.isEvalVisibleCached) return;
    let text = '½', fillPct = 50;
    if (score.won) {
      text = '#';
      fillPct = score.won === 'w' ? 100 : 0;
    } else if (score.mate) {
      text = 'M' + Math.abs(score.mate);
      fillPct = score.mate > 0 ? 100 : 0;
    } else if (!score.draw) {
      const evalScore = score.cp / 100;
      text = (evalScore > 0 ? '+' : '') + evalScore.toFixed(1);
      // Standard chess eval bar curve: 50 + 50 * (2/pi) * atan(eval/4)
      fillPct = 50 + 50 * (2 / Math.PI) * Math.atan(evalScore / 4);
    }
    evalFill.style.height = `${fillPct}%`;
    evalText.textContent = text;
    evalText.style.top = '';
    evalText.style.bottom = '';
    evalText.style.transform = '';
    // The label stands at the winning side's end
    const atBottom = (fillPct > 50) !== evalBar.classList.contains('flipped');
    evalText.style[atBottom ? 'bottom' : 'top'] = '12px';
    evalText.style.color = fillPct > 50 ? '#1a1a1a' : '#e0e0e0';
  },

  updateBestMove(moveStr) {
    const col = (char) => char.charCodeAt(0) - 'a'.charCodeAt(0);
    const row = (char) => '8'.charCodeAt(0) - char.charCodeAt(0);

    this.bestMove = {
      fromCol: col(moveStr[0]),
      fromRow: row(moveStr[1]),
      toCol: col(moveStr[2]),
      toRow: row(moveStr[3])
    };
    this.drawArrow();
  },

  drawArrow() {
    this.clearArrow();
    const showBestToggle = document.getElementById('showBestMoveToggle');
    const isPlaying = window.app && window.app.gameState === 'playing' && !over;
    const isIdentityTheft = window.variants && window.variants.isIdentityTheftActive;
    const isFog = window.variants && window.variants.fogOfWarEnabled;
    const showBest = showBestToggle && showBestToggle.checked && !isPlaying && !isIdentityTheft && !isFog;
    if (!showBest || !this.bestMove) return;
    const { fromRow, fromCol, toRow, toCol } = this.bestMove;

    const svgOverlay = document.getElementById('arrowOverlay');
    if (!svgOverlay) return;

    const isFlipped = typeof flipped !== 'undefined' ? flipped : false;

    const sqSize = 100 / 8; // viewBox is 0 0 100 100

    const getCoord = (r, c) => {
      const displayR = isFlipped ? 7 - r : r;
      const displayC = isFlipped ? 7 - c : c;
      return {
        x: (displayC + 0.5) * sqSize,
        y: (displayR + 0.5) * sqSize
      };
    };

    const fromPt = getCoord(fromRow, fromCol);
    const toPt = getCoord(toRow, toCol);

    const dx = toPt.x - fromPt.x;
    const dy = toPt.y - fromPt.y;
    const dist = Math.hypot(dx, dy);
    if (dist === 0) return;

    // Proportions for a standard chess arrow
    const w = sqSize * 0.15;  // shaft width
    const hw = sqSize * 0.40; // head width
    const hl = sqSize * 0.40; // head length

    const d = dist;
    const startOffset = 0;

    // Build the arrow polygon pointing horizontally to the right
    const points = [
      { x: startOffset, y: -w/2 },
      { x: d - hl, y: -w/2 },
      { x: d - hl, y: -hw/2 },
      { x: d, y: 0 },
      { x: d - hl, y: hw/2 },
      { x: d - hl, y: w/2 },
      { x: startOffset, y: w/2 }
    ];

    const angle = Math.atan2(dy, dx);
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);

    const transformed = points.map(p => {
      const nx = p.x * cos - p.y * sin;
      const ny = p.x * sin + p.y * cos;
      return `${fromPt.x + nx},${fromPt.y + ny}`;
    });

    // Create defs and gradient if not exist
    let defs = svgOverlay.querySelector('defs');
    if (!defs) {
      defs = document.createElementNS('http://www.w3.org/2000/svg', 'defs');
      svgOverlay.insertBefore(defs, svgOverlay.firstChild);
    }
    let grad = defs.querySelector('#arrow-grad');
    let stopStart, stopEnd;
    if (!grad) {
      grad = document.createElementNS('http://www.w3.org/2000/svg', 'linearGradient');
      grad.setAttribute('id', 'arrow-grad');
      grad.setAttribute('gradientUnits', 'userSpaceOnUse');
    
      stopStart = document.createElementNS('http://www.w3.org/2000/svg', 'stop');
      stopStart.setAttribute('offset', '0%');
      stopStart.setAttribute('class', 'arrow-stop-start');
    
      stopEnd = document.createElementNS('http://www.w3.org/2000/svg', 'stop');
      stopEnd.setAttribute('offset', '100%');
      stopEnd.setAttribute('class', 'arrow-stop-end');
    
      grad.appendChild(stopStart);
      grad.appendChild(stopEnd);
      defs.appendChild(grad);
    } else {
      stopStart = grad.querySelector('.arrow-stop-start');
      stopEnd = grad.querySelector('.arrow-stop-end');
    }
    
    // Always pull the current theme's accent color instead of a hardcoded hex
    const themeGold = getComputedStyle(document.documentElement).getPropertyValue('--gold').trim() || '#4d90f0';
    stopStart.setAttribute('stop-color', themeGold);
    stopStart.setAttribute('stop-opacity', '0');
    stopEnd.setAttribute('stop-color', themeGold);
    stopEnd.setAttribute('stop-opacity', '0.75');
    
    // Position gradient along the vector from tail to head
    grad.setAttribute('x1', fromPt.x);
    grad.setAttribute('y1', fromPt.y);
    grad.setAttribute('x2', toPt.x);
    grad.setAttribute('y2', toPt.y);
    
    // Position gradient along the vector from tail to head
    grad.setAttribute('x1', fromPt.x);
    grad.setAttribute('y1', fromPt.y);
    grad.setAttribute('x2', toPt.x);
    grad.setAttribute('y2', toPt.y);

    const polygon = document.createElementNS('http://www.w3.org/2000/svg', 'polygon');
    polygon.setAttribute('points', transformed.join(' '));
    polygon.setAttribute('fill', 'url(#arrow-grad)');
    polygon.setAttribute('class', 'analysis-arrow');

    svgOverlay.appendChild(polygon);
  },

  clearArrow() {
    const svgOverlay = document.getElementById('arrowOverlay');
    if (!svgOverlay) return;
    const arrows = svgOverlay.querySelectorAll('.analysis-arrow');
    arrows.forEach(a => a.remove());
  }
};

window.brainEngine = {
  worker: null,
  ready: false,
  readyQueue: [],

  init() {
    if (this.worker) return;
    try {
      this.worker = new Worker('js/stockfish-19-lite-single.js');
      this.worker.onmessage = (event) => {
        const line = event.data;
        if (line === 'uciok') {
          this.worker.postMessage('isready');
        } else if (line === 'readyok') {
          this.ready = true;
          const queued = this.readyQueue;
          this.readyQueue = [];
          queued.forEach(fn => fn());
        }
      };
      this.worker.postMessage('uci');
    } catch (e) {
      console.error('Failed to load brain-engine worker:', e);
    }
  },

  next: null,        // the newest request, waiting for the engine to be free
  searching: false,

  requestMove(fen, callback) {
    if (!this.worker) this.init();
    if (!this.worker) return;
    this.next = { fen, callback };
    if (!this.ready) {
      this.readyQueue = [() => this.runNext()];   // wait for readyok, then run
    } else if (this.searching) {
      this.worker.postMessage('stop');            // its 'bestmove' starts the new search
    } else {
      this.runNext();
    }
  },

  runNext() {
    if (!this.next) return;
    const { fen, callback } = this.next;
    this.next = null;
    this.searching = true;
    this.worker.onmessage = (event) => {
      const line = event.data;
      if (typeof line !== 'string' || !line.startsWith('bestmove ')) return;
      this.searching = false;
      if (this.next) { this.runNext(); return; }  // a newer request replaced this one
      const match = line.match(/bestmove\s+([a-h][1-8][a-h][1-8])/);
      if (match) callback(match[1]);
    };
    this.worker.postMessage(`position fen ${fen}`);
    this.worker.postMessage('go movetime 800');
  }
};
