/** Shared by every fragment shader. Colour always comes from a black-body table indexed by temperature. */
const COMMON = `#version 300 es
precision highp float;
precision highp sampler2D;
uniform sampler2D uBody;
uniform float uTime;
vec3 bb(float k){ return texture(uBody, vec2(log2(clamp(k, 1000., 40000.) / 1000.) / 5.3219281, .5)).rgb; }
float h11(float p){ p = fract(p * .1031); p *= p + 33.33; return fract(p * (p + p)); }
float h31(vec3 p){ p = fract(p * .1031); p += dot(p, p.zyx + 31.32); return fract((p.x + p.y) * p.z); }
vec2 h22(vec2 p){ vec3 q = fract(vec3(p.xyx) * vec3(.1031, .1030, .0973)); q += dot(q, q.yzx + 33.33); return fract((q.xx + q.yz) * q.zy); }
float noise(vec3 p){
  vec3 i = floor(p), f = fract(p); f = f * f * f * (f * (f * 6. - 15.) + 10.);
  return mix(mix(mix(h31(i), h31(i + vec3(1,0,0)), f.x), mix(h31(i + vec3(0,1,0)), h31(i + vec3(1,1,0)), f.x), f.y),
             mix(mix(h31(i + vec3(0,0,1)), h31(i + vec3(1,0,1)), f.x), mix(h31(i + vec3(0,1,1)), h31(i + vec3(1,1,1)), f.x), f.y), f.z);
}
float fbm(vec3 p){ float a = .5, s = 0.; for (int i = 0; i < 5; i++){ s += a * noise(p); p = p * 2.03 + 11.7; a *= .5; } return s; }
// Emission lines: hydrogen alpha at 656 nm and doubly ionised oxygen at 501 nm.
// Distance to the nearest and second nearest of a jittered grid of points: convection cells.
vec2 cells(vec3 p){
  vec3 i = floor(p), f = fract(p); vec2 d = vec2(9.);
  for (int z = -1; z <= 1; z++) for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++){
    vec3 g = vec3(x, y, z), q = i + g, r = g - f + .5 + .42 * sin(uTime * .35 + 6.2832 * vec3(h31(q), h31(q + 19.), h31(q + 47.)));
    float e = dot(r, r); if (e < d.x) d = vec2(e, d.x); else if (e < d.y) d.y = e;
  }
  return sqrt(d);
}
const vec3 HA = vec3(1., .12, .075), O3 = vec3(.05, .72, .55);
`
export const FULL_VS = `#version 300 es
const vec2 P[3] = vec2[3](vec2(-1,-1), vec2(3,-1), vec2(-1,3));
out vec2 vUv;
void main(){ vec2 p = P[gl_VertexID]; vUv = p * .5 + .5; gl_Position = vec4(p, 0, 1); }`

/** Painted once per system into a texture: gas that glows by itself (rgb) and dust that only shows when lit (a). */
export const NEBULA_FS = COMMON + `
in vec2 vUv; out vec4 o;
uniform float uSeed; uniform vec4 uGas; // hydrogen, oxygen, dust, scale
void main(){
  vec2 q = (vUv - .5) * uGas.w;
  vec3 p = vec3(q, uSeed);
  vec3 w = vec3(fbm(p + 3.1), fbm(p + 17.3), 0.) - vec3(.48, .48, 0.);
  float a = fbm(p * 1.3 + w * 2.6), b = fbm(p * 1.9 - w * 3.1 + 40.), fine = fbm(p * 6. + w * 5.);
  float lane = smoothstep(.36, .62, b);
  float ridge = pow(1. - abs(2. * fbm(p * 2.4 + w * 2.) - 1.), 7.);
  float gas = pow(smoothstep(.34, .85, a), 1.7);
  vec3 c = HA * gas * (.35 + 1.4 * ridge) * uGas.x + O3 * pow(smoothstep(.42, .9, b), 2.) * (.3 + ridge) * uGas.y;
  c *= .25 + 1.5 * fine * fine * 2.;
  c *= 1. - .75 * smoothstep(.5, .7, fbm(p * 2.2 + 70. + w));
  float dust = (smoothstep(.3, .75, a * .6 + fine * .5) * .8 + ridge * .5) * uGas.z * (.35 + lane);
  o = vec4(c, dust);
}`

