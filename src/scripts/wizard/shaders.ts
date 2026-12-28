// All drawing happens in "world" units shared by the figure and the field
// behind him, so lines, light and spells line up across both.

const COMMON = /* glsl */ `#version 300 es
precision highp float;

uniform vec2 uRes;        // drawing buffer size
uniform vec2 uCenter;     // face centre, buffer pixels from bottom left
uniform float uScale;     // buffer pixels per world unit
uniform float uTime;
uniform float uFloor;     // buffer y where the wordmark begins
uniform vec4 uSpell;      // fire, frost, thunder, vanish (0..1)
uniform float uFlash;     // lightning strike brightness
uniform float uLight;     // intro: how far his light reaches
uniform vec3 uFrostFront; // frost origin (world), radius

float hash(vec2 p) {
  vec3 q = fract(vec3(p.xyx) * vec3(.1031, .1030, .0973));
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
}
vec2 hash2(vec2 p) {
  vec3 q = fract(vec3(p.xyx) * vec3(.1031, .1030, .0973));
  q += dot(q, q.yzx + 33.33);
  return fract((q.xx + q.yz) * q.zy);
}
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3. - 2. * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
}
float fbm(vec2 p) {
  float a = .5, s = 0.;
  for (int i = 0; i < 4; i++) {
    s += a * noise(p);
    p = mat2(1.6, 1.2, -1.2, 1.6) * p + 7.3;
    a *= .5;
  }
  return s;
}

// Heat camera scale: cold violet, infrared, gold, white hot.
vec3 thermal(float h) {
  vec3 c = mix(vec3(.085, .035, .44), vec3(.27, .07, .92), smoothstep(0., .22, h));
  c = mix(c, vec3(.80, .05, .62), smoothstep(.2, .42, h));
  c = mix(c, vec3(1., .16, .38), smoothstep(.4, .58, h));
  c = mix(c, vec3(1., .42, .20), smoothstep(.6, .78, h));
  c = mix(c, vec3(1., .76, .36), smoothstep(.78, .96, h));
  return mix(c, vec3(1.3, 1.14, .84), smoothstep(.98, 1.35, h));
}
vec3 glacial(float h) {
  vec3 c = mix(vec3(.05, .07, .42), vec3(.08, .28, .95), smoothstep(0., .28, h));
  c = mix(c, vec3(.18, .72, 1.), smoothstep(.28, .58, h));
  c = mix(c, vec3(.80, .97, 1.), smoothstep(.58, .9, h));
  return mix(c, vec3(1.15, 1.22, 1.25), smoothstep(.95, 1.25, h));
}

float frostAt(vec2 p) {
  if (uSpell.y < .001) return 0.;
  float edge = uFrostFront.z + (fbm(p * 2.2) - .5) * 1.1;
  return uSpell.y * smoothstep(0., .35, edge - length(p - uFrostFront.xy));
}
`;

const ENGRAVE = /* glsl */ `
// Antialiased engraved line. w is the inked share of each period.
float engrave(float v, float w) {
  float f = fwidth(v);
  float d = abs(fract(v) - .5) * 2.;
  float ink = clamp((w - d) / max(2. * f, 1e-4) + .5, 0., 1.);
  return mix(ink, w, smoothstep(.45, .9, f));
}
`;

export const FIGURE_VERT = /* glsl */ `${COMMON}
in vec3 aPos;
in vec3 aNor;
in vec4 aData; // line, part, trim, shade

uniform mat3 uHead;
uniform mat3 uBody;
uniform vec2 uGaze;
uniform float uBlink;
uniform float uGust;

out vec3 vPos;
out vec3 vNor;
out vec3 vRest;
out vec4 vData;

const vec3 NECK = vec3(0., -.55, 0.);
const float LENS = 8.5;

void main() {
  vec3 p = aPos, n = aNor;
  float part = aData.y;
  bool head = part < 4.5;

  if (part > 3.5 && head) {
    // Eyes: open and close about their centre, then look.
    p.y = mix(-.1, p.y, uBlink);
    p.xy += uGaze * vec2(.085, .055);
  }
  if (part < .5) {
    // The tip of the hat lags behind and drifts.
    float h = clamp((p.y - .5) / 1.3, 0., 1.);
    h = h * h + max(p.x, 0.) * .5;
    p.x += h * (.035 * sin(uTime * .9) - .16 * uGust);
    p.y += h * .03 * sin(uTime * 1.13 + 1.);
  }
  if (part > .5 && part < 1.5) {
    float k = clamp((length(p.xz) - .6) / .9, 0., 1.);
    float a = atan(p.x, p.z);
    p.y += k * k * (.018 * sin(uTime * 1.1 + a * 2.) + uGust * .2 * sin(a * 3. + uTime * 9.));
  }
  if (part > 4.5) {
    float k = clamp((-.6 - p.y) / 1.6, 0., 1.);
    float a = atan(p.x, p.z);
    float breath = .012 * sin(uTime * 1.25);
    p.xz *= 1. + breath * k + uGust * k * (.13 + .07 * sin(a * 5. + p.y * 4. + uTime * 8.));
    p.x += k * k * .02 * sin(uTime * .7);
  }

  mat3 m = head ? uHead : uBody;
  p = m * (p - NECK) + NECK;
  n = m * n;

  vRest = aPos;
  vPos = p;
  vNor = n;
  vData = aData;

  float w = (LENS - p.z) / LENS;
  vec2 ndc = (p.xy * uScale / w + uCenter) / uRes * 2. - 1.;
  gl_Position = vec4(ndc * w, (-p.z / 6.) * w, w);
}
`;

