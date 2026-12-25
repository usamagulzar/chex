// --- WAITING FOR A FRIEND: CHALLENGES AND INVITE LINKS ----------------------------
// The screens around them. The Firebase side is in multiplayer.js.
Object.assign(window.app, {
  showWaiting({ title, text, url = '' }) {
    document.getElementById('waitTitle').textContent = title;
    document.getElementById('waitText').textContent = text;
    document.getElementById('waitLink').hidden = !url;
    document.getElementById('inviteUrl').value = url;
    document.getElementById('shareInviteBtn').style.display = navigator.share ? '' : 'none';
    window.ui.showStep('stepChallengeWait');
  },

  // Back to the Online tab, if the waiting screen is up
  leaveWaiting() {
    const waiting = document.getElementById('stepChallengeWait').style.display === 'block';
    if (waiting) window.ui.showStep('stepMode');
  },

  cancelWaiting() {
    multi.cancelChallenge();
    multi.cancelInvite();
    const sendBtn = document.getElementById('sendChallengeBtn');
    sendBtn.disabled = false;
    sendBtn.textContent = 'Send Challenge';
    this.leaveWaiting();
  },

  describeGame(variants, clock) {
    const names = [['diceChessEnabled', 'Dice Chess'], ['fogOfWarEnabled', 'Fog of War'], ['draftEnabled', 'Draft Mode'],
      ['identityTheftEnabled', 'Identity Theft'], ['handAndBrainEnabled', 'Hand and Brain'], ['chess960Enabled', 'Chess960']]
      .filter(([key]) => variants[key]).map(([, name]) => name);
    const span = s => (s % 60 === 0 ? `${s / 60} min` : `${s} sec`);
    let time = 'no time limit';
    if (clock.wTime || clock.bTime) {
      time = clock.wTime === clock.bTime ? span(clock.wTime) : `White ${span(clock.wTime)}, Black ${span(clock.bTime)}`;
      if (clock.wInc || clock.bInc) time += clock.wInc === clock.bInc ? ` + ${clock.wInc} sec a move` : ` + ${clock.wInc}/${clock.bInc} sec a move`;
    }
    return `${names.join(' + ') || 'Standard chess'}, ${time}`;
  },

  // --- Host ---
  async createInvite() {
    document.getElementById('challengeSetupOv').classList.remove('show');
    const variants = this.readLobbyVariants(), clock = this.readClockConfig('Lobby');
    const color = document.querySelector('#lobbyColorSeg .segmented-btn.active').dataset.color;
    const btn = document.getElementById('inviteLinkBtn');
    btn.disabled = true;
    try {
      this.showInvite(await multi.createInvite(variants, color, clock, this.describeGame(variants, clock)));
    } catch (err) {
      console.error('Failed to create invite:', err);
      alert("Couldn't create the link. Check your connection and try again.");
    }
    btn.disabled = false;
  },

  showInvite(invite) {
    this.showWaiting({
      title: 'Send this link to a friend',
      text: `${invite.summary}. The game starts when they join. Keep this page open.`,
      url: invite.url
    });
  },

  async copyInvite() {
    const input = document.getElementById('inviteUrl');
    try {
      await navigator.clipboard.writeText(input.value);
      alert('Link copied.');
    } catch (e) {
      input.focus();
      input.select();
      alert('Press Ctrl+C (or hold the link) to copy it.');
    }
  },

  shareInvite() {
    navigator.share({ title: 'Chex', text: 'Play chess with me on Chex', url: document.getElementById('inviteUrl').value }).catch(() => {});
  },

  // --- On page load: open someone's invite, or keep waiting on my own after a refresh ---
  async handleInviteOnLoad() {
    const params = new URLSearchParams(location.search);
    let id = params.get('invite');
    const mine = sessionStorage.getItem('chex_invite');
    if (!id && !mine) return;
    if (id) history.replaceState(null, '', location.pathname);
    if (id && mine && mine.includes(`"${id}"`)) id = null;   // I opened my own link: same as a refresh
    if (multi.active) return;   // an online game was just resumed

    // Firebase may still be restoring a signed-in account
    for (let i = 0; i < 40 && !window.auth.googleUID; i++) await new Promise(r => setTimeout(r, 250));

    if (!id) {
      try {
        const invite = JSON.parse(mine);
        if (await multi.readInvite(invite.id)) { multi.watchInvite(invite); this.showInvite(invite); }
        else sessionStorage.removeItem('chex_invite');
      } catch (e) { sessionStorage.removeItem('chex_invite'); }
      return;
    }
    if (!/^[A-Za-z0-9]{10,40}$/.test(id)) { alert("That invite link isn't complete. Ask your friend to send it again."); return; }

    let invite;
    try { invite = await multi.readInvite(id); }
    catch (err) {
      console.error('Failed to open invite:', err);
      alert("Couldn't open the invite. Check your connection and open the link again.");
      return;
    }
    if (!invite) { alert('This invite has been used or taken back. Ask your friend for a new link.'); return; }
    if (invite.sender === multi.peerId) { alert("That's your own invite link. Send it to a friend."); return; }

    const host = invite.sender.charAt(0).toUpperCase() + invite.sender.slice(1);
    const myColor = { w: 'b', b: 'w', random: 'random' }[invite.colorReq];
    const side = { w: 'You play White.', b: 'You play Black.', random: 'Colours are random.' }[myColor];
    const join = await window.ui.confirm(`${this.describeGame(invite.variants, invite.clockConfig)}. ${side}`,
      { title: `Play ${host}?`, ok: 'Join game', cancel: 'Not now' });
    if (!join || multi.active) return;
    this.showWaiting({ title: `Joining ${host}`, text: 'The game starts as soon as their page answers.' });
    this.sendChallengeOrExplain(invite.sender, { ...invite.variants, inviteId: id }, myColor, invite.clockConfig,
      { waitMs: 60000, noAnswer: `${host} isn't on the page any more. Ask them to open Chex and send a new link.` });
  }
});