/** Sky, dust lit by whatever is burning nearby, and the title. uLight holds the blurred lights of this frame. */
export const SKY_FS = COMMON + `
in vec2 vUv; out vec4 o;
uniform sampler2D uNebula, uLight, uTitle;
uniform vec2 uCam, uRes; uniform float uScale, uSeed, uStars; uniform vec4 uTitleBox; uniform float uTitleOn, uPx; uniform vec4 uLamp[12]; uniform int uLamps;
vec3 stars(vec2 w, float cell, float sizePx, float rich, float layer){
  vec2 g = w / cell, id = floor(g), f = fract(g); vec2 r = h22(id + layer * 37. + uSeed);
  float keep = step(1. - rich, h31(vec3(id, layer + uSeed)));
  vec2 at = .15 + .7 * r; float d = length(f - at) * cell * uScale;
  // Far more faint stars than bright ones, and only the bright ones show much colour.
  float mag = pow(h31(vec3(id.yx, layer * 7. + 2.)), 14.);
  float t = mix(3600., 13000., pow(h31(vec3(id, layer + 9.)), 1.6));
  float s = sizePx * (.62 + .8 * mag);
  return mix(vec3(.8, .86, 1.), bb(t), .25 + .6 * mag) * keep * (.045 + 1.9 * mag) * exp(-d * d / (s * s));
}
void main(){
  vec2 px = vUv * uRes, w = (px - .5 * uRes) / uScale; w.y = -w.y; vec2 world = w + uCam;
  vec4 neb = texture(uNebula, (w + uCam * .55) / 2300. + .5);
  vec3 light = texture(uLight, vUv).rgb;
  vec3 c = neb.rgb * .22;
  vec2 far = w + uCam * .3;
  c += (stars(far, 15., .8 * uPx, .55 * uStars, 1.) * .55 + stars(far, 34., 1. * uPx, .6 * uStars, 2.) + stars(w + uCam * .45, 120., 1.35 * uPx, .5, 3.) * 1.5) * (1. - .8 * min(1., neb.a * .8));
  // Direct light from every star, falling off with the square of distance from a source held just above the plane.
  vec3 sunlight = vec3(0);
  for (int i = 0; i < uLamps; i++){ vec2 g = uLamp[i].xy - world; sunlight += bb(uLamp[i].w) * uLamp[i].z / (dot(g, g) + 5000.); }
  c += neb.a * (light * .42 + sunlight * .30);
  if (uTitleOn > 0.){
    vec2 t = (px / uPx - uTitleBox.xy) / uTitleBox.zw; t.y = (uRes.y / uPx - px.y / uPx - uTitleBox.y) / uTitleBox.w;
    if (t.x > 0. && t.x < 1. && t.y > 0. && t.y < 1.){
      float m = texture(uTitle, t).a;
      vec2 e = vec2(1.6) / uTitleBox.zw;
      // The letters have no colour of their own. A bevel turns them toward or away from the light.
      vec2 n = vec2(texture(uTitle, t - vec2(e.x, 0)).a - texture(uTitle, t + vec2(e.x, 0)).a, texture(uTitle, t - vec2(0, e.y)).a - texture(uTitle, t + vec2(0, e.y)).a);
      vec2 s = vec2(26.) / uRes * uPx;
      vec3 gx = texture(uLight, vUv + vec2(s.x, 0)).rgb - texture(uLight, vUv - vec2(s.x, 0)).rgb;
      vec3 gy = texture(uLight, vUv - vec2(0, s.y)).rgb - texture(uLight, vUv + vec2(0, s.y)).rgb;
      vec3 rim = max(vec3(0), -(gx * n.x + gy * n.y));
      float grain = .94 + .12 * noise(vec3(px / uPx * .5, 1.));
      vec3 face = (vec3(.012, .013, .016) + light * 1.5 + sunlight * 1.5) * grain;
      c = mix(c, face + rim * 7., m * uTitleOn);
    }
  }
  o = vec4(c, 1);
}`