export const FIGURE_FRAG = /* glsl */ `${COMMON}${ENGRAVE}
in vec3 vPos;
in vec3 vNor;
in vec3 vRest;
in vec4 vData;
out vec4 outColor;

uniform float uFlare; // eyes brighten as he casts
uniform vec2 uGaze;

const float LINES = 25.;

void main() {
  float part = vData.y, trim = vData.z, shade = vData.w;
  vec2 screen = (gl_FragCoord.xy - uCenter) / uScale;
  float vanish = uSpell.w;

  if (part > 3.5 && part < 4.5) {
    float core = 1. - .35 * length((vRest.xy - vec2(sign(vRest.x) * .25, -.1)) / vec2(.088, .165));
    vec3 eye = mix(vec3(1., .77, .31), vec3(.75, .95, 1.), uSpell.y * .85);
    outColor = vec4(eye * core * (1.62 + 1.7 * uFlare) * smoothstep(0., .15, uLight), 1.);
    return;
  }

  // Vanish: he burns away from the hem up, like paper.
  float ember = 0.;
  if (vanish > .001) {
    float burn = fbm(vRest.xy * vec2(2.6, 2.2) + vRest.z) * .55 + (vRest.y + 2.4) / 4.6 * .5;
    float gone = vanish * 1.25 - burn;
    if (gone > 0.) discard;
    ember = smoothstep(-.07, 0., gone);
  }

  vec3 V = normalize(vec3(-vPos.xy * .12, 1.));
  vec3 N = normalize(vNor);
  if (dot(N, V) < 0.) N = -N;

  // Key light high on the left, cool rim from behind, his own eyes in front.
  vec3 key = normalize(vec3(-.62, .62, .52));
  float diffuse = clamp(dot(N, key) * .82 + .18, 0., 1.);
  float spec = pow(clamp(dot(reflect(-key, N), V), 0., 1.), 14.);
  float fres = pow(1. - clamp(dot(N, V), 0., 1.), 3.);
  float rim = pow(1. - clamp(dot(N, V), 0., 1.), 2.2) * smoothstep(-.1, .6, N.x * .9 + N.y * .3);
  vec3 eyes = vec3(uGaze * .1, .85) - vPos;
  float glow = clamp(dot(N, normalize(eyes)) * .6 + .4, 0., 1.) / (1. + 5.5 * dot(eyes, eyes));

  // Lightning comes from behind and above.
  float strike = uFlash * (fres * 1.4 + .35 * clamp(N.y, 0., 1.));

  if (part > 2.5 && part < 3.5) {
    // The face is a hole. Only the faintest edge shows.
    outColor = vec4(vec3(.022, .008, .07) + vec3(.10, .03, .24) * fres * uLight + vec3(.5, .28, .06) * .05 * uFlare, 1.);
    return;
  }

  float reach = smoothstep(uLight * 5.2, uLight * 5.2 - 1.4, length(vPos.xy));
  float heat = (diffuse * .74 * shade + spec * .34 * shade + rim * .52 + glow * (1.3 + 2. * uFlare) + strike) * reach;
  heat *= .93 + .14 * noise(vRest.xy * 3. + uTime * .15);

  // Firelight climbs from below.
  float lick = uSpell.x * clamp(.55 - N.y * .5, 0., 1.) * (.45 + .5 * noise(vec2(vPos.x * 2., vPos.y * 1.6 - uTime * 3.)));
  heat += lick * .55;

  if (part > 7.5) heat = max(heat, .5) + .25 + uFlare * .8;
  // Cool towards the wordmark so the letters stay clear of him.
  float sink = smoothstep(uFloor - .3 * uScale, uFloor + .5 * uScale, gl_FragCoord.y);
  heat *= mix(.14, 1., sink);
  float weight = mix(.10, .86, smoothstep(.02, .95, heat));
  float ink = engrave(vData.x * LINES, weight);

  // Hems, brim edge and hat band are solid piping.
  float piping = smoothstep(.35, .65, trim);
  if (part > 4.5 && part < 5.5) {
    // The outside of the collar is plain leather, like the hat band.
    vec3 facing = normalize(vNor);
    vec2 radial = normalize(vRest.xz);
    if (dot(facing, V) * dot(facing.xz, radial) > 0.) piping = 1.;
  }
  ink = mix(ink, 1., piping);
  heat = mix(heat, heat * .55 + .46 * reach, piping);

  float frost = frostAt(screen);
  vec3 lit = mix(thermal(heat), glacial(heat * 1.05), frost);
  vec3 cloth = mix(vec3(.034, .012, .125), vec3(.012, .03, .14), frost) * (1. + 1.4 * heat) * mix(.35, 1., sink);
  vec3 color = mix(cloth, lit * (.82 + .35 * heat) * mix(.35, 1., sink), ink);

  color += vec3(1.6, .55, .18) * ember;
  outColor = vec4(color, 1.);
}
`;

