import { Link } from "react-router-dom";
import { useAuth } from "../useAuth";

export default function NotFound() {
  const { token } = useAuth();
  return (
    <div className="page not-found-page">
      <p className="eyebrow">404</p><h1>Page not found</h1>
      <p className="page-description">The address may be incorrect or the page may have moved.</p>
      <Link className="text-link" to={token ? "/" : "/login"}>{token ? "Back to dashboard" : "Go home"}</Link>
    </div>
  );
}
