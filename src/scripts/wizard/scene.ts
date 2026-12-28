import { FLOATS_PER_VERTEX, buildWizard } from './mesh';
import * as glsl from './shaders';

export const SPELLS = ['fire', 'frost', 'thunder', 'vanish'] as const;
export type Spell = (typeof SPELLS)[number];

export interface SceneOptions {
  /** Element whose top edge the figure stands behind. */
  heading: HTMLElement;
  /** Text spans to typeset inside the scene. */
  words: HTMLElement[];
  /** Start, and stay, as a pair of eyes. */
  hidden?: boolean;
  onSpellEnd?: (spell: Spell) => void;
}

export interface Scene {
  cast(spell: Spell): void;
  pulse(clientX: number, clientY: number): void;
  stop(): void;
}

const HOLD: Record<Spell, number> = { fire: 3.8, frost: 4.4, thunder: 2.9, vanish: 3.6 };
const RISE = [2.6, 5, 6, 0.75];
const FALL = [1.1, 1.2, 2.5, 0.8];
const STRIKES = [0.4, 1.15, 2.05];
const SPARKS = 320;
const MAX_PIXELS = 3.2e6;

type Uniforms = Record<string, WebGLUniformLocation | null>;
interface Program { id: WebGLProgram; u: Uniforms }
interface Target { fbo: WebGLFramebuffer; tex: WebGLTexture; w: number; h: number }

