import type { NextConfig } from "next";
import path from "path";

/**
 * Next.js Configuration
 */

const nextConfig: NextConfig = {
  /* config options here */

  // Optional: cache static assets under /models and /audio (long max-age for immutable filenames)
  async headers() {
    return [
      {
        source: "/models/:path*",
        headers: [{ key: "Cache-Control", value: "public, max-age=31536000, immutable" }],
      },
      {
        source: "/audio/:path*",
        headers: [{ key: "Cache-Control", value: "public, max-age=31536000, immutable" }],
      },
    ];
  },

  // Add empty Turbopack config to silence warning about webpack config
  // Next.js 16 uses Turbopack by default, but webpack config still works
  turbopack: {},
  
  // CRITICAL: Force single Three.js instance
  // This prevents "Multiple instances of Three.js" warning
  // and ensures wiggle uses the same THREE as the rest of the app
  webpack: (config, { isServer }) => {
    // Get absolute path to three module
    const threePath = path.resolve(__dirname, "node_modules/three");
    
    // Force ALL "three" imports (including from dependencies like wiggle) 
    // to resolve to the exact same module instance
    // Alias ALL possible entrypoints to the same module
    config.resolve.alias = {
      ...config.resolve.alias,
      // Main three module - force absolute path resolution
      three: threePath,
      // Handle three/addons/* imports (must resolve to same three instance)
      "three/addons": path.resolve(threePath, "addons"),
      // Alias ALL build entrypoints to main three
      "three/build/three.module.js": threePath,
      "three/build/three.module": threePath,
      "three/build/three": threePath,
      "three/build": threePath,
      // Alias ALL src entrypoints to main three
      "three/src/Three.js": threePath,
      "three/src": threePath,
      // Handle any other possible entrypoints
      "three/three": threePath,
      "three/index": threePath,
      "three/index.js": threePath,
    };
    
    // Ensure webpack doesn't create separate chunks for three
    // Force all three imports into a single chunk
    if (!isServer) {
      config.optimization = {
        ...config.optimization,
        splitChunks: {
          ...config.optimization.splitChunks,
          cacheGroups: {
            ...config.optimization.splitChunks?.cacheGroups,
            three: {
              test: /[\\/]node_modules[\\/]three[\\/]/,
              name: "three",
              chunks: "all",
              enforce: true,
              priority: 20, // High priority to ensure it's always in the same chunk
            },
          },
        },
      };
    }
    
    return config;
  },
  
};

export default nextConfig;