/** Schwarzschild lensing. Rays are integrated through u'' = -u + 3/2 rs u², written as a central force in 3D. */
export const HOLE_FS = COMMON + `
in vec2 vUv; out vec4 o;
uniform sampler2D uSky; uniform vec2 uCam, uRes, uHole; uniform float uScale, uRs, uFade;
const float Z = 18.;
vec3 sky(vec2 q){ vec2 w = q * uRs + uHole - uCam; w.y = -w.y; vec2 uv = w * uScale / uRes + .5; 
  uv = abs(uv); uv = 1. - abs(1. - mod(uv, 2.)); return texture(uSky, uv).rgb; }
void main(){
  vec2 px = vUv * uRes, w = (px - .5 * uRes) / uScale; w.y = -w.y;
  vec2 q = (w + uCam - uHole) / uRs; float b = length(q);
  vec3 weak = sky(q - q / b * 2. * Z / b * uFade);
  if (b > 15.){ o = vec4(weak, 1); return; }
  vec3 p = vec3(q, Z), v = vec3(0, 0, -1), h = cross(p, v); float h2 = dot(h, h);
  vec3 N = normalize(vec3(.22, .93, .30)); float side = dot(p, N);
  vec3 col = vec3(0); float through = 1.; bool gone = false;
  for (int i = 0; i < 110; i++){
    float r = length(p); if (r < 1.02){ gone = true; break; }
    if (p.z < -Z || (r > 24. && dot(p, v) > 0.)) break;
    float dt = clamp(r * .11, .06, 1.1); vec3 was = p;
    v += -1.5 * h2 * p / (r * r * r * r * r) * dt; p += v * dt;
    float now = dot(p, N);
    if (now * side < 0. && through > .02){
      vec3 at = mix(was, p, side / (side - now)); float d = length(at);
      if (d > 3. && d < 9.5){
        vec3 way = normalize(cross(N, at)); float beta = sqrt(.5 / (d - 1.));
        float g = sqrt(1. - 1.5 / d) / (1. + dot(way, normalize(v)) * beta);
        float turn = uTime * 2.6 / (d * sqrt(d)) * 6.;
        vec3 e1 = normalize(cross(N, vec3(0, 0, 1))), e2 = cross(N, e1);
        float x = dot(at, e1), y = dot(at, e2), c = cos(turn), s = sin(turn); vec2 k = vec2(x * c - y * s, x * s + y * c);
        float streak = .35 + 1.3 * noise(vec3(k * 1.4, d * 3.)) * noise(vec3(k * .5, d * 7. + 4.)) * 2.;
        float band = smoothstep(3., 3.5, d) * smoothstep(9.5, 5., d);
        float temp = 7200. * pow(d / 3., -.75) * g;
        float a = band * clamp(streak, 0., 1.4);
        col += through * bb(temp) * pow(g, 3.6) * a * 2.6; through *= 1. - .75 * min(1., a);
      }
    }
    side = now;
  }
  vec3 back = vec3(0);
  if (!gone && v.z < -.05) back = sky(p.xy - v.xy / v.z * (p.z + Z));
  col += through * back;
  o = vec4(mix(mix(sky(q), col, uFade), weak, smoothstep(11., 15., b)), 1);
}`

