export default function Offline() {
  return (
    <main className="min-h-dvh grid place-items-center p-8 text-center">
      <div className="space-y-2">
        <h1 className="text-lg font-medium">You&apos;re offline</h1>
        <p className="text-[var(--muted)]">Open the app from its home screen and your documents will be there.</p>
        <a className="btn btn-primary mt-4" href="/">Open my writing</a>
      </div>
    </main>
  );
}
