import * as THREE from 'three';
import {FullScreenQuad} from 'three/addons/postprocessing/Pass.js';
import type {MeshBasicNodeMaterial} from 'three/webgpu';

import {XRDeviceCamera} from '../../camera/XRDeviceCamera.js';
import {StreamState} from '../../video/VideoStream.js';
import {isWebGPURenderer, type WebGLOrWebGPURenderer} from '../RendererTypes';

// Use a small canvas since a full size canvas can consume a lot of memory and
// cause toDataUrl to be slow.
const DEFAULT_CANVAS_WIDTH = 640;
const DEFAULT_CAMERA_WAIT_TIMEOUT_MS = 5000;

function flipBufferVertically(
  buffer: Uint8Array,
  width: number,
  height: number
) {
  const bytesPerRow = width * 4;
  const tempRow = new Uint8Array(bytesPerRow);
  for (let y = 0; y < height / 2; y++) {
    const topRowY = y;
    const bottomRowY = height - 1 - y;
    const topRowOffset = topRowY * bytesPerRow;
    const bottomRowOffset = bottomRowY * bytesPerRow;
    tempRow.set(buffer.subarray(topRowOffset, topRowOffset + bytesPerRow));
    buffer.set(
      buffer.subarray(bottomRowOffset, bottomRowOffset + bytesPerRow),
      topRowOffset
    );
    buffer.set(tempRow, bottomRowOffset);
  }
}

/**
 * Writes `renderer.xr.isPresenting`. Both backends expose it, but the WebGPU
 * renderer's type marks the accessor read-only.
 */
function setXrPresenting(renderer: WebGLOrWebGPURenderer, value: boolean) {
  (renderer.xr as unknown as {isPresenting: boolean}).isPresenting = value;
}

function isArrayRenderTarget(target: THREE.RenderTarget | null) {
  return target?.texture.isArrayTexture === true;
}

export type ScreenshotRequestOptions = {
  /**
   * Optional timeout in milliseconds when waiting for the device camera to load
   * for `overlayOnCamera: true` requests. Defaults to 5000ms.
   */
  cameraTimeoutMs?: number;
  /**
   * Optional callback invoked synchronously at the exact frame the screenshot
   * render occurs, immediately before `renderSceneFn()`. Useful for capturing
   * camera/scene metadata aligned with the rendered screenshot pixels.
   */
  onCapture?: () => void;
};

type PendingScreenshotRequest = {
  resolve: (value: string) => void;
  reject: (reason?: Error) => void;
  requestedAtMs: number;
  cameraTimeoutMs: number;
  onCapture?: () => void;
};

type CaptureChannelState =
  | {
      kind: 'idle';
      queued: PendingScreenshotRequest[];
    }
  | {
      kind: 'capturing';
      generation: number;
      inFlight: PendingScreenshotRequest[];
      queued: PendingScreenshotRequest[];
    };

type SynthesizerLifecycleState = 'active' | 'disposed';

type RenderTargetDimensions = {
  width: number;
  height: number;
};

export class ScreenshotSynthesizer {
  private lifecycleState: SynthesizerLifecycleState = 'active';
  private generation = 0;
  private virtualChannel: CaptureChannelState = {kind: 'idle', queued: []};
  private overlayChannel: CaptureChannelState = {kind: 'idle', queued: []};
  private virtualCanvas?: HTMLCanvasElement;
  private virtualBuffer = new Uint8Array();
  // Smaller resolution render target than the main render target.
  private virtualRenderTarget?: THREE.RenderTarget;
  private virtualRealCanvas?: HTMLCanvasElement;
  private virtualRealBuffer = new Uint8Array();
  private virtualRealRenderTarget?: THREE.RenderTarget;
  private fullScreenQuad?: FullScreenQuad;
  private webgpuQuad?: {
    mesh: THREE.Mesh<THREE.PlaneGeometry, MeshBasicNodeMaterial>;
    camera: THREE.Camera;
  };
  private renderTargetWidth = DEFAULT_CANVAS_WIDTH;

  onAfterRender(
    renderer: WebGLOrWebGPURenderer,
    renderSceneFn: () => void,
    deviceCamera?: XRDeviceCamera
  ) {
    if (this.lifecycleState === 'disposed') {
      return;
    }

    this.processVirtualChannel(renderer, renderSceneFn);
    this.processOverlayChannel(renderer, renderSceneFn, deviceCamera);
  }

