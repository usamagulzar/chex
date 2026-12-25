// --- CHESSOLOGY TIMER LOGIC ------------------------------------------------
const TIMER_TIMING = {
  TENTHS_THRESHOLD_MS: 10000
};

window.timer = {
  active: false,
  enabled: false,
  whiteTime: 0,
  blackTime: 0,
  whiteInc: 0,
  blackInc: 0,
  lastTick: 0,         // in now() time
  timeout: null,
  activeSide: 'w',

  // Online, both players count in the server's time, so their clocks show the same
  now() { return window.multi && window.multi.active ? window.multi.serverNow() : Date.now(); },

  init(wTimeSec, bTimeSec, wIncSec, bIncSec) {
    if (wTimeSec === 0 && bTimeSec === 0) {
      this.enabled = false;
      this.active = false;
      this.render();
      return;
    }
    this.enabled = true;
    this.whiteTime = wTimeSec * 1000;
    this.blackTime = bTimeSec * 1000;
    this.whiteInc = wIncSec * 1000;
    this.blackInc = bIncSec * 1000;
    this.active = false;
    this.stop();
    this.render();
  },

  // since: when the times now in whiteTime and blackTime were right
  start(side, since = this.now()) {
    if (!this.enabled || (window.app && window.app.over)) return;
    this.activeSide = side;
    this.active = true;
    this.lastTick = since;
    this.tick();
  },

  switchTurn(newSide) {
    if (!this.enabled || !this.active) return;
    this.count();
    // Add increment to the player who just moved
    if (this.activeSide === 'w') {
      this.whiteTime += this.whiteInc;
    } else {
      this.blackTime += this.blackInc;
    }
    this.activeSide = newSide;
    this.tick();
  },

  stop() {
    this.active = false;
    clearTimeout(this.timeout);
  },

  // Takes the time since the last look off the running clock. Returns what is left.
  count() {
    const now = this.now(), key = this.activeSide === 'w' ? 'whiteTime' : 'blackTime';
    this[key] = Math.max(0, this[key] - (now - this.lastTick));
    this.lastTick = now;
    return this[key];
  },

  tick() {
    if (!this.active) return;
    const left = this.count();
    if (left === 0) { this.timeOut(this.activeSide); return; }
    this.render();
    // Look again exactly when the shown time changes, so two screens change together
    const step = left > TIMER_TIMING.TENTHS_THRESHOLD_MS ? 1000 : 100;
    clearTimeout(this.timeout);
    this.timeout = setTimeout(() => this.tick(), (left % step || step) + 1);
  },

  timeOut(color) {
    this.stop();
    this.render();
    if (window.app && window.app.handleTimeOut) {
      window.app.handleTimeOut(color);
    }
  },

  format(ms) {
  if (!this.enabled) return "";
  const inTenths = ms > 0 && ms < TIMER_TIMING.TENTHS_THRESHOLD_MS;
  const totalSec = inTenths ? Math.floor(ms / 1000) : Math.ceil(ms / 1000);
  const minutes = Math.floor(totalSec / 60);
  const seconds = totalSec % 60;
  if (inTenths) {
    const tenths = Math.floor((ms % 1000) / 100);
    return `${minutes}:${seconds.toString().padStart(2, '0')}.${tenths}`;
  }
  return `${minutes}:${seconds.toString().padStart(2, '0')}`;
},

  render() {
    const LOW = 20000;
    const whiteClockElement = document.getElementById('clockW');
    const blackClockElement = document.getElementById('clockB');
    if (whiteClockElement) {
      whiteClockElement.textContent = this.format(this.whiteTime);
      whiteClockElement.style.display = this.enabled ? 'block' : 'none';
      whiteClockElement.classList.toggle('clock-low', this.enabled && this.whiteTime < LOW);
      if (this.enabled && this.active && this.activeSide === 'w') {
        whiteClockElement.classList.add('clock-active');
      } else {
        whiteClockElement.classList.remove('clock-active');
      }
    }
    if (blackClockElement) {
      blackClockElement.textContent = this.format(this.blackTime);
      blackClockElement.style.display = this.enabled ? 'block' : 'none';
      blackClockElement.classList.toggle('clock-low', this.enabled && this.blackTime < LOW);
      if (this.enabled && this.active && this.activeSide === 'b') {
        blackClockElement.classList.add('clock-active');
      } else {
        blackClockElement.classList.remove('clock-active');
      }
    }
  }
};
