// src/components/Sidebar.jsx
import { useState } from "react";

import {
  Activity,
  AppWindow,
  Bell,
  Flag,
  ListCollapse,
  LayoutDashboard,
  Users,
  Shield,
  RefreshCcw,
  ChevronsLeft,
  Menu,
  X,
  SplitSquareHorizontal,
  Sparkles,
  MessageSquare,
  LogOut,
  GitBranch,
  ClipboardList,
  BookOpen,
  Radio,
  Database,
  Sliders,
  FileSearch,
  MoreHorizontal,
} from "lucide-react";

import { NavLink, useLocation, useNavigate } from "react-router-dom";
import DarkModeToggle from "./DarkModeToggle.jsx";
import { apiPost } from "../api/client";
import { invalidateSessionCache } from "../hooks/useCurrentUser";
import "./sidebar.css";

function NavItem({ to, icon, label, collapsed, exact, onClick }) {
  const Icon = icon;
  return (
    <NavLink
      to={to}
      end={exact}
      onClick={onClick}
      className={({ isActive }) =>
        "sidebar-item" + (isActive ? " sidebar-item--active" : "")
      }
    >
      <Icon className="sidebar-icon" size={18} />
      {!collapsed && <span className="sidebar-label">{label}</span>}
    </NavLink>
  );
}

export default function Sidebar() {
  const location = useLocation();
  const navigate = useNavigate();

  const isAdmin = location.pathname.startsWith("/admin");
  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [hoverLogo, setHoverLogo] = useState(false);

  const toggleSidebar = () => setCollapsed(!collapsed);

  // Close mobile sidebar when navigating
  const handleNavClick = () => setMobileOpen(false);

  const switchMode = () => {
    navigate(isAdmin ? "/dashboard" : "/admin");
  };

  async function handleLogout() {
    try {
      await apiPost("/api/logout", {});
    } catch {
      // ignore network errors — still clear local state
    }
    invalidateSessionCache();
    navigate("/login");
  }

  return (
    <>
    {/* Mobile toggle button */}
    <button
      className="sidebar-mobile-toggle"
      onClick={() => setMobileOpen(!mobileOpen)}
      aria-label={mobileOpen ? "Close menu" : "Open menu"}
    >
      {mobileOpen ? <X size={20} /> : <Menu size={20} />}
    </button>

    <aside className={`sidebar ${collapsed ? "collapsed" : ""} ${mobileOpen ? "mobile-open" : ""}`}>
      {/* Top Section */}
      <div className="sidebar-top">
        <div
          className="sidebar-brand"
          onClick={toggleSidebar}
          onMouseEnter={() => setHoverLogo(true)}
          onMouseLeave={() => setHoverLogo(false)}
          title={collapsed ? "Expand sidebar" : "Collapse sidebar"}
        >
          <div className="sidebar-logo">
            {hoverLogo ? <ChevronsLeft size={20} /> : <span>A</span>}
          </div>

          {!collapsed && (
            <div className="sidebar-brand-text">
              <span className="sidebar-brand-title">AssIstant</span>
              <span className="sidebar-brand-sub">
                {isAdmin ? "Admin mode" : "User mode"}
              </span>
            </div>
          )}
        </div>

        {!collapsed && (
          <div className="sidebar-darkmode-wrapper">
            <DarkModeToggle />
          </div>
        )}
      </div>

      {/* Navigation */}
      <nav className="sidebar-nav">
        {!isAdmin ? (
          <>
            <NavItem to="/dashboard" icon={LayoutDashboard} label="Overview" collapsed={collapsed} exact onClick={handleNavClick} />
            <NavItem to="/assistant/overview" icon={Sparkles} label="AssIstant" collapsed={collapsed} onClick={handleNavClick} />
            <NavItem to="/apps" icon={AppWindow} label="My Apps" collapsed={collapsed} onClick={handleNavClick} />
            <NavItem to="/chat" icon={MessageSquare} label="Privacy Chat" collapsed={collapsed} onClick={handleNavClick} />
            <NavItem to="/notifications" icon={Bell} label="Notifications" collapsed={collapsed} onClick={handleNavClick} />
            <NavItem to="/more" icon={MoreHorizontal} label="More" collapsed={collapsed} onClick={handleNavClick} />
          </>
        ) : (
          <>
            {/* ⭐ Admin overview now matches ONLY /admin */}
            <NavItem
              to="/admin"
              icon={LayoutDashboard}
              label="Admin Overview"
              collapsed={collapsed}
              exact
              onClick={handleNavClick}
            />

            <NavItem to="/admin/users" icon={Users} label="Users" collapsed={collapsed} onClick={handleNavClick} />
            <NavItem to="/admin/logs" icon={ListCollapse} label="Logs" collapsed={collapsed} onClick={handleNavClick} />
            <NavItem to="/admin/flags" icon={Flag} label="Flags" collapsed={collapsed} onClick={handleNavClick} />
            <NavItem to="/admin/apps" icon={AppWindow} label="Apps" collapsed={collapsed} onClick={handleNavClick} />
            <NavItem to="/admin/snapshots" icon={Activity} label="Snapshots" collapsed={collapsed} onClick={handleNavClick} />
            <NavItem to="/admin/settings" icon={Shield} label="Settings Profiles" collapsed={collapsed} onClick={handleNavClick} />
            <NavItem to="/admin/custom-trackers" icon={Database} label="Custom Trackers" collapsed={collapsed} onClick={handleNavClick} />
            <NavItem to="/admin/privacy-rules" icon={Shield} label="Privacy Rules" collapsed={collapsed} onClick={handleNavClick} />
            <NavItem to="/admin/extension-stream" icon={Radio} label="Live Stream" collapsed={collapsed} onClick={handleNavClick} />
            <NavItem to="/admin/impersonation-log" icon={FileSearch} label="Impersonation Log" collapsed={collapsed} onClick={handleNavClick} />
          </>
        )}
      </nav>

      {/* Bottom mode switch + logout */}
      <div className="sidebar-bottom">
        <button
          type="button"
          className="sidebar-mode-switch"
          onClick={switchMode}
        >
          {collapsed ? (
            <RefreshCcw size={18} />
          ) : isAdmin ? (
            "Switch to User"
          ) : (
            "Switch to Admin"
          )}
        </button>
        <button
          type="button"
          className="sidebar-logout-btn"
          onClick={handleLogout}
          title="Log out"
        >
          <LogOut size={16} />
          {!collapsed && <span>Log out</span>}
        </button>
      </div>
    </aside>
    </>
  );
}