  private processVirtualChannel(
    renderer: WebGLOrWebGPURenderer,
    renderSceneFn: () => void
  ) {
    if (
      this.virtualChannel.kind !== 'idle' ||
      this.virtualChannel.queued.length === 0
    ) {
      return;
    }

    const generation = ++this.generation;
    const inFlight = this.virtualChannel.queued;
    this.virtualChannel = {
      kind: 'capturing',
      generation,
      inFlight,
      queued: [],
    };

    this.createVirtualImageDataURL(renderer, renderSceneFn, () => {
      this.invokeOnCaptureCallbacks(inFlight);
    })
      .then((virtualImageDataUrl) => {
        this.finishChannelCapture(
          'virtual',
          generation,
          inFlight,
          virtualImageDataUrl
        );
      })
      .catch((error: unknown) => {
        this.failChannelCapture(
          'virtual',
          generation,
          inFlight,
          error instanceof Error ? error : new Error(String(error))
        );
      });
  }

  private processOverlayChannel(
    renderer: WebGLOrWebGPURenderer,
    renderSceneFn: () => void,
    deviceCamera?: XRDeviceCamera
  ) {
    if (
      this.overlayChannel.kind !== 'idle' ||
      this.overlayChannel.queued.length === 0
    ) {
      return;
    }

    if (!deviceCamera) {
      const queued = this.overlayChannel.queued;
      this.overlayChannel = {kind: 'idle', queued: []};
      this.rejectRequests(queued, new Error('No device camera provided'));
      return;
    }

    if (!deviceCamera.loaded) {
      if (
        deviceCamera.state === StreamState.ERROR ||
        deviceCamera.state === StreamState.NO_DEVICES_FOUND
      ) {
        const queued = this.overlayChannel.queued;
        this.overlayChannel = {kind: 'idle', queued: []};
        this.rejectRequests(
          queued,
          new Error(`Device camera is unavailable (${deviceCamera.state})`)
        );
        return;
      }

      const now = performance.now();
      const remaining: PendingScreenshotRequest[] = [];
      const expired: PendingScreenshotRequest[] = [];
      for (const request of this.overlayChannel.queued) {
        if (now - request.requestedAtMs >= request.cameraTimeoutMs) {
          expired.push(request);
        } else {
          remaining.push(request);
        }
      }
      this.overlayChannel = {kind: 'idle', queued: remaining};
      if (expired.length > 0) {
        this.rejectRequests(
          expired,
          new Error('Timed out waiting for device camera to load')
        );
      } else {
        console.debug('Waiting for device camera to be loaded');
      }
      return;
    }

    const generation = ++this.generation;
    const inFlight = this.overlayChannel.queued;
    this.overlayChannel = {
      kind: 'capturing',
      generation,
      inFlight,
      queued: [],
    };

    this.createVirtualRealImageDataURL(
      renderer,
      renderSceneFn,
      deviceCamera,
      () => {
        this.invokeOnCaptureCallbacks(inFlight);
      }
    )
      .then((virtualRealImageDataUrl) => {
        this.finishChannelCapture(
          'overlay',
          generation,
          inFlight,
          virtualRealImageDataUrl
        );
      })
      .catch((error: unknown) => {
        this.failChannelCapture(
          'overlay',
          generation,
          inFlight,
          error instanceof Error ? error : new Error(String(error))
        );
      });
  }

  private invokeOnCaptureCallbacks(requests: PendingScreenshotRequest[]) {
    for (const request of requests) {
      request.onCapture?.();
    }
  }

  private finishChannelCapture(
    channelName: 'virtual' | 'overlay',
    generation: number,
    inFlight: PendingScreenshotRequest[],
    imageDataUrl: string
  ) {
    const channel =
      channelName === 'virtual' ? this.virtualChannel : this.overlayChannel;
    if (
      this.lifecycleState === 'disposed' ||
      channel.kind !== 'capturing' ||
      channel.generation !== generation
    ) {
      return;
    }
    const nextState: CaptureChannelState = {
      kind: 'idle',
      queued: channel.queued,
    };
    if (channelName === 'virtual') {
      this.virtualChannel = nextState;
    } else {
      this.overlayChannel = nextState;
    }
    for (const request of inFlight) {
      request.resolve(imageDataUrl);
    }
  }

