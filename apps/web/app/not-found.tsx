import Link from 'next/link';
export default function NotFound() {
  return (
    <section className="section-wrap empty-state">
      <p className="eyebrow">404</p>
      <h1>This page is not on the shelf.</h1>
      <p>Explore the collection to find something else.</p>
      <Link className="button" href="/catalog">
        Browse the collection
      </Link>
    </section>
  );
}
