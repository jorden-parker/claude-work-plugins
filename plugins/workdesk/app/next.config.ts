import type { NextConfig } from 'next'

const WORKDESK_SERVER = 'http://127.0.0.1:4747'
const isDevServer = process.env.NODE_ENV === 'development'

const nextConfig: NextConfig = {
  ...(isDevServer
    ? { rewrites: async () => [{ source: '/api/:path*', destination: `${WORKDESK_SERVER}/api/:path*` }] }
    : { output: 'export', generateBuildId: () => 'workdesk' }),
}

export default nextConfig
