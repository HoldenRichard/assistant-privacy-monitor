import { useNavigate } from "react-router-dom";
import {
  Activity,
  Flag,
  ListCollapse,
  Shield,
  SplitSquareHorizontal,
  GitBranch,
  ClipboardList,
  BookOpen,
  Sliders,
  ArrowRight,
} from "lucide-react";
import usePageTitle from "../hooks/usePageTitle";
import "./MorePage.css";

const TOOLS = [
  {
    to: "/risk-history",
    icon: Activity,
    label: "Risk History",
    desc: "30-day score trend chart and snapshot log.",
  },
  {
    to: "/logs",
    icon: ListCollapse,
    label: "My Logs",
    desc: "Every network request and tracker event your extension has seen.",
  },
  {
    to: "/flags",
    icon: Flag,
    label: "My Flags",
    desc: "Privacy flags raised against your apps — sorted by severity.",
  },
  {
    to: "/timeline",
    icon: GitBranch,
    label: "Timeline",
    desc: "Chronological view of logs and flags side by side.",
  },
  {
    to: "/compare",
    icon: SplitSquareHorizontal,
    label: "Compare Apps",
    desc: "Put two apps head to head across all risk dimensions.",
  },
  {
    to: "/report-card",
    icon: ClipboardList,
    label: "Report Card",
    desc: "Printable privacy summary — exportable as PDF.",
  },
  {
    to: "/trackers",
    icon: BookOpen,
    label: "Tracker Library",
    desc: "Reference catalog of every tracker category and what it does.",
  },
  {
    to: "/rules",
    icon: Sliders,
    label: "Privacy Rules",
    desc: "Custom flag rules that fire when your log patterns match.",
  },
  {
    to: "/settings",
    icon: Shield,
    label: "Settings Profiles",
    desc: "Saved privacy preference profiles you can switch between.",
  },
];

export default function MorePage() {
  usePageTitle("More");
  const navigate = useNavigate();

  return (
    <div className="more-root">
      <div className="more-header">
        <h1 className="more-title">More</h1>
        <p className="more-sub">All tools and views in one place.</p>
      </div>

      <div className="more-grid">
        {TOOLS.map((tool) => (
          <button
            key={tool.to}
            className="more-card"
            onClick={() => navigate(tool.to)}
          >
            <div className="more-card-top">
              <div className="more-icon">
                <tool.icon size={18} />
              </div>
              <ArrowRight size={14} className="more-arrow" />
            </div>
            <div className="more-card-label">{tool.label}</div>
            <div className="more-card-desc">{tool.desc}</div>
          </button>
        ))}
      </div>
    </div>
  );
}
