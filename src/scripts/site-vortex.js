/**
 * 標準の背景（PC だけ）: 1 点に引かれて、ずっと回り続ける粒の渦。ページのどこを見ていても後ろで動いている。
 *
 * 前の背景の動画（4.9MB）の代わり。粒の位置は GPU（WebGL）が式で出すので、CPU はほとんど使わず、
 * 通信もこのファイル（数 KB）だけで済む。GP とブログで同じファイルを使う
 * （正本は GP の src/app/site-vortex.js。写しと点検は scripts/check-site-shell.mjs）。
 * 置き場所と濃さは site-shell.css の .gp-vortex、色は --gp-swirl-a / --gp-swirl-b
 */

const COUNT = 2600;
/** このうち、大きくぼんやり光る霧の数。1 つが大きく、増やすと塗る量が増えて重くなる */
const HAZE = 40;
/** 描いてから次のコマを頼むまでの間（ミリ秒）。ゆっくりした動きなので 1 秒に 30 回ほどで足りる */
const REST = 28;
/** 回る速さ（1 秒あたりのラジアン）。1 周が約 40 秒 */
const SPIN = 0.155;

const VERTEX = `
precision highp float;
attribute vec4 a; // 中心からの距離・はじめの角度・厚み・粒ごとの乱数
uniform float spin, tilt, aspect, size;
uniform vec2 center;
varying float alpha, tint, soft, haze;
void main() {
  haze = step(5.0, a.z); // 厚みに 9 を入れた粒は、大きくぼんやり光る霧
  float r = a.x;
  float turn = a.y + spin + sin(spin * 2.0 + a.w * 40.0) * 0.05;
  r *= 1.0 + sin(spin * 1.3 + a.w * 25.0) * 0.03;
  vec3 p = vec3(cos(turn) * r, a.z * (1.0 - haze) * 0.05 * (0.4 + r), sin(turn) * r);
  float c = cos(tilt), s = sin(tilt);
  p = vec3(p.x, p.y * c - p.z * s, p.y * s + p.z * c);
  p.xy = vec2(p.x * 0.94 + p.y * 0.34, p.y * 0.94 - p.x * 0.34); // 少し斜めに
  float depth = 2.1 - p.z;
  vec2 q = p.xy * 2.1 / depth;
  gl_Position = vec4(center + vec2(q.x / aspect, q.y), 0.0, 1.0);
  // 手前と奥の粒は、ピントが外れて大きくぼける
  float near = max(p.z, 0.0);
  float blur = near * near * 0.9 + max(-p.z - 0.7, 0.0) * 0.35;
  gl_PointSize = size * mix(2.4 + 3.2 * a.w * a.w + blur * 38.0, 250.0 + 130.0 * a.w, haze) / depth;
  soft = clamp(blur * 2.5, 0.0, 1.0);
  tint = clamp((r - 0.25) * 0.85 + (a.w - 0.5) * 0.5, 0.0, 1.0);
  alpha = mix(
    (0.5 + 0.5 * fract(a.w * 7.3)) / (1.0 + blur * 7.0) * smoothstep(1.7, 1.1, r),
    0.13,
    haze
  );
}`;

const FRAGMENT = `
precision mediump float;
uniform vec3 colorA, colorB;
uniform float strength;
varying float alpha, tint, soft, haze;
void main() {
  float d = length(gl_PointCoord - 0.5) * 2.0;
  float glow = max(1.0 - d, 0.0);
  float body = mix(1.0 - smoothstep(mix(0.45, 0.8, soft), 1.0, d), glow * glow, haze);
  float k = body * alpha * strength;
  gl_FragColor = vec4(mix(colorA, colorB, tint) * k, k);
}`;

