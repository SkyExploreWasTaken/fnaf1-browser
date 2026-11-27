// Minimal Clickteam Fusion 2.5 runtime: interprets the event lists dumped by tools/extract_mfa.py.
// Logic runs in fixed 1/60 s ticks driven from main.js (see Game.tick()).
'use strict';

const FPS = 60;
const SCREEN_W = 1280, SCREEN_H = 720;
const NUM_CHANNELS = 48;

// ---------------------------------------------------------------- assets
class Assets {
  constructor(app) {
    this.app = app;
    this.images = new Map();   // handle -> {img, info, mask}
    this.sounds = new Map();   // handle -> Promise<AudioBuffer>
    this.audioCtx = null;
  }
  imageInfo(h) { return this.app.images[h]; }
  loadImage(h) {
    let e = this.images.get(h);
    if (e) return e.promise;
    const img = new Image();
    e = { img, info: this.app.images[h], mask: null, loaded: false };
    e.promise = new Promise(res => {
      img.onload = () => { e.loaded = true; res(); };
      img.onerror = () => { console.warn('image failed', h); res(); };
    });
    img.src = `assets/images/${h}.png`;
    this.images.set(h, e);
    return e.promise;
  }
  image(h) { const e = this.images.get(h); return e && e.loaded ? e : null; }
  mask(h) {
    const e = this.image(h);
    if (!e) return null;
    if (!e.mask) {
      const c = document.createElement('canvas');
      c.width = e.img.width; c.height = e.img.height;
      const g = c.getContext('2d', { willReadFrequently: true });
      g.drawImage(e.img, 0, 0);
      const d = g.getImageData(0, 0, c.width, c.height).data;
      const m = new Uint8Array(c.width * c.height);
      for (let i = 0, j = 3; i < m.length; i++, j += 4) m[i] = d[j] > 0 ? 1 : 0;
      e.mask = m;
    }
    return e.mask;
  }
  loadSound(name) {
    let p = this.sounds.get(name);
    if (p) return p;
    p = fetch(`assets/sounds/${encodeURIComponent(name)}.wav`)
      .then(r => r.arrayBuffer())
      .then(b => this.audioCtx.decodeAudioData(b))
      .catch(err => { console.warn('sound failed', name, err); return null; });
    this.sounds.set(name, p);
    return p;
  }
}

// ---------------------------------------------------------------- audio
class Audio {
  constructor(assets) {
    this.assets = assets;
    this.ctx = new (window.AudioContext || window.webkitAudioContext)();
    assets.audioCtx = this.ctx;
    this.master = this.ctx.createGain();
    this.master.connect(this.ctx.destination);
    // ?mute=1 silences all output (used for automated testing)
    if (new URLSearchParams(location.search).get('mute')) this.master.gain.value = 0;
    this.channels = [];
    for (let i = 0; i <= NUM_CHANNELS; i++) {
      const gain = this.ctx.createGain();
      gain.connect(this.master);
      this.channels.push({ gain, volume: 100, src: null, token: 0 });
    }
    this.rate = 1;
  }
  setRate(r) {
    this.rate = r;
    for (const ch of this.channels) if (ch.src) ch.src.playbackRate.value = r;
  }
  stopChannel(n) {
    const ch = this.channels[n];
    if (!ch) return;
    ch.token++;
    if (ch.src) { try { ch.src.onended = null; ch.src.stop(); } catch (e) { /* already stopped */ } ch.src = null; }
  }
  stopAll() { for (let i = 0; i < this.channels.length; i++) this.stopChannel(i); }
  // loops: 1 = once, 0 = forever, n = n times
  play(name, chan, loops = 1) {
    const ch = this.channels[chan];
    if (!ch) return;
    this.stopChannel(chan);
    const token = ch.token;
    this.assets.loadSound(name).then(buf => {
      if (!buf || ch.token !== token) return;
      let left = loops;
      const start = () => {
        const s = this.ctx.createBufferSource();
        s.buffer = buf;
        s.playbackRate.value = this.rate;
        if (loops === 0) s.loop = true;
        s.connect(ch.gain);
        s.onended = () => {
          if (ch.token !== token || ch.src !== s) return;
          ch.src = null;
          if (loops > 1 && --left > 0) start();
        };
        ch.src = s;
        s.start();
      };
      start();
    });
  }
  setVolume(chan, v) {
    const ch = this.channels[chan];
    if (!ch) return;
    ch.volume = Math.max(0, Math.min(100, v));
    ch.gain.gain.value = ch.volume / 100;
  }
}

