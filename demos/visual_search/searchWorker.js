import {SearchRuntime} from './SearchRuntime.js';
import {LITERT_CORE_URL, LITERT_WASM_URL, RUNTIME_URL} from './modelConfig.js';

/**
 * Loads LiteRT.js in this module worker. Workers do not get the page's
 * import map, so the core comes from its CDN URL, and the Emscripten glue is
 * imported up front because @litertjs/wasm-utils would otherwise call
 * importScripts(), which module workers lack. Same approach as the
 * EfficientSAM demo's worker.
 * @returns {Promise<{core: any, webgpu: boolean}>}
 */
async function loadLiteRt() {
  const core = await import(LITERT_CORE_URL);
  const existing = core.getGlobalLiteRtPromise?.();
  if (existing) {
    const liteRt = await existing;
    return {core, webgpu: Boolean(liteRt.getWebGpuDevice())};
  }
  const jspi = await core.supportsFeature('jspi').catch(() => false);
  const relaxedSimd = await core
    .supportsFeature('relaxedSimd')
    .catch(() => false);
  const glueFile = !relaxedSimd
    ? 'litert_wasm_compat_internal.js'
    : jspi
      ? 'litert_wasm_jspi_internal.js'
      : 'litert_wasm_internal.js';
  const shim = {exports: {}};
  self.module = shim;
  self.exports = shim.exports;
  // Resolve the .wasm next to the glue on the CDN, not next to this worker.
  self.Module = {locateFile: (path) => `${LITERT_WASM_URL}${path}`};
  const glue = await import(`${LITERT_WASM_URL}${glueFile}`);
  self.ModuleFactory = glue.default ?? shim.exports;
  delete self.module;
  delete self.exports;
  self.importScripts = () => {};
  const liteRt = await core.loadLiteRt(LITERT_WASM_URL, {jspi});
  return {core, webgpu: Boolean(liteRt.getWebGpuDevice())};
}

const runtime = new SearchRuntime({
  loadTokenizerRuntime: () => import(RUNTIME_URL),
  loadLiteRt,
  postMessage: (message) => self.postMessage(message),
});
self.onmessage = ({data}) => void runtime.handle(data);
