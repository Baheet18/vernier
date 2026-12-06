import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));

/** @type {import('next').NextConfig} */
const nextConfig = {
  experimental: {
    externalDir: true,
  },
  webpack: (config, { isServer, webpack }) => {
    config.resolve.extensionAlias = {
      ...(config.resolve.extensionAlias || {}),
      ".ts": [".ts", ".tsx", ".js"],
      ".js": [".js", ".ts", ".tsx"],
    };

    // Keep relative "node_modules" first so nested package versions resolve cleanly,
    // then fall back to web/node_modules for files imported from ../sdk
    config.resolve.modules = [
      ...(config.resolve.modules || ["node_modules"]),
      path.resolve(__dirname, "node_modules"),
    ];

    // Prevent CJS/ESM dual-package hazard where wallet-adapter-react-ui creates
    // a second WalletContext instance separate from the ESM WalletProvider.
    config.resolve.alias = {
      ...(config.resolve.alias || {}),
      "@solana/wallet-adapter-react": path.resolve(
        __dirname,
        "node_modules/@solana/wallet-adapter-react/lib/esm/index.js",
      ),
    };

    if (!isServer) {
      config.plugins.push(
        new webpack.NormalModuleReplacementPlugin(/^node:/, (resource) => {
          resource.request = resource.request.replace(/^node:/, "");
        }),
        new webpack.ProvidePlugin({
          Buffer: ["buffer", "Buffer"],
        }),
      );

      config.resolve.fallback = {
        ...(config.resolve.fallback || {}),
        crypto: require.resolve("crypto-browserify"),
        stream: require.resolve("stream-browserify"),
        buffer: require.resolve("buffer/"),
        fs: false,
        net: false,
        tls: false,
      };
    }

    return config;
  },
};

export default nextConfig;