// ---------------------------------------------------------------- instances
let nextInstId = 1;
class Inst {
  constructor(frame, info, x, y, layer) {
    this.id = nextInstId++;
    this.frame = frame;
    this.info = info;
    this.oi = info.handle;
    this.type = info.type;
    this.x = x; this.y = y; this.layer = layer;
    this.visible = info.type < 2 ? true : !!(info.newObjectFlags & 8);
    this.values = new Array(26).fill(0);
    (info.values || []).forEach((v, i) => { this.values[i] = v; });
    this.dead = false;
    this.ink = info.inkEffect || 0;
    // blend coefficient 0 (opaque) .. 255 (invisible)
    this.blend = this.ink === 1 ? Math.min(255, Math.round((info.inkParam & 0xff) * 255 / 128)) : 0;
    this.scrollIndependent = !!(info.objectFlags & 0x800);
    if (info.type === 2) {
      this.anim = 0; this.animFrame = 0; this.animCounter = 0; this.animOver = false;
      this.animEnded = -1; this.repeatsLeft = 0;
      this.setAnim(this.firstAnim(), true);
    } else if (info.type === 7) {
      this.value = info.value;
    }
  }
  firstAnim() {
    const a = this.info.animations;
    for (let i = 0; i < a.length; i++) if (a[i].dirs.length) return i;
    return 0;
  }
  dir(anim = this.anim) {
    const a = this.info.animations[anim];
    if (!a || !a.dirs.length) return null;
    return a.dirs.find(d => d.index === 0) || a.dirs[0];
  }
  setAnim(n, force) {
    if (!force && n === this.anim) return;
    const a = this.info.animations[n];
    if (!a || !a.dirs.length) return;   // Fusion ignores missing animations
    this.anim = n; this.animFrame = 0; this.animCounter = 0; this.animOver = false;
    const d = this.dir();
    this.repeatsLeft = d.repeat;
  }
  updateAnim() {
    this.animEnded = -1;
    if (this.type !== 2 || this.animOver) return;
    const d = this.dir();
    if (!d || d.frames.length === 0) return;
    const speed = d.minSpeed;
    if (d.frames.length === 1 && d.repeat !== 0) {
      // single-frame non looping animation ends after one "frame"
    }
    if (speed <= 0) return;
    this.animCounter += speed;
    while (this.animCounter >= 100) {
      this.animCounter -= 100;
      if (this.animFrame + 1 < d.frames.length) {
        this.animFrame++;
      } else if (d.repeat === 0) {
        this.animFrame = Math.min(d.backTo, d.frames.length - 1);
      } else if (--this.repeatsLeft > 0) {
        this.animFrame = Math.min(d.backTo, d.frames.length - 1);
      } else {
        this.animOver = true;
        this.animEnded = this.anim;
        this.animCounter = 0;
        break;
      }
    }
  }
  imageHandle() {
    if (this.type === 2) {
      const d = this.dir();
      return d ? d.frames[Math.min(this.animFrame, d.frames.length - 1)] : -1;
    }
    if (this.type === 1) return this.info.image;
    return -1;
  }
  // bounding box in frame coordinates
  rect(assets) {
    const h = this.imageHandle();
    if (h < 0) {
      const w = this.info.width || 1, hh = this.info.height || 1;
      return { x: this.x, y: this.y, w, h: hh, img: -1 };
    }
    const ii = assets.imageInfo(h);
    return { x: this.x - ii.hx, y: this.y - ii.hy, w: ii.w, h: ii.h, img: h };
  }
}

// ---------------------------------------------------------------- expressions
function cmp(a, b, c) {
  switch (c) {
    case 0: return a === b || a == b;
    case 1: return a != b;
    case 2: return a <= b;
    case 3: return a < b;
    case 4: return a >= b;
    case 5: return a > b;
  }
  return false;
}

function intOp(v) { return Number.isInteger(v) ? v | 0 : v; }

// ---------------------------------------------------------------- frame
class Frame {
  constructor(game, index) {
    this.game = game;
    this.index = index;
    this.data = game.data.frames[index];
    this.objects = new Map(this.data.objects.map(o => [o.handle, o]));
    // events refer to EvOb handles; map to object handles
    this.evObj = new Map(this.data.events.objects.map(o => [o.handle, o.itemHandle ?? o.handle]));
    this.layers = this.data.layers;
    this.instances = [];            // z ordered
    this.loopCount = 0;
    this.timer = 0;
    this.timerDelta = 0;
    this.scrollX = 0; this.scrollY = 0;
    this.groups = this.data.events.groups.map((g, i) => this.prepGroup(g, i));
    for (const inst of this.data.instances) {
      if (inst.parentType !== 0) continue;     // only created by events
      const info = this.objects.get(inst.item);
      if (!info) continue;
      const obj = new Inst(this, info, inst.x, inst.y, inst.layer);
      // global objects keep their counter / alterable values between frames
      const saved = (info.flags & 4) && game.globals.get(info.handle);
      if (saved) { if ('value' in saved) obj.value = saved.value; obj.values = saved.values.slice(); }
      this.instances.push(obj);
    }
  }

