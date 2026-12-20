import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import { Box } from "lucide-react";

export default function AuthLayout({ children }: { children: ReactNode }) {
  return <main className="auth-shell min-h-screen bg-paper"><Link className="brand auth-brand" to="/login" aria-label="DevDock"><span className="brand-mark"><Box size={16} /></span><span>devdock</span></Link>{children}<p className="auth-tagline">zip in, url out</p></main>;
}