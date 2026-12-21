// Pomade — E-054: the questions pages have for the Owner, as main holds them (`main/page-questions.ts`),
// by the web contents of their page. Heard for every page from the start, so a question asked while its
// tab is still being set up, or is out of sight, waits here.

import { create } from 'zustand'

import type { PageQuestion } from '@shared/page-questions'

interface PageQuestionsState {
  /** Oldest first. */
  questions: PageQuestion[]
}

export const usePageQuestionsStore = create<PageQuestionsState>(() => ({ questions: [] }))

window.pomade.browser.onQuestion((question) =>
  usePageQuestionsStore.setState((s) => ({ questions: [...s.questions, question] }))
)
window.pomade.browser.onQuestionGone((id) =>
  usePageQuestionsStore.setState((s) => ({ questions: s.questions.filter((q) => q.id !== id) }))
)