  saveGlobals() {
    for (const i of this.instances) {
      if (i.dead || !(i.info.flags & 4)) continue;
      if (this.game.globals.has(i.oi) && this.game.globals.get(i.oi)._frame === this) continue;
      this.game.globals.set(i.oi, { value: i.value, values: i.values.slice(), _frame: this });
    }
  }
  oiOf(evHandle) { return this.evObj.has(evHandle) ? this.evObj.get(evHandle) : evHandle; }

  prepGroup(g, index) {
    const grp = { g, index, lastTrue: -10, trigger: null, notAlways: false };
    for (const c of g.conds) {
      c.state = {};
      if (c.ot === -6 && c.num === -1) grp.trigger = 'key';
      if (c.ot === -6 && (c.num === -5 || c.num === -7)) grp.trigger = 'click';
      if (c.ot === -1 && c.num === -7) grp.notAlways = true;
      if (c.ot === -4 && c.num === -8) c.state.left = c.params[0].timer;
    }
    return grp;
  }

  instancesOf(oi) { return this.instances.filter(i => i.oi === oi && !i.dead); }

  scrollMax() { return Math.max(0, this.data.width - SCREEN_W); }

  screenPos(inst) {
    if (inst.scrollIndependent) return [inst.x, inst.y];
    const L = this.layers[inst.layer] || { xCoef: 1, yCoef: 1 };
    return [inst.x - this.scrollX * L.xCoef, inst.y - this.scrollY * L.yCoef];
  }
}

// ---------------------------------------------------------------- game
class Game {
  constructor(data, canvas) {
    this.data = data;
    this.app = data.app;
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.assets = new Assets(this.app);
    this.audio = new Audio(this.assets);
    this.storage = new IniStore();
    this.frame = null;
    this.frameIndex = -1;
    this.pendingFrame = null;
    this.fade = null;        // {dir:'in'|'out', t, dur, color, then}
    this.keysDown = new Set();
    this.inputQueue = [];
    this.mouse = { x: 0, y: 0 };
    this.loading = false;
    this.ended = false;
    this.totalTicks = 0;
    this.persp = null;
    this.globals = new Map();   // global object handle -> saved state
  }

  // ------------------------------------------------ frame switching
  frameByHandle(h) { return this.data.frames.findIndex(f => f.handle === h); }

  async gotoFrame(index) {
    if (index < 0 || index >= this.data.frames.length) { this.endApplication(); return; }
    this.loading = true;
    const fd = this.data.frames[index];
    await this.preloadFrame(fd);
    this.frame = new Frame(this, index);
    this.frameIndex = index;
    this.loading = false;
    this.inputQueue.length = 0;
    if (fd.fadeIn) this.fade = { dir: 'in', t: 0, dur: Math.max(1, fd.fadeIn.duration), color: fd.fadeIn.color };
    else this.fade = null;
  }

  preloadFrame(fd) {
    const imgs = new Set(), snds = new Set();
    for (const o of fd.objects) {
      if (o.type === 1) imgs.add(o.image);
      if (o.type === 0 && o.shape && o.shape.image != null) imgs.add(o.shape.image);
      if (o.animations) for (const a of o.animations) for (const d of a.dirs) d.frames.forEach(f => imgs.add(f));
      if (o.images) o.images.forEach(f => imgs.add(f));
    }
    for (const g of fd.events.groups)
      for (const c of [...g.conds, ...g.acts])
        for (const p of c.params) if (p.code === 6) snds.add(p.name);
    const ps = [...imgs].filter(h => this.app.images[h]).map(h => this.assets.loadImage(h));
    for (const h of snds) this.assets.loadSound(h);  // don't block on audio
    return Promise.all(ps);
  }

  requestFrame(index) {
    if (this.pendingFrame !== null) return;
    this.pendingFrame = index;
  }

  endApplication() {
    this.ended = true;
    this.audio.stopAll();
  }

  // ------------------------------------------------ input (called from DOM handlers)
  keyDown(code) {
    if (!this.keysDown.has(code)) this.inputQueue.push({ type: 'key', code });
    this.keysDown.add(code);
  }
  keyUp(code) { this.keysDown.delete(code); }
  mouseDown(button, double) { this.inputQueue.push({ type: 'click', button, double }); }

