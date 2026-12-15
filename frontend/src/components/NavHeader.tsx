"use client";

import React, { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Library, LogIn, LogOut, Music2, User as UserIcon } from "lucide-react";
import {
  ensureAuthToken,
  getCapabilities,
  getCurrentUser,
  loginAccount,
  loginWithGoogle,
  registerAccount,
  setStoredToken,
} from "@/lib/api";
import type { User } from "@/lib/types";

export default function NavHeader() {
  const pathname = usePathname();
  const [user, setUser] = useState<User | null>(null);
  const [authModal, setAuthModal] = useState<"login" | "register" | null>(null);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [authError, setAuthError] = useState<string | null>(null);
  const [googleClientId, setGoogleClientId] = useState<string>(
    process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID || ""
  );
  const googleBtnRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    ensureAuthToken()
      .then(() => getCurrentUser())
      .then(setUser)
      .catch(() => {});
    getCapabilities()
      .then((cap) => {
        if (cap.google_client_id) setGoogleClientId(cap.google_client_id);
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (!authModal || !googleClientId || !googleBtnRef.current) return;
    let cancelled = false;

    const renderGoogleButton = () => {
      if (cancelled || !googleBtnRef.current) return;
      const g = (window as unknown as {
        google?: {
          accounts?: {
            id?: {
              initialize: (opts: {
                client_id: string;
                callback: (res: { credential?: string }) => void;
              }) => void;
              renderButton: (el: HTMLElement, opts: Record<string, unknown>) => void;
            };
          };
        };
      }).google;
      if (!g?.accounts?.id) return;
      g.accounts.id.initialize({
        client_id: googleClientId,
        callback: async (res: { credential?: string }) => {
          if (!res.credential) return;
          setAuthError(null);
          try {
            const auth = await loginWithGoogle(res.credential);
            setUser(auth.user);
            setAuthModal(null);
            window.location.reload();
          } catch (err: unknown) {
            setAuthError(err instanceof Error ? err.message : "Google Sign-In failed");
          }
        },
      });
      googleBtnRef.current.innerHTML = "";
      g.accounts.id.renderButton(googleBtnRef.current, {
        theme: "filled_black",
        size: "large",
        shape: "pill",
        width: "100%",
      });
    };

    const existingScript = document.getElementById("google-gsi-client");
    if (existingScript) {
      renderGoogleButton();
    } else {
      const script = document.createElement("script");
      script.id = "google-gsi-client";
      script.src = "https://accounts.google.com/gsi/client";
      script.async = true;
      script.defer = true;
      script.onload = renderGoogleButton;
      document.body.appendChild(script);
    }

    return () => {
      cancelled = true;
    };
  }, [authModal, googleClientId]);

  async function handleAuthSubmit(e: React.FormEvent) {
    e.preventDefault();
    setAuthError(null);
    try {
      const res =
        authModal === "login"
          ? await loginAccount(email, password)
          : await registerAccount(email, password, displayName || "Musician");
      setUser(res.user);
      setAuthModal(null);
      window.location.reload();
    } catch (err: unknown) {
      setAuthError(err instanceof Error ? err.message : "Authentication failed");
    }
  }

  function handleSignOut() {
    setStoredToken(null);
    window.location.href = "/";
  }

  return (
    <>
      <header className="no-print sticky top-0 z-40 border-b border-white/[0.08] bg-[#0A0A0C]/80 backdrop-blur-xl">
        <div className="mx-auto flex h-14 max-w-7xl items-center justify-between px-4 sm:px-6">
          <div className="flex items-center gap-6">
            <Link href="/" className="flex items-center gap-2.5 text-[#F5F5F7] hover:opacity-90 transition-opacity">
              <img
                src="/sonoriff-logo.jpg"
                alt="SONORIFF"
                className="h-9 w-9 rounded-[10px] object-cover ring-1 ring-white/15 shadow-sm"
              />
              <span className="text-[15px] font-semibold tracking-tight">SONORIFF</span>
            </Link>

            <nav className="hidden sm:flex items-center rounded-full bg-[#161618] p-1 ring-1 ring-white/[0.08]">
              <Link
                href="/"
                className={`flex items-center gap-1.5 rounded-full px-3.5 py-1 text-xs font-medium transition-colors ${
                  pathname === "/" ? "bg-[#2C2C2E] text-white shadow-sm" : "text-[#A1A1A6] hover:text-white"
                }`}
              >
                <Music2 className="h-3.5 w-3.5" />
                Upload
              </Link>
              <Link
                href="/library"
                className={`flex items-center gap-1.5 rounded-full px-3.5 py-1 text-xs font-medium transition-colors ${
                  pathname.startsWith("/library")
                    ? "bg-[#2C2C2E] text-white shadow-sm"
                    : "text-[#A1A1A6] hover:text-white"
                }`}
              >
                <Library className="h-3.5 w-3.5" />
                Library
              </Link>
            </nav>
          </div>

          <div className="flex items-center gap-2.5">
            {user && (
              <div
                title={user.is_guest ? "Guest session" : user.email}
                className="hidden md:flex items-center gap-1.5 rounded-full bg-[#161618] px-3 py-1 text-xs text-[#A1A1A6] ring-1 ring-white/[0.08]"
              >
                <UserIcon className="h-3.5 w-3.5" />
                <span>{user.is_guest ? "Guest" : user.display_name}</span>
              </div>
            )}

            {!user || user.is_guest ? (
              <button
                onClick={() => setAuthModal("login")}
                className="inline-flex items-center gap-1.5 rounded-full bg-[#161618] px-3.5 py-1.5 text-xs font-medium text-[#F5F5F7] ring-1 ring-white/[0.1] hover:bg-[#232326] transition-colors"
              >
                <LogIn className="h-3.5 w-3.5" />
                Sign In
              </button>
            ) : (
              <button
                onClick={handleSignOut}
                className="inline-flex items-center gap-1.5 rounded-full bg-[#161618] px-3.5 py-1.5 text-xs font-medium text-[#A1A1A6] ring-1 ring-white/[0.1] hover:text-rose-400 transition-colors"
              >
                <LogOut className="h-3.5 w-3.5" />
                Sign Out
              </button>
            )}
          </div>
        </div>
      </header>

      {/* Mobile iOS-style frosted bottom tab bar */}
      <nav
        aria-label="Mobile Navigation"
        className="no-print sm:hidden fixed bottom-0 inset-x-0 z-40 border-t border-white/[0.1] bg-[#0A0A0C]/90 backdrop-blur-xl pb-[env(safe-area-inset-bottom)]"
      >
        <div className="grid grid-cols-2 h-16">
          <Link
            href="/"
            className={`flex flex-col items-center justify-center gap-1 text-[11px] font-medium transition-colors ${
              pathname === "/" ? "text-purple-400" : "text-[#A1A1A6]"
            }`}
          >
            <Music2 className="h-5 w-5" />
            <span>Upload</span>
          </Link>
          <Link
            href="/library"
            className={`flex flex-col items-center justify-center gap-1 text-[11px] font-medium transition-colors ${
              pathname.startsWith("/library") ? "text-purple-400" : "text-[#A1A1A6]"
            }`}
          >
            <Library className="h-5 w-5" />
            <span>Library</span>
          </Link>
        </div>
      </nav>

      {authModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4">
          <div className="w-full max-w-md rounded-2xl bg-[#161618] p-6 ring-1 ring-white/[0.12] shadow-2xl">
            <div className="mb-4 flex items-center justify-between">
              <div>
                <h2 className="text-lg font-semibold text-[#F5F5F7]">
                  {authModal === "login" ? "Sign in to SONORIFF" : "Create SONORIFF Account"}
                </h2>
                <p className="mt-0.5 text-[11px] text-[#A1A1A6]">
                  Songs and YouTube chord sheets you save are linked to your account across devices.
                </p>
              </div>
              <button onClick={() => setAuthModal(null)} className="text-xs text-[#A1A1A6] hover:text-white">
                Close
              </button>
            </div>

            {googleClientId && (
              <div className="mb-4">
                <div ref={googleBtnRef} className="flex justify-center" />
                <div className="relative my-3 flex items-center justify-center">
                  <div className="w-full border-t border-white/[0.08]" />
                  <span className="bg-[#161618] px-2.5 text-[10px] uppercase tracking-wider text-[#A1A1A6]">
                    or with email
                  </span>
                </div>
              </div>
            )}
            <form onSubmit={handleAuthSubmit} className="space-y-3.5">
              {authModal === "register" && (
                <div>
                  <label className="mb-1 block text-xs text-[#A1A1A6]">Display Name</label>
                  <input
                    type="text"
                    required
                    value={displayName}
                    onChange={(e) => setDisplayName(e.target.value)}
                    className="w-full rounded-xl bg-[#0A0A0C] px-3.5 py-2.5 text-sm text-[#F5F5F7] ring-1 ring-white/[0.1] focus:ring-purple-500 focus:outline-none"
                  />
                </div>
              )}
              <div>
                <label className="mb-1 block text-xs text-[#A1A1A6]">Email (Gmail or any email)</label>
                <input
                  type="email"
                  required
                  placeholder="you@gmail.com"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="w-full rounded-xl bg-[#0A0A0C] px-3.5 py-2.5 text-sm text-[#F5F5F7] placeholder:text-neutral-600 ring-1 ring-white/[0.1] focus:ring-purple-500 focus:outline-none"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs text-[#A1A1A6]">Password</label>
                <input
                  type="password"
                  required
                  minLength={6}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="w-full rounded-xl bg-[#0A0A0C] px-3.5 py-2.5 text-sm text-[#F5F5F7] ring-1 ring-white/[0.1] focus:ring-purple-500 focus:outline-none"
                />
              </div>
              {authError && <p className="text-xs text-rose-400">{authError}</p>}
              <button
                type="submit"
                className="w-full rounded-xl bg-purple-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-purple-500 transition-colors"
              >
                {authModal === "login" ? "Sign In" : "Create Account"}
              </button>
            </form>
            <div className="mt-4 text-center text-xs text-[#A1A1A6]">
              {authModal === "login" ? (
                <>
                  New to SONORIFF?{" "}
                  <button onClick={() => setAuthModal("register")} className="text-purple-400 hover:underline">
                    Create Account
                  </button>
                </>
              ) : (
                <>
                  Already have an account?{" "}
                  <button onClick={() => setAuthModal("login")} className="text-purple-400 hover:underline">
                    Sign In
                  </button>
                </>
              )}
            </div>
          </div>
        </div>
      )}
    </>
  );
}