export const FULLSCREEN_VERT = /* glsl */ `#version 300 es
void main() {
  vec2 p = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2);
  gl_Position = vec4(p * 2. - 1., 0., 1.);
}
`;

export const FIELD_FRAG = /* glsl */ `${COMMON}${ENGRAVE}
out vec4 outColor;

uniform vec3 uPointer;    // world xy, strength
uniform vec4 uRings[4];   // world xy, radius, power
uniform vec4 uSigil;      // kind, drawn (0..1), brightness, spin
uniform vec4 uBolt;       // seed, x, brightness, unused

const float LINES = 18.;

float stroke(float d, float px) {
  return clamp(.5 + px * .5 - abs(d) * uScale, 0., 1.);
}
float segment(vec2 p, vec2 a, vec2 b) {
  vec2 pa = p - a, ba = b - a;
  return length(pa - ba * clamp(dot(pa, ba) / dot(ba, ba), 0., 1.));
}
float polygon(vec2 p, float n, float r) {
  float a = atan(p.x, p.y), s = 6.28318 / n;
  return cos(floor(.5 + a / s) * s - a) * length(p) - r * cos(3.14159 / n);
}
vec2 spin(vec2 p, float a) {
  float c = cos(a), s = sin(a);
  return vec2(c * p.x - s * p.y, s * p.x + c * p.y);
}

// The casting circle behind him. Each spell has its own figure inside.
float sigil(vec2 p, float px) {
  float r = length(p), a = atan(p.x, p.y) / 6.28318 + .5;
  float R = 1.82, kind = uSigil.x, turn = uSigil.w;
  float s = stroke(r - R, px * 1.7) + stroke(r - R * .93, px);
  float ticks = abs(fract(a * 72. + turn * 2.) - .5) / 72. * 6.28318 * r;
  s += stroke(ticks, px) * step(R * .93, r) * step(r, mix(R * .965, R, step(.5, fract(a * 18. + turn * .5))));
  vec2 q = spin(p, turn);
  if (kind < .5) {
    s += stroke(polygon(q, 3., R * .93), px * 1.5);
    s += stroke(polygon(-q, 3., R * .465), px);
    s += stroke(r - R * .465, px);
  } else if (kind < 1.5) {
    vec2 k = q;
    float sector = 6.28318 / 6.;
    float b = atan(k.x, k.y);
    b = abs(mod(b + sector * .5, sector) - sector * .5);
    k = vec2(sin(b), cos(b)) * r;
    s += stroke(segment(k, vec2(0.), vec2(0., R * .93)), px * 1.5);
    for (int i = 0; i < 3; i++) {
      float y = R * (.42 + .17 * float(i));
      s += stroke(segment(k, vec2(0., y), vec2(R * (.17 - .03 * float(i)), y + R * .12)), px * 1.2);
    }
    s += stroke(polygon(q, 6., R * .36), px);
  } else if (kind < 2.5) {
    s += stroke(polygon(q, 4., R * .93), px * 1.5);
    s += stroke(polygon(spin(q, .7854), 4., R * .93), px * 1.5);
    s += stroke(r - R * .655, px);
  } else {
    s += stroke(r - R * .7, px * 1.5);
    s += stroke(length(q - vec2(R * .16, 0.)) - R * .54, px);
    s += stroke(length(q - vec2(R * .28, 0.)) - R * .42, px);
    s += stroke(length(q - vec2(R * .38, 0.)) - R * .32, px);
  }
  float drawn = smoothstep(0., .06, uSigil.y * 1.06 - fract(a + .5));
  return min(s, 1.) * drawn;
}

void main() {
  vec2 p = (gl_FragCoord.xy - uCenter) / uScale;
  float t = uTime, here = 1. - uSpell.w;
  float frost = frostAt(p);

  // His presence lifts the field into a bow wave.
  vec2 e = (p - vec2(0., .05)) / vec2(2.3 + .12 * max(uCenter.x / uScale - 4., 0.), 1.75);
  float body = exp(-dot(e, e));
  float lift = .62 * body * here * uLight;
  lift += .055 * sin(p.x * 1.15 + t * .5 + p.y * .8) + .03 * sin(p.x * 2.7 - t * .65 + p.y * 1.9);
  vec2 m = p - uPointer.xy;
  float touch = exp(-dot(m, m) / .32) * uPointer.z;
  lift += .24 * touch;

  // Fire: the lines boil upward.
  float flame = 0.;
  if (uSpell.x > .001) {
    float floorY = (uFloor - uCenter.y) / uScale;
    float tongue = fbm(vec2(p.x * 1.5, p.y * .8 - t * 1.5) + fbm(vec2(p.x * 2.4, p.y * 1.6 - t * 2.2)) * .9);
    flame = uSpell.x * smoothstep(.12, .75, tongue + .55 - (p.y - floorY) * .24 - .1 * abs(p.x) * .4);
    lift += flame * (tongue - .3) * .8;
  }

  // Frost: smooth waves shatter into flat facets.
  float crack = 0.;
  if (frost > .001) {
    vec2 g = p * 1.35, i = floor(g), f = fract(g), id = vec2(0.), at = vec2(0.);
    float d1 = 9., d2 = 9.;
    for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
      vec2 o = vec2(x, y), h = o + hash2(i + o) - f;
      float d = dot(h, h);
      if (d < d1) { d2 = d1; d1 = d; id = i + o; at = h; } else if (d < d2) d2 = d;
    }
    vec2 tilt = hash2(id + 3.7) - .5;
    lift = mix(lift, dot(at, tilt) * 1.5 + (hash(id) - .5) * .3, frost);
    crack = frost * smoothstep(.10, .0, sqrt(d2) - sqrt(d1));
  }

  float ring = 0.;
  for (int i = 0; i < 4; i++) {
    if (uRings[i].w < .001) continue;
    float d = (length(p - uRings[i].xy) - uRings[i].z) / .34;
    ring += exp(-d * d) * uRings[i].w;
  }

  float r = length(e);
  float heat = .16 + .42 * exp(-r * r * .95) * here * uLight + .12 * (noise(p * .9 + vec2(0., -t * .15)) - .5);
  heat += touch * .30 + ring * .5 + flame * .75 + uFlash * .30 * exp(-abs(p.x - uBolt.y) * .5);
  heat = mix(heat, heat * 1.15 + .12 * hash(floor(p * 1.35)), frost);
  float wide = max(9., uCenter.x / uScale + 5.);
  heat *= mix(.15, 1., smoothstep(uLight * wide, uLight * wide - 4., length(p)));

  float sink = smoothstep(uFloor - .5 * uScale, uFloor + 1. * uScale, gl_FragCoord.y);
  heat *= mix(.35, 1., sink);
  float ink = engrave((p.y - lift) * LINES, mix(.07, .66, smoothstep(.02, 1., heat)));
  vec3 lit = mix(thermal(heat * .95), glacial(heat * 1.1), frost);

  vec3 deep = mix(vec3(.036, .013, .150), vec3(.105, .035, .42), exp(-r * r * .7) * mix(.35, 1., here) * uLight);
  deep = mix(deep, deep * vec3(.35, 1.1, 1.15), frost);
  deep += vec3(.34, .05, .03) * flame * flame * .5;
  deep += vec3(.20, .14, .50) * uFlash * .5;
  vec3 color = mix(deep, lit * (.55 + .6 * heat), ink) * mix(.42, 1., sink);
  color += glacial(.75) * crack * .22;

  // Lightning.
  if (uBolt.z > .001) {
    for (int k = 0; k < 2; k++) {
      float seed = uBolt.x + float(k) * 9.1, y = p.y * 1.4;
      float path = (fbm(vec2(y, seed)) - .5) * 1.7 + (noise(vec2(y * 6., seed)) - .5) * .28 + (noise(vec2(y * 19., seed)) - .5) * .09;
      path += float(k) * (2.2 - p.y) * .33 * sign(uBolt.y);
      float d = abs(p.x - uBolt.y - path);
      float power = uBolt.z * (k == 0 ? 1. : .55);
      color += vec3(1.5, 1.35, 1.7) * power * (smoothstep(.026, .004, d) * 1.6 + .035 / (d + .05));
    }
  }

  if (uSigil.z > .001) {
    vec3 tint = uSigil.x < .5 ? vec3(1.7, .72, .22) : uSigil.x < 1.5 ? vec3(.55, 1.25, 1.7) : uSigil.x < 2.5 ? vec3(1.35, 1.1, 1.8) : vec3(1.4, .3, .95);
    color += tint * sigil(p - vec2(0., .1), max(uRes.y / 900., 1.)) * uSigil.z;
  }

  outColor = vec4(color, 1.);
}
`;