  // ------------------------------------------------ main tick (1/60 s of game time)
  tick() {
    this.totalTicks++;
    if (this.ended || this.loading || !this.frame) return;
    const F = this.frame;
    if (this.fade) {
      this.fade.t += 1000 / FPS;
      if (this.fade.t >= this.fade.dur) {
        const f = this.fade;
        this.fade = null;
        if (f.dir === 'out') { this.switchNow(f.target); return; }
      } else return;   // no events during transitions
    }
    F.timerDelta = Math.floor((F.loopCount + 1) * 1000 / FPS) - Math.floor(F.loopCount * 1000 / FPS);
    if (F.loopCount > 0) F.timer += F.timerDelta;

    // animations
    for (const inst of F.instances) if (!inst.dead) inst.updateAnim();

    // triggered input events
    const queue = this.inputQueue.splice(0);
    for (const ev of queue) {
      this.curInput = ev;
      for (const grp of F.groups) if (grp.trigger === ev.type) this.runGroup(F, grp);
    }
    this.curInput = null;

    // main event pass
    for (const grp of F.groups) {
      if (grp.trigger) continue;
      this.runGroup(F, grp);
    }

    F.instances = F.instances.filter(i => !i.dead);
    F.loopCount++;

    if (this.pendingFrame !== null) {
      const target = this.pendingFrame;
      this.pendingFrame = null;
      const fo = F.data.fadeOut;
      if (target >= 0 && fo) this.fade = { dir: 'out', t: 0, dur: Math.max(1, fo.duration), color: fo.color, target };
      else this.switchNow(target);
    }
  }

  switchNow(target) {
    if (this.frame) this.frame.saveGlobals();
    if (target === -2) { this.endApplication(); return; }
    this.frame = null;
    this.gotoFrame(target);
  }

  // ------------------------------------------------ event evaluation
  runGroup(F, grp) {
    const sol = new Map();      // oi -> selected instances
    const g = grp.g;
    for (const c of g.conds) {
      if (!this.evalCond(F, c, sol)) return;
    }
    if (grp.notAlways) {
      const prev = grp.lastTrue;
      grp.lastTrue = F.loopCount;
      if (prev === F.loopCount - 1 || prev === F.loopCount) return;
    }
    for (const a of g.acts) this.doAction(F, a, sol);
  }

  select(F, sol, oi) {
    if (sol.has(oi)) return sol.get(oi);
    return F.instancesOf(oi);
  }

  filterObj(F, c, sol, pred) {
    const oi = F.oiOf(c.oi);
    const neg = !!(c.otherFlags & 1);
    const cand = this.select(F, sol, oi);
    const keep = cand.filter(i => !!pred(i) !== neg);
    sol.set(oi, keep);
    return keep.length > 0;
  }

  evalCond(F, c, sol) {
    const neg = !!(c.otherFlags & 1);
    const P = c.params;
    const res = this.evalCondRaw(F, c, sol, P);
    if (c.ot >= 2 || res === null) return res === null ? true : res;  // object conds handle NOT themselves
    return neg ? !res : res;
  }

  evalCondRaw(F, c, sol, P) {
    switch (c.ot) {
      case -1:
        switch (c.num) {
          case -1: return true;                       // Always
          case -2: return false;                      // Never
          case -3: return cmp(this.evalParam(F, P[0], sol), this.evalParam(F, P[1], sol), P[1].comparison);
          case -6: if (c.state.done) return false; c.state.done = true; return true;   // Run this event once
          case -7: return true;                       // Only one action when event loops (handled in runGroup)
        }
        break;
      case -3:
        if (c.num === -1) return F.loopCount === 0;   // Start of frame
        if (c.num === -2) return false;
        break;
      case -4: {
        const t = P[0].timer;
        switch (c.num) {
          case -1: return F.timer > t;
          case -2: return F.timer < t;
          case -7:                                     // Timer equals
            if (!c.state.done && F.timer >= t) { c.state.done = true; return true; }
            return false;
          case -8:                                     // Every
            c.state.left -= F.timerDelta;
            if (c.state.left <= 0) { c.state.left += t; return true; }
            return false;
        }
        break;
      }
      case -6:
        switch (c.num) {
          case -1: return !!(this.curInput && this.curInput.type === 'key' && this.curInput.code === P[0].value);
          case -2: return this.keysDown.has(P[0].value);
          case -4: return this.filterObj(F, { ...c, oi: P[0].oi, otherFlags: 0 }, sol, i => this.pointIn(F, i));
          case -5: return !!(this.curInput && this.curInput.type === 'click' && this.curInput.button === P[0].click);
          case -7:
            if (!(this.curInput && this.curInput.type === 'click' && this.curInput.button === P[0].click)) return false;
            return this.filterObj(F, { ...c, oi: P[1].oi, otherFlags: 0 }, sol, i => this.pointIn(F, i));
        }
        break;
      default:
        if (c.ot >= 2) return this.evalObjCond(F, c, sol, P);
    }
    console.warn('unknown condition', c.ot, c.num);
    return false;
  }

