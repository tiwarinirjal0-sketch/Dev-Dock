import AppRoutes from "./routes/AppRoutes";
import { AuthProvider } from "./AuthContext";

export default function App() {
  return <AuthProvider><AppRoutes /></AuthProvider>;
}
