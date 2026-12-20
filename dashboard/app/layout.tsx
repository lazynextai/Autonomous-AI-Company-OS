import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Lazynext",
  description: "Owner dashboard for signup reviews, private handovers and company operations.",
  // Authenticated admin surface — never index. The X-Robots-Tag response header
  // (proxy.ts + next.config.mjs headers) is the authoritative layer; this meta
  // tag is the belt-and-braces copy that travels with the document itself.
  robots: { index: false, follow: false },
  manifest: "/manifest.webmanifest",
  appleWebApp: {
    capable: true,
    statusBarStyle: "black-translucent",
    title: "Lazynext",
  },
  icons: {
    apple: "/apple-touch-icon.png",
    icon: "/icon-192.png",
  },
};

export const viewport = {
  themeColor: "#8b5cf6",
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en" data-theme="dark" suppressHydrationWarning>
      <head>
        <script
          dangerouslySetInnerHTML={{
            __html: `try{var t=localStorage.getItem('lz_theme')||'system';document.documentElement.dataset.theme=t==='system'?(matchMedia('(prefers-color-scheme: light)').matches?'light':'dark'):t;document.documentElement.dataset.density=localStorage.getItem('lz_density')||'comfortable'}catch(e){}`,
          }}
        />
      </head>
      <body className="antialiased bg-bg">{children}</body>
    </html>
  );
}
