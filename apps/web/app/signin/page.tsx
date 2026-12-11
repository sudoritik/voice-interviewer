"use client";

import { Suspense, useState } from "react";
import { useSearchParams } from "next/navigation";
import { signIn } from "next-auth/react";

function SignInForm() {
  const searchParams = useSearchParams();
  const [pending, setPending] = useState(false);
  const hasError = searchParams.has("error");
  const callbackParam = searchParams.get("callbackUrl");
  const redirectTo =
    callbackParam && callbackParam.startsWith("/") && !callbackParam.startsWith("//")
      ? callbackParam
      : "/interview";

  return (
    <main className="mx-auto flex min-h-[70vh] max-w-md flex-col justify-center px-4 py-16 sm:px-6">
      <h1 className="text-center text-2xl font-semibold tracking-tight text-zinc-50">
        Sign in to Voice Interviewer
      </h1>
      <p className="mt-3 text-center text-sm text-zinc-400">
        Your first sign-in creates your account. Continue with Google to start
        practicing.
      </p>

      {hasError ? (
        <p
          role="alert"
          className="mt-6 rounded-md border border-zinc-700 bg-zinc-900 px-4 py-3 text-center text-sm text-zinc-100"
        >
          Sign-in didn’t complete. Please try again.
        </p>
      ) : null}

      <button
        type="button"
        disabled={pending}
        onClick={() => {
          setPending(true);
          void signIn("google", { redirectTo }).finally(() => setPending(false));
        }}
        className="mt-8 flex w-full cursor-pointer items-center justify-center gap-3 rounded-md bg-white px-5 py-3 text-sm font-semibold text-zinc-950 transition hover:bg-zinc-200 focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-2 focus-visible:ring-offset-black focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-50"
      >
        <GoogleMark />
        {pending ? "Redirecting to Google…" : "Continue with Google"}
      </button>
      <p className="mt-4 text-center text-xs text-zinc-400">
        Sign-in is handled securely by Google. We never see your password.
      </p>
    </main>
  );
}

function GoogleMark() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true" className="grayscale">
      <path
        fill="#4285F4"
        d="M23.5 12.3c0-.9-.1-1.5-.3-2.2H12v4.3h6.5c-.1 1.1-.8 2.7-2.4 3.8l3.7 2.9c2.2-2.1 3.7-5.1 3.7-8.8z"
      />
      <path
        fill="#34A853"
        d="M12 24c3.2 0 5.9-1.1 7.9-2.9l-3.7-2.9c-1 .7-2.3 1.2-4.2 1.2-3.2 0-5.9-2.1-6.8-5L1.3 17.3C3.3 21.3 7.3 24 12 24z"
      />
      <path
        fill="#FBBC05"
        d="M5.2 14.4a7.2 7.2 0 0 1 0-4.8L1.3 6.7a12 12 0 0 0 0 10.6l3.9-2.9z"
      />
      <path
        fill="#EA4335"
        d="M12 4.7c1.8 0 3 .8 3.7 1.4l3.3-3.2C17.9 1.1 15.2 0 12 0 7.3 0 3.3 2.7 1.3 6.7l3.9 2.9c.9-2.8 3.6-4.9 6.8-4.9z"
      />
    </svg>
  );
}

export default function SignInPage() {
  return (
    <Suspense fallback={null}>
      <SignInForm />
    </Suspense>
  );
}
