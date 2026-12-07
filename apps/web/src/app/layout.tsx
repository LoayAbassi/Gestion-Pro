import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "GestionPro",
  description: "Gestion de distribution en gros",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="fr-TN">
      <body>{children}</body>
    </html>
  );
}
