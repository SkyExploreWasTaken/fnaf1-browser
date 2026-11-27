// Speed-control overlay (separate DOM layer above the canvas). Tab toggles it.
'use strict';

const Overlay = (() => {
  const MIN = 0.1, MAX = 8;
  const PRESETS = [0.25, 0.5, 1, 2, 4];
  let game, clock, root, slider, label, readout, pauseBtn;

  // slider is logarithmic so 0.1x..8x is usable
  const toSlider = (s) => Math.round(Math.log(s / MIN) / Math.log(MAX / MIN) * 1000);
  const fromSlider = (v) => MIN * Math.pow(MAX / MIN, v / 1000);

  function setSpeed(s) {
    s = Math.max(MIN, Math.min(MAX, Math.round(s * 100) / 100));
    clock.speed = s;
    game.audio.setRate(s);
    slider.value = toSlider(s);
    label.textContent = s.toFixed(2) + '×';
    root.querySelectorAll('[data-preset]').forEach(b => b.classList.toggle('on', Number(b.dataset.preset) === s));
  }

  function setPaused(p) {
    clock.paused = p;
    pauseBtn.textContent = p ? '▶ Resume' : '❚❚ Pause';
    if (p) game.audio.ctx.suspend(); else game.audio.ctx.resume();
  }

  function step() {
    if (!clock.paused) setPaused(true);
    clock.stepRequests++;
  }

  function install(g, c) {
    game = g; clock = c;
    root = document.getElementById('overlay');
    root.innerHTML = `
      <div class="row"><b>Game speed</b><span id="ov-label">1.00×</span></div>
      <input id="ov-slider" type="range" min="0" max="1000" step="1">
      <div class="row presets">${PRESETS.map(p => `<button data-preset="${p}">${p}×</button>`).join('')}</div>
      <div class="row"><button id="ov-pause">❚❚ Pause</button><button id="ov-step">Step 1 tick</button></div>
      <div id="ov-readout"></div>
      <div class="hint">Tab: show/hide · [ ] slower/faster · \\ reset 1× · P pause · . step</div>`;
    slider = root.querySelector('#ov-slider');
    label = root.querySelector('#ov-label');
    readout = root.querySelector('#ov-readout');
    pauseBtn = root.querySelector('#ov-pause');
    slider.addEventListener('input', () => setSpeed(fromSlider(Number(slider.value))));
    root.querySelectorAll('[data-preset]').forEach(b => b.addEventListener('click', () => setSpeed(Number(b.dataset.preset))));
    pauseBtn.addEventListener('click', () => setPaused(!clock.paused));
    root.querySelector('#ov-step').addEventListener('click', step);
    // keep overlay clicks/keys away from the game
    root.addEventListener('mousedown', e => e.stopPropagation());
    root.addEventListener('keydown', e => { if (e.key !== 'Tab') e.stopPropagation(); });
    setSpeed(1);
  }

  function handleKey(e) {
    if (e.key === 'Tab') { root.classList.toggle('hidden'); return true; }
    if (e.key === '[') { setSpeed(clock.speed / 1.25); return true; }
    if (e.key === ']') { setSpeed(clock.speed * 1.25); return true; }
    if (e.key === '\\') { setSpeed(1); return true; }
    if (e.key === 'p' || e.key === 'P') { setPaused(!clock.paused); return true; }
    if (e.key === '.' && clock.paused) { step(); return true; }
    return false;
  }

  function counter(name) {
    const F = game.frame;
    if (!F) return null;
    const i = F.instances.find(x => x.info.name === name && x.type === 7);
    return i ? i.value : null;
  }

  function update() {
    if (!readout || root.classList.contains('hidden')) return;
    const F = game.frame;
    let s = '';
    if (F) {
      const t = F.timer / 1000;
      s += `Frame: ${F.data.name}<br>Frame timer: ${Math.floor(t / 60)}:${(t % 60).toFixed(1).padStart(4, '0')}`;
      const hour = counter('time of day');
      if (hour !== null && F.data.name === 'Frame 1') {
        const night = counter('night number');
        s += `<br>Night ${night} · ${hour === 0 ? 12 : hour} AM`;
        const power = counter('power left');
        if (power !== null) s += ` · Power ${Math.floor(power / 10)}%`;
      }
    }
    s += `<br>Tick: ${game.totalTicks}${clock.paused ? ' (paused)' : ''}`;
    readout.innerHTML = s;
  }

  return { install, handleKey, update };
})();
