// Shimmer skeleton grid — replaces the bare "Loading..." text across collection pages.
import "./Loading.css";

export default function Loading({ rows = 4 }) {
  return (
    <div className="skel-grid">
      {Array.from({ length: rows }).map((_, i) => (
        <div key={i} className="skel-card">
          <div className="skel-header">
            <div className="skel-line skel-line--title" />
            <div className="skel-pill" />
          </div>
          <div className="skel-line skel-line--body" />
          <div className="skel-line skel-line--short" />
        </div>
      ))}
    </div>
  );
}
