"use client";

import { SignIn } from "@clerk/nextjs";
import { useLanguage } from "@/i18n/LanguageProvider";

export default function SignInPage() {
  const { t } = useLanguage();

  return (
    <div className="flex min-h-screen flex-col items-center justify-center gap-6 bg-slate-950 px-4 py-12">
      <div className="text-center">
        <h1 className="text-lg font-semibold tracking-tight text-slate-100">{t("appTitle")}</h1>
        <p className="mt-1 text-sm text-slate-400">{t("auth.signInSubtitle")}</p>
      </div>
      <SignIn />
    </div>
  );
}