  evalObjCond(F, c, sol, P) {
    switch (c.num) {
      case -1: return this.filterObj(F, c, sol, i => cmp(i.animFrame, this.evalParam(F, P[0], sol, i), P[0].comparison));
      case -2: return this.filterObj(F, c, sol, i => i.animEnded === P[0].value);
      case -3: return this.filterObj(F, c, sol, i => i.anim === P[0].value);
      case -4: {
        const oiB = F.oiOf(P[0].oi);
        const neg = !!(c.otherFlags & 1);
        const candB = this.select(F, sol, oiB);
        const hitB = new Set();
        const ok = this.filterObj(F, c, sol, a => {
          let hit = false;
          for (const b of candB) if (b !== a && this.overlap(a, b)) { hit = true; hitB.add(b); }
          return hit;
        });
        if (!neg) sol.set(oiB, candB.filter(b => hitB.has(b)));
        return ok;
      }
      case -7: return this.filterObj(F, c, sol, () => true);
      case -16: return this.filterObj(F, c, sol, i => cmp(i.y, this.evalParam(F, P[0], sol, i), P[0].comparison));
      case -17: return this.filterObj(F, c, sol, i => cmp(i.x, this.evalParam(F, P[0], sol, i), P[0].comparison));
      case -27: return this.filterObj(F, c, sol, i => cmp(i.values[P[0].value], this.evalParam(F, P[1], sol, i), P[1].comparison));
      case -28: return this.filterObj(F, c, sol, i => !i.visible);
      case -29: return this.filterObj(F, c, sol, i => i.visible);
      case -81: return this.filterObj(F, c, sol, i => cmp(i.value, this.evalParam(F, P[0], sol, i), P[0].comparison));
    }
    console.warn('unknown object condition', c.ot, c.num);
    return false;
  }

  // ------------------------------------------------ collisions
  overlap(a, b) {
    const A = this.assets, ra = a.rect(A), rb = b.rect(A);
    const x1 = Math.max(ra.x, rb.x), y1 = Math.max(ra.y, rb.y);
    const x2 = Math.min(ra.x + ra.w, rb.x + rb.w), y2 = Math.min(ra.y + ra.h, rb.y + rb.h);
    if (x1 >= x2 || y1 >= y2) return false;
    const ma = (a.type === 2 && !(a.info.newObjectFlags & 4) && ra.img >= 0) ? A.mask(ra.img) : null;
    const mb = (b.type === 2 && !(b.info.newObjectFlags & 4) && rb.img >= 0) ? A.mask(rb.img) : null;
    if (!ma && !mb) return true;
    for (let y = y1; y < y2; y++) {
      const oa = (y - ra.y) * ra.w - ra.x, ob = (y - rb.y) * rb.w - rb.x;
      for (let x = x1; x < x2; x++) {
        if ((!ma || ma[oa + x]) && (!mb || mb[ob + x])) return true;
      }
    }
    return false;
  }

  pointIn(F, inst) {
    const r = inst.rect(this.assets);
    const [sx, sy] = F.screenPos(inst);
    const ox = sx - inst.x, oy = sy - inst.y;
    const px = this.mouse.x - ox - r.x, py = this.mouse.y - oy - r.y;
    if (px < 0 || py < 0 || px >= r.w || py >= r.h) return false;
    if (inst.type === 2 && !(inst.info.newObjectFlags & 4) && r.img >= 0) {
      const m = this.assets.mask(r.img);
      if (m) return !!m[Math.floor(py) * r.w + Math.floor(px)];
    }
    return true;
  }

  // ------------------------------------------------ expressions
  evalParam(F, p, sol, self) {
    if (!p) return 0;
    if (p.exp) return this.evalExp(F, p.exp, sol, self);
    if ('value' in p) return p.value;
    return 0;
  }

