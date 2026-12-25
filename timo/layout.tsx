import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "TIMO — Your Messenger",
  description: "Общайся с TIMO",
  applicationName: "TIMO",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="ru">
      <body>{children}</body>
    </html>
  );
}