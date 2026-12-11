import type { Metadata } from "next";
import type { ReactNode } from "react";
import { auth } from "@/auth";
import Header from "@/components/Header";
import "./globals.css";

export const metadata: Metadata = {
  title: "Voice Interviewer",
  description: "AI-powered spoken technical interview practice",
};

export default async function RootLayout({ children }: { children: ReactNode }) {
  const session = await auth();
  return (
    <html lang="en">
      <body className="min-h-screen bg-[#0A0A0A] font-sans text-zinc-50 antialiased">
        <Header session={session} />
        {children}
      </body>
    </html>
  );
}