const clamp = (v: number, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const smooth = (a: number, b: number, v: number) => {
  const t = clamp((v - a) / (b - a));
  return t * t * (3 - 2 * t);
};
const easeOut = (t: number) => 1 - (1 - clamp(t)) ** 3;

function rotation(yaw: number, pitch: number, roll: number): Float32Array {
  const [a, b, c, d, e, f] = [Math.cos(yaw), Math.sin(yaw), Math.cos(pitch), Math.sin(pitch), Math.cos(roll), Math.sin(roll)];
  // Column-major yaw * pitch * roll.
  return new Float32Array([
    a * e + b * d * f, c * f, -b * e + a * d * f,
    -a * f + b * d * e, c * e, b * f + a * d * e,
    b * c, -d, a * c,
  ]);
}

export function createScene(canvas: HTMLCanvasElement, options: SceneOptions): Scene | null {
  const gl = canvas.getContext('webgl2', { antialias: false, alpha: false, powerPreference: 'high-performance' });
  if (!gl) return null;

  const still = matchMedia('(prefers-reduced-motion: reduce)');
  const life = new AbortController();
  const { signal } = life;

  // ---- programs -----------------------------------------------------------
  function compile(vert: string, frag: string): Program {
    const id = gl!.createProgram()!;
    for (const [type, src] of [[gl!.VERTEX_SHADER, vert], [gl!.FRAGMENT_SHADER, frag]] as const) {
      const s = gl!.createShader(type)!;
      gl!.shaderSource(s, src);
      gl!.compileShader(s);
      gl!.attachShader(id, s);
    }
    ['aPos', 'aNor', 'aData'].forEach((name, i) => gl!.bindAttribLocation(id, i, name));
    gl!.linkProgram(id);
    if (!gl!.getProgramParameter(id, gl!.LINK_STATUS)) {
      const logs = gl!.getAttachedShaders(id)!.map((s) => gl!.getShaderInfoLog(s)).join('\n');
      throw new Error(`Wizard shader failed: ${gl!.getProgramInfoLog(id)}\n${logs}`);
    }
    const u: Uniforms = {};
    const count = gl!.getProgramParameter(id, gl!.ACTIVE_UNIFORMS);
    for (let i = 0; i < count; i++) {
      const name = gl!.getActiveUniform(id, i)!.name;
      u[name.replace('[0]', '')] = gl!.getUniformLocation(id, name);
    }
    return { id, u };
  }

  const figure = compile(glsl.FIGURE_VERT, glsl.FIGURE_FRAG);
  const field = compile(glsl.FULLSCREEN_VERT, glsl.FIELD_FRAG);
  const sparks = compile(glsl.SPARK_VERT, glsl.SPARK_FRAG);
  const text = compile(glsl.FULLSCREEN_VERT, glsl.TEXT_FRAG);
  const down = compile(glsl.FULLSCREEN_VERT, glsl.DOWN_FRAG);
  const up = compile(glsl.FULLSCREEN_VERT, glsl.UP_FRAG);
  const final = compile(glsl.FULLSCREEN_VERT, glsl.FINAL_FRAG);

  // ---- geometry -----------------------------------------------------------
  const mesh = buildWizard();
  const wizard = gl.createVertexArray()!;
  gl.bindVertexArray(wizard);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, mesh.vertices, gl.STATIC_DRAW);
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, mesh.indices, gl.STATIC_DRAW);
  const stride = FLOATS_PER_VERTEX * 4;
  [[3, 0], [3, 12], [4, 24]].forEach(([size, offset], i) => {
    gl.enableVertexAttribArray(i);
    gl.vertexAttribPointer(i, size, gl.FLOAT, false, stride, offset);
  });
  const blank = gl.createVertexArray()!;

  // ---- render targets -----------------------------------------------------
  const hdr = gl.getExtension('EXT_color_buffer_float');
  const half = gl.getExtension('EXT_color_buffer_half_float');
  const format = hdr
    ? { internal: gl.R11F_G11F_B10F, layout: gl.RGB, type: gl.HALF_FLOAT }
    : half
      ? { internal: gl.RGBA16F, layout: gl.RGBA, type: gl.HALF_FLOAT }
      : { internal: gl.RGBA8, layout: gl.RGBA, type: gl.UNSIGNED_BYTE };
  const samples = Math.min(4, gl.getParameter(gl.MAX_SAMPLES));

  const msaa = { fbo: gl.createFramebuffer()!, color: gl.createRenderbuffer()!, depth: gl.createRenderbuffer()! };
  let scene: Target | null = null;
  let chain: Target[] = [];
  const textTex = gl.createTexture()!;
  const textCanvas = document.createElement('canvas');

  function target(w: number, h: number): Target {
    const tex = gl!.createTexture()!;
    gl!.bindTexture(gl!.TEXTURE_2D, tex);
    gl!.texImage2D(gl!.TEXTURE_2D, 0, format.internal, w, h, 0, format.layout, format.type, null);
    for (const [k, v] of [
      [gl!.TEXTURE_MIN_FILTER, gl!.LINEAR], [gl!.TEXTURE_MAG_FILTER, gl!.LINEAR],
      [gl!.TEXTURE_WRAP_S, gl!.CLAMP_TO_EDGE], [gl!.TEXTURE_WRAP_T, gl!.CLAMP_TO_EDGE],
    ]) gl!.texParameteri(gl!.TEXTURE_2D, k, v);
    const fbo = gl!.createFramebuffer()!;
    gl!.bindFramebuffer(gl!.FRAMEBUFFER, fbo);
    gl!.framebufferTexture2D(gl!.FRAMEBUFFER, gl!.COLOR_ATTACHMENT0, gl!.TEXTURE_2D, tex, 0);
    return { fbo, tex, w, h };
  }
  const release = (t: Target) => { gl.deleteTexture(t.tex); gl.deleteFramebuffer(t.fbo); };

  // ---- layout -------------------------------------------------------------
  let quality = 1, ratio = 1, cssW = 0, cssH = 0;
  let scale = 1, floor = 0;
  const center = { x: 0, y: 0 };

  function layout() {
    cssW = canvas.clientWidth;
    cssH = canvas.clientHeight;
    if (!cssW || !cssH) return;
    ratio = Math.min(devicePixelRatio || 1, 2);
    ratio = Math.min(ratio, Math.sqrt(MAX_PIXELS / (cssW * cssH))) * quality;
    const w = Math.max(2, Math.round(cssW * ratio)), h = Math.max(2, Math.round(cssH * ratio));
    canvas.width = w;
    canvas.height = h;

    gl!.bindFramebuffer(gl!.FRAMEBUFFER, msaa.fbo);
    gl!.bindRenderbuffer(gl!.RENDERBUFFER, msaa.color);
    gl!.renderbufferStorageMultisample(gl!.RENDERBUFFER, samples, format.internal, w, h);
    gl!.framebufferRenderbuffer(gl!.FRAMEBUFFER, gl!.COLOR_ATTACHMENT0, gl!.RENDERBUFFER, msaa.color);
    gl!.bindRenderbuffer(gl!.RENDERBUFFER, msaa.depth);
    gl!.renderbufferStorageMultisample(gl!.RENDERBUFFER, samples, gl!.DEPTH_COMPONENT24, w, h);
    gl!.framebufferRenderbuffer(gl!.FRAMEBUFFER, gl!.DEPTH_ATTACHMENT, gl!.RENDERBUFFER, msaa.depth);

    if (scene) release(scene);
    chain.forEach(release);
    scene = target(w, h);
    chain = [];
    for (let i = 1, cw = w, ch = h; i <= 6 && Math.min(cw, ch) > 16; i++) {
      cw = Math.max(1, cw >> 1);
      ch = Math.max(1, ch >> 1);
      chain.push(target(cw, ch));
    }

    // Stand the figure behind the wordmark, as large as the space allows.
    const box = canvas.getBoundingClientRect();
    const top = options.heading.getBoundingClientRect().top - box.top;
    const pad = cssH * 0.045;
    const room = top + Math.min(cssH * 0.09, 70) - pad;
    const size = Math.min(room / 3.5, cssW / 3.12);
    scale = size * ratio;
    center.x = (cssW / 2) * ratio;
    center.y = (cssH - (pad + 1.93 * size + (room - 3.5 * size) * 0.5)) * ratio;
    floor = (cssH - top) * ratio;
    typeset(w, h, box);
  }

  function typeset(w: number, h: number, box: DOMRect) {
    textCanvas.width = w;
    textCanvas.height = h;
    const c = textCanvas.getContext('2d', { willReadFrequently: false })!;
    c.fillStyle = '#000';
    c.fillRect(0, 0, w, h);
    c.fillStyle = '#fff';
    c.setTransform(ratio, 0, 0, ratio, 0, 0);
    for (const word of options.words) {
      const style = getComputedStyle(word);
      c.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
      const range = document.createRange();
      range.selectNodeContents(word);
      const r = range.getBoundingClientRect();
      const string = word.textContent!.trim();
      c.fillText(string, r.left - box.left, r.top - box.top + c.measureText(string).fontBoundingBoxAscent);
    }
    gl!.bindTexture(gl!.TEXTURE_2D, textTex);
    gl!.texImage2D(gl!.TEXTURE_2D, 0, gl!.R8, gl!.RED, gl!.UNSIGNED_BYTE, textCanvas);
    for (const [k, v] of [
      [gl!.TEXTURE_MIN_FILTER, gl!.LINEAR], [gl!.TEXTURE_MAG_FILTER, gl!.LINEAR],
      [gl!.TEXTURE_WRAP_S, gl!.CLAMP_TO_EDGE], [gl!.TEXTURE_WRAP_T, gl!.CLAMP_TO_EDGE],
    ]) gl!.texParameteri(gl!.TEXTURE_2D, k, v);
  }

  // ---- state --------------------------------------------------------------
  const born = performance.now();
  let last = born;
  const level = new Float32Array(4);
  const until = [0, 0, 0, options.hidden ? Infinity : 0];
  if (options.hidden) level[3] = 1;
  const look = { x: 0, y: 0, tx: 0, ty: 0, gx: 0, gy: 0, seen: -10, next: 3 };
  const pointer = { x: 0, y: 0, power: 0, target: 0 };
  const rings: { x: number; y: number; start: number; power: number }[] = [];
  const sigil = { kind: 0, start: -10 };
  const frost = { x: 0, y: 0, start: -10 };
  const bolt = { seed: 0, x: 0, start: -10 };
  let strikes: number[] = [];
  let castAt = -10;
  let blinkAt = 4.5;

  const world = (clientX: number, clientY: number) => {
    const box = canvas.getBoundingClientRect();
    return {
      x: ((clientX - box.left) * ratio - center.x) / scale,
      y: ((cssH - (clientY - box.top)) * ratio - center.y) / scale,
    };
  };
  const clock = () => (performance.now() - born) / 1000;

  // ---- frame --------------------------------------------------------------
  const ringData = new Float32Array(16);

  function step(t: number, dt: number) {
    for (let i = 0; i < 4; i++) {
      const on = t < until[i];
      if (still.matches) level[i] = on ? 1 : 0;
      else level[i] = clamp(level[i] + (on ? RISE[i] : -FALL[i]) * dt);
      if (!on && until[i] > 0) {
        until[i] = 0;
        options.onSpellEnd?.(SPELLS[i]);
      }
    }
    if (!still.matches && t - look.seen > 4 && t > look.next) {
      // Nobody is moving: let him look around on his own.
      const ahead = Math.random() < 0.4;
      look.tx = ahead ? 0 : (Math.random() * 2 - 1) * 0.8;
      look.ty = ahead ? 0 : (Math.random() * 2 - 1) * 0.5;
      look.next = t + 1.4 + Math.random() * 2.8;
      pointer.target = 0;
    }
    const slow = still.matches ? 1 : 1 - Math.exp(-dt * 4.5);
    const quick = still.matches ? 1 : 1 - Math.exp(-dt * 13);
    look.x += (look.tx - look.x) * slow;
    look.y += (look.ty - look.y) * slow;
    look.gx += (look.tx - look.gx) * quick;
    look.gy += (look.ty - look.gy) * quick;
    pointer.power += (pointer.target - pointer.power) * slow;
    if (strikes.length && t > strikes[0]) {
      strikes.shift();
      const reach = Math.min((center.x / scale) * 0.72, 3.4);
      bolt.seed = Math.random() * 100;
      bolt.x = (bolt.x > 0 ? -1 : 1) * reach * (0.62 + Math.random() * 0.38);
      bolt.start = t;
    }
  }

  function draw(t: number) {
    if (!scene) return;
    const calm = still.matches;
    const time = calm ? 9 : t;
    const light = calm ? 1 : easeOut((t - 0.25) / 1.9);
    const reveal = calm ? 2 : clamp((t - 0.35) / 1.5) * 1.2;
    const sinceCast = t - castAt;
    const flare = calm ? 0 : smooth(0, 0.12, sinceCast) * (1 - smooth(0.25, 1.5, sinceCast));
    const gust = calm ? 0 : smooth(0.05, 0.3, sinceCast) * (1 - smooth(0.4, 1.9, sinceCast));
    const sinceBolt = t - bolt.start;
    const flash = calm ? 0 : Math.exp(-sinceBolt * 4.2) * (sinceBolt < 1.4 ? 1 : 0) * (0.8 + 0.2 * Math.sin(sinceBolt * 40));
    const sinceSigil = t - sigil.start;
    const circle = calm
      ? (sinceSigil < 2.4 ? 0.8 : 0)
      : smooth(0, 0.1, sinceSigil) * (1 - smooth(1.5, 2.6, sinceSigil));

    let blink = 1;
    if (!calm && t > blinkAt) {
      const b = (t - blinkAt) / 0.19;
      if (b > 1) blinkAt = t + (Math.random() < 0.18 ? 0.12 : 2.2 + Math.random() * 4.5);
      else blink = Math.abs(1 - 2 * b);
    }
    // Eyes open first, before anything else is lit.
    blink = Math.max(0.03, blink * (calm ? 1 : easeOut((t - 0.1) / 0.45)));

    ringData.fill(0);
    rings.forEach((r, i) => {
      const age = t - r.start;
      ringData.set([r.x, r.y, age * 5.2, r.power * Math.max(0, 1 - age / 1.7) ** 1.3], i * 4);
    });

    const common = (p: Program) => {
      gl!.useProgram(p.id);
      gl!.uniform2f(p.u.uRes, canvas.width, canvas.height);
      gl!.uniform2f(p.u.uCenter, center.x, center.y);
      gl!.uniform1f(p.u.uScale, scale);
      gl!.uniform1f(p.u.uTime, time);
      gl!.uniform1f(p.u.uFloor, floor);
      gl!.uniform4fv(p.u.uSpell, level.map((v) => v * v * (3 - 2 * v)));
      gl!.uniform1f(p.u.uFlash, flash);
      gl!.uniform1f(p.u.uLight, light);
      gl!.uniform3f(p.u.uFrostFront, frost.x, frost.y, calm ? 99 : easeOut((t - frost.start) / 2.2) * 11);
      gl!.uniform4fv(p.u.uRings, ringData);
    };

    gl!.bindFramebuffer(gl!.FRAMEBUFFER, msaa.fbo);
    gl!.viewport(0, 0, canvas.width, canvas.height);
    gl!.clear(gl!.DEPTH_BUFFER_BIT);
    gl!.disable(gl!.BLEND);
    gl!.disable(gl!.DEPTH_TEST);

    gl!.bindVertexArray(blank);
    common(field);
    gl!.uniform3f(field.u.uPointer, pointer.x, pointer.y, calm ? 0 : pointer.power);
    gl!.uniform4f(field.u.uSigil, sigil.kind, calm ? 1 : easeOut(sinceSigil / 0.9), circle, calm ? 0 : time * 0.22);
    gl!.uniform4f(field.u.uBolt, bolt.seed, bolt.x, calm ? level[2] * 0.8 : flash, 0);
    gl!.drawArrays(gl!.TRIANGLES, 0, 3);

    {
      gl!.enable(gl!.DEPTH_TEST);
      gl!.bindVertexArray(wizard);
      common(figure);
      // With reduced motion only his eyes follow; the head stays put.
      const turn = calm ? 0 : 1;
      const yaw = look.x * 0.46 * turn;
      const pitch = 0.07 - look.y * (look.y > 0 ? 0.2 : 0.05) * turn - flare * 0.1;
      gl!.uniformMatrix3fv(figure.u.uHead, false, rotation(yaw, pitch, -look.x * 0.05 * turn));
      gl!.uniformMatrix3fv(figure.u.uBody, false, rotation(yaw * 0.3, 0.05, 0));
      gl!.uniform2f(figure.u.uGaze, look.gx, look.gy);
      gl!.uniform1f(figure.u.uBlink, blink * (1 + flare * 0.12));
      gl!.uniform1f(figure.u.uGust, gust);
      gl!.uniform1f(figure.u.uFlare, flare);
      gl!.drawElements(gl!.TRIANGLES, mesh.indices.length, gl!.UNSIGNED_INT, 0);
      gl!.disable(gl!.DEPTH_TEST);
    }

    gl!.enable(gl!.BLEND);
    gl!.bindVertexArray(blank);
    if (!calm && level[0] + level[1] > 0.01) {
      gl!.blendFunc(gl!.ONE, gl!.ONE);
      common(sparks);
      gl!.uniform1f(sparks.u.uPixel, ratio * clamp(cssH / 800, 0.7, 1.4));
      gl!.drawArrays(gl!.POINTS, 0, SPARKS);
    }
    gl!.blendFunc(gl!.ONE, gl!.ONE_MINUS_SRC_ALPHA);
    common(text);
    gl!.uniform1f(text.u.uReveal, reveal);
    gl!.bindTexture(gl!.TEXTURE_2D, textTex);
    gl!.drawArrays(gl!.TRIANGLES, 0, 3);
    gl!.disable(gl!.BLEND);

    gl!.bindFramebuffer(gl!.READ_FRAMEBUFFER, msaa.fbo);
    gl!.bindFramebuffer(gl!.DRAW_FRAMEBUFFER, scene.fbo);
    gl!.blitFramebuffer(0, 0, scene.w, scene.h, 0, 0, scene.w, scene.h, gl!.COLOR_BUFFER_BIT, gl!.NEAREST);

    // Bloom: walk down the chain, then add each level back on the way up.
    gl!.useProgram(down.id);
    let from = scene;
    for (const [i, to] of chain.entries()) {
      gl!.bindFramebuffer(gl!.FRAMEBUFFER, to.fbo);
      gl!.viewport(0, 0, to.w, to.h);
      gl!.bindTexture(gl!.TEXTURE_2D, from.tex);
      gl!.uniform2f(down.u.uTexel, 1 / from.w, 1 / from.h);
      gl!.uniform2f(down.u.uOut, to.w, to.h);
      gl!.uniform1f(down.u.uThreshold, i === 0 ? 1.02 : 0);
      gl!.drawArrays(gl!.TRIANGLES, 0, 3);
      from = to;
    }
    gl!.useProgram(up.id);
    gl!.enable(gl!.BLEND);
    gl!.blendFunc(gl!.ONE, gl!.ONE);
    for (let i = chain.length - 1; i > 0; i--) {
      const src = chain[i], to = chain[i - 1];
      gl!.bindFramebuffer(gl!.FRAMEBUFFER, to.fbo);
      gl!.viewport(0, 0, to.w, to.h);
      gl!.bindTexture(gl!.TEXTURE_2D, src.tex);
      gl!.uniform2f(up.u.uTexel, 1 / src.w, 1 / src.h);
      gl!.uniform2f(up.u.uOut, to.w, to.h);
      gl!.uniform1f(up.u.uGain, 0.92);
      gl!.drawArrays(gl!.TRIANGLES, 0, 3);
    }
    gl!.disable(gl!.BLEND);

    gl!.bindFramebuffer(gl!.FRAMEBUFFER, null);
    gl!.viewport(0, 0, canvas.width, canvas.height);
    common(final);
    gl!.uniform1i(final.u.uScene, 0);
    gl!.uniform1i(final.u.uBloom, 1);
    gl!.activeTexture(gl!.TEXTURE1);
    gl!.bindTexture(gl!.TEXTURE_2D, chain[0].tex);
    gl!.activeTexture(gl!.TEXTURE0);
    gl!.bindTexture(gl!.TEXTURE_2D, scene.tex);
    gl!.drawArrays(gl!.TRIANGLES, 0, 3);
  }

  // ---- loop ---------------------------------------------------------------
  let raf = 0, frames = 0, spent = 0;
  function loop(now: number) {
    raf = requestAnimationFrame(loop);
    // At rest everything moves slowly, so half the frames look the same.
    const t = clock();
    const busy = t < 4 || t - Math.max(look.seen, castAt) < 6 || until.some((u) => u > 0 && u !== Infinity);
    if (!busy && now - last < 28) return;
    const dt = Math.min((now - last) / 1000, 0.05);
    // If frames run long, trade resolution for smoothness.
    if (busy && now - last < 200 && now - born > 2500) {
      spent += now - last;
      if (++frames === 50) {
        if (spent / frames > 23 && quality > 0.5) {
          quality *= 0.82;
          layout();
        }
        frames = spent = 0;
      }
    }
    last = now;
    step(t, dt);
    draw(t);
  }
  function once() {
    if (!still.matches) return;
    const t = clock();
    step(t, 0);
    draw(t);
  }
  function run() {
    cancelAnimationFrame(raf);
    if (still.matches) once();
    else {
      last = performance.now();
      raf = requestAnimationFrame(loop);
    }
  }

  addEventListener('pointermove', (e) => {
    const p = world(e.clientX, e.clientY);
    const half = center.x / scale;
    look.tx = clamp(p.x / Math.min(half, 3.4), -1, 1);
    look.ty = clamp(p.y / 1.9, -1, 1);
    look.seen = clock();
    pointer.x = p.x;
    pointer.y = p.y;
    pointer.target = e.pointerType === 'touch' ? 0 : 1;
    once();
  }, { passive: true, signal });
  document.documentElement.addEventListener('pointerleave', () => { pointer.target = 0; }, { signal });

  still.addEventListener('change', run, { signal });

  layout();
  const resize = new ResizeObserver(() => {
    layout();
    if (still.matches) once();
    else draw(clock());
  });
  resize.observe(canvas);
  document.fonts.ready.then(() => {
    if (signal.aborted) return;
    layout();
    once();
  });
  run();

  const ring = (x: number, y: number, power: number) => {
    if (still.matches) return;
    if (rings.length === 4) rings.shift();
    rings.push({ x, y, start: clock(), power });
  };

  return {
    cast(spell) {
      const t = clock(), i = SPELLS.indexOf(spell);
      for (let k = 0; k < 4; k++) {
        if (k !== i && until[k] > 0 && until[k] !== Infinity) until[k] = Math.min(until[k], t);
      }
      until[i] = t + HOLD[spell];
      castAt = t;
      sigil.kind = i;
      sigil.start = t;
      if (spell === 'frost') Object.assign(frost, { x: 0, y: 0, start: t });
      strikes = spell === 'thunder' && !still.matches ? STRIKES.map((s) => t + s) : [];
      ring(0, 0, 1);
      if (still.matches) {
        bolt.seed = 4.2;
        bolt.x = Math.min((center.x / scale) * 0.6, 2.6);
        once();
        setTimeout(once, HOLD[spell] * 1000 + 50);
      }
    },
    pulse(clientX, clientY) {
      const p = world(clientX, clientY);
      ring(p.x, p.y, 0.8);
    },
    stop() {
      cancelAnimationFrame(raf);
      resize.disconnect();
      life.abort();
    },
  };
}
