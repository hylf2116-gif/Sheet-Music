import type { MetadataRoute } from 'next';

// Makes Unino installable: "Add to Home Screen" on iPhone/iPad, "Install app" in Chrome/Edge on
// Android and computers. It then opens in its own window without the browser bar.
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: 'Unino — music lessons on one score',
    short_name: 'Unino',
    description: 'Teacher and student open the same score and mark it up together, live.',
    start_url: '/',
    scope: '/',
    display: 'standalone',
    orientation: 'any',
    background_color: '#071238',
    theme_color: '#071238',
    categories: ['education', 'music'],
    icons: [
      { src: '/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: '/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
      { src: '/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
  };
}