  private failChannelCapture(
    channelName: 'virtual' | 'overlay',
    generation: number,
    inFlight: PendingScreenshotRequest[],
    error: Error
  ) {
    const channel =
      channelName === 'virtual' ? this.virtualChannel : this.overlayChannel;
    if (
      this.lifecycleState === 'disposed' ||
      channel.kind !== 'capturing' ||
      channel.generation !== generation
    ) {
      return;
    }
    const nextState: CaptureChannelState = {
      kind: 'idle',
      queued: channel.queued,
    };
    if (channelName === 'virtual') {
      this.virtualChannel = nextState;
    } else {
      this.overlayChannel = nextState;
    }
    this.rejectRequests(inFlight, error);
  }

  private rejectRequests(requests: PendingScreenshotRequest[], error: Error) {
    for (const request of requests) {
      request.reject(error);
    }
  }

  private computeRenderTargetDimensions(
    renderer: WebGLOrWebGPURenderer,
    mainRenderTarget: THREE.RenderTarget | null
  ): RenderTargetDimensions {
    const isRenderingStereo =
      renderer.xr.isPresenting && renderer.xr.getCamera().cameras.length == 2;
    const mainRenderTargetSize = new THREE.Vector2();
    if (mainRenderTarget) {
      mainRenderTargetSize.set(mainRenderTarget.width, mainRenderTarget.height);
    } else {
      renderer.getSize(mainRenderTargetSize);
    }
    const mainRenderTargetSingleViewWidth =
      isRenderingStereo && !isArrayRenderTarget(mainRenderTarget)
        ? mainRenderTargetSize.x / 2
        : mainRenderTargetSize.x;
    const scaledHeight = Math.max(
      1,
      Math.round(
        mainRenderTargetSize.y *
          (this.renderTargetWidth /
            Math.max(1, mainRenderTargetSingleViewWidth))
      )
    );
    return {
      width: this.renderTargetWidth,
      height: scaledHeight,
    };
  }

  private async createVirtualImageDataURL(
    renderer: WebGLOrWebGPURenderer,
    renderSceneFn: () => void,
    onCapture: () => void
  ): Promise<string> {
    const mainRenderTarget = renderer.getRenderTarget();
    const {width, height} = this.computeRenderTargetDimensions(
      renderer,
      mainRenderTarget
    );
    if (
      !this.virtualRenderTarget ||
      this.virtualRenderTarget.width !== width ||
      this.virtualRenderTarget.height !== height
    ) {
      this.virtualRenderTarget?.dispose();
      this.virtualRenderTarget = this.createRenderTarget(
        renderer,
        width,
        height
      );
    }
    const xrIsPresenting = renderer.xr.isPresenting;
    const virtualRenderTarget = this.virtualRenderTarget;
    try {
      renderer.setRenderTarget(virtualRenderTarget as THREE.WebGLRenderTarget);
      setXrPresenting(renderer, false);
      renderer.clearColor();
      renderer.clearDepth();
      onCapture();
      renderSceneFn();
    } finally {
      try {
        setXrPresenting(renderer, xrIsPresenting);
      } finally {
        renderer.setRenderTarget(
          mainRenderTarget as THREE.WebGLRenderTarget | null
        );
      }
    }

    const expectedBufferLength =
      virtualRenderTarget.width * virtualRenderTarget.height * 4;
    if (this.virtualBuffer.length != expectedBufferLength) {
      this.virtualBuffer = new Uint8Array(expectedBufferLength);
    }
    const buffer = this.virtualBuffer;
    await this.readRenderTargetInto(renderer, virtualRenderTarget, buffer);
    if (this.lifecycleState === 'disposed') {
      throw new Error('ScreenshotSynthesizer has been disposed');
    }
    const canvas =
      this.virtualCanvas ||
      (this.virtualCanvas = document.createElement('canvas'));
    canvas.width = virtualRenderTarget.width;
    canvas.height = virtualRenderTarget.height;
    const context = canvas.getContext('2d');
    if (!context) {
      throw new Error('Failed to get 2D context');
    }
    const imageData = new ImageData(
      new Uint8ClampedArray(buffer),
      virtualRenderTarget.width,
      virtualRenderTarget.height
    );
    context.putImageData(imageData, 0, 0);
    return canvas.toDataURL();
  }

