import { Navigate } from "react-router-dom";
import { getToken, getUser } from "../lib/api";

export default function CheckAuth({ children, protected: isProtected, roles }) {
  const token = getToken();
  const user = getUser();

  if (isProtected && !token) {
    return <Navigate to="/login" replace />;
  }

  if (!isProtected && token) {
    return <Navigate to="/" replace />;
  }

  if (roles && !roles.includes(user?.role)) {
    return <Navigate to="/" replace />;
  }

  return children;
}