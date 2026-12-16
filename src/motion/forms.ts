// Local-space morph targets. Adjacent samples trace the illuminated edges.
const tau = 2 * Math.PI;
const { sin, cos, sqrt, floor } = Math;
export const total = 14400;
type Vec = [number, number, number];
export function forms() {
  const arrays = Array.from({ length: 6 }, () => new Float32Array(total * 3));
  let seed = 34;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const nodes: Vec[] = Array.from({ length: 28 }, (_, i) => {
    const phi = i * 2.39996,
      y = i / 14 - 1,
      r = sqrt(1 - y * y) * (0.6 + 0.45 * random());
    return [cos(phi) * r, y, sin(phi) * r];
  });
  const edges = nodes.flatMap((a, i) =>
    nodes
      .slice(i + 1)
      .filter((b) => Math.hypot(...a.map((v, k) => v - b[k])) < 0.86)
      .map((b) => [a, b]),
  );
  for (let i = 0; i < total; i++) {
    const t = random(),
      phi = t * tau,
      q = random(),
      j = i % 36;
    // Wide sweeping bands that travel out of the atmosphere.
    const a = t * 2.6 - 1.3;
    arrays[0].set([a, 0.42 * a + 0.12 * sin(4 * a + j * 0.2) - q * 0.32 - 0.28, q * 1.6 - 1], 3 * i);
    const lon = tau * t,
      lat = Math.acos(2 * q - 1);
    const ridges = sin(6 * lon + sin(11 * lat)) + cos(13 * lat + sin(lon * 4));
    const r = j < 4 ? 1 + 0.27 * sin(t * Math.PI) : 0.95;
    const theta = j < 4 ? j * 1.4 + t * 2 : lon;
    const beta = j < 4 ? 1.3 + 0.63 * sin(3 * t + j * 2) : ridges > 0.22 ? lat : Math.round(lat * 14) / 14;
    arrays[1].set([r * cos(theta) * sin(beta), r * cos(beta), r * sin(theta) * sin(beta)], 3 * i);
    // Repeated rectangular portals with four converging rails.
    const side = i % 4,
      along = t * 2 - 1;
    const x = side % 2 === 0 ? side - 1 : along,
      y = side % 2 === 1 ? side - 2 : along;
    arrays[2].set([x * 0.85, y * 0.85, j < 4 ? q * 4 - 2 : floor(q * 14) * 0.29 - 2], 3 * i);
    // Nine separated solid modules, sampled along their edges and faces.
    const cube = floor(random() * 9),
      axis = floor(random() * 3);
    const p = [along, q > 0.5 ? 1 : -1, j < 27 ? (random() > 0.5 ? 1 : -1) : random() * 2 - 1];
    arrays[3].set(
      [
        p[axis] * 0.25 + ((cube % 3) - 1) * 0.59,
        p[(axis + 1) % 3] * 0.25 + (floor(cube / 3) - 1) * 0.59,
        p[(axis + 2) % 3] * 0.26 + 0.18 * sin(cube * 4),
      ],
      3 * i,
    );
    const [from, to] = edges[i % edges.length];
    arrays[4].set(
      from.map((v, k) => v + (to[k] - v) * t),
      3 * i,
    );
    const angle = phi * 0.08 + (j / 36) * tau + q * 2.8;
    arrays[5].set([q * cos(angle) * 1.45, q * sin(angle) * 1.45, 1 - q * 2 + t * 0.3], 3 * i);
  }
  return arrays;
}
