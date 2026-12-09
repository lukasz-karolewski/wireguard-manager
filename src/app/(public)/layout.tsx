export default function PublicLayout({ children }: { children: React.ReactNode }) {
  return (
    <main className="flex min-h-dvh flex-col bg-surface-0">
      <div className="mx-auto flex w-full max-w-sm grow flex-col justify-center px-4 py-8">{children}</div>
    </main>
  );
}