/** One quad per body. Kinds: 0 star, 1 giant, 2 hot remnant, 3 comet, 4 pulsar. */
export const BODY_VS = `#version 300 es
layout(location=0) in vec4 aA; // x, y, radius, reach in radii
layout(location=1) in vec4 aB; // temperature, seed, kind, glow
layout(location=2) in vec4 aC; // axis x, axis y, stretch, fade
uniform vec2 uCam, uRes; uniform float uScale;
out vec2 vQ; flat out vec4 vB; flat out vec4 vC; flat out float vPx; flat out float vReach;
void main(){
  vec2 c = vec2(gl_VertexID & 1, gl_VertexID >> 1) * 2. - 1.;
  vQ = c * aA.w; vB = aB; vC = aC; vPx = aA.z * uScale; vReach = aA.w;
  vec2 q = vQ, ax = aC.xy;
  q = ax * dot(q, ax) * aC.z + (q - ax * dot(q, ax)) / sqrt(aC.z);
  vec2 w = (aA.xy + q * aA.z - uCam) * uScale; w.y = -w.y;
  gl_Position = vec4(w / uRes * 2., 0, 1);
}`
export const BODY_FS = COMMON + `
in vec2 vQ; flat in vec4 vB; flat in vec4 vC; flat in float vPx; flat in float vReach; out vec4 o;
void main(){
  float temp = vB.x, seed = vB.y, kind = vB.z, glow = vB.w, fade = vC.w;
  vec2 q = vQ; float d = length(q); vec3 c = vec3(0); float cover = 0.;
  float edge = smoothstep(vReach, vReach * .55, d);
  if (kind == 3.){
    // Dust lags behind the straight ion tail, which streams directly away from the star.
    vec2 ax = vC.xy; float x = dot(q, ax), y = q.x * ax.y - q.y * ax.x; float L = vReach * .9, len = glow;
    float t = clamp(x / (L * len), 0., 1.);
    float ion = exp(-pow(abs(y) / (.32 + x * .035), 2.)) * smoothstep(0., .6, x) * pow(1. - t, 1.6) * (.6 + .8 * noise(vec3(x * .5 - uTime * 5., y * 3., seed)));
    float yy = y - x * x * .012; float dust = exp(-pow(abs(yy) / (.5 + x * .13), 2.)) * smoothstep(0., 1., x) * pow(1. - t, 2.2) * (.7 + .5 * noise(vec3(x * .8 - uTime * 2., yy * 2., seed)));
    c += vec3(.22, .5, 1.) * ion * 1.1 + bb(5600.) * dust * .75;
    // Coma: diatomic carbon glows green.
    c += vec3(.16, .85, .5) * exp(-d * 1.15) * 1.3 + bb(7000.) * exp(-d * d * 3.) * 4.;
    o = vec4(c * edge * fade, 0); return;
  }
  float bump = kind == 1. ? 1. + .035 * (noise(vec3(normalize(q + 1e-5) * 2.2, uTime * .12)) - .5) * (1. + glow * 2.) : 1.;
  d /= bump; q /= bump;
  float aa = 1.2 / vPx, disk = smoothstep(1. + aa, 1. - aa, d);
  if (disk > 0.){
    float mu = sqrt(max(0., 1. - d * d)); vec3 n = vec3(q, mu);
    float a = uTime * (kind == 1. ? .02 : .06) + seed; n = vec3(n.x * cos(a) + n.z * sin(a), n.y, n.z * cos(a) - n.x * sin(a));
    // Real granules are far smaller than this. The cell size follows the star's size on screen so they stay visible.
    float size = clamp(vPx * (kind == 1. ? .055 : .16), 2.6, 11.);
    vec3 p = n * size + seed * 7.;
    p += (vec3(noise(p * .9), noise(p * .9 + 31.), noise(p * .9 + 59.)) - .5) * .7;
    vec2 near = cells(p); float lane = smoothstep(-.06, .46, near.y - near.x), gran = lane * (1. - .35 * near.x);
    if (vPx > 45.){ vec2 fine = cells(p * 2.6 + 5.); gran = gran * .72 + .28 * smoothstep(0., .4, fine.y - fine.x); }
    float wide = fbm(n * 2.2 + seed + uTime * .02);
    vec3 sq = n * 3.4 + seed * 3. + (vec3(fbm(p * .8), fbm(p * .8 + 9.), 0.) - .5) * 1.1;
    float spot = kind == 1. ? 0. : smoothstep(.70, .80, noise(sq)) * (temp < 8000. ? 1. : 0.);
    float hot = kind == 1. ? 1. + glow * .4 * smoothstep(.5, .2, gran) : 1.;
    // Eddington's grey atmosphere: we see less deep, and so cooler, toward the limb.
    float T = temp * pow(.75 * (mu + .6667), .25) * 1.055 * (1. + .15 * (gran - .55) + (kind == 1. ? .42 : .2) * (wide - .48) - .15 * spot) * hot;
    // How visible brightness follows temperature at 550 nm.
    float e = pow(T / temp, 26160. / temp);
    float level = kind == 1. ? 1.0 : mix(1.35, 2.3, smoothstep(3000., 14000., temp));
    if (kind == 2. || kind == 4.){ e = 1.; level = 9.; }
    c = bb(T) * e * level * (1. + (kind == 1. ? 0. : glow * .9));
    cover = disk; c *= disk;
  }
  float h = max(0., d - 1.);
  if (d > 1. - aa){
    vec2 dir = q / max(d, 1e-4); float out1 = 1. - disk;
    vec3 tint = bb(temp);
    float ray = noise(vec3(dir * 3.1, seed + uTime * .05)) * .6 + noise(vec3(dir * 8.5, seed - uTime * .08)) * .4;
    float strength = kind == 1. ? .55 : kind >= 2. ? 1.6 : .8;
    c += out1 * tint * strength * (exp(-h * 3.) * (.25 + 1.5 * ray * ray * 2.) + .10 / (1. + h * h * 14.)) * edge * (1. + glow * .8);
    if (kind < 2. && vPx > 5.){
      c += out1 * HA * exp(-h * 26.) * (temp < 9000. ? 1.5 : 0.);
      // Prominences: loops of hydrogen standing on the limb, held up by the field.
      float th = atan(q.y, q.x);
      for (int i = 0; i < 4; i++){
        float k = float(i) + seed * 3.7, at = h11(k) * 6.2832 + uTime * .02 * (h11(k + 2.) - .5), wide = .10 + .16 * h11(k + 5.), tall = (.12 + .30 * h11(k + 8.)) * (.7 + .3 * sin(uTime * .3 + k * 5.));
        float x = atan(sin(th - at), cos(th - at)) / wide, y = h / tall;
        vec2 wob = vec2(noise(vec3(dir * 13., uTime * .3 + k)), noise(vec3(dir * 11., 9. - uTime * .25 + k))) - .5;
        float arch = abs(length(vec2(x, y) + wob * .55) - 1.);
        c += out1 * HA * (exp(-arch * arch * 60.) * 1.9 + exp(-arch * 5.) * .22) * step(0., 2.2 - abs(x)) * smoothstep(1.9, .9, y) * (temp < 9000. ? 1. : 0.);
      }
    }
  }
  if (kind == 4.){
    // Dipole field lines, r = L sin²θ, about the magnetic axis. They end where the light cylinder cuts them.
    vec2 ax = vC.xy; float s = abs(q.x * ax.y - q.y * ax.x) / max(d, 1e-4), L = d / max(s * s, 1e-3) , top = 9.33;
    float lines = pow(.5 + .5 * cos(6.2832 * log2(L) * 2.4), 18.) * step(1.1, d) * smoothstep(top * 1.02, top * .9, L);
    c += vec3(.45, .65, 1.) * lines * .5 * (.5 + noise(vec3(q * .8, uTime * .7)));
  }
  o = vec4(c * fade, cover * fade);
}`

