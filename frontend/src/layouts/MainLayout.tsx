import { Outlet } from "react-router-dom";
import Navbar from "../components/layout/Navbar";

export default function MainLayout() {
  return (
    <div className="app-shell min-h-screen bg-paper text-ink">
      <Navbar />
      <main className="container"><Outlet /></main>
    </div>
  );
}
