import './styles.css';

export const metadata = {
  title: 'Hypercane Kalender',
  description: 'Interner Kalender des Darts- und Freizeitclubs DC Hypercane',
  manifest: '/manifest.webmanifest',
  icons: { icon: '/icon-192.png', apple: '/apple-touch-icon.png' },
};

export const viewport = { themeColor: '#14283b', width: 'device-width', initialScale: 1 };

export default function Layout({ children }) {
  return <html lang="de-AT"><body>{children}</body></html>;
}