/** Wake, ghost, loop outlines and the aim line are all ribbons. */
export const RIBBON_VS = `#version 300 es
layout(location=0) in vec4 aA; // x, y, side, age
layout(location=1) in vec2 aB; // length along, speed over cruise
uniform vec2 uCam, uRes; uniform float uScale;
out vec4 vA;
void main(){ vec2 w = (aA.xy - uCam) * uScale; w.y = -w.y; gl_Position = vec4(w / uRes * 2., 0, 1); vA = vec4(aA.zw, aB); }`
export const RIBBON_FS = COMMON + `
in vec4 vA; out vec4 o; uniform float uKind, uAlpha;
void main(){
  float s = vA.x, age = vA.y, l = vA.z, fast = vA.w;
  if (uKind == 1.){ float dash = smoothstep(.0, .12, abs(fract(l / 15.) - .5) - .16); o = vec4(vec3(.62, .72, .86) * exp(-s * s * 5.) * dash * uAlpha * (1. - age), 0); return; }
  if (uKind == 2.){ float dash = smoothstep(.25, .05, abs(fract(l / 11.) - .5)); o = vec4(vec3(1.) * exp(-s * s * 6.) * dash * uAlpha * (1. - age), 0); return; }
  if (uKind == 4.){ o = vec4(vec3(.50, .66, 1.) * exp(-s * s * 4.) * uAlpha, 0); return; }
  if (uKind == 5.){ float dash = smoothstep(.14, .02, abs(fract(l / 17.) - .5) - .26); o = vec4(bb(2300.) * exp(-s * s * 4.) * dash * uAlpha, 0); return; }
  // Plasma cools as it ages, so the colour of the wake is also how long it has left.
  float T = mix(15000., 1700., pow(age, .62)) * (.8 + .25 * fast);
  float f1 = noise(vec3(l * .05 - uTime * .9, s * 2.2, uTime * .5)), f2 = noise(vec3(l * .16 + uTime * .6, s * 5., 4.));
  float thread = exp(-pow((s - (f1 - .5) * .8) * 6., 2.)) + .8 * exp(-pow((s + (f2 - .5) * .9) * 7., 2.));
  float sheath = exp(-s * s * 3.2) * (.35 + .5 * f1);
  float end = smoothstep(1., .82, age);
  vec3 c = bb(T) * (thread * mix(2.4, .7, age) + sheath * mix(.8, .5, age)) * end;
  if (uKind == 3.) c = bb(9000.) * (exp(-s * s * 14.) * 3. + exp(-s * s * 2.5) * .5);
  o = vec4(c * uAlpha, 0);
}`
export const FILL_VS = `#version 300 es
layout(location=0) in vec2 aP; uniform vec2 uCam, uRes; uniform float uScale;
void main(){ vec2 w = (aP - uCam) * uScale; w.y = -w.y; gl_Position = vec4(w / uRes * 2., 0, 1); }`
export const FILL_FS = `#version 300 es
precision highp float; out vec4 o; uniform vec4 uColor; void main(){ o = vec4(uColor.rgb * uColor.a, 0); }`

