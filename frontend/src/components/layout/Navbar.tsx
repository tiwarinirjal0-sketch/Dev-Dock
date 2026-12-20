import { Box, LogOut, UserRound } from "lucide-react";
import { Link, NavLink } from "react-router-dom";
import { useAuth } from "../../useAuth";

export default function Navbar() {
  const { username, signOut } = useAuth();
  return (
    <header className="navbar">
      <Link to="/" className="brand"><span className="brand-mark"><Box size={16} /></span><span>devdock</span></Link>
      <nav className="nav-links" aria-label="Main navigation"><NavLink to="/" end>Deployments</NavLink></nav>
      <div className="nav-account"><Link className="account-link" to="/settings" aria-label="Profile settings"><span className="avatar">{username?.slice(0, 2).toUpperCase() ?? <UserRound size={15} />}</span><span className="account-name">{username}</span></Link><button className="logout-button" type="button" onClick={signOut}><LogOut size={15} /><span>Sign out</span></button></div>
    </header>
  );
}
