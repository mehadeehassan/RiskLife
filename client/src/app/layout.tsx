import type { Metadata } from "next";
import type { ReactNode } from "react";
import { DonationEducationChat } from "@/components/floating-donation-education-chat";
import { Toaster } from "@/components/toaster";
import "./globals.css";

export const metadata: Metadata = {
  title: { default: "RiskLife", template: "%s | RiskLife" },
  applicationName: "RiskLife",
  description: "Blood Donation Management Platform",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body className="font-sans antialiased">
        {children}
        <DonationEducationChat />
        <Toaster />
      </body>
    </html>
  );
}
