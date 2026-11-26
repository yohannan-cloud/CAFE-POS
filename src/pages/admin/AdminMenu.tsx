import { useEffect, useState } from 'react'
import {
  deleteMenuItem,
  listCategories,
  listMenu,
  saveCategory,
  saveMenuItem,
  setItemFlags,
  uploadMenuImage
} from '../../lib/api'
import { useLiveQuery } from '../../lib/live'
import type { MenuItem } from '../../lib/types'
import { money, msg } from '../../lib/utils'
import { ErrorNote, Modal, Spinner } from '../../components/UI'

interface Draft {
  id?: string
  name: string
  price: string
  category_id: string
  image_url: string | null
  is_active: boolean
  is_sold_out: boolean
  /** Blank = not counted today. */
  stock: string
  is_daily_snack: boolean
}

export function AdminMenu() {
  const menuQ = useLiveQuery(listMenu)
  const catsQ = useLiveQuery(listCategories)
  const [draft, setDraft] = useState<Draft | null>(null)
  const [newCategory, setNewCategory] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [filter, setFilter] = useState<string>('all')

  const items = menuQ.data ?? []
  const categories = catsQ.data ?? []

  useEffect(() => {
    if (!draft && categories.length > 0) return
  }, [draft, categories])

  function openNew() {
    setError(null)
    setDraft({
      name: '',
      price: '',
      category_id: categories[0]?.id ?? '',
      image_url: null,
      is_active: true,
      is_sold_out: false,
      stock: '',
      is_daily_snack: false
    })
  }

  function openEdit(item: MenuItem) {
    setError(null)
    setDraft({
      id: item.id,
      name: item.name,
      price: String(item.price),
      category_id: item.category_id,
      image_url: item.image_url,
      is_active: item.is_active,
      is_sold_out: item.is_sold_out,
      stock: item.stock_qty === null ? '' : String(item.stock_qty),
      is_daily_snack: item.is_daily_snack
    })
  }

  async function saveDraft() {
    if (!draft) return
    const price = Number(draft.price)
    if (!draft.name.trim()) {
      setError('Enter an item name.')
      return
    }
    if (!Number.isFinite(price) || price <= 0) {
      setError('Enter a price greater than zero.')
      return
    }
    if (!draft.category_id) {
      setError('Choose a category first.')
      return
    }
    // Blank means "not counted today" (no snack count on any screen).
    const stockNum = draft.stock.trim() === '' ? null : Math.round(Number(draft.stock))
    if (stockNum !== null && (!Number.isFinite(stockNum) || stockNum < 0)) {
      setError('Enter a valid prepared count, or leave it blank.')
      return
    }
    setBusy(true)
    setError(null)
    try {
      await saveMenuItem({
        id: draft.id,
        name: draft.name.trim(),
        price,
        category_id: draft.category_id,
        image_url: draft.image_url,
        is_active: draft.is_active,
        is_sold_out: draft.is_sold_out,
        stock_qty: stockNum,
        is_daily_snack: draft.is_daily_snack
      })
      setDraft(null)
      menuQ.reload()
    } catch (e) {
      setError(msg(e))
    } finally {
      setBusy(false)
    }
  }

  async function pickImage(file: File | null) {
    if (!file || !draft) return
    setBusy(true)
    setError(null)
    try {
      const url = await uploadMenuImage(file)
      setDraft({ ...draft, image_url: url })
    } catch (e) {
      setError(msg(e))
    } finally {
      setBusy(false)
    }
  }

  if (menuQ.loading && !menuQ.data) return <Spinner label="Loading menu…" />

  const visible = filter === 'all' ? items : items.filter(i => i.category_id === filter)

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="flex-1 text-base font-extrabold">Menu</h2>
        <button type="button" onClick={openNew} className="btn-primary btn-sm">
          + Add item
        </button>
      </div>

      <ErrorNote>{error ?? menuQ.error ?? catsQ.error}</ErrorNote>

      <div className="card space-y-2 p-3">
        <p className="text-xs font-bold uppercase tracking-wide text-cafe-500">Categories</p>
        <div className="flex flex-wrap gap-2">
          {categories.map(c => (
            <button
              key={c.id}
              type="button"
              onClick={() => setFilter(filter === c.id ? 'all' : c.id)}
              className={`rounded-full px-3 py-1.5 text-xs font-bold ${
                filter === c.id ? 'bg-gold-500 text-[#0b0b0d]' : 'bg-cafe-50 text-cafe-700'
              }`}
            >
              {c.name}
            </button>
          ))}
          <button
            type="button"
            onClick={() => setFilter('all')}
            className={`rounded-full px-3 py-1.5 text-xs font-bold ${
              filter === 'all' ? 'bg-gold-500 text-[#0b0b0d]' : 'bg-cafe-50 text-cafe-700'
            }`}
          >
            All
          </button>
        </div>
        <form
          className="flex gap-2 pt-1"
          onSubmit={e => {
            e.preventDefault()
            const name = newCategory.trim()
            if (!name) return
            void saveCategory({ name })
              .then(() => {
                setNewCategory('')
                catsQ.reload()
              })
              .catch(err => setError(msg(err)))
          }}
        >
          <input
            className="input py-2 text-sm"
            placeholder="New category name"
            value={newCategory}
            onChange={e => setNewCategory(e.target.value)}
          />
          <button type="submit" className="btn-ghost btn-sm">
            Add
          </button>
        </form>
      </div>

      <div className="card overflow-x-auto">
        <table className="w-full min-w-[520px] text-left text-sm">
          <thead className="bg-cafe-50 text-[11px] uppercase text-cafe-500">
            <tr>
              <th className="px-3 py-2">Item</th>
              <th className="px-3 py-2">Category</th>
              <th className="px-3 py-2 text-right">Price</th>
              <th className="px-3 py-2">Available</th>
              <th className="px-3 py-2">Sold out</th>
              <th className="px-3 py-2" />
            </tr>
          </thead>
          <tbody>
            {visible.map(item => (
              <tr key={item.id} className="border-t border-cafe-100">
                <td className="px-3 py-2">
                  <div className="flex items-center gap-2">
                    {item.image_url ? (
                      <img
                        src={item.image_url}
                        alt=""
                        className="h-8 w-8 rounded-lg object-cover"
                      />
                    ) : (
                      <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-cafe-50 text-xs font-black text-cafe-300">
                        {item.name.slice(0, 1)}
                      </div>
                    )}
                    <span className="font-semibold">{item.name}</span>
                  </div>
                </td>
                <td className="px-3 py-2 text-cafe-600">
                  {categories.find(c => c.id === item.category_id)?.name ?? '—'}
                </td>
                <td className="px-3 py-2 text-right font-bold">
                  {money(item.price)}
                  {item.is_daily_snack ? (
                    <span className="ml-1 pill bg-amber-100 text-amber-900">
                      {item.stock_qty === null ? 'snack' : `${item.stock_qty}/day`}
                    </span>
                  ) : null}
                </td>
                <td className="px-3 py-2">
                  <input
                    type="checkbox"
                    className="h-5 w-5 accent-emerald-600"
                    checked={item.is_active}
                    onChange={e => {
                      void setItemFlags(item.id, { is_active: e.target.checked })
                        .then(() => menuQ.reload())
                        .catch(err => setError(msg(err)))
                    }}
                  />
                </td>
                <td className="px-3 py-2">
                  <input
                    type="checkbox"
                    className="h-5 w-5 accent-red-600"
                    checked={item.is_sold_out}
                    onChange={e => {
                      void setItemFlags(item.id, { is_sold_out: e.target.checked })
                        .then(() => menuQ.reload())
                        .catch(err => setError(msg(err)))
                    }}
                  />
                </td>
                <td className="px-3 py-2 text-right">
                  <button type="button" onClick={() => openEdit(item)} className="btn-ghost btn-sm">
                    Edit
                  </button>
                </td>
              </tr>
            ))}
            {visible.length === 0 ? (
              <tr>
                <td colSpan={6} className="px-3 py-6 text-center text-cafe-400">
                  No items yet — add your first dish.
                </td>
              </tr>
            ) : null}
          </tbody>
        </table>
      </div>

      {draft ? (
        <Modal
          title={draft.id ? 'Edit item' : 'Add item'}
          subtitle="Prices only affect new orders; existing bills keep their original prices."
          onClose={() => setDraft(null)}
        >
          <div className="space-y-3">
            <label className="block">
              <span className="label">Name</span>
              <input
                className="input"
                value={draft.name}
                onChange={e => setDraft({ ...draft, name: e.target.value })}
                placeholder="e.g. Masala Tea"
              />
            </label>
            <div className="grid grid-cols-2 gap-2">
              <label className="block">
                <span className="label">Price (₹)</span>
                <input
                  className="input"
                  type="number"
                  min="0"
                  step="0.01"
                  value={draft.price}
                  onChange={e => setDraft({ ...draft, price: e.target.value })}
                />
              </label>
              <label className="block">
                <span className="label">Category</span>
                <select
                  className="input"
                  value={draft.category_id}
                  onChange={e => setDraft({ ...draft, category_id: e.target.value })}
                >
                  {categories.map(c => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </label>
            </div>

            <div>
              <span className="label">Photo (optional)</span>
              <div className="flex items-center gap-3">
                {draft.image_url ? (
                  <img
                    src={draft.image_url}
                    alt=""
                    className="h-16 w-16 rounded-xl object-cover"
                  />
                ) : (
                  <div className="flex h-16 w-16 items-center justify-center rounded-xl bg-cafe-50 text-xs text-cafe-400">
                    No photo
                  </div>
                )}
                <label className="btn-ghost btn-sm cursor-pointer">
                  Upload photo
                  <input
                    type="file"
                    accept="image/*"
                    className="hidden"
                    onChange={e => void pickImage(e.target.files?.[0] ?? null)}
                  />
                </label>
                {draft.image_url ? (
                  <button
                    type="button"
                    onClick={() => setDraft({ ...draft, image_url: null })}
                    className="text-xs font-bold uppercase text-red-600"
                  >
                    Remove
                  </button>
                ) : null}
              </div>
            </div>

            <div className="flex gap-4">
              <label className="flex items-center gap-2 text-sm font-semibold">
                <input
                  type="checkbox"
                  className="h-5 w-5 accent-emerald-600"
                  checked={draft.is_active}
                  onChange={e => setDraft({ ...draft, is_active: e.target.checked })}
                />
                Available on the menu
              </label>
              <label className="flex items-center gap-2 text-sm font-semibold">
                <input
                  type="checkbox"
                  className="h-5 w-5 accent-red-600"
                  checked={draft.is_sold_out}
                  onChange={e => setDraft({ ...draft, is_sold_out: e.target.checked })}
                />
                Sold out today
              </label>
            </div>

            <div className="space-y-2 rounded-xl border border-cafe-100 bg-cafe-50 p-3">
              <label className="flex items-center gap-2 text-sm font-semibold">
                <input
                  type="checkbox"
                  className="h-5 w-5 accent-emerald-600"
                  checked={draft.is_daily_snack}
                  onChange={e => setDraft({ ...draft, is_daily_snack: e.target.checked })}
                />
                Daily snack (count stock)
              </label>
              <label className="block">
                <span className="label">Prepared today (leave blank to stop counting)</span>
                <input
                  className="input"
                  type="number"
                  min="0"
                  step="1"
                  value={draft.stock}
                  onChange={e => setDraft({ ...draft, stock: e.target.value })}
                  placeholder="e.g. 20"
                />
              </label>
              <p className="text-[11px] font-semibold text-cafe-400">
                Service staff can also set this on their Snacks screen. The count goes down by
                itself as orders are taken.
              </p>
            </div>

            <ErrorNote>{error}</ErrorNote>

            <div className="flex gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={() => void saveDraft()}
                className="btn-primary flex-1"
              >
                {busy ? 'Saving…' : 'Save item'}
              </button>
              {draft.id ? (
                <button
                  type="button"
                  onClick={() => {
                    if (!window.confirm('Delete this item? Past bills are not affected.')) return
                    void deleteMenuItem(draft.id as string)
                      .then(() => {
                        setDraft(null)
                        menuQ.reload()
                      })
                      .catch(err => setError(msg(err)))
                  }}
                  className="btn-danger"
                >
                  Delete
                </button>
              ) : null}
            </div>
          </div>
        </Modal>
      ) : null}
    </div>
  )
}
