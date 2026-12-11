"use client";

import Link from "next/link";
import { useState } from "react";
import { signOut } from "next-auth/react";
import type { Session } from "next-auth";

export default function Header({ session }: { session: Session | null }) {
  const [signingOut, setSigningOut] = useState(false);
  const user = session?.user;

  return (
    <header className="sticky top-0 z-10 border-b border-zinc-800 bg-black/80 backdrop-blur">
      <div className="mx-auto flex h-16 max-w-6xl items-center justify-between px-4 sm:px-6">
        <Link href="/" className="cursor-pointer text-base font-semibold tracking-tight text-zinc-50">
          Voice Interviewer
        </Link>
        {user ? (
          <div className="flex items-center gap-3">
            {user.image ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={user.image}
                alt=""
                width={32}
                height={32}
                className="h-8 w-8 rounded-full"
              />
            ) : null}
            <div className="hidden text-right leading-tight sm:block">
              {user.name ? (
                <p className="text-sm font-medium text-zinc-100">{user.name}</p>
              ) : null}
              {user.email ? (
                <p className="text-xs text-zinc-400">{user.email}</p>
              ) : null}
            </div>
            <button
              type="button"
              disabled={signingOut}
              onClick={() => {
                setSigningOut(true);
                void signOut({ redirectTo: "/" });
              }}
              className="cursor-pointer rounded-md border border-zinc-700 bg-transparent px-3 py-1.5 text-sm font-medium text-zinc-200 transition hover:border-zinc-500 hover:text-white focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-2 focus-visible:ring-offset-black focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-50"
            >
              {signingOut ? "Signing out…" : "Sign out"}
            </button>
          </div>
        ) : (
          <div className="flex items-center gap-2">
            <Link
              href="/signin"
              className="cursor-pointer rounded-md px-3 py-1.5 text-sm font-medium text-zinc-400 transition hover:text-zinc-50"
            >
              Sign in
            </Link>
            <Link
              href="/signin"
              className="cursor-pointer rounded-md bg-white px-3 py-1.5 text-sm font-semibold text-zinc-950 transition hover:bg-zinc-200 focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-2 focus-visible:ring-offset-black focus-visible:outline-none"
            >
              Get started
            </Link>
          </div>
        )}
      </div>
    </header>
  );
}
