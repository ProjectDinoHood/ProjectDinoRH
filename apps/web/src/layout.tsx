import { NavLink, Outlet } from 'react-router-dom';

const navItems = [
  { to: '/', label: 'Explore' },
  { to: '/portfolio', label: 'Portfolio' },
  { to: '/ops', label: 'Network' }
];

export function Layout() {
  return (
    <div className="min-h-screen">
      <header className="border-b border-white/10 bg-black/20 backdrop-blur">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-4 px-4 py-4 sm:px-6 lg:px-8">
          <NavLink className="flex items-center gap-3 no-underline" to="/">
            <span
              aria-hidden="true"
              className="grid size-9 place-items-center rounded-lg bg-lime-300 font-black text-zinc-950"
            >
              D
            </span>
            <span className="font-semibold tracking-[0.12em]">
              PROJECT DINO
            </span>
          </NavLink>
          <nav aria-label="Primary navigation">
            <ul className="flex list-none gap-1 p-0">
              {navItems.map((item) => (
                <li key={item.to}>
                  <NavLink
                    className={({ isActive }) =>
                      `block rounded-lg px-3 py-2 text-sm no-underline ${
                        isActive
                          ? 'bg-white/10 text-white'
                          : 'text-zinc-400 hover:text-white'
                      }`
                    }
                    to={item.to}
                  >
                    {item.label}
                  </NavLink>
                </li>
              ))}
            </ul>
          </nav>
        </div>
      </header>

      <main
        id="main-content"
        className="mx-auto max-w-7xl px-4 py-10 sm:px-6 lg:px-8"
        tabIndex={-1}
      >
        <Outlet />
      </main>

      <footer className="mx-auto max-w-7xl border-t border-white/10 px-4 py-8 text-sm text-zinc-500 sm:px-6 lg:px-8">
        <p className="m-0">
          Independent, source-labelled information only. Not investment, legal,
          tax, or compliance advice.
        </p>
      </footer>
    </div>
  );
}