  evalExp(F, toks, sol, self) {
    let pos = 0;
    const game = this;
    const peek = () => toks[pos];
    const isOp = (t, n) => t && t.ot === 0 && t.num === n;
    const isTok = (t, n) => t && t.ot === -1 && t.num === n;

    function objFor(evOi) {
      const oi = F.oiOf(evOi);
      if (self && self.oi === oi) return self;
      const s = game.select(F, sol, oi);
      return s[0] || null;
    }

    function args() {
      const out = [];
      if (isTok(peek(), -2)) { pos++; return out; }
      for (;;) {
        out.push(parseExpr(0));
        const t = toks[pos++];
        if (!t || isTok(t, -2)) break;   // ')'
        // ',' continues
      }
      return out;
    }

    function primary() {
      const t = toks[pos++];
      if (!t) return 0;
      if (t.ot === -1) {
        switch (t.num) {
          case 0: return t.value;
          case 3: return t.value;
          case 23: return t.value;
          case -1: { const v = parseExpr(0); if (isTok(peek(), -2)) pos++; return v; }
          case 1: { const a = args(); const n = a[0] | 0; return n > 0 ? Math.floor(Math.random() * n) : 0; }
        }
        console.warn('unknown system expression', t.num);
        return 0;
      }
      if (t.ot === 0 && t.num === 4) return -primary();     // unary minus
      if (t.ot === 33 || t.ot === 34) {                      // extension expressions
        const a = args();
        const o = objFor(t.oi);
        return game.extExpression(F, o, t, a);
      }
      if (t.ot >= 2) {
        const o = objFor(t.oi);
        if (!o) return 0;
        switch (t.num) {
          case 1: return o.y;
          case 11: return o.x;
          case 16: return o.values[t.value] || 0;
          case 80: if (t.ot === 7) return o.value; break;
        }
        console.warn('unknown object expression', t.ot, t.num);
        return 0;
      }
      console.warn('unknown expression token', t);
      return 0;
    }

    const PREC = { 2: 1, 4: 1, 6: 2, 8: 2, 10: 2, 12: 3, 14: 0, 16: 0, 18: 0 };
    function parseExpr(minPrec) {
      let left = primary();
      for (;;) {
        const t = peek();
        if (!t || t.ot !== 0 || !(t.num in PREC)) break;
        const pr = PREC[t.num];
        if (pr < minPrec) break;
        pos++;
        const right = parseExpr(pr + 1);
        left = applyOp(t.num, left, right);
      }
      return left;
    }
    function applyOp(op, a, b) {
      const ints = Number.isInteger(a) && Number.isInteger(b);
      switch (op) {
        case 2: return (typeof a === 'string' || typeof b === 'string') ? '' + a + b : (ints ? (a + b) | 0 : a + b);
        case 4: return ints ? (a - b) | 0 : a - b;
        case 6: return ints ? Math.imul(a, b) : a * b;
        case 8: if (b === 0) return 0; return ints ? (a / b) | 0 : a / b;
        case 10: if (b === 0) return 0; return a % b;
        case 12: return Math.pow(a, b);
        case 14: return a & b;
        case 16: return a | b;
        case 18: return a ^ b;
      }
      return 0;
    }
    return parseExpr(0);
  }

  extExpression(F, o, t, a) {
    if (t.ot === 33) {               // kcini
      if (t.num === 82) return this.storage.get(o, a[0]);
    } else if (t.ot === 34) {        // kcclock
      const d = new Date();
      if (t.num === 85) return d.getDate();
      if (t.num === 86) return d.getMonth() + 1;
    }
    console.warn('unknown extension expression', t.ot, t.num);
    return 0;
  }

  // ------------------------------------------------ actions
  doAction(F, a, sol) {
    const P = a.params;
    switch (a.ot) {
      case -2: {   // sound
        const ev = (p) => this.evalParam(F, p, sol) | 0;
        switch (a.num) {
          case 1: this.audio.stopAll(); return;
          case 11: this.audio.play(P[0].name, ev(P[1]), 1); return;
          case 12: this.audio.play(P[0].name, ev(P[1]), ev(P[2])); return;
          case 17: this.audio.setVolume(ev(P[0]), ev(P[1])); return;
        }
        break;
      }
      case -3:
        switch (a.num) {
          case 0: this.requestFrame(F.index + 1); return;
          case 2: this.requestFrame(this.frameByHandle(P[0].value)); return;
          case 4: this.requestFrame(-2); return;
          case 8: {
            const x = this.evalParam(F, P[0], sol);
            F.scrollX = Math.max(0, Math.min(F.scrollMax(), Math.round(x) - SCREEN_W / 2));
            return;
          }
        }
        break;
      case -5:
        if (a.num === 0) { this.createObject(F, P[0], sol); return; }
        break;
      default:
        if (a.ot >= 2) { this.doObjAction(F, a, sol, P); return; }
    }
    console.warn('unknown action', a.ot, a.num);
  }

  posFromParam(F, pos, sol, self) {
    let x = pos.x, y = pos.y, layer = pos.layer;
    if (pos.oiParent !== -1 && pos.oiParent !== 65535) {
      const oi = F.oiOf(pos.oiParent);
      const par = (self && self.oi === oi) ? self : this.select(F, sol, oi)[0];
      if (par) { x += par.x; y += par.y; if (layer < 0) layer = par.layer; }
    }
    return { x, y, layer };
  }

  createObject(F, p, sol) {
    const oi = F.oiOf(p.oi);
    const info = F.objects.get(oi);
    if (!info) return;
    const { x, y, layer } = this.posFromParam(F, p.pos, sol);
    const L = Math.max(0, Math.min(F.layers.length - 1, layer));
    const inst = new Inst(F, info, x, y, L);
    inst.visible = true;
    F.instances.push(inst);
    sol.set(oi, [inst]);
  }

