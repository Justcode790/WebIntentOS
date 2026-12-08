import type { Metadata, Viewport } from 'next';
import { Toaster } from 'sonner';
import { TooltipProvider } from '@/components/ui/misc';
import { THEME_INIT_SCRIPT } from '@/components/theme/theme';
import './globals.css';

export const metadata: Metadata = {
  title: 'IntentOS — Intent-native operations console',
  description:
    "Don't navigate applications. Tell them what you want. IntentOS turns natural-language objectives into validated, permission-checked, auditable workflows that drive the application itself.",
};

export const viewport: Viewport = {
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: '#f8f9fb' },
    { media: '(prefers-color-scheme: dark)', color: '#0b0d12' },
  ],
  width: 'device-width',
  initialScale: 1,
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        {/*
          Sets data-theme before the first paint. Without this, a light-mode
          user gets a dark flash on every page load, because the server has no
          way to know their preference.
        */}
        <script dangerouslySetInnerHTML={{ __html: THEME_INIT_SCRIPT }} />
      </head>
      <body className="min-h-dvh antialiased">
        <TooltipProvider>{children}</TooltipProvider>
        <Toaster
          position="bottom-right"
          toastOptions={{
            style: {
              background: 'var(--color-surface-hi)',
              border: '1px solid var(--color-border)',
              color: 'var(--color-fg)',
            },
          }}
        />
      </body>
    </html>
  );
}
