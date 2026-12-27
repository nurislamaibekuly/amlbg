/* SPDX-License-Identifier: AGPL-3.0-only
 * amlbg — Reverse-engineered Apple Music animated backdrops, ported to JavaScript.
 */

import { createProgram, createRenderTexture, deleteRenderTexture } from '../render/gl.js';
import { BLUR_FS, FULLSCREEN_VS, TVOS_PINCH_FS, TVOS_PINCH_VS, TVOS_ROTATE_FS, TVOS_ROTATE_VS } from '../render/shaders.js';
import { TVOS, TVOS_BUFFER_SIZE, TVOS_LAYERS, TVOS_SHADINGS, tvosLayerMatrix } from '../scene/tvos.js';
import { clamp } from '../util/math.js';

// The passes of the `tvos` style: four spinning layers, blur, then a fixed warp with the colour grade.
class TvosPipeline {
  constructor(gl, halfFloat) {
    this.gl = gl;
    this.emptyVao = gl.createVertexArray();
    this.programs = {
      rotate: this._program(TVOS_ROTATE_VS, TVOS_ROTATE_FS),
      blur: this._program(FULLSCREEN_VS, BLUR_FS),
      pinch: this._program(TVOS_PINCH_VS, TVOS_PINCH_FS)
    };
    this.targets = [0, 1, 2].map(() => createRenderTexture(gl, TVOS_BUFFER_SIZE, TVOS_BUFFER_SIZE, halfFloat));
    this.levels = [0, 0];
    this.shading = TVOS_SHADINGS.slice(1).map(() => ({ value: 0, velocity: 0 }));
  }

  _program(vertexSource, fragmentSource) {
    const gl = this.gl;
    const program = createProgram(gl, vertexSource, fragmentSource);
    const uniforms = {};
    const count = gl.getProgramParameter(program, gl.ACTIVE_UNIFORMS);
    for (let i = 0; i < count; i++) {
      const name = gl.getActiveUniform(program, i).name.replace('[0]', '');
      uniforms[name] = gl.getUniformLocation(program, name);
    }
    return { program, uniforms };
  }

  advance(dt, low, mid, shading) {
    const frames = dt * 30;
    [low, mid].forEach((input, i) => {
      const k = 1 - Math.pow(1 - TVOS.audioSmoothing[i], frames);
      this.levels[i] += (clamp(input, 0, 1) - this.levels[i]) * k;
    });
    // Critically damped spring, solved exactly so any dt is stable.
    const omega = 2 * Math.PI / TVOS.shadingResponse;
    const decay = Math.exp(-omega * dt);
    this.shading.forEach((spring, i) => {
      const target = shading === TVOS_SHADINGS[i + 1] ? 1 : 0;
      const offset = spring.value - target;
      const slope = spring.velocity + omega * offset;
      spring.value = target + (offset + slope * dt) * decay;
      spring.velocity = (spring.velocity - omega * slope * dt) * decay;
    });
  }

  draw({ artwork, meshVao, meshIndexCount, time, width, height, parameters }) {
    const t = time * TVOS.timeScale;
    this._drawLayers(artwork, t, width / height, parameters);
    this._drawBlur(parameters);
    this._drawPinch(meshVao, meshIndexCount, t, width, height, parameters);
  }

  _begin(pass, framebuffer, width, height, texture) {
    const gl = this.gl;
    gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
    gl.viewport(0, 0, width, height);
    gl.useProgram(pass.program);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.uniform1i(pass.uniforms.uTexture, 0);
  }

  _drawLayers(artwork, time, aspect, parameters) {
    const gl = this.gl;
    const pass = this.programs.rotate;
    const u = pass.uniforms;
    const matrices = new Float32Array(16 * TVOS_LAYERS.length);
    const bass = this.levels[0] * this.levels[0];
    const mid = this.levels[1] * this.levels[1];
    TVOS_LAYERS.forEach((_, i) => matrices.set(tvosLayerMatrix(i, time, aspect, bass), i * 16));
    this._begin(pass, this.targets[0].framebuffer, TVOS_BUFFER_SIZE, TVOS_BUFFER_SIZE, artwork);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.uniformMatrix4fv(u.uModels, false, matrices);
    gl.uniform1fv(u.uAlphas, TVOS_LAYERS.map((layer) => layer.alpha));
    gl.uniform1f(u.uSaturation, TVOS.rotateSaturation * parameters.saturationScale);
    gl.uniform1f(u.uLift, TVOS.audioLift * mid);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.bindVertexArray(this.emptyVao);
    gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, TVOS_LAYERS.length);
    gl.bindVertexArray(null);
    gl.disable(gl.BLEND);
  }

  _drawBlur(parameters) {
    const gl = this.gl;
    const pass = this.programs.blur;
    const u = pass.uniforms;
    const sigma = Math.max(0.01, TVOS.blurSigma * TVOS_BUFFER_SIZE * parameters.blurScale);
    gl.bindVertexArray(this.emptyVao);
    for (let axis = 0; axis < 2; axis++) {
      this._begin(pass, this.targets[axis + 1].framebuffer, TVOS_BUFFER_SIZE, TVOS_BUFFER_SIZE, this.targets[axis].texture);
      gl.uniform2f(u.uTexel, 1 / TVOS_BUFFER_SIZE, 1 / TVOS_BUFFER_SIZE);
      gl.uniform2f(u.uDir, axis === 0 ? 1 : 0, axis);
      gl.uniform1f(u.uSigma, sigma);
      gl.uniform1i(u.uRadius, Math.min(TVOS_BUFFER_SIZE, Math.ceil(3 * sigma)));
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }
    gl.bindVertexArray(null);
  }

  _drawPinch(meshVao, meshIndexCount, time, width, height, parameters) {
    const gl = this.gl;
    const pass = this.programs.pinch;
    const u = pass.uniforms;
    this._begin(pass, null, width, height, this.targets[2].texture);
    gl.clearColor(0, 0, 0, 1);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.uniform1f(u.uCrop, TVOS.textureCrop);
    gl.uniform1f(u.uSaturation, TVOS.pinchSaturation);
    gl.uniform1f(u.uBlackScrim, parameters.blackScrim);
    gl.uniform1f(u.uWhiteScrim, parameters.whiteScrim);
    gl.uniform2f(u.uRange, TVOS.floor, TVOS.ceiling);
    gl.uniform1f(u.uGrain, TVOS.grain);
    gl.uniform1f(u.uFrame, Math.floor(time * 60) % 997);
    gl.uniform1f(u.uHeight, height);
    gl.uniform2f(u.uShading, this.shading[0].value, this.shading[1].value);
    gl.uniform1f(u.uBrightness, parameters.brightness);
    gl.bindVertexArray(meshVao);
    gl.drawElements(gl.TRIANGLES, meshIndexCount, gl.UNSIGNED_SHORT, 0);
    gl.bindVertexArray(null);
  }

  destroy() {
    const gl = this.gl;
    this.targets.forEach((target) => deleteRenderTexture(gl, target));
    Object.keys(this.programs).forEach((key) => gl.deleteProgram(this.programs[key].program));
    gl.deleteVertexArray(this.emptyVao);
  }
}

export { TvosPipeline };
