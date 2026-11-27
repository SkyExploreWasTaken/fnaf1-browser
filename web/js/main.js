// Boot + fixed-timestep loop. Game logic always advances in whole 1/60 s ticks;
// the speed multiplier only changes how many ticks run per real second.
'use strict';

const Clock = {
  speed: 1,
  paused: false,
  acc: 0,
  maxTicksPerFrame: 160,
  stepRequests: 0,
};

async function boot() {
  const canvas = document.getElementById('screen');
  const status = document.getElementById('status');
  status.textContent = 'Loading game data…';
  const data = await fetch('data/game.json').then(r => r.json());
  status.textContent = 'Click to start';
  document.getElementById('start').classList.add('ready');

  await new Promise(res => document.getElementById('start').addEventListener('click', res, { once: true }));
  document.getElementById('start').remove();

  const game = new Fusion.Game(data, canvas);
  window.game = game;
  window.Clock = Clock;
  installInput(game, canvas);
  Overlay.install(game, Clock);
  // ?frame=N starts at frame index N (debugging aid; normal play starts at 0)
  const startFrame = Number(new URLSearchParams(location.search).get('frame') || 0);
  await game.gotoFrame(startFrame);

  let last = performance.now();
  function frame(now) {
    const dt = Math.min(0.25, (now - last) / 1000);
    last = now;
    if (!Clock.paused) {
      Clock.acc += dt * Fusion.FPS * Clock.speed;
      let n = 0;
      while (Clock.acc >= 1 && n < Clock.maxTicksPerFrame) { game.tick(); Clock.acc -= 1; n++; }
      if (n >= Clock.maxTicksPerFrame) Clock.acc = 0;   // can't keep up: drop the backlog
    } else {
      Clock.acc = 0;
      while (Clock.stepRequests > 0) { game.tick(); Clock.stepRequests--; }
    }
    game.render();
    Overlay.update();
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
}

function installInput(game, canvas) {
  const toGame = (e) => {
    const r = canvas.getBoundingClientRect();
    game.mouse.x = (e.clientX - r.left) * Fusion.SCREEN_W / r.width;
    game.mouse.y = (e.clientY - r.top) * Fusion.SCREEN_H / r.height;
  };
  canvas.addEventListener('mousemove', toGame);
  canvas.addEventListener('mousedown', (e) => {
    toGame(e);
    if (Clock.paused) return;
    game.mouseDown(e.button, e.detail >= 2);
    e.preventDefault();
  });
  canvas.addEventListener('contextmenu', e => e.preventDefault());
  window.addEventListener('keydown', (e) => {
    if (Overlay.handleKey(e)) { e.preventDefault(); return; }
    if (Clock.paused) return;
    game.keyDown(e.keyCode);
    if ([13, 32, 37, 38, 39, 40].includes(e.keyCode)) e.preventDefault();
  });
  window.addEventListener('keyup', (e) => game.keyUp(e.keyCode));
  window.addEventListener('blur', () => game.keysDown.clear());
}

boot().catch(err => {
  console.error(err);
  document.getElementById('status').textContent = 'Failed to start: ' + err;
});
