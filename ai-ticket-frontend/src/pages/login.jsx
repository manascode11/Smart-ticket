import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { api, errorMessage, saveSession } from "../lib/api";

export default function LoginPage() {
  const [form, setForm] = useState({ email: "", password: "" });
  const [loading, setLoading] = useState(false);
  const navigate = useNavigate();

  const handleChange = (e) => {
    setForm({ ...form, [e.target.name]: e.target.value });
  };

  const handleLogin = async (e) => {
    e.preventDefault();
    setLoading(true);
    try {
      const { ok, data } = await api("/auth/login", { method: "POST", body: form });

      if (ok) {
        saveSession(data.token, data.user);
        navigate("/");
      } else {
        alert(errorMessage(data, "Invalid credential alignment parameters."));
      }
    } catch (err) {
      alert("Something went wrong logging in.");
      console.error(err);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-[80vh] flex items-center justify-center">
      <div className="card w-full max-w-sm shadow-2xl bg-base-100 border border-base-200">
        <form onSubmit={handleLogin} className="card-body">
          <h2 className="card-title justify-center text-xl font-black text-primary">Access Gateway</h2>
          <div className="form-control">
            <input
              type="email"
              name="email"
              placeholder="System Email"
              className="input input-bordered mt-2"
              value={form.email}
              onChange={handleChange}
              required
            />
          </div>
          <div className="form-control">
            <input
              type="password"
              name="password"
              placeholder="Account Password"
              className="input input-bordered mt-2"
              value={form.password}
              onChange={handleChange}
              required
            />
          </div>
          <div className="form-control mt-6">
            <button type="submit" className="btn btn-primary w-full" disabled={loading}>
              {loading ? "Authenticating security handshakes..." : "Login"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}