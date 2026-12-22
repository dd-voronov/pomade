// Pomade — T-387 (E-057): the reviews in use, by subject: the comments and the note as main keeps them
// (`window.pomade.comments`), and the delivery that is under way (this run only). Every tab of one document
// shows the same review.
//
// A change is written at once; the note and the anchors that follow the text, with a short delay, and at
// quit (`flushReviews`). A rename or move re-keys the entry before the document's tab gets its new path.

import { useEffect } from 'react'
import { create } from 'zustand'

import { emptyReview, isEmptyReview, movedSubject, subjectKey, type Review, type ReviewSubject } from '@shared/doc-comments'
import { useToastStore } from '../../hooks/useToast'
import { cleanIpcError } from '../../lib/ipc-errors'
import type { Delivery } from './delivery'

export interface ReviewEntry {
  review: Review
  delivery: Delivery | null
}

interface ReviewState {
  /** By `subjectKey`; absent until main has answered. */
  entries: Record<string, ReviewEntry>
}

export const useReviewStore = create<ReviewState>(() => ({ entries: {} }))

const SAVE_DELAY_MS = 400

const loading = new Map<string, Promise<void>>()
const saving = new Map<string, ReturnType<typeof setTimeout>>()
const writes = new Set<Promise<void>>()

export const reviewEntry = (key: string): ReviewEntry | null => useReviewStore.getState().entries[key] ?? null

function setEntry(key: string, entry: ReviewEntry): void {
  useReviewStore.setState((s) => ({ entries: { ...s.entries, [key]: entry } }))
}

function put(review: Review): void {
  const write = window.pomade.comments.put(review).catch((err: unknown) => {
    useToastStore.getState().push(`Could not save your comments: ${cleanIpcError(err)}`, 'error', { tag: 'comments-save' })
  })
  writes.add(write)
  void write.then(() => writes.delete(write))
}

function save(key: string): void {
  clearTimeout(saving.get(key))
  saving.delete(key)
  const entry = reviewEntry(key)
  if (entry) put(entry.review)
}

/** Change a review and write it: at once, or `soon` for what changes with every key. */
export function updateReview(key: string, step: (r: Review) => Review, soon = false): void {
  const entry = reviewEntry(key)
  if (!entry) return
  const next = step(entry.review)
  if (next === entry.review) return
  // An empty one has no file: it starts over now, not at the next launch.
  const review = isEmptyReview(next) ? emptyReview(next.subject) : next
  setEntry(key, { ...entry, review })
  if (!soon) return save(key)
  if (!saving.has(key)) saving.set(key, setTimeout(() => save(key), SAVE_DELAY_MS))
}

export function setDelivery(key: string, delivery: Delivery | null): void {
  const entry = reviewEntry(key)
  if (entry && entry.delivery !== delivery) setEntry(key, { ...entry, delivery })
}

/** Everything typed is with main. */
export async function flushReviews(): Promise<void> {
  for (const key of [...saving.keys()]) save(key)
  await Promise.all([...writes])
}

function load(subject: ReviewSubject): void {
  const key = subjectKey(subject)
  if (loading.has(key) || reviewEntry(key)) return
  const read = window.pomade.comments
    .get(subject)
    .then((stored) => {
      if (!reviewEntry(key)) setEntry(key, { review: stored ?? emptyReview(subject), delivery: null })
    })
    .catch((err: unknown) => {
      useToastStore.getState().push(`Could not read the comments on this document: ${cleanIpcError(err)}`, 'error')
    })
    .finally(() => loading.delete(key))
  loading.set(key, read)
}

/** The subject's review, read from main on first use; null until then, or without a subject. */
export function useReview(subject: ReviewSubject | null): ReviewEntry | null {
  const key = subject ? subjectKey(subject) : ''
  const entry = useReviewStore((s) => s.entries[key] ?? null)
  const missing = subject !== null && entry === null
  useEffect(() => {
    if (missing && subject) load(subject)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `key` names the subject; the object is new at every render
  }, [key, missing])
  return entry
}

/** Follow the renames and moves Pomade makes. Mounted once, in `App`. */
export function startReviewMoves(): () => void {
  return window.pomade.comments.onMoved((move) => {
    const entries = { ...useReviewStore.getState().entries }
    const moved: [old: ReviewSubject, now: Review][] = []
    for (const [key, entry] of Object.entries(entries)) {
      const subject = movedSubject(entry.review.subject, move)
      if (!subject) continue
      const review = { ...entry.review, subject }
      moved.push([entry.review.subject, review])
      clearTimeout(saving.get(key))
      saving.delete(key)
      delete entries[key]
      entries[subjectKey(subject)] = { ...entry, review }
    }
    if (moved.length === 0) return
    useReviewStore.setState({ entries })
    // A write that crossed the move went to the old name.
    for (const [old, review] of moved) {
      put(review)
      put(emptyReview(old))
    }
  })
}