  private async createVirtualRealImageDataURL(
    renderer: WebGLOrWebGPURenderer,
    renderSceneFn: () => void,
    deviceCamera: XRDeviceCamera,
    onCapture: () => void
  ): Promise<string> {
    // Prepare the WebGPU quad BEFORE sampling or borrowing renderer state so
    // an async module load never restores a stale render target from an earlier
    // frame.
    let webgpuQuad:
      | Awaited<ReturnType<ScreenshotSynthesizer['getWebGPUQuad']>>
      | undefined;
    if (isWebGPURenderer(renderer)) {
      webgpuQuad = await this.getWebGPUQuad();
      if (this.lifecycleState === 'disposed') {
        throw new Error('ScreenshotSynthesizer has been disposed');
      }
    }

    if (!deviceCamera.loaded) {
      throw new Error('Device camera is no longer loaded');
    }

    const mainRenderTarget = renderer.getRenderTarget();
    const {width, height} = this.computeRenderTargetDimensions(
      renderer,
      mainRenderTarget
    );
    if (
      !this.virtualRealRenderTarget ||
      this.virtualRealRenderTarget.width !== width ||
      this.virtualRealRenderTarget.height !== height
    ) {
      this.virtualRealRenderTarget?.dispose();
      this.virtualRealRenderTarget = this.createRenderTarget(
        renderer,
        width,
        height
      );
    }

    const renderTarget = this.virtualRealRenderTarget;
    const xrIsPresenting = renderer.xr.isPresenting;
    const autoClearColor = renderer.autoClearColor;
    try {
      renderer.setRenderTarget(renderTarget as THREE.WebGLRenderTarget);
      setXrPresenting(renderer, false);
      if (isWebGPURenderer(renderer)) {
        const quad = webgpuQuad!;
        quad.mesh.material.map = deviceCamera.texture;
        renderer.render(quad.mesh, quad.camera);
      } else {
        const quad = this.getFullScreenQuad();
        (quad.material as THREE.MeshBasicMaterial).map = deviceCamera.texture;
        quad.render(renderer);
      }
      renderer.autoClearColor = false;
      try {
        onCapture();
        renderSceneFn();
      } finally {
        renderer.autoClearColor = autoClearColor;
      }
    } finally {
      try {
        setXrPresenting(renderer, xrIsPresenting);
      } finally {
        renderer.setRenderTarget(
          mainRenderTarget as THREE.WebGLRenderTarget | null
        );
      }
    }

    if (
      this.virtualRealBuffer.length !=
      renderTarget.width * renderTarget.height * 4
    ) {
      this.virtualRealBuffer = new Uint8Array(
        renderTarget.width * renderTarget.height * 4
      );
    }
    const buffer = this.virtualRealBuffer;
    await this.readRenderTargetInto(renderer, renderTarget, buffer);
    if (this.lifecycleState === 'disposed') {
      throw new Error('ScreenshotSynthesizer has been disposed');
    }
    const canvas =
      this.virtualRealCanvas ||
      (this.virtualRealCanvas = document.createElement('canvas'));
    canvas.width = renderTarget.width;
    canvas.height = renderTarget.height;
    const context = canvas.getContext('2d');
    if (!context) {
      throw new Error('Failed to get 2D context');
    }
    const imageData = new ImageData(
      new Uint8ClampedArray(buffer),
      renderTarget.width,
      renderTarget.height
    );
    context.putImageData(imageData, 0, 0);
    return canvas.toDataURL();
  }

  private createRenderTarget(
    renderer: WebGLOrWebGPURenderer,
    width: number,
    height: number
  ): THREE.RenderTarget {
    // WebGLRenderer wants a WebGLRenderTarget; WebGPURenderer renders into the
    // base class.
    return isWebGPURenderer(renderer)
      ? new THREE.RenderTarget(width, height, {
          colorSpace: THREE.SRGBColorSpace,
        })
      : new THREE.WebGLRenderTarget(width, height, {
          colorSpace: THREE.SRGBColorSpace,
        });
  }

