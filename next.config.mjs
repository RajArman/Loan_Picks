/** @type {import('next').NextConfig} */
const nextConfig = {
  images: {
    // Image optimizer off: removes the attack surface of the Next 14 image-optimizer
    // advisories (fixed only in 15.5.x). Logos are small placeholders served as-is.
    unoptimized: true,
    remotePatterns: [
      {
        protocol: 'https',
        hostname: 'placehold.co',
      },
    ],
  },
};

export default nextConfig;
