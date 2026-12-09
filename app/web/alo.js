/* ALO, the money robot: blinks, looks around, dances when money comes in,
   gets sad and shows his empty wallet when it goes out, cheers at milestones. */
const Alo = (() => {
  'use strict';
  let el = null, bubble = null, face = 'happy', override = null, overrideUntil = 0, overrideTimer = 0, bubbleTimer = 0, moodTimer = 0;
  let enabled = true;
  const timers = {};

  function mount(node, bubbleNode) {
    el = node; bubble = bubbleNode;
    loopBlink();
    loopLook();
    el.addEventListener('mouseenter', () => { if (!busy()) { hop(); flash('wink', 900); } });
  }
  /** Moves ALO (and his speech bubble) into another spot on the page. */
  function moveTo(slot) {
    if (!el || !slot || el.parentNode === slot) return;
    slot.appendChild(el);
    if (bubble) slot.appendChild(bubble);
  }
  const busy = () => el && (el.classList.contains('dance') || el.classList.contains('sulk') || el.classList.contains('cheer'));

  function setFace(f) { face = f; apply(); }
  function flash(f, ms) {
    override = f; overrideUntil = Date.now() + ms;
    clearTimeout(overrideTimer);
    overrideTimer = setTimeout(apply, ms + 20);
    apply();
  }
  function apply() {
    if (!el) return;
    const f = override && Date.now() < overrideUntil ? override : face;
    if (el.dataset.face !== f) el.dataset.face = f;
  }
  function once(cls, ms) {
    if (!el) return;
    el.classList.remove(cls);
    void el.offsetWidth;
    el.classList.add(cls);
    clearTimeout(timers[cls]);
    timers[cls] = setTimeout(() => el.classList.remove(cls), ms);
  }
  function blink() {
    if (!el) return;
    const f = el.dataset.face;
    if (f === 'joy' || f === 'sleep' || f === 'sad') return;
    once('blink', 140);
  }
  function loopBlink() {
    setTimeout(() => { blink(); if (Math.random() < 0.22) setTimeout(blink, 280); loopBlink(); }, 2300 + Math.random() * 3600);
  }
  function look(x, y) { if (el) { el.style.setProperty('--look-x', x + 'px'); el.style.setProperty('--look-y', y + 'px'); } }
  function loopLook() {
    setTimeout(() => {
      if (!busy()) {
        const r = Math.random();
        if (r < 0.4) look(0, 0); else if (r < 0.6) look(-9, 0); else if (r < 0.8) look(9, -1); else look(0, 7);
      }
      loopLook();
    }, 1600 + Math.random() * 2600);
  }

  function say(text, ms = 4200) {
    if (!bubble || !text) return;
    bubble.textContent = text;
    bubble.classList.remove('show'); void bubble.offsetWidth; bubble.classList.add('show');
    clearTimeout(bubbleTimer);
    bubbleTimer = setTimeout(() => bubble.classList.remove('show'), ms);
  }

  function particles(kind, n) {
    if (!el) return;
    const layer = el.querySelector('.alo-fx');
    if (!layer) return;
    const set = kind === 'money' ? ['💵', '🪙', '💰', '💸', '✨'] : kind === 'notes' ? ['♪', '♫', '♬'] : ['💨'];
    for (let i = 0; i < n; i++) {
      const s = document.createElement('i');
      s.className = 'p ' + kind;
      s.textContent = set[Math.floor(Math.random() * set.length)];
      s.style.left = (8 + Math.random() * 84) + '%';
      s.style.setProperty('--dx', (Math.random() * 80 - 40) + 'px');
      s.style.animationDelay = (Math.random() * 0.9) + 's';
      s.style.fontSize = (14 + Math.random() * 14) + 'px';
      layer.appendChild(s);
      setTimeout(() => s.remove(), 2900);
    }
  }

  function mood(cls, faceName, ms) {
    if (!el) return;
    ['dance', 'sulk', 'cheer', 'wallet'].forEach((c) => el.classList.remove(c));
    void el.offsetWidth;
    el.classList.add(...cls);
    flash(faceName, ms);
    clearTimeout(moodTimer);
    moodTimer = setTimeout(() => cls.forEach((c) => el.classList.remove(c)), ms);
  }

  /** Money came in: happy dance with flying cash. */
  function income(amountText, big) {
    if (!enabled || !el) return;
    mood(['dance'], 'joy', big ? 3600 : 2600);
    particles('money', big ? 16 : 9);
    particles('notes', 5);
    say(pick(big ? INCOME_BIG : INCOME).replace('{a}', amountText));
  }
  /** Money went out: sad face, a tear, and his empty wallet. */
  function expense(amountText, what, big) {
    if (!enabled || !el) return;
    mood(['sulk', 'wallet'], big ? 'sad' : 'worried', big ? 3800 : 3000);
    if (big) particles('dust', 3);
    say(pick(big ? EXPENSE_BIG : EXPENSE).replace('{a}', amountText).replace('{w}', what || 'that'));
  }
  /** New net-worth milestone. */
  function celebrate(text) {
    if (!enabled || !el) return;
    mood(['cheer'], 'joy', 2200);
    particles('money', 18);
    say(text, 6000);
  }
  function hop() { once('hop', 500); }
  function think(on) { if (el) { el.classList.toggle('thinking', !!on); if (on) look(8, -6); } }

  const pick = (a) => a[Math.floor(Math.random() * a.length)];
  const INCOME = ['Cha-ching! {a} just landed 💸', 'Money in! +{a}. I\'m dancing! 🕺', 'Ooh, {a}! My wallet feels heavier!', '+{a}! Look at us go!'];
  const INCOME_BIG = ['WOW! +{a}! This calls for a dance party! 🎉', '{a}?! I need a bigger wallet! 💰', 'Big money! +{a}! Best day ever!'];
  const EXPENSE = ['Ouch… {a} on {w}. My wallet sighs.', '{a} gone. I\'ll be okay… probably. 🥲', 'There goes {a}. Was {w} worth it?', 'Hmm, {a} on {w}. Noted!'];
  const EXPENSE_BIG = ['{a}?! My wallet is EMPTY! 😭', 'Whoa, {a} on {w}… I need to sit down.', '{a}… even the moths left my wallet. 🦋'];

  return {
    mount, moveTo, setFace, flash, blink, look, say, hop, think, income, expense, celebrate,
    setEnabled: (v) => { enabled = !!v; },
    wave: () => { hop(); flash('wink', 1200); },
  };
})();
