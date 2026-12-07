import {defineConfig} from 'vite';

export default defineConfig({
  optimizeDeps: {
    // Pre-bundle three's entry points together so three/webgpu shares the
    // same core as three instead of loading a second copy in dev.
    include: ['three', 'three/webgpu', 'three/tsl'],
    // Serving xrblocks unbundled lets Vite skip the optional peers it imports
    // lazily instead of failing to resolve them.
    exclude: [
      'xrblocks',
      '@google/genai',
      '@mediapipe/tasks-vision',
      '@mediapipe/tasks-audio',
      'openai',
      '@sparkjsdev/radix',
      '@sparkjsdev/spark',
      'rapier3d',
      'three-mesh-bvh',
      'three-pathfinding',
    ],
  },
  build: {
    rollupOptions: {
      external: [
        '@google/genai',
        '@mediapipe/tasks-vision',
        '@mediapipe/tasks-audio',
        'openai',
        '@sparkjsdev/radix',
        '@sparkjsdev/spark',
        'rapier3d',
        'three-mesh-bvh',
        'three-pathfinding',
      ],
    },
  },
});