  doObjAction(F, a, sol, P) {
    const oi = F.oiOf(a.oi);
    const targets = this.select(F, sol, oi).slice();
    for (const i of targets) {
      const ev = (p) => this.evalParam(F, p, sol, i);
      if (a.ot === 33) {                  // kcini
        switch (a.num) {
          case 80: this.storage.setGroup(i, ev(P[0])); continue;
          case 86: this.storage.setFile(i, ev(P[0])); continue;
          case 87: this.storage.set(i, ev(P[0]), ev(P[1])); continue;
        }
      } else if (a.ot === 7 && a.num >= 80) {   // counter
        const v = ev(P[0]);
        if (a.num === 80) i.value = v;
        else if (a.num === 81) i.value += v;
        else if (a.num === 82) i.value -= v;
        i.value = Math.max(i.info.min, Math.min(i.info.max, i.value));
        continue;
      } else {
        switch (a.num) {
          case 1: { const p = this.posFromParam(F, P[0].pos, sol, null); i.x = p.x; i.y = p.y; continue; }
          case 2: i.x = Math.round(ev(P[0])); continue;
          case 3: i.y = Math.round(ev(P[0])); continue;
          case 17: if (i.type === 2) i.setAnim(ev(P[0]), false); continue;
          case 24: i.dead = true; continue;
          case 26: i.visible = false; continue;
          case 27: i.visible = true; continue;
          case 31: i.values[P[0].value] = ev(P[1]); continue;
          case 32: i.values[P[0].value] += ev(P[1]); continue;
          case 33: i.values[P[0].value] -= ev(P[1]); continue;
          case 65: i.blend = Math.max(0, Math.min(255, ev(P[0]) | 0)); if (!i.ink) i.ink = 1; continue;
        }
      }
      console.warn('unknown object action', a.ot, a.num);
      return;
    }
  }

  // ------------------------------------------------ rendering
  render() {
    const g = this.ctx;
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.globalAlpha = 1;
    g.globalCompositeOperation = 'source-over';
    g.fillStyle = '#000';
    g.fillRect(0, 0, SCREEN_W, SCREEN_H);
    const F = this.frame;
    if (this.ended) { this.drawMessage('The game has ended (End Application). Reload the page to play again.'); return; }
    if (!F) { this.drawMessage(this.loading ? 'Loading…' : ''); return; }
    const bg = F.data.background;
    g.fillStyle = `rgb(${bg[0]},${bg[1]},${bg[2]})`;
    g.fillRect(0, 0, SCREEN_W, SCREEN_H);
    for (let L = 0; L < F.layers.length; L++) {
      for (const inst of F.instances) {
        if (inst.layer !== L || inst.dead) continue;
        if (inst.info.typeName === 'Perspective') { this.applyPerspective(F, inst); continue; }
        if (!inst.visible) continue;
        this.drawInst(F, inst);
      }
    }
    if (this.fade) {
      const f = this.fade;
      const k = Math.min(1, f.t / f.dur);
      g.globalAlpha = f.dir === 'in' ? 1 - k : k;
      const c = f.color || [0, 0, 0];
      g.fillStyle = `rgb(${c[0]},${c[1]},${c[2]})`;
      g.fillRect(0, 0, SCREEN_W, SCREEN_H);
      g.globalAlpha = 1;
    }
  }

  drawMessage(msg) {
    const g = this.ctx;
    g.fillStyle = '#ccc';
    g.font = '24px Consolas, monospace';
    g.textAlign = 'center';
    g.fillText(msg, SCREEN_W / 2, SCREEN_H / 2);
    g.textAlign = 'left';
  }

  drawInst(F, inst) {
    const g = this.ctx;
    const [sx, sy] = F.screenPos(inst);
    g.globalAlpha = inst.ink === 1 ? Math.max(0, 1 - inst.blend / 255) : 1;
    g.globalCompositeOperation = inst.ink === 9 ? 'lighter' : 'source-over';
    switch (inst.type) {
      case 0: {
        const s = inst.info.shape;
        if (s && s.color1) { g.fillStyle = `rgb(${s.color1.join(',')})`; g.fillRect(sx, sy, inst.info.width, inst.info.height); }
        break;
      }
      case 1:
      case 2: {
        const h = inst.imageHandle();
        const e = h >= 0 && this.assets.image(h);
        if (e) g.drawImage(e.img, Math.round(sx - e.info.hx), Math.round(sy - e.info.hy));
        break;
      }
      case 7: this.drawCounter(inst, sx, sy); break;
      case 3: this.drawText(inst, sx, sy); break;
    }
    g.globalAlpha = 1;
    g.globalCompositeOperation = 'source-over';
  }

  drawCounter(inst, sx, sy) {
    const o = inst.info, g = this.ctx;
    if (o.displayType === 1) {
      const s = String(inst.value | 0);
      const imgs = [];
      for (const ch of s) {
        let idx = ch === '-' ? 10 : ch === '+' ? 11 : ch === '.' ? 12 : ch.charCodeAt(0) - 48;
        const e = this.assets.image(o.images[idx]);
        if (e) imgs.push(e);
      }
      let w = imgs.reduce((t, e) => t + e.info.w, 0);
      let x = sx - w;
      for (const e of imgs) { g.drawImage(e.img, Math.round(x), Math.round(sy - e.info.h)); x += e.info.w; }
    } else if (o.displayType === 4) {
      const n = o.images.length;
      const span = o.max - o.min;
      const idx = span > 0 ? Math.round((inst.value - o.min) * (n - 1) / span) : 0;
      const e = this.assets.image(o.images[Math.max(0, Math.min(n - 1, idx))]);
      if (e) g.drawImage(e.img, Math.round(sx - e.info.hx), Math.round(sy - e.info.hy));
    } else if (o.displayType === 5) {
      g.fillStyle = `rgb(${o.color1.join(',')})`;
      g.font = '20px Consolas, monospace';
      g.textAlign = 'right';
      g.fillText(String(inst.value), sx, sy);
      g.textAlign = 'left';
    }
  }

