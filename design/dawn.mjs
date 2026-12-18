// Rebuild the procedural plate with node design/dawn.mjs. No runtime noise generation.
import sharp from 'sharp';
let seed = 73439;
const random = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
const { floor, abs, exp, pow, sqrt, min, max } = Math;
const mix = (a, b, f) => a + (b - a) * f,
  clamp = (x) => max(0, min(x, 1)),
  smooth = (x) => x * x * (3 - 2 * x);
const field = Float32Array.from({ length: 1024 * 1024 }, random);
const at = (x, y) => field[(x & 1023) + ((y & 1023) << 10)];
function noise(x, y) {
  const i = floor(x),
    j = floor(y),
    u = smooth(x - i);
  return mix(mix(at(i, j), at(i + 1, j), u), mix(at(i, j + 1), at(i + 1, j + 1), u), smooth(y - j));
}
function cloud(x, y) {
  let sum = 0,
    a = 0.44;
  for (let i = 0; i < 8; i++) {
    sum += a * noise(x, y);
    [x, y] = [1.75 * x + 1.1 * y, 1.75 * y - 1.1 * x];
    a *= 0.565;
  }
  return sum;
}
const w = 2048,
  h = 1240,
  pixels = Buffer.alloc(w * h * 3);
for (let i = 0; i < w; i++) {
  const x = i / w,
    edge = 0.332 + 1.04 * (1.106 - x) ** 2;
  const sun = exp(-abs(x - 0.768) * 11),
    u = (x - 0.768) * 1.6;
  for (let j = 0; j < h; j++) {
    const d = j / h - edge,
      v = abs(d),
      rad = sqrt(u * u + d * d);
    const grain = random() - 0.5,
      fade = smooth(clamp((x - 0.18) * 2.3)) * smooth(clamp((1 - j / h) * 3.7));
    let warm = 0,
      cold = 0,
      hot = 0;
    if (d < 0) {
      const sky = noise(x * 4, d * 6) * 0.6 + noise(x * 17, d * 15) * 0.15 + 0.5;
      warm = sky * (0.17 + 1.18 * sun) * exp(-v * 14) + 0.65 * exp(-rad * 6);
      cold = 0.51 * exp(-v * 13) * (1 - sun) + 0.028 * sky;
      hot = 0.65 * exp(-v * 200);
    } else {
      const a = x * 13 - d * 3 + 32,
        b = sqrt(d) * 22 + 11;
      const n = cloud(a, b),
        c = cloud(a + n * 1.7, b + n * 1.9);
      const relief = cloud(a + n * 1.7 + 0.014, b + n * 1.9 + 0.04) - c;
      const rock = clamp((c - 0.36) * 3.5) * clamp(0.33 + relief * 10 + grain * 0.19);
      cold = (0.1 + rock * 0.99) * exp(-d * 5);
      warm = (0.19 + sun * 1.58) * exp(-d * 23) + sun * rock * exp(-d * 9) * 2;
      hot = (0.15 + rock) * exp(-d * 45);
      // City chains, roads and islands of light in the night hemisphere.
      const f = noise(4 * a, 4 * b),
        region = noise(a * 0.84 + 1, b * 0.8 + 14) + 0.38 * f + 0.28 * noise(a * 13, b * 12);
      const towns = clamp((region - 0.84) * 3.7) * clamp((0.64 - c) * 6);
      const roads = pow(1 - abs(noise(12 * a, 13 * b) - 0.5), 42);
      const light = towns ** 2 * (0.06 + random() ** 8 * 2.6 + roads * 0.63) * exp(-d * 2.1);
      warm += light * 1.12;
      hot += light * 0.37;
    }
    warm += exp(-v * 95) * (0.52 + sun) + exp(-rad * 39) * 2.5;
    hot += exp(-v * 500) * (0.9 + sun) + exp(-rad * 86) * 3 + exp(-v * 43 - abs(u) * 14) * 0.55;
    const val = (base, r, g, b) =>
      Math.round(min(255, max(0, base + fade * (r * warm + g * cold + b * hot + grain * 4))));
    const k = 3 * (j * w + i);
    pixels[k] = val(4, 40, 43, 203);
    pixels[k + 1] = val(6, 130, 81, 206);
    pixels[k + 2] = val(10, 233, 132, 217);
  }
}
for (const [size, name] of [
  [1650, 'dawn'],
  [920, 'dawn-phone'],
]) {
  await sharp(pixels, { raw: { width: w, height: h, channels: 3 } })
    .resize(size)
    .webp({ quality: 63, effort: 5 })
    .toFile('public/' + name + '.webp');
}
const overlay = await sharp('design/social.svg').png().toBuffer();
await sharp('public/dawn.webp')
  .resize(1200, 630)
  .composite([{ input: overlay }])
  .png()
  .toFile('public/social.png');
