// --- CHESSOLOGY UI MANAGER -------------------------------------------------
window.ui = {
  init() {
    this.setupMultiplayer();
    this.setupDialogs();
    this.setupSettings();
    this.setupMenu();
    this.setupVariantHints();
    document.querySelectorAll('.result-icon').forEach(el => { el.innerHTML = SVG.wK; });
    // Messages from the engine, variants and network code arrive through alert().
    // Show them as toasts so they never freeze the clocks or block the board.
    window.alert = (msg) => this.toast(String(msg));
  },

  announce(text) {
    const el = document.getElementById('srAnnounce');
    if (el) el.textContent = text;
  },

  toast(text) {
    const stack = document.getElementById('toastStack');
    if (!stack) return;
    while (stack.children.length > 2) stack.firstChild.remove();
    const t = document.createElement('div');
    t.className = 'toast';
    t.textContent = text;
    stack.appendChild(t);
    const close = () => { t.classList.add('out'); setTimeout(() => t.remove(), 200); };
    t.addEventListener('click', close);
    setTimeout(close, Math.min(8000, 2600 + text.length * 40));
  },

  // In-app replacement for window.confirm(). Resolves true or false.
  confirm(text, { title = 'Are you sure?', ok = 'OK', cancel = 'Cancel', danger = false } = {}) {
    const ov = document.getElementById('confirmOv');
    if (this._confirmDone) this._confirmDone(false);
    document.getElementById('confirmTitle').textContent = title;
    document.getElementById('confirmText').textContent = text;
    document.getElementById('confirmCancelBtn').textContent = cancel;
    const okBtn = document.getElementById('confirmOkBtn');
    okBtn.textContent = ok;
    okBtn.className = 'btn ' + (danger ? 'danger-fill' : 'primary');
    return new Promise(resolve => {
      this._confirmDone = (value) => {
        this._confirmDone = null;
        ov.classList.remove('show');
        resolve(value);
      };
      okBtn.onclick = () => this._confirmDone && this._confirmDone(true);
      ov.classList.add('show');
    });
  },

  // Focus moves into an opened dialog, stays there, and returns when it closes.
  // Dialogs marked data-dismiss also close on Escape or a click outside.
  setupDialogs() {
    const dismiss = (ov) => {
      if (ov.id === 'confirmOv') { if (this._confirmDone) this._confirmDone(false); return; }
      ov.classList.remove('show');
      if (ov.id === 'promoOv') { clearHints(); window.app.renderAll(); }
    };
    const focusables = (ov) => [...ov.querySelectorAll('button, input, select, textarea')].filter(el => !el.disabled && el.offsetParent);
    const open = () => [...document.querySelectorAll('.overlay.show, .result-banner.show')].pop();

    document.querySelectorAll('.overlay, .result-banner').forEach(ov => {
      let wasOpen = false, before = null;
      new MutationObserver(() => {
        const isOpen = ov.classList.contains('show');
        if (isOpen === wasOpen) return;
        wasOpen = isOpen;
        if (isOpen) {
          before = document.activeElement;
          const target = ov.querySelector('textarea') || ov.querySelector('.btn.primary:not(:disabled)') || focusables(ov)[0];
          if (target) target.focus({ preventScroll: true });
        } else if (before && before.isConnected) {
          before.focus({ preventScroll: true });
        }
      }).observe(ov, { attributes: true, attributeFilter: ['class'] });
      if (ov.hasAttribute('data-dismiss')) {
        ov.addEventListener('pointerdown', e => { if (e.target === ov && ov.id !== 'confirmOv') dismiss(ov); });
        ov.querySelectorAll('[data-close]').forEach(b => b.addEventListener('click', () => dismiss(ov)));
      }
    });

    document.addEventListener('keydown', e => {
      const ov = open();
      if (!ov) return;
      if (e.key === 'Escape' && ov.hasAttribute('data-dismiss')) {
        e.stopPropagation();
        dismiss(ov);
      } else if (e.key === 'Tab') {
        const f = focusables(ov);
        if (!f.length) return;
        const first = f[0], last = f[f.length - 1], cur = document.activeElement;
        if (!ov.contains(cur)) { e.preventDefault(); first.focus(); }
        else if (e.shiftKey && cur === first) { e.preventDefault(); last.focus(); }
        else if (!e.shiftKey && cur === last) { e.preventDefault(); first.focus(); }
      }
    }, true);
  },

  setupSettings() {
    const store = {
      get(k) { try { return localStorage.getItem(k); } catch (e) { return null; } },
      set(k, v) { try { localStorage.setItem(k, v); } catch (e) {} }
    };
    const openBtn = document.getElementById('openSettingsBtn');
    if (openBtn) openBtn.addEventListener('click', () => document.getElementById('settingsOv').classList.add('show'));

    // Remember the switches between visits
    ['soundToggleBtn', 'showHintsToggle', 'premoveToggle', 'showBestMoveToggle', 'showEvalBarToggle'].forEach(id => {
      const el = document.getElementById(id);
      if (!el) return;
      if (store.get('chex_' + id) === '0') {
        el.checked = false;
        if (id === 'soundToggleBtn' && window.audio) window.audio.enabled = false;
      }
      el.addEventListener('change', () => store.set('chex_' + id, el.checked ? '1' : '0'));
    });

    // Board colours. With nothing chosen, the board follows the accent colour.
    const root = document.documentElement;
    const swatches = [...document.querySelectorAll('.board-swatch')];
    const sync = () => {
      const pink = (root.getAttribute('data-theme') || '').endsWith('pink');
      const cur = root.getAttribute('data-board') || (pink ? 'rose' : 'blue');
      swatches.forEach(b => {
        const on = b.dataset.board === cur;
        b.setAttribute('aria-checked', String(on));
        b.tabIndex = on ? 0 : -1;
      });
    };
    const pick = (b) => {
      root.setAttribute('data-board', b.dataset.board);
      store.set('chexBoardTheme', b.dataset.board);
      sync();
    };
    swatches.forEach((b, i) => {
      b.addEventListener('click', () => pick(b));
      b.addEventListener('keydown', e => {
        const d = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
        if (!d) return;
        e.preventDefault();
        const next = swatches[(i + d + swatches.length) % swatches.length];
        pick(next);
        next.focus();
      });
    });
    new MutationObserver(sync).observe(root, { attributes: true, attributeFilter: ['data-theme'] });
    sync();
  },

  // The "..." menu beside the move buttons
  setupMenu() {
    const btn = document.getElementById('moreBtn'), menu = document.getElementById('moreMenu');
    const show = on => { menu.hidden = !on; btn.setAttribute('aria-expanded', String(on)); };
    const items = () => [...menu.children].filter(el => el.offsetParent && !el.disabled);
    btn.addEventListener('click', () => { show(menu.hidden); if (!menu.hidden) items()[0]?.focus({ focusVisible: false }); });
    menu.addEventListener('click', () => show(false));
    document.addEventListener('pointerdown', e => { if (!e.target.closest('.more')) show(false); });
    btn.parentElement.addEventListener('keydown', e => {
      if (menu.hidden) return;
      if (e.key === 'Escape') { show(false); btn.focus(); }
      const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
      if (!step) return;
      e.preventDefault();
      e.stopPropagation();
      const list = items();
      list[(list.indexOf(document.activeElement) + step + list.length) % list.length].focus();
    });
  },

  // What a variant does, next to the heading: the one pointed at, or the last one switched on
  setupVariantHints() {
    document.querySelectorAll('.variant-grid').forEach(grid => {
      const hint = grid.querySelector('.variant-hint');
      let last = null;
      const show = tile => { hint.textContent = tile ? tile.dataset.hint : ''; };
      grid.addEventListener('change', e => {
        const tile = e.target.closest('.variant-tile');
        if (!tile) return;
        if (e.target.checked) last = tile;
        if (!last?.querySelector('input').checked) last = [...grid.querySelectorAll('.variant-tile')].find(t => t.querySelector('input').checked);
        show(last);
      });
      grid.addEventListener('pointerover', e => { if (e.pointerType === 'mouse') show(e.target.closest('.variant-tile') || last); });
      grid.addEventListener('pointerleave', () => show(last));
    });
  },

  showStep(id) {
    ['stepMode','stepOnlineMode','stepJoin','stepHostWait','stepOnlineLobby','stepOfflineVariants','stepWaitHost','stepGameHistory','stepComputer','stepChallengeWait']
      .forEach(s => {
        const el = document.getElementById(s);
        if (el) el.style.display = s === id ? 'block' : 'none';
      });
      
    if (id === 'stepMode') {
      const joinBtn = document.getElementById('joinGameBtn');
      if (joinBtn) {
        joinBtn.textContent = 'Connect';
        joinBtn.disabled = false;
      }
    }
    
    const tabs = { stepMode: 'modeTabOnlineBtn', stepOfflineVariants: 'modeOfflineBtn', stepComputer: 'modeTabComputerBtn', stepGameHistory: 'showGameHistoryBtn' };
    Object.entries(tabs).forEach(([step, btnId]) => {
      const btn = document.getElementById(btnId);
      if (!btn) return;
      btn.classList.toggle('active', step === id);
      btn.setAttribute('aria-selected', String(step === id));
    });
    const tabBar = document.getElementById('modeTabBar');
    if (tabBar) tabBar.style.display = tabs[id] ? '' : 'none';

    if (id === 'stepOfflineVariants') {
      this.syncStartFromPosBtn();
    }
  },

  syncStartFromPosBtn() {
    const startFromPosBtn = document.getElementById('startFromPosBtn');
    if (!startFromPosBtn) return;
    
    const isDraftChecked = ['draftModeToggleOffline', 'grasshopperToggleOffline'].some(id => document.getElementById(id)?.checked);
    
    const currentFen = boardToFen(board, turn, castling, enPassantSquare);
    const isDefaultPos = (currentFen === 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq -');
    
    let wKing = 0, bKing = 0;
    for (let r = 0; r < 8; r++) {
      for (let c = 0; c < 8; c++) {
        const p = board[r][c];
        if (p && p.type === 'K') {
          if (p.color === 'w') wKing++; else bKing++;
        }
      }
    }
    const hasInvalidKings = (wKing !== 1 || bKing !== 1);
    
    const opponent = turn === 'w' ? 'b' : 'w';
    const opponentInCheck = inCheck(opponent, board);
    
    const legalMoves = allLegalMoves(turn, board, enPassantSquare, castling);
    const isGameOver = (legalMoves.length === 0);
    
    if (isDraftChecked || isDefaultPos || hasInvalidKings || opponentInCheck || isGameOver) {
      startFromPosBtn.style.display = 'none';
    } else {
      startFromPosBtn.style.display = 'block';
    }
  },

  showClaimUsernameModal() {
    const modal = document.getElementById('claimModal');
    const input = document.getElementById('claimUsernameInput');
    const errEl = document.getElementById('claimError');
    if (modal) {
      modal.style.display = 'flex';
      if (input) input.value = '';
      if (errEl) errEl.textContent = '';
      if (input) setTimeout(() => input.focus(), 100);
    }
  },

  syncAuthUI() {
    const auth = window.auth;
    if (!auth) return;
    
    const display = document.getElementById('authUsernameDisplay');
    const signInBtn = document.getElementById('googleSignInBtn');
    const signOutBtn = document.getElementById('googleSignOutBtn');
    
    if (display) {
      display.textContent = auth.username || '';
    }
    
    const historyContainer = document.getElementById('gameHistoryContainer');
    if (historyContainer) historyContainer.style.display = 'block';

    const isSignedIn = auth.isAuthenticated;

    if (isSignedIn) {
      if (signInBtn) signInBtn.style.display = 'none';
      if (signOutBtn) signOutBtn.style.display = 'inline-flex';
    } else {
      if (signInBtn) signInBtn.style.display = 'inline-flex';
      if (signOutBtn) signOutBtn.style.display = 'none';
    }
  },

  setupMultiplayer() {
    const resetMulti = () => {
      window.multi.cleanupGame();
    };

    const bindBtn = (id, fn) => {
      const el = document.getElementById(id);
      if (el) el.addEventListener('click', fn);
    };

    bindBtn('modeOfflineBtn', () => {
      resetMulti();
      this.showStep('stepOfflineVariants');
      window.app.renderAll();
    });

    bindBtn('showGameHistoryBtn', () => {
      this.showStep('stepGameHistory');
      if (window.app && window.app.loadGameHistory) {
        window.app.loadGameHistory();
      }
    });

    bindBtn('modeTabComputerBtn', () => {
      this.showStep('stepComputer');
    });

    bindBtn('modeTabOnlineBtn', () => {
      this.showStep('stepMode');
      // Ready before the button is pressed: browsers only allow the Google window right after a click
      if (!window.auth.isAuthenticated) window.auth.loadFirebase().catch(() => {});
    });

    // -- Auth Bindings --------------------------------------------------------
    bindBtn('googleSignInBtn', () => {
      if (window.auth) window.auth.signInWithGoogle();
    });
    bindBtn('googleSignOutBtn', () => {
      if (window.auth) window.auth.signOut();
    });
    bindBtn('claimSubmitBtn', async () => {
      const input = document.getElementById('claimUsernameInput');
      const errEl = document.getElementById('claimError');
      if (!input || !errEl || !window.auth) return;
      
      const val = input.value.trim();
      const btn = document.getElementById('claimSubmitBtn');
      btn.disabled = true;
      errEl.textContent = '';
      
      const res = await window.auth.claimUsername(val);
      btn.disabled = false;
      if (res.success) {
        document.getElementById('claimModal').style.display = 'none';
      } else {
        errEl.textContent = res.message;
      }
    });

    // -- Lobby Events ---------------------------------------------------------

    // Audio Settings setup
    const soundToggle = document.getElementById('soundToggleBtn');
    if (soundToggle) {
      soundToggle.addEventListener('change', (e) => {
        window.audio.enabled = e.target.checked;
        if (window.audio.enabled) {
          window.audio.playSound('move');
        }
      });
    }

    const bestMoveToggle = document.getElementById('showBestMoveToggle');
    if (bestMoveToggle) {
      bestMoveToggle.addEventListener('change', () => {
        if (window.analysis) window.analysis.drawArrow();
      });
    }

    const evalBarToggle = document.getElementById('showEvalBarToggle');
    if (evalBarToggle) {
      evalBarToggle.addEventListener('change', () => {
        if (window.app) window.app.renderAll();
      });
    }

    const hintsToggle = document.getElementById('showHintsToggle');
    if (hintsToggle) {
      hintsToggle.addEventListener('change', () => {
        if (window.app) window.app.renderAll();
      });
    }

    for (const id of ['draftModeToggleOffline', 'grasshopperToggleOffline']) {
      document.getElementById(id)?.addEventListener('change', () => window.ui.syncStartFromPosBtn());
    }

    // Clock Select logic
    const clockSelOff = document.getElementById('clockSelectOffline');
    const customUIOff = document.getElementById('customClockUIOffline');
    if (clockSelOff && customUIOff) {
      clockSelOff.addEventListener('change', (e) => {
        customUIOff.style.display = e.target.value === 'custom' ? 'flex' : 'none';
      });
    }

    const clockSelLobby = document.getElementById('clockSelectLobby');
    const customUILobby = document.getElementById('customClockUILobby');
    if (clockSelLobby && customUILobby) {
      clockSelLobby.addEventListener('change', (e) => {
        customUILobby.style.display = e.target.value === 'custom' ? 'flex' : 'none';
      });
    }

    // Grid buttons sync helper
    const setupTCGrid = (gridId, selectId) => {
      const grid = document.getElementById(gridId);
      const sel = document.getElementById(selectId);
      if (!grid || !sel) return;
      
      const btns = grid.querySelectorAll('.tc-btn');
      btns.forEach(btn => {
        btn.addEventListener('click', () => {
          if (sel.disabled) return;
          btns.forEach(b => b.classList.remove('active'));
          btn.classList.add('active');
          sel.value = btn.dataset.val;
          sel.dispatchEvent(new Event('change'));
        });
      });

      sel.addEventListener('change', () => {
        btns.forEach(b => {
          if (b.dataset.val === sel.value) {
            b.classList.add('active');
          } else {
            b.classList.remove('active');
          }
        });
      });
    };

    setupTCGrid('tcGridOffline', 'clockSelectOffline');
    setupTCGrid('tcGridLobby', 'clockSelectLobby');
    setupTCGrid('tcGridBot', 'clockSelectBot');

    const copyCodeBtn = document.getElementById('copyCodeBtn');
    if (copyCodeBtn) {
      copyCodeBtn.addEventListener('click', () => {
        const textToCopy = document.getElementById('hostCodeValue').textContent;
        navigator.clipboard.writeText(textToCopy)
          .then(() => {
            copyCodeBtn.textContent = 'Copied!';
            setTimeout(() => copyCodeBtn.textContent = 'Copy Code', 2000);
          })
          .catch((err) => {
            console.error("Clipboard copy failed:", err);
            window.prompt("Copy failed or blocked by browser permissions. Please copy manually:", textToCopy);
          });
      });
    }

    // Color segmented control logic
    const segBtns = document.querySelectorAll('#lobbyColorSeg .segmented-btn');
    segBtns.forEach(btn => {
      btn.addEventListener('click', () => {
        segBtns.forEach(b => b.classList.remove('active'));
        btn.classList.add('active');
      });
    });

    bindBtn('sendChallengeBtn', () => {
      window.app.sendChallenge();
    });

    bindBtn('inviteLinkBtn', () => {
      window.app.openChallengeSetup('invite');
    });

    bindBtn('cancelWaitBtn', () => {
      window.app.cancelWaiting();
    });

    bindBtn('copyInviteBtn', () => {
      window.app.copyInvite();
    });

    bindBtn('shareInviteBtn', () => {
      window.app.shareInvite();
    });

    bindBtn('confirmChallengeSetupBtn', () => {
      window.app.confirmChallengeSetup();
    });

    bindBtn('cancelChallengeSetupBtn', () => {
      window.app.cancelChallengeSetup();
    });

    bindBtn('acceptChallengeBtn', () => {
      const p = window.app.pendingChallenge;
      if (p) window.app.acceptChallenge();
    });

    bindBtn('declineChallengeBtn', () => {
      window.app.declineChallenge();
    });

    bindBtn('acceptProposalBtn', () => {
      window.app.acceptProposal();
    });

    bindBtn('declineProposalBtn', () => {
      window.app.declineProposal();
    });

    // -- Variant Exclusivity Rules -------------------------------------------
    const setupVariantExclusivity = (hbId, conflictingIds) => {
      const hbToggle = document.getElementById(hbId);
      if (!hbToggle) return;
      
      const conflicts = conflictingIds.map(id => document.getElementById(id)).filter(Boolean);
      
      hbToggle.addEventListener('change', (e) => {
        if (e.target.checked) {
          conflicts.forEach(el => {
            el.checked = false;
            el.dispatchEvent(new Event('change'));
          });
        }
      });
      
      conflicts.forEach(el => {
        el.addEventListener('change', (e) => {
          if (e.target.checked) {
            hbToggle.checked = false;
            hbToggle.dispatchEvent(new Event('change'));
          }
        });
      });
    };

    // Online variants: only Hand and Brain is mutually exclusive with the others.
    setupVariantExclusivity('handAndBrainToggle', [
      'diceChessToggle',
      'identityTheftToggle',
      'fogOfWarToggle'
    ]);

    // Offline variants mutual exclusivity
    setupVariantExclusivity('handAndBrainToggleOffline', [
      'diceChessToggleOffline',
      'identityTheftToggleOffline'
    ]);

    // Hidden Queen goes with Chess960 and Grasshopper only, Grasshopper with Hidden Queen only
    for (const end of ['', 'Offline']) {
      const others = ['diceChessToggle', 'fogOfWarToggle', 'draftModeToggle', 'identityTheftToggle', 'handAndBrainToggle'].map(id => id + end);
      setupVariantExclusivity('hiddenQueenToggle' + end, others);
      setupVariantExclusivity('grasshopperToggle' + end, [...others, 'chess960Toggle' + end]);
    }
  }
};

