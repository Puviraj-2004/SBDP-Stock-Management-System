import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Store Management",
  description: "Internal stock, trip, invoice, and payment management",
  icons: {
    icon: [
      { url: "/sbdp_text_logo_v2.svg", type: "image/svg+xml" }
    ],
    shortcut: "/sbdp_text_logo_v2.svg",
    apple: "/sbdp_text_logo_v2.svg"
  }
};

export const preferredRegion = "sin1";

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body className="font-sans antialiased">{children}</body>
    </html>
  );
}
