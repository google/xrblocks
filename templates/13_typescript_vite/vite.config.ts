import {defineConfig} from 'vite';

export default defineConfig({
  optimizeDeps: {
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
