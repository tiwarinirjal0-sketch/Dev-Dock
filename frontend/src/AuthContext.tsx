import { useCallback, useEffect, useMemo, useState } from "react";
import type { ReactNode } from "react";
import { login as requestLogin } from "./services/authService";
import { AuthContext } from "./authContextStore";

export function AuthProvider({ children }: { children: ReactNode }) {
  const [token, setToken] = useState(() => localStorage.getItem("devdock_token"));
  const [username, setUsername] = useState(() => localStorage.getItem("devdock_username"));

  const signOut = useCallback(() => {
    localStorage.removeItem("devdock_token");
    localStorage.removeItem("devdock_username");
    setToken(null);
    setUsername(null);
  }, []);

  const signIn = useCallback(async (nextUsername: string, password: string) => {
    const nextToken = await requestLogin(nextUsername, password);
    localStorage.setItem("devdock_token", nextToken);
    localStorage.setItem("devdock_username", nextUsername);
    setToken(nextToken);
    setUsername(nextUsername);
  }, []);

  useEffect(() => {
    window.addEventListener("devdock:unauthorized", signOut);
    return () => window.removeEventListener("devdock:unauthorized", signOut);
  }, [signOut]);

  const value = useMemo(() => ({ token, username, signIn, signOut }), [token, username, signIn, signOut]);
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}