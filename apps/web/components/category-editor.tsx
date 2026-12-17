'use client';
import { useState } from 'react';
import type { FormEvent } from 'react';
import type { Category, CategoryInput } from '@saithoon/contracts';
import { clientApi } from '../lib/client-api';
const blank: CategoryInput = {
  name: '',
  slug: '',
  description: '',
  parentId: null,
  active: true,
};
export function CategoryEditor({ initial }: { initial: Category[] }) {
  const [items, setItems] = useState(initial);
  const [selected, setSelected] = useState<Category | null>(null);
  const [draft, setDraft] = useState(blank);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  function edit(category: Category | null) {
    setSelected(category);
    setDraft(
      category
        ? {
            name: category.name,
            slug: category.slug,
            description: category.description,
            parentId: category.parentId,
            active: category.active,
          }
        : blank,
    );
    setError('');
    setMessage('');
  }
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      await clientApi(
        selected
          ? `/api/v1/admin/categories/${selected.id}`
          : '/api/v1/admin/categories',
        {
          method: selected ? 'PUT' : 'POST',
          body: JSON.stringify({
            ...draft,
            ...(selected ? { expectedVersion: selected.version } : {}),
          }),
        },
      );
      setItems(await clientApi<Category[]>('/api/v1/admin/categories'));
      edit(null);
      setMessage('Category saved.');
    } catch (error) {
      setError(
        error instanceof Error ? error.message : 'Unable to save category.',
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <div className="section-heading">
        <div>
          <p className="eyebrow">Organise the collection</p>
          <h1>Categories</h1>
          <p>
            Hiding a category also hides its child categories. Product URLs stay
            independent.
          </p>
        </div>
        <button className="button secondary" onClick={() => edit(null)}>
          + New category
        </button>
      </div>
      <div className="editor-grid">
        <section className="panel">
          <ul className="category-admin-list">
            {items.map((category) => (
              <li key={category.id}>
                <div>
                  <strong>{category.name}</strong>
                  <span className="table-sub">
                    /{category.slugPath} ·{' '}
                    {category.active ? 'Visible' : 'Hidden'}
                  </span>
                </div>
                <button className="text-button" onClick={() => edit(category)}>
                  Edit
                </button>
              </li>
            ))}
          </ul>
        </section>
        <form className="panel" onSubmit={submit}>
          <h2>{selected ? 'Edit category' : 'New category'}</h2>
          <label>
            Name
            <input
              required
              value={draft.name}
              maxLength={80}
              onChange={(event) =>
                setDraft({ ...draft, name: event.target.value })
              }
            />
          </label>
          <label>
            Slug
            <input
              required
              value={draft.slug}
              maxLength={80}
              pattern="[a-z0-9]+(-[a-z0-9]+)*"
              onChange={(event) =>
                setDraft({ ...draft, slug: event.target.value })
              }
            />
          </label>
          <label>
            Description
            <textarea
              value={draft.description}
              maxLength={1000}
              onChange={(event) =>
                setDraft({ ...draft, description: event.target.value })
              }
            />
          </label>
          <label>
            Parent
            <select
              value={draft.parentId ?? ''}
              onChange={(event) =>
                setDraft({ ...draft, parentId: event.target.value || null })
              }
            >
              <option value="">Top-level category</option>
              {items
                .filter((category) => category.id !== selected?.id)
                .map((category) => (
                  <option key={category.id} value={category.id}>
                    {category.slugPath}
                  </option>
                ))}
            </select>
          </label>
          <label className="check-label">
            <input
              type="checkbox"
              checked={draft.active}
              onChange={(event) =>
                setDraft({ ...draft, active: event.target.checked })
              }
            />
            Visible on the storefront
          </label>
          {error && (
            <p className="form-error" role="alert">
              {error}
            </p>
          )}
          {message && (
            <p className="form-success" role="status">
              {message}
            </p>
          )}
          <button className="button" disabled={busy}>
            Save category
          </button>
        </form>
      </div>
    </>
  );
}
