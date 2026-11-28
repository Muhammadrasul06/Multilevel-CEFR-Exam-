import { Link, useLocation } from 'react-router-dom';

interface TopBarProps {
  onUploadClick?: () => void;
}

export function TopBar({ onUploadClick }: TopBarProps) {
  const location = useLocation();

  const navLinkClass = (active: boolean) =>
    `text-sm font-medium transition-colors whitespace-nowrap shrink-0 pb-0.5 border-b-2 ${
      active
        ? 'text-slate-900 border-blue-700'
        : 'text-slate-600 border-transparent hover:text-slate-900 hover:border-slate-300'
    }`;

  return (
    <header className="sticky top-0 z-30 bg-white border-b border-slate-200">
      <div className="max-w-7xl mx-auto px-6 h-16 flex items-center justify-between gap-8">
        {/* Zone 1: Single text element wordmark */}
        <Link
          to="/"
          className="text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0"
        >
          SAFFRON
        </Link>

        {/* Zone 2: Concise single-line navigation links */}
        <nav className="hidden md:flex items-center gap-7" aria-label="Primary Navigation">
          <Link to="/" className={navLinkClass(location.pathname === '/')}>
            Library
          </Link>
          <Link to="/upload" className={navLinkClass(location.pathname === '/upload')}>
            Upload
          </Link>
          <Link
            to="/conversions"
            className={navLinkClass(location.pathname.startsWith('/conversions'))}
          >
            Conversions
          </Link>
          <Link to="/history" className={navLinkClass(location.pathname === '/history')}>
            Results History
          </Link>
        </nav>

        {/* Zone 3: Primary Action */}
        <div className="flex items-center shrink-0">
          {onUploadClick ? (
            <button
              type="button"
              onClick={onUploadClick}
              className="px-4 py-2 text-sm font-medium text-white bg-blue-800 rounded-lg hover:bg-blue-900 transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700"
            >
              Upload Exam
            </button>
          ) : (
            <Link
              to="/upload"
              className="px-4 py-2 text-sm font-medium text-white bg-blue-800 rounded-lg hover:bg-blue-900 transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700"
            >
              Upload Exam
            </Link>
          )}
        </div>
      </div>
    </header>
  );
}
