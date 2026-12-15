"use client";

import { createContext, useContext, useEffect, useState, ReactNode } from "react";
import { useRouter, usePathname } from "next/navigation";
import api from "../lib/api";

type User = {
  id: string;
  email: string;
  role?: string;
};

type AuthContextType = {
  user: User | null;
  loading: boolean;
  login: (token: string, user: User) => void;
  logout: () => Promise<void>;
};

const PUBLIC_PATHS = ["/", "/login", "/register"];
let sessionRefreshPromise: Promise<string> | null = null;

const AuthContext = createContext<AuthContextType | undefined>(undefined);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  const router = useRouter();
  const pathname = usePathname();

  useEffect(() => {
    let active = true;

    async function checkAuth() {
      try {
        let token = localStorage.getItem("token");

        // Restore a session from the HttpOnly refresh cookie after a hard reload
        // or when the short-lived access token is no longer present in storage.
        if (!token) {
          sessionRefreshPromise ??= api.post("/auth/refresh")
            .then(({ data }) => data.accessToken as string)
            .finally(() => { sessionRefreshPromise = null; });
          token = await sessionRefreshPromise;
          if (token) localStorage.setItem("token", token);
        }

        const { data } = await api.get("/auth/me");
        if (!active) return;

        setUser(data);
        if (PUBLIC_PATHS.includes(pathname)) {
          router.replace("/dashboard");
        }
      } catch {
        if (!active) return;
        localStorage.removeItem("token");
        setUser(null);
        if (!PUBLIC_PATHS.includes(pathname)) {
          router.replace("/login");
        }
      } finally {
        if (active) setLoading(false);
      }
    }

    checkAuth();
    return () => {
      active = false;
    };
  }, [pathname, router]);

  const login = (token: string, user: User) => {
    localStorage.setItem("token", token);
    setUser(user);
    router.push("/dashboard");
  };

  const logout = async () => {
    try {
      await api.post("/auth/logout");
    } catch (err) {
      console.error(err);
    } finally {
      localStorage.removeItem("token");
      setUser(null);
      router.replace("/login");
    }
  };

  return (
    <AuthContext.Provider value={{ user, loading, login, logout }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (context === undefined) {
    throw new Error("useAuth must be used within an AuthProvider");
  }
  return context;
}