  drawText(inst, sx, sy) {
    const o = inst.info, g = this.ctx;
    const font = this.app.fonts[o.font] || { face: 'Arial', height: -20, weight: 400 };
    const size = Math.abs(font.height);
    const face = font.face === 'LCD Solid' ? '"LCD Solid", Consolas, monospace' : `"${font.face}", Arial, sans-serif`;
    g.font = `${font.weight >= 700 ? 'bold ' : ''}${size}px ${face}`;
    g.fillStyle = `rgb(${o.color.join(',')})`;
    g.textBaseline = 'top';
    for (const p of o.paragraphs) {
      const lines = this.wrapText(p.text.replace(/\r/g, '').split('\n'), o.width);
      const lh = Math.round(size * 1.15);
      let y = sy;
      if (o.textFlags & 1) { /* vertical centering not modelled */ }
      for (const line of lines) {
        let x = sx;
        if (p.flags & 1) { g.textAlign = 'center'; x = sx + o.width / 2; }
        else if (p.flags & 2) { g.textAlign = 'right'; x = sx + o.width; }
        g.fillText(line, x, y);
        g.textAlign = 'left';
        y += lh;
      }
    }
    g.textBaseline = 'alphabetic';
  }

  wrapText(lines, width) {
    const g = this.ctx, out = [];
    for (const line of lines) {
      const words = line.split(' ');
      let cur = '';
      for (const w of words) {
        const t = cur ? cur + ' ' + w : w;
        if (g.measureText(t).width > width && cur) { out.push(cur); cur = w; } else cur = t;
      }
      out.push(cur);
    }
    return out;
  }

  // Perspective extension, "Panorama" effect: each screen column is stretched vertically,
  // more toward the left/right edges, which gives the office/camera its curved look.
  applyPerspective(F, inst) {
    const d = inst.info.extData;
    if (!this.persp) {
      const b = new Uint8Array(d.match(/../g).map(h => parseInt(h, 16)));
      const dv = new DataView(b.buffer);
      // 20 byte extHeader, then: int ?, short width, short height, int effect, int zoom, int offset, int ?, int ?
      const w = dv.getInt16(24, true), h = dv.getInt16(26, true);
      const effect = dv.getInt32(28, true), zoom = dv.getInt32(32, true);
      this.persp = { w, h, effect, zoom, buf: document.createElement('canvas') };
      this.persp.buf.width = SCREEN_W; this.persp.buf.height = SCREEN_H;
    }
    const P = this.persp;
    if (!inst.visible) return;
    const bctx = P.buf.getContext('2d');
    bctx.clearRect(0, 0, SCREEN_W, SCREEN_H);
    bctx.drawImage(this.canvas, 0, 0);
    const g = this.ctx;
    const ox = inst.x, oy = inst.y, W = P.w, H = P.h;
    g.fillStyle = '#000';
    g.fillRect(Math.max(0, ox), Math.max(0, oy), W, H);
    for (let x = 0; x < W; x++) {
      const sx = ox + x;
      if (sx < 0 || sx >= SCREEN_W) continue;
      const s = Math.sin(Math.PI * (x + 0.5) / W);
      const dh = H + P.zoom * (1 - s);       // destination column height
      g.drawImage(P.buf, sx, oy, 1, H, sx, oy - (dh - H) / 2, 1, dh);
    }
  }
}

// ---------------------------------------------------------------- kcini replacement (localStorage)
class IniStore {
  constructor() { this.prefix = 'fnaf1web'; }
  ctx(o) { if (!o._ini) o._ini = { file: 'freddy', group: 'freddy' }; return o._ini; }
  setGroup(o, g) { this.ctx(o).group = String(g); }
  setFile(o, f) { this.ctx(o).file = String(f); }
  key(o, item) { const c = this.ctx(o); return `${this.prefix}:${c.file}:${c.group}:${item}`; }
  get(o, item) {
    if (!o) return 0;
    const v = localStorage.getItem(this.key(o, item));
    if (v === null) return 0;
    const n = Number(v);
    return Number.isFinite(n) ? n : 0;
  }
  set(o, item, value) { localStorage.setItem(this.key(o, item), String(value)); }
}

window.Fusion = { Game, FPS, SCREEN_W, SCREEN_H };
