"use client";

import { ClerkProvider } from "@clerk/nextjs";
import { dark } from "@clerk/themes";
import { enUS, esES } from "@clerk/localizations";
import { useLanguage } from "@/i18n/LanguageProvider";

/** Keeps Clerk's own UI text (sign-in form labels, buttons, errors) in sync
 * with the app's existing EN/ES toggle, the same way every other panel in
 * the app already switches language. */
export default function ClerkLocalizedProvider({ children }: { children: React.ReactNode }) {
  const { locale } = useLanguage();

  return (
    <ClerkProvider
      localization={locale === "es" ? esES : enUS}
      appearance={{
        theme: dark,
        variables: {
          colorPrimary: "#0ea5e9", // sky-500, matches the app's accent color
          colorBackground: "#0f172a", // slate-900
          colorInput: "#1e293b", // slate-800
          colorNeutral: "#f1f5f9", // slate-100
        },
        elements: {
          // Invitation-only app — no self-registration entry point anywhere
          // Clerk's UI would otherwise offer one (e.g. the SignIn footer).
          footerAction: { display: "none" },
        },
      }}
    >
      {children}
    </ClerkProvider>
  );
}