export const POINT_VS = `#version 300 es
layout(location=0) in vec4 aA; // x, y, size, temperature
layout(location=1) in float aI; uniform vec2 uCam, uRes; uniform float uScale; out float vT, vI;
void main(){ vec2 w = (aA.xy - uCam) * uScale; w.y = -w.y; gl_Position = vec4(w / uRes * 2., 0, 1); gl_PointSize = max(1.5, aA.z * uScale); vT = aA.w; vI = aI; }`
export const POINT_FS = COMMON + `
in float vT, vI; out vec4 o; void main(){ vec2 p = gl_PointCoord * 2. - 1.; float d = dot(p, p); o = vec4((vT < 0. ? HA : bb(vT)) * vI * exp(-d * 4.), 0); }`

/** Everything that fills the arena: gravity contours, the clock on the heliopause, beams and blast fronts. */
export const FIELD_FS = COMMON + `
in vec2 vUv; out vec4 o; uniform vec2 uCam, uRes; uniform float uScale, uEdge, uClock, uContour, uUrgent, uPx, uRing;
uniform vec4 uMass[12]; uniform int uCount; uniform vec4 uBeam; uniform vec2 uBlast; uniform vec4 uShip;
void main(){
  vec2 px = vUv * uRes, w = (px - .5 * uRes) / uScale; w.y = -w.y; vec2 p = w + uCam; float r = length(p); vec3 c = vec3(0); float one = uPx / uScale;
  if (uRing > 0.){
    float d = abs(r - uEdge), a = atan(p.x, -p.y); a = a < 0. ? a + 6.28319 : a; float f = a / 6.28319;
    float full = step(.999, uClock), lit = max(full, smoothstep(uClock + .002, uClock - .002, f));
    // The glow fades in along the ring, or it would be cut off in a straight line where the ring begins.
    float soft = max(full, smoothstep(0., .03, f) * smoothstep(uClock + .002, uClock - .02, f)), n = noise(vec3(p * .02, uTime * .4));
    vec3 hot = mix(bb(6200.) * .9, HA * 1.7, uUrgent);
    c += (hot * (exp(-d * d / (1.5 * one * one)) * .9 * lit + exp(-d / (3. + 5. * n)) * .07 * soft) + vec3(.3, .36, .46) * exp(-d * d / (1.1 * one * one)) * .3 * (1. - lit)) * uRing;
    float head = length(p - uEdge * vec2(sin(uClock * 6.28319), -cos(uClock * 6.28319)));
    c += hot * exp(-head * head / 14.) * 2.4 * step(uClock, .999) * uRing;
  }
  if (uContour > 0. && r < uEdge){
    float pot = 0.; for (int i = 0; i < uCount; i++) pot += uMass[i].z / max(length(p - uMass[i].xy) - (uMass[i].w < 0. ? 16. : 0.), abs(uMass[i].w));
    float v = log2(pot) * 7., g = fwidth(v), l = abs(fract(v) - .5) / max(g, 1e-4), major = step(.5, fract(floor(v) * .25 + .01) * 4. - 2.4);
    c += vec3(.50, .60, .74) * smoothstep(1.3, .2, l / uPx) * uContour * (.10 + .10 * major) * smoothstep(uEdge, uEdge - 60., r) * smoothstep(.55, .25, g);
  }
  if (uBeam.w > 0.){
    float x = dot(p, uBeam.xy), y = p.x * uBeam.y - p.y * uBeam.x, ax = abs(x), wd = 3.5 + ax * .028, out1 = smoothstep(uBeam.z - 6., uBeam.z + 10., r);
    float core = exp(-y * y / (wd * wd)), n = .6 + .8 * noise(vec3(ax * .03 - uTime * 7., y * .15, 0.));
    // Afterglow trails the beam so its direction of travel is readable.
    float phase = atan(y, x) * uBeam.w; phase = mod(phase + 6.28319, 3.14159); 
    float trail = exp(-phase * 5.5) * .12;
    c += bb(26000.) * (core * n * mix(.25, 1.15, out1) + exp(-abs(y) / (wd * 3.)) * .18 + trail * out1) * smoothstep(uEdge * 1.35, uEdge * .5, r);
    float cyl = abs(r - uBeam.z); c += vec3(.4, .6, 1.) * (exp(-cyl * cyl / (1.4 * one * one)) * .55 + exp(-cyl / 9.) * .06);
  }
  if (uBlast.x > 0.){
    float d = r - uBlast.x, n = noise(vec3(normalize(p) * 7., uBlast.x * .012)), f = uBlast.y;
    float front = exp(-pow(max(d, 0.) / 3., 2.)) * exp(min(d, 0.) / (12. + 60. * n));
    c += (bb(16000.) * front * 1.7 + HA * exp(-pow((d + 38. + 40. * n) / 26., 2.)) * .7 + O3 * exp(-pow((d + 14.) / 12., 2.)) * .5) * f;
  }
  o = vec4(c, 0);
}`

