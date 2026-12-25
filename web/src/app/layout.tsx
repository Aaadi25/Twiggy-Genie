import type { Metadata, Viewport } from 'next';
import '@fontsource-variable/inter';
import './globals.css';

export const metadata: Metadata = {
  title: { default: 'Twiggy Genie', template: '%s | Twiggy Genie' },
  description: 'Tell Genie what you feel like eating. It finds safe dishes, shows the bill, and orders only after your yes.',
};
export const viewport: Viewport = { themeColor: '#121d3a' };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return <html lang="en"><body>{children}</body></html>;
}
