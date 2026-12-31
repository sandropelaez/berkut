import { useEffect } from "react";
import { Navigate, Route, Routes } from "react-router-dom";
import Layout from "@/components/Layout";
import RequireAuth from "@/components/RequireAuth";
import RequireAdmin from "@/components/RequireAdmin";
import RedirectIfAuthed from "@/components/RedirectIfAuthed";
import Home from "@/pages/Home";
import LessonPlayer from "@/pages/LessonPlayer";
import LessonComplete from "@/pages/LessonComplete";
import Practice from "@/pages/Practice";
import Profile from "@/pages/Profile";
import Settings from "@/pages/Settings";
import Plans from "@/pages/Plans";
import Welcome from "@/pages/Welcome";
import Privacy from "@/pages/legal/Privacy";
import Terms from "@/pages/legal/Terms";
import Login from "@/pages/auth/Login";
import Register from "@/pages/auth/Register";
import AuthCallback from "@/pages/auth/Callback";
import VerifyEmail from "@/pages/auth/VerifyEmail";
import ForgotPassword from "@/pages/auth/ForgotPassword";
import ResetPassword from "@/pages/auth/ResetPassword";
import AdminLayout from "@/admin/AdminLayout";
import AdminOverview from "@/pages/admin/Overview";
import AdminUsers from "@/pages/admin/Users";
import AdminUserDetail from "@/pages/admin/UserDetail";
import AdminAdmins from "@/pages/admin/Admins";
import AdminContent from "@/pages/admin/Content";
import AdminLessonEditor from "@/pages/admin/LessonEditor";
import AdminAudit from "@/pages/admin/Audit";
import AdminAnalytics from "@/pages/admin/Analytics";
import AdminReports from "@/pages/admin/Reports";
import { useStore } from "@/store/useStore";

export default function App() {
  const darkMode = useStore((s) => s.darkMode);

  useEffect(() => {
    document.documentElement.classList.toggle("dark", darkMode);
  }, [darkMode]);

  return (
    <Routes>
      {/* Admin: separate layout, gated by RequireAdmin (which subsumes RequireAuth) */}
      <Route
        path="/admin"
        element={
          <RequireAdmin>
            <AdminLayout />
          </RequireAdmin>
        }
      >
        <Route index element={<AdminOverview />} />
        <Route path="users" element={<AdminUsers />} />
        <Route path="users/:id" element={<AdminUserDetail />} />
        <Route path="admins" element={<AdminAdmins />} />
        <Route path="content" element={<AdminContent />} />
        <Route path="content/lessons/:id" element={<AdminLessonEditor />} />
        <Route path="reports" element={<AdminReports />} />
        <Route path="audit" element={<AdminAudit />} />
        <Route path="analytics" element={<AdminAnalytics />} />
      </Route>

      <Route element={<Layout />}>
        {/* Public — pre-auth */}
        <Route path="/welcome" element={<Welcome />} />
        <Route path="/privacy" element={<Privacy />} />
        <Route path="/terms" element={<Terms />} />
        <Route path="/auth/login" element={<RedirectIfAuthed><Login /></RedirectIfAuthed>} />
        <Route path="/auth/register" element={<RedirectIfAuthed><Register /></RedirectIfAuthed>} />
        <Route path="/auth/forgot" element={<RedirectIfAuthed><ForgotPassword /></RedirectIfAuthed>} />
        {/* Mid-flow auth pages */}
        <Route path="/auth/callback" element={<AuthCallback />} />
        <Route path="/auth/verify-email" element={<VerifyEmail />} />
        <Route path="/auth/reset" element={<ResetPassword />} />

        {/* Protected */}
        <Route path="/" element={<RequireAuth><Home /></RequireAuth>} />
        <Route path="/lesson/:id" element={<RequireAuth><LessonPlayer /></RequireAuth>} />
        <Route path="/lesson/:id/complete" element={<RequireAuth><LessonComplete /></RequireAuth>} />
        <Route path="/practice" element={<RequireAuth><Practice /></RequireAuth>} />
        <Route path="/profile" element={<RequireAuth><Profile /></RequireAuth>} />
        <Route path="/settings" element={<RequireAuth><Settings /></RequireAuth>} />
        <Route path="/plans" element={<RequireAuth><Plans /></RequireAuth>} />

        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  );
}