export const SPARK_VERT = /* glsl */ `${COMMON}
uniform float uPixel;
out vec3 vTint;
out float vSoft;

void main() {
  float id = float(gl_VertexID);
  vec2 seed = vec2(id * .731, id * 1.37);
  vec2 h = hash2(seed), k = hash2(seed + 5.1);
  bool snow = gl_VertexID % 2 == 0;
  vec2 span = uRes / uScale + 1.;
  vec2 low = -uCenter / uScale - .5;
  float life, size, power;
  vec2 p;
  if (snow) {
    life = fract(h.y - uTime * (.05 + .06 * k.x));
    p = vec2(h.x + .03 * sin(uTime * .8 + id), life);
    size = mix(2., 11., k.y * k.y * k.y);
    power = uSpell.y;
    vTint = vec3(.75, 1.05, 1.3);
  } else {
    life = fract(h.y + uTime * (.12 + .22 * k.x));
    p = vec2(h.x + .025 * sin(uTime * 2.3 + id) * life, life);
    size = mix(2.4, 7., k.y * k.y) * (1. - life * .7);
    power = uSpell.x * (1. - life);
    vTint = mix(vec3(2.2, 1.3, .4), vec3(1.8, .3, .15), life);
  }
  vTint *= power;
  vSoft = snow ? 1. : .4;
  gl_Position = vec4(((low + p * span) * uScale + uCenter) / uRes * 2. - 1., 0., 1.);
  gl_PointSize = power > .01 ? size * uPixel : 0.;
}
`;

