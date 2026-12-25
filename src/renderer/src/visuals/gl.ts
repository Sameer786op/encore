import { getAnalyser } from "@/player/store";

// Shared bits for the WebGL visuals: a quad that covers the canvas, and how
// loud the low end (or any band) of the music is.

const VERTEX = `
attribute vec2 a_pos;
void main() { gl_Position = vec4(a_pos, 0.0, 1.0); }
`;

/**
 * Links `fragment` to a quad over the whole canvas; draw it with 6 vertices. Asking how it went makes the page wait
 * for the graphics driver, so `ready` says when the answer is there, and only `finish` asks.
 */
export function startProgram(gl: WebGLRenderingContext, fragment: string): { ready(): boolean; finish(): WebGLProgram | null } {
  const parallel = gl.getExtension("KHR_parallel_shader_compile");
  const program = gl.createProgram();
  const shaders = [gl.createShader(gl.VERTEX_SHADER), gl.createShader(gl.FRAGMENT_SHADER)];
  shaders.forEach((shader, i) => {
    if (!shader || !program) return;
    gl.shaderSource(shader, i ? fragment : VERTEX);
    gl.compileShader(shader);
    gl.attachShader(program, shader);
  });
  if (program) gl.linkProgram(program);
  return {
    ready: () => !parallel || !program || gl.isContextLost() || !!gl.getProgramParameter(program, parallel.COMPLETION_STATUS_KHR),
    finish: () => {
      if (!program || !gl.getProgramParameter(program, gl.LINK_STATUS)) {
        // a lost context reports a failed compile too; that one isn't worth a warning
        if (program && !gl.isContextLost()) console.warn("A visual's shader didn't compile:", shaders.map((s) => s && gl.getShaderInfoLog(s)).join(" "));
        return null;
      }
      gl.useProgram(program);
      const buffer = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]), gl.STATIC_DRAW);
      const pos = gl.getAttribLocation(program, "a_pos");
      gl.enableVertexAttribArray(pos);
      gl.vertexAttribPointer(pos, 2, gl.FLOAT, false, 0, 0);
      return program;
    },
  };
}

/** the same for a visual that can wait */
export const quadProgram = (gl: WebGLRenderingContext, fragment: string) => startProgram(gl, fragment).finish();

/** a reader for the bass of what's playing right now, from 0 to 1 */
export function bassMeter(): () => number {
  let spectrum: Uint8Array<ArrayBuffer> | null = null;
  return () => {
    const analyser = getAnalyser();
    if (!analyser) return 0;
    if (spectrum?.length !== analyser.frequencyBinCount) spectrum = new Uint8Array(analyser.frequencyBinCount);
    analyser.getByteFrequencyData(spectrum);
    let level = 0;
    for (let i = 1; i < 12; i++) level += spectrum[i];
    return level / (11 * 255);
  };
}

/** a reader for how loud a band of what's playing is right now, from 0 to 1 */
export function bandMeter(lowHz: number, highHz: number): () => number {
  let spectrum: Uint8Array<ArrayBuffer> | null = null;
  return () => {
    const analyser = getAnalyser();
    if (!analyser) return 0;
    if (spectrum?.length !== analyser.frequencyBinCount) spectrum = new Uint8Array(analyser.frequencyBinCount);
    analyser.getByteFrequencyData(spectrum);
    const hzPerBin = analyser.context.sampleRate / analyser.fftSize;
    const from = Math.max(1, Math.round(lowHz / hzPerBin));
    const to = Math.min(spectrum.length, Math.max(from + 1, Math.round(highHz / hzPerBin)));
    let level = 0;
    for (let i = from; i < to; i++) level += spectrum[i];
    return level / ((to - from) * 255);
  };
}