export const SHIP_FS = COMMON + `
in vec2 vQ; flat in vec4 vB; flat in vec4 vC; flat in float vPx; flat in float vReach; out vec4 o;
uniform sampler2D uLight; uniform vec2 uRes;
float tri(vec2 p, vec2 a, vec2 b, vec2 c){ vec2 e0=b-a,e1=c-b,e2=a-c,v0=p-a,v1=p-b,v2=p-c; vec2 q0=v0-e0*clamp(dot(v0,e0)/dot(e0,e0),0.,1.),q1=v1-e1*clamp(dot(v1,e1)/dot(e1,e1),0.,1.),q2=v2-e2*clamp(dot(v2,e2)/dot(e2,e2),0.,1.); float s=sign(e0.x*e2.y-e0.y*e2.x); vec2 d=min(min(vec2(dot(q0,q0),s*(v0.x*e0.y-v0.y*e0.x)),vec2(dot(q1,q1),s*(v1.x*e1.y-v1.y*e1.x))),vec2(dot(q2,q2),s*(v2.x*e2.y-v2.y*e2.x))); return -sqrt(d.x)*sign(d.y); }
void main(){
  vec2 ax = vC.xy, q = vec2(dot(vQ, ax), abs(vQ.x * ax.y - vQ.y * ax.x)); float roll = vQ.x * ax.y - vQ.y * ax.x;
  float hull = tri(q, vec2(1.25, 0.), vec2(-.62, .30), vec2(-.42, -.3)), wing = tri(q, vec2(.15, .12), vec2(-.95, 1.), vec2(-.42, .1));
  float d = min(hull, wing), aa = 1.1 / vPx, m = smoothstep(aa, -aa, d);
  vec3 light = texture(uLight, gl_FragCoord.xy / uRes).rgb;
  vec3 face = vec3(.92, .95, 1.) * (.9 + .5 * sign(roll) * .3 + .5 * smoothstep(-.16, 0., hull)) + light * 1.2;
  float x = -q.x - .42; float burn = vB.w; 
  vec3 fire = bb(mix(8000., 17000., burn)) * exp(-pow(q.y / (.13 + .05 * burn), 2.)) * smoothstep(0., .1, x) * exp(-x * mix(2.6, .85, burn)) * (1.4 + burn * 3.) * (.8 + .4 * noise(vec3(x * 4. + uTime * 30., 0., 0.)));
  float shield = vC.z > 0. ? exp(-pow((length(vQ) - 1.65) * 9., 2.)) * vC.z : 0.;
  // Surge left, as an arc behind the ship.
  float gauge = 0.; if (vB.y >= 0.){ float r = length(vQ), a = abs(atan(roll, -dot(vQ, ax))); float band = smoothstep(.13, .02, abs(r - 2.35)); gauge = band * (step(a, vB.y * 1.15) * .85 + step(a, 1.15) * .16); }
  o = vec4((face * m + fire * (1. - m) + HA * shield * 1.4 + bb(vB.y < .2 ? 2400. : 7500.) * gauge) * vC.w, m * vC.w);
}`
export const SHIP_VS = BODY_VS.replace('* aC.z + (q - ax * dot(q, ax)) / sqrt(aC.z)', '+ (q - ax * dot(q, ax))')

