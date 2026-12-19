import Link from "next/link";

export default function SignupClosed() {
  return (
    <main className="min-h-screen bg-bg text-fg flex items-center justify-center px-5">
      <section className="max-w-md w-full space-y-5" aria-labelledby="title">
        <p className="text-sm font-semibold text-accentSoft">Lazynext · Agency reviews</p>
        <h1 id="title" className="text-3xl font-semibold tracking-tight">New accounts are closed.</h1>
        <p className="text-muted leading-relaxed">
          You can try a signup repair with invented examples. See how a reviewer follows a signup
          to a test list and decides what to include in the handover.
        </p>
        <div className="flex flex-wrap gap-5 items-center">
          <a className="bg-accent text-white font-semibold rounded-lg py-3 px-5" href="https://lazynext.com/replay">
            Try a sample review
          </a>
          <Link className="text-accentSoft underline" href="/login">Existing member sign-in</Link>
        </div>
      </section>
    </main>
  );
}
