'use client';
import { startTransition } from 'react';
import { useRouter } from 'next/navigation';
export default function ErrorPage({ reset }: { reset: () => void }) {
  const router = useRouter();
  return (
    <section className="section-wrap empty-state">
      <h1>We couldn’t load this page.</h1>
      <p>Please try again in a moment.</p>
      <button
        className="button"
        onClick={() =>
          startTransition(() => {
            router.refresh();
            reset();
          })
        }
      >
        Try again
      </button>
    </section>
  );
}
