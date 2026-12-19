const paths = {
  book: "M12 6Q7 3 2 5v14q5-2 10 1 5-3 10-1V5q-5-2-10 1v14",
  moon: "M20.8 14A9 9 0 0 1 10 3a9 9 0 1 0 10.8 11Z",
  sun: "M17 12a5 5 0 1 1-10 0 5 5 0 1 1 10 0M12 1v2m0 18v2M1 12h2m18 0h2M4 4l1.5 1.5m13 13L20 20M4 20l1.5-1.5m13-13L20 4",
  close: "M6 6l12 12M6 18 18 6",
  arrow: "M4 12h16m-6-6 6 6-6 6",
  external: "M5 19 19 5M6 5h13v13",
  globe: "M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M2 12h20M12 2q-9 10 0 20 9-10 0-20",
  pages: "M7 3h10l4 4v11H7ZM3 7v15h14M16 3v5h5",
  layers: "m2 7 10-5 10 5-10 5ZM2 12l10 5 10-5M2 17l10 5 10-5",
  clock: "M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M12 6v6l4 2",
  check: "m4 12 5 5L20 6",
  copy: "M8 8h13v13H8ZM4 16H3V3h13v1",
  loading: "M21 12a9 9 0 1 1-9-9",
  plus: "M4 12h16M12 4v16",
  chat: "M21 11.5a9 9 0 0 1-13 8L3 21l1.5-5A9 9 0 1 1 21 11.5ZM8 10h8m-8 4h5"
};

export function Icon({ name, size = 18 }: { name: keyof typeof paths; size?: number }) {
  return <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24"
    fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"
    className={name === "loading" ? "spinner" : undefined}>
    <path d={paths[name]} />
  </svg>;
}

export function Mark() {
  return <svg aria-hidden="true" width="38" height="38" viewBox="0 0 40 40" fill="currentColor">
    <path d="M19 13Q13 6 5 5v19q8 1 14 8zm2 0Q27 6 35 5v19q-8 1-14 8z" />
    <path d="M1 11h2v15q10 2 16 9Q9 30 1 30zm38 0h-2v15q-10 2-16 9 10-5 18-5z" />
  </svg>;
}