export const SPARK_FRAG = /* glsl */ `#version 300 es
precision highp float;
in vec3 vTint;
in float vSoft;
out vec4 outColor;
void main() {
  float d = length(gl_PointCoord - .5) * 2.;
  outColor = vec4(vTint * smoothstep(1., 1. - vSoft, d), 0.);
}
`;

export const TEXT_FRAG = /* glsl */ `${COMMON}
uniform sampler2D uText;
uniform float uReveal;
uniform vec4 uRings[4];
out vec4 outColor;

void main() {
  vec2 uv = gl_FragCoord.xy / uRes;
  float a = texture(uText, vec2(uv.x, 1. - uv.y)).r;
  if (a < .002) discard;
  vec2 p = (gl_FragCoord.xy - uCenter) / uScale;
  float frost = frostAt(p);
  // Set like hot metal: arrives glowing, cools to bone white.
  float cool = uReveal * 1.7 - uv.x * .45;
  float shown = smoothstep(0., .25, cool);
  vec3 bone = mix(vec3(1., .93, .865), vec3(.82, .95, 1.), frost);
  bone = mix(bone, vec3(1., .80, .52), uSpell.x * .55);
  vec3 color = mix(vec3(2.1, .75, .22), bone, smoothstep(.2, 1.05, cool));
  // A passing shockwave reheats the letters.
  float ring = 0.;
  for (int i = 0; i < 4; i++) {
    float d = (length(p - uRings[i].xy) - uRings[i].z) / .5;
    ring += exp(-d * d) * uRings[i].w;
  }
  color = mix(color, mix(vec3(2., .72, .24), vec3(.7, 1.5, 2.), frost), clamp(ring * 1.3, 0., .85));
  color *= 1. + uFlash * .25;
  outColor = vec4(color, 1.) * a * shown;
}
`;