/** ページを移っても同じ並びになる乱数 */
function makeRandom(seed) {
  let state = seed;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

/** 粒の並び。まん中の穴のふちに集め、外へ 2 本の腕がゆるく巻く */
function makeParticles() {
  const random = makeRandom(20261226);
  const bell = () => (random() + random() + random()) / 1.5 - 1;
  const data = new Float32Array(COUNT * 4);
  for (let i = 0; i < COUNT; i += 1) {
    const isRing = i < COUNT * 0.2;
    const r = isRing
      ? 0.3 + Math.abs(bell()) * 0.07
      : 0.34 + Math.pow(random(), 0.8) * 1.3;
    const arm = (i % 2) * Math.PI + Math.log(r / 0.3) * 2.3;
    const angle =
      isRing || random() < 0.3
        ? random() * Math.PI * 2
        : arm + bell() * (0.35 + 0.35 * r);
    const isHaze = i >= COUNT - HAZE;
    data.set([r, angle, isHaze ? 9 : bell(), random()], i * 4);
  }
  return data;
}

function readColor(name) {
  const hex = getComputedStyle(document.documentElement)
    .getPropertyValue(name)
    .trim()
    .replace("#", "");
  const value = Number.parseInt(hex, 16);
  if (hex.length !== 6 || Number.isNaN(value)) return [0.66, 0.8, 1];
  return [value >> 16, (value >> 8) & 255, value & 255].map((v) => v / 255);
}

function makeProgram(gl) {
  const program = gl.createProgram();
  for (const [type, source] of [
    [gl.VERTEX_SHADER, VERTEX],
    [gl.FRAGMENT_SHADER, FRAGMENT],
  ]) {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    gl.attachShader(program, shader);
  }
  gl.linkProgram(program);
  return gl.getProgramParameter(program, gl.LINK_STATUS) ? program : null;
}

/**
 * 渦を body の後ろに置いて、描き始める。使えない端末では何も置かない
 * @returns {() => void} 止めて片付ける関数
 */
export function startVortex() {
  const canvas = document.createElement("canvas");
  canvas.className = "gp-vortex";
  canvas.setAttribute("aria-hidden", "true");
  const gl = canvas.getContext("webgl", {
    alpha: true,
    antialias: false,
    depth: false,
    powerPreference: "low-power",
  });
  const program = gl && makeProgram(gl);
  if (!gl || !program) return () => {};

  gl.useProgram(program);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, makeParticles(), gl.STATIC_DRAW);
  const slot = gl.getAttribLocation(program, "a");
  gl.enableVertexAttribArray(slot);
  gl.vertexAttribPointer(slot, 4, gl.FLOAT, false, 0, 0);
  gl.enable(gl.BLEND);
  gl.clearColor(0, 0, 0, 0);
  const at = Object.fromEntries(
    [
      "spin",
      "tilt",
      "aspect",
      "size",
      "center",
      "colorA",
      "colorB",
      "strength",
    ].map((name) => [name, gl.getUniformLocation(program, name)]),
  );

  const root = document.documentElement;
  let frame = 0;
  let timer = 0;
  let still = false;

  const readSettings = () => {
    still = root.dataset.gpMotion === "off";
    const isLight = root.dataset.theme === "light";
    // 暗い表示では光を足し、明るい表示では色を重ねる
    gl.blendFunc(gl.ONE, isLight ? gl.ONE_MINUS_SRC_ALPHA : gl.ONE);
    gl.uniform3fv(at.colorA, readColor("--gp-swirl-a"));
    gl.uniform3fv(at.colorB, readColor("--gp-swirl-b"));
  };

  const resize = () => {
    // ぼけた粒なので、細かい画面でも 1.25 倍まで（塗る量を増やさない）
    const ratio = Math.min(window.devicePixelRatio || 1, 1.25);
    canvas.width = Math.round(window.innerWidth * ratio);
    canvas.height = Math.round(window.innerHeight * ratio);
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.uniform1f(at.aspect, canvas.width / canvas.height);
    gl.uniform1f(at.size, (canvas.height / 800) * 2);
  };

  const draw = () => {
    // 時計から角度を出すので、ページを移っても続きから回る
    const spin = still ? 0 : ((Date.now() / 1000) % 7200) * SPIN;
    // トップの 1 画面目は玉の絵が主役なので、そこだけ薄くしておく
    const hero = document.querySelector("[data-gp-hero]");
    const strength = hero
      ? 0.25 + 0.75 * Math.min(window.scrollY / (window.innerHeight * 0.7), 1)
      : 1;
    gl.uniform1f(at.spin, spin);
    // 傾きと位置も、1〜2 分かけてゆっくり変わる
    gl.uniform1f(at.tilt, 0.92 + Math.sin(spin * 0.7) * 0.16);
    gl.uniform2f(
      at.center,
      0.3 + Math.cos(spin * 0.5) * 0.12,
      0.02 + Math.sin(spin * 0.6) * 0.06,
    );
    gl.uniform1f(at.strength, strength);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.drawArrays(gl.POINTS, 0, COUNT);
  };

  const tick = () => {
    frame = 0;
    draw();
    // 画面の速さ（60 回）で呼ばせて半分捨てるより、間をあけてから次のコマを頼む方が軽い
    if (!still) timer = setTimeout(request, REST);
  };
  // タブが隠れている間は、ブラウザが次のコマを呼ばないので止まる
  const request = () => {
    if (frame === 0) frame = requestAnimationFrame(tick);
  };

  const onResize = () => {
    resize();
    request();
  };
  const settings = new MutationObserver(() => {
    readSettings();
    request();
  });
  const stop = () => {
    clearTimeout(timer);
    cancelAnimationFrame(frame);
    frame = -1;
    settings.disconnect();
    window.removeEventListener("resize", onResize);
    canvas.removeEventListener("webglcontextlost", stop);
    canvas.remove();
  };

  document.body.append(canvas);
  readSettings();
  resize();
  settings.observe(root, {
    attributes: true,
    attributeFilter: ["data-theme", "data-gp-motion"],
  });
  window.addEventListener("resize", onResize);
  canvas.addEventListener("webglcontextlost", stop);
  request();

  return () => {
    stop();
    gl.getExtension("WEBGL_lose_context")?.loseContext();
  };
}