  /**
   * Reads `target` into `buffer` as top-down RGBA8. WebGL readbacks are
   * bottom-up, native WebGPU readbacks are top-down but row-padded to 256
   * bytes, and the WebGPU renderer's WebGL2 fallback is bottom-up again (the
   * same conventions as SimulatorDepthWebGPURenderer).
   */
  private async readRenderTargetInto(
    renderer: WebGLOrWebGPURenderer,
    target: THREE.RenderTarget,
    buffer: Uint8Array
  ): Promise<void> {
    const width = target.width;
    const height = target.height;
    if (!isWebGPURenderer(renderer)) {
      await renderer.readRenderTargetPixelsAsync(
        target as THREE.WebGLRenderTarget,
        0,
        0,
        width,
        height,
        buffer
      );
      flipBufferVertically(buffer, width, height);
      return;
    }
    const readback = (await renderer.readRenderTargetPixelsAsync(
      target,
      0,
      0,
      width,
      height
    )) as Uint8Array;
    const rowBytes = width * 4;
    const srcStride =
      readback.length > buffer.length
        ? Math.ceil(rowBytes / 256) * 256
        : rowBytes;
    const isWebGLFallback =
      'isWebGLBackend' in renderer.backend &&
      renderer.backend.isWebGLBackend === true;
    for (let y = 0; y < height; y++) {
      const srcRow = isWebGLFallback ? height - 1 - y : y;
      const srcOffset = srcRow * srcStride;
      buffer.set(
        readback.subarray(srcOffset, srcOffset + rowBytes),
        y * rowBytes
      );
    }
  }

  /** Full-screen textured quad for the WebGPU device-camera overlay path. */
  private async getWebGPUQuad() {
    if (!this.webgpuQuad) {
      const {MeshBasicNodeMaterial} = await import('three/webgpu');
      this.webgpuQuad = {
        mesh: new THREE.Mesh(
          new THREE.PlaneGeometry(2, 2),
          new MeshBasicNodeMaterial({transparent: true})
        ),
        camera: new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1),
      };
    }
    return this.webgpuQuad;
  }

  private getFullScreenQuad() {
    if (!this.fullScreenQuad) {
      this.fullScreenQuad = new FullScreenQuad(
        new THREE.MeshBasicMaterial({transparent: true})
      );
    }
    return this.fullScreenQuad;
  }

  /**
   * Requests a screenshot from the scene as a DataURL.
   * @param overlayOnCamera - If true, overlays the image on a camera image
   *     without any projection or aspect ratio correction.
   * @param options - Optional request settings (camera wait timeout, capture
   *     synchronization hook).
   * @returns Promise which returns the screenshot as a data uri.
   */
  async getScreenshot(
    overlayOnCamera = false,
    options: ScreenshotRequestOptions = {}
  ): Promise<string> {
    if (this.lifecycleState === 'disposed') {
      return Promise.reject(
        new Error('ScreenshotSynthesizer has been disposed')
      );
    }
    return new Promise<string>((resolve, reject) => {
      const request: PendingScreenshotRequest = {
        resolve,
        reject,
        requestedAtMs: performance.now(),
        cameraTimeoutMs:
          options.cameraTimeoutMs ?? DEFAULT_CAMERA_WAIT_TIMEOUT_MS,
        onCapture: options.onCapture,
      };
      if (overlayOnCamera) {
        this.overlayChannel.queued.push(request);
      } else {
        this.virtualChannel.queued.push(request);
      }
    });
  }

  dispose() {
    if (this.lifecycleState === 'disposed') {
      return;
    }
    this.lifecycleState = 'disposed';
    this.generation++;

    const error = new Error('ScreenshotSynthesizer has been disposed');
    const pending: PendingScreenshotRequest[] = [];
    if (this.virtualChannel.kind === 'capturing') {
      pending.push(...this.virtualChannel.inFlight);
    }
    pending.push(...this.virtualChannel.queued);
    if (this.overlayChannel.kind === 'capturing') {
      pending.push(...this.overlayChannel.inFlight);
    }
    pending.push(...this.overlayChannel.queued);

    this.virtualChannel = {kind: 'idle', queued: []};
    this.overlayChannel = {kind: 'idle', queued: []};
    this.rejectRequests(pending, error);

    this.virtualRenderTarget?.dispose();
    this.virtualRenderTarget = undefined;
    this.virtualRealRenderTarget?.dispose();
    this.virtualRealRenderTarget = undefined;

    if (this.fullScreenQuad) {
      (this.fullScreenQuad.material as THREE.Material).dispose();
      this.fullScreenQuad.dispose();
      this.fullScreenQuad = undefined;
    }

    if (this.webgpuQuad) {
      this.webgpuQuad.mesh.geometry.dispose();
      this.webgpuQuad.mesh.material.dispose();
      this.webgpuQuad = undefined;
    }

    this.virtualCanvas = undefined;
    this.virtualRealCanvas = undefined;
  }
}