export const DOWN_FRAG = /* glsl */ `#version 300 es
precision highp float;
uniform sampler2D uTex;
uniform vec2 uTexel;
uniform float uThreshold;
uniform vec2 uOut;
out vec4 outColor;
void main() {
  vec2 uv = gl_FragCoord.xy / uOut;
  vec3 c = texture(uTex, uv).rgb * 4.;
  c += texture(uTex, uv + uTexel * vec2(1, 1)).rgb + texture(uTex, uv + uTexel * vec2(-1, 1)).rgb;
  c += texture(uTex, uv + uTexel * vec2(1, -1)).rgb + texture(uTex, uv + uTexel * vec2(-1, -1)).rgb;
  c /= 8.;
  if (uThreshold > 0.) {
    float l = max(c.r, max(c.g, c.b));
    c *= smoothstep(uThreshold, uThreshold + .55, l);
  }
  outColor = vec4(min(c, 6.), 1.);
}
`;

export const UP_FRAG = /* glsl */ `#version 300 es
precision highp float;
uniform sampler2D uTex;
uniform vec2 uTexel;
uniform vec2 uOut;
uniform float uGain;
out vec4 outColor;
void main() {
  vec2 uv = gl_FragCoord.xy / uOut, t = uTexel;
  vec3 c = texture(uTex, uv + t * vec2(-2, 0)).rgb + texture(uTex, uv + t * vec2(2, 0)).rgb;
  c += texture(uTex, uv + t * vec2(0, 2)).rgb + texture(uTex, uv + t * vec2(0, -2)).rgb;
  c += 2. * (texture(uTex, uv + t * vec2(-1, 1)).rgb + texture(uTex, uv + t * vec2(1, 1)).rgb);
  c += 2. * (texture(uTex, uv + t * vec2(-1, -1)).rgb + texture(uTex, uv + t * vec2(1, -1)).rgb);
  outColor = vec4(c / 12. * uGain, 1.);
}
`;

export const FINAL_FRAG = /* glsl */ `${COMMON}
uniform sampler2D uScene;
uniform sampler2D uBloom;
uniform vec4 uRings[4];
out vec4 outColor;

void main() {
  vec2 uv = gl_FragCoord.xy / uRes;
  vec2 p = (gl_FragCoord.xy - uCenter) / uScale;

  // Shockwaves bend everything they cross.
  vec2 bend = vec2(0.);
  float split = 0.;
  for (int i = 0; i < 4; i++) {
    if (uRings[i].w < .001) continue;
    vec2 d = p - uRings[i].xy;
    float l = length(d) + 1e-3, x = (l - uRings[i].z) / .42;
    float g = exp(-x * x) * uRings[i].w;
    bend -= d / l * x * g * .16;
    split += g;
  }
  // Heat shimmer while the fire burns.
  bend.x += uSpell.x * .012 * (noise(vec2(p.x * 5., p.y * 5. - uTime * 6.)) - .5);

  // Ease off at the borders so nothing is pulled in from outside the frame.
  vec2 inset = min(uv, 1. - uv) * uRes / uScale;
  vec2 o = bend * uScale / uRes * smoothstep(0., .5, min(inset.x, inset.y));
  vec2 fringe = o * .35 + vec2(split * .0012, 0.);
  vec3 c = vec3(texture(uScene, uv + o + fringe).r, texture(uScene, uv + o).g, texture(uScene, uv + o - fringe).b);
  c += texture(uBloom, uv + o).rgb;

  vec2 q = uv - .5;
  c *= 1. - smoothstep(.2, .7, dot(q, q)) * .4;
  // Roll highlights off softly, keep the darks untouched.
  float peak = max(c.r, max(c.g, c.b));
  float rolled = peak <= .95 ? peak : .95 + .05 * (1. - exp(-(peak - .95) / .4));
  c = mix(c * rolled / max(peak, 1e-3), vec3(rolled), smoothstep(1.3, 4., peak) * .6);
  c += (hash(gl_FragCoord.xy + fract(uTime) * 61.) - .5) * .012;
  outColor = vec4(c, 1.);
}
`;
