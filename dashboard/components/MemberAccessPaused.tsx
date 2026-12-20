import Link from "next/link";

export default function MemberAccessPaused() {
  return (
    <main className="min-h-screen bg-bg text-fg flex items-center justify-center px-5">
      <section className="max-w-md w-full space-y-5" aria-labelledby="title">
        <p className="text-sm font-semibold text-accentSoft">Lazynext · Agency reviews</p>
        <h1 id="title" className="text-3xl font-semibold tracking-tight">Member access is paused.</h1>
        <p className="text-muted leading-relaxed">
          Sign-in, email confirmation and password resets are unavailable for members.
          Opening this page does not change your account or send an email.
        </p>
        <Link className="inline-block text-accentSoft underline" href="/login">Owner sign-in</Link>
      </section>
    </main>
  );
}
