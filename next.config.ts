import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Used by the MCP endpoint to edit documents on the server; load them from node_modules at runtime.
  // yjs must be a single instance shared with BlockNote, so none of these may be bundled.
  serverExternalPackages: ["happy-dom", "@blocknote/server-util", "@blocknote/core", "yjs", "y-prosemirror", "y-protocols"],
  // Game build assets (everything under /g/<build>/ except the HTML entry) redirect straight to public storage.
  // Done here instead of in the route handler so the hosting platform answers them at the edge: a game load
  // fetches hundreds of files, and each one used to start a serverless function just to send a 307.
  async redirects() {
    const base = `${process.env.NEXT_PUBLIC_SUPABASE_URL}/storage/v1/object/public/games`;
    return [
      {
        source: "/g/:build([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/:path((?!.*\\.html?$).+)",
        destination: `${base}/:build/:path`,
        permanent: false,
      },
    ];
  },
};

export default nextConfig;
