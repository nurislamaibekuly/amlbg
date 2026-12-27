/* SPDX-License-Identifier: AGPL-3.0-only
 * amlbg — Reverse-engineered Apple Music animated backdrops, ported to JavaScript.
 *
 * Values for the `tvos` style, read from the Now Playing backdrop of the tvOS Music app.
 */

import { viewMatrix } from '../scene/models.js';
import { m4diag, m4multiply, m4rotation, m4translation } from '../util/math.js';

const TVOS = {
  // The app adds 1/60 s per frame but asks for 30 frames per second, so it plays at half speed.
  timeScale: 0.5,
  crossfadeSeconds: 2,
  layerScale: 1.2,
  orbitPeriod: 60,
  audioScale: 0.4,
  audioLift: 0.15,
  audioSmoothing: [0.4, 0.2],
  rotateSaturation: 2.5,
  blurSigma: 50 / 480,
  textureCrop: 0.8,
  pinchSaturation: 2,
  floor: 0.07,
  ceiling: 0.97,
  grain: 0.02,
  shadingResponse: 0.5
};

// The blur removes all fine detail, so the app's 480 px square buffer can be smaller here.
const TVOS_BUFFER_SIZE = 256;

const TVOS_SHADINGS = ['none', 'bar', 'controls'];

// x and y are in units of the layer scale. Layers are drawn in this order.
const TVOS_LAYERS = [
  { x: 0, y: 0, period: 60, alpha: 1, orbits: false },
  { x: 0.875, y: -1, period: -45, alpha: 1, orbits: false },
  { x: 0.645, y: 0.73, period: -35, alpha: 0.75, orbits: true },
  { x: -1.25, y: -0.95, period: -35, alpha: 0.75, orbits: true }
];

function tvosLayerMatrix(index, time, aspect, bass) {
  const layer = TVOS_LAYERS[index];
  const turn = 2 * Math.PI * time;
  const s = TVOS.layerScale;
  const pulse = 1 + TVOS.audioScale * bass;
  let m = m4multiply(m4diag(-pulse, pulse, 1, 1), viewMatrix(aspect));
  if (layer.orbits) m = m4multiply(m, m4rotation(turn / TVOS.orbitPeriod));
  m = m4multiply(m, m4translation(layer.x * s, layer.y * s));
  m = m4multiply(m, m4diag(-s, -s, 1, 1));
  return m4multiply(m, m4rotation(turn / layer.period));
}

export { TVOS, TVOS_BUFFER_SIZE, TVOS_LAYERS, TVOS_SHADINGS, tvosLayerMatrix };