export const DOWN_FS = `#version 300 es
precision highp float; in vec2 vUv; out vec4 o; uniform sampler2D uTex; uniform vec2 uTexel; uniform float uFirst;
vec3 t(float x, float y){ return texture(uTex, vUv + uTexel * vec2(x, y)).rgb; }
vec3 k(vec3 c){ return uFirst > 0. ? min(c, 24.) / (1. + max(c.r, max(c.g, c.b)) * .12) : c; }
void main(){
  vec3 a = k(t(-1.,-1.)) + k(t(1.,-1.)) + k(t(-1.,1.)) + k(t(1.,1.));
  vec3 b = k(t(-2.,-2.)) + k(t(2.,-2.)) + k(t(-2.,2.)) + k(t(2.,2.)), e = k(t(0.,-2.)) + k(t(0.,2.)) + k(t(-2.,0.)) + k(t(2.,0.));
  o = vec4(a * .125 + b * .03125 + e * .0625 + k(t(0.,0.)) * .125, 1);
}`
export const UP_FS = `#version 300 es
precision highp float; in vec2 vUv; out vec4 o; uniform sampler2D uTex; uniform vec2 uTexel; uniform float uGain;
vec3 t(float x, float y){ return texture(uTex, vUv + uTexel * vec2(x, y)).rgb; }
void main(){ o = vec4((t(-1.,-1.) + t(1.,-1.) + t(-1.,1.) + t(1.,1.) + 2. * (t(0.,-1.) + t(0.,1.) + t(-1.,0.) + t(1.,0.)) + 4. * t(0.,0.)) / 16. * uGain, 1); }`

export const FINAL_FS = `#version 300 es
precision highp float; in vec2 vUv; out vec4 o; uniform sampler2D uScene, uBloom; uniform vec2 uRes; uniform float uGrain, uExpose, uDim; uniform vec4 uWarp;
float h(vec2 p){ vec3 q = fract(vec3(p.xyx) * .1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
void main(){
  vec2 uv = vUv;
  if (uWarp.w > 0.){ // The blast front bends the light passing through it.
    vec2 d = (uv - uWarp.xy) * uRes; float r = length(d), k = (r - uWarp.z) / 26.; uv -= d / max(r, 1.) * k * exp(-k * k) * uWarp.w / uRes;
  }
  vec3 c = texture(uScene, uv).rgb + texture(uBloom, uv).rgb * .16;
  vec2 v = vUv - .5; c *= (1. - .55 * dot(v, v)) * uExpose;
  // Rolling off each channel alone bleaches warm light. Rolling off the brightest keeps its colour. Use some of both.
  float top = max(max(c.r, max(c.g, c.b)), 1e-5); c = mix(c * (1. - exp(-top * 1.25)) / top, 1. - exp(-c * 1.25), .28);
  c = mix(1.055 * pow(c, vec3(1. / 2.4)) - .055, c * 12.92, vec3(lessThan(c, vec3(.0031308))));
  c *= uDim;
  o = vec4(c + (h(gl_FragCoord.xy + uGrain) - .5) * .022, 1);
}`
