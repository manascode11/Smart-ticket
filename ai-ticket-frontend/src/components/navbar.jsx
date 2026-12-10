import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { api, clearSession, getToken, getUser } from "../lib/api";
import { getTheme, setTheme } from "../lib/theme";

export default function Navbar() {
  const token = getToken();
  const user = getUser();
  const navigate = useNavigate();
  const [theme, setThemeState] = useState(getTheme);

  const toggleTheme = () => {
    const next = theme === "dark" ? "light" : "dark";
    setTheme(next);
    setThemeState(next);
  };

  const logout = async () => {
    try {
      await api("/auth/logout", { method: "POST" });
    } catch (err) {
      console.error("Logout request failed", err);
    }
    clearSession();
    navigate("/login");
  };

  return (
    <div className="navbar bg-base-200 border-b border-base-100 px-6 shadow-md">
      <div className="flex-1">
        <Link to="/" className="btn btn-ghost text-xl font-black text-primary tracking-wider">
        Smart Ticket AI Assistant
        </Link>
      </div>
      <div className="flex items-center gap-4">
        <button
          onClick={toggleTheme}
          className="btn btn-ghost btn-sm btn-circle text-lg"
          aria-label="Toggle dark mode"
          title={theme === "dark" ? "Switch to light mode" : "Switch to dark mode"}
        >
          {theme === "dark" ? "☀️" : "🌙"}
        </button>

        {!token ? (
          <div className="flex gap-2">
            <Link to="/login" className="btn btn-ghost btn-sm">Login</Link>
            <Link to="/signup" className="btn btn-primary btn-sm">Sign Up</Link>
          </div>
        ) : (
          <>
            <div className="hidden sm:flex flex-col items-end text-xs">
              <span className="font-semibold text-base-content">{user?.email}</span>
              <span className="badge badge-outline badge-xs text-neutral-content opacity-70 uppercase tracking-widest">{user?.role}</span>
            </div>
            {user?.role === "admin" && (
              <Link to="/admin" className="btn btn-accent btn-sm shadow-sm">
                Admin Panel
              </Link>
            )}
            <button onClick={logout} className="btn btn-outline btn-error btn-sm">
              Logout
            </button>
          </>
        )}
      </div>
    </div>
  );
}