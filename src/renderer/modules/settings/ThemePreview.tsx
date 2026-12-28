// Pomade — a small drawing of Pomade in one theme's colours, whatever theme is in use: the Projects panel,
// the icon strip, the file tree, a document and a terminal, over the same backdrop as the window's. The theme's tokens are set on the drawing
// itself, so its CSS reads them as the app's reads the app's.

import { memo } from 'react'

import { backgroundAttribute } from '@shared/backdrop'
import type { ThemeBackground } from '@shared/theme-backgrounds'
import { themeDef, themeVariables, type ThemeId } from '@shared/themes'
import styles from './ThemePreview.module.css'

const ICONS = {
  folder: <path d="M1.8 4h4.4l1.4 1.6h6.6v7.6H1.8z" />,
  file: <path d="M4 1.8h5l3 3v9.4H4zM9 1.8v3h3" />,
  terminal: <path d="M1.8 2.8h12.4v10.4H1.8zM4.4 6l2 2-2 2M8.4 10.2h3" />,
  branch: <path d="M5 5.3v5.4M11.4 7.3c0 2-2.8 2.4-5.6 3.6M5 1.9a1.7 1.7 0 1 0 .01 0M5 10.7a1.7 1.7 0 1 0 .01 0M11.4 3.9a1.7 1.7 0 1 0 .01 0" />,
  bell: <path d="M3.6 11.6c1-1.1 1-2 1-4.4a3.4 3.4 0 0 1 6.8 0c0 2.4 0 3.3 1 4.4zM6.7 13.7h2.6" />
}

function Icon({ of }: { of: keyof typeof ICONS }): React.JSX.Element {
  return (
    <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round">
      {ICONS[of]}
    </svg>
  )
}

const PROJECTS: { name: string; hue?: string; active?: boolean; count?: number }[] = [
  { name: 'QuizLab', active: true, count: 2 },
  { name: 'Garden', hue: 'green' },
  { name: 'Weather', hue: 'blue', count: 1 },
  { name: 'Cookbook', hue: 'purple' },
  { name: 'Research' },
  { name: 'Travel' }
]

const FILES: { name: string; icon: 'folder' | 'file'; git?: { letter: string; colour: string }; selected?: boolean }[] = [
  { name: 'docs', icon: 'folder' },
  { name: 'src', icon: 'folder' },
  { name: 'quiz.ts', icon: 'file', git: { letter: 'M', colour: '--git-modified' }, selected: true },
  { name: 'score.ts', icon: 'file', git: { letter: 'M', colour: '--git-modified' } },
  { name: 'hints.ts', icon: 'file', git: { letter: 'A', colour: '--git-new' } },
  { name: 'old-quiz.ts', icon: 'file', git: { letter: 'D', colour: '--git-deleted' } },
  { name: 'README.md', icon: 'file' }
]

export const ThemePreview = memo(function ThemePreview({
  theme,
  background,
  fill = false
}: {
  theme: ThemeId
  background: ThemeBackground
  /** Take the container's height too: the drawing shows a larger window, as high as fits, instead of keeping its shape. */
  fill?: boolean
}): React.JSX.Element {
  const vars = { ...themeVariables(theme, background), colorScheme: themeDef(theme).base } as React.CSSProperties
  return (
    <span className={`${styles.frame} ${fill ? styles.fill : ''}`} aria-hidden="true">
      <span
        className={styles.window}
        style={vars}
        data-background={backgroundAttribute(background)}
        data-testid={`theme-preview-${theme}`}
      >
        {background.seeThrough && <span className={styles.desktop} />}
        <span className="backdrop" />
        <span className={styles.titlebar}>
          <i />
          <i />
          <i />
          <b>POMADE</b>
        </span>
        <span className={styles.columns}>
          <span className={styles.projects}>
            <span className={styles.caption}>PROJECTS</span>
            <span className={styles.workspace}>
              <i />
              Workspace
            </span>
            {PROJECTS.map((p) => (
              <span
                key={p.name}
                className={`${styles.project} ${p.active ? styles.activeProject : ''}`}
                style={p.hue ? { background: `var(--row-tint-${p.hue}-soft)` } : undefined}
              >
                <Icon of="folder" />
                {p.name}
                {p.count && <span className={styles.count}>{p.count}</span>}
              </span>
            ))}
          </span>
          <span className={styles.strip}>
            {(['folder', 'branch', 'bell'] as const).map((icon, i) => (
              <span key={icon} className={i === 0 ? styles.activeIcon : ''}>
                <Icon of={icon} />
              </span>
            ))}
          </span>
          <span className={styles.files}>
            <span className={styles.caption}>FILES</span>
            {FILES.map((f, i) => (
              <span
                key={f.name}
                className={`${styles.file} ${f.selected ? styles.selectedFile : ''}`}
                style={{ paddingLeft: i > 1 && i < 6 ? 22 : 6, color: f.git && `var(${f.git.colour})` }}
              >
                <Icon of={f.icon} />
                {f.name}
                {f.git && <b>{f.git.letter}</b>}
              </span>
            ))}
          </span>
          <span className={styles.main}>
            <span className={styles.tabs}>
              <span className={styles.activeTab}>
                <Icon of="file" />
                Quiz.md
              </span>
              <span style={{ background: 'var(--tab-tint-amber)' }}>
                <Icon of="terminal" />
                agent
              </span>
              <span style={{ background: 'var(--tab-tint-teal)' }}>
                <Icon of="terminal" />
                zsh
              </span>
            </span>
            <span className={styles.document}>
              <strong>A quiz for every lesson</strong>
              <span>
                Each lesson ends with five questions, and <u>the score is kept</u>. <em>This sentence is selected</em>,
                and <mark>this one was found</mark> by a search.
              </span>
              <span className={styles.muted}>A question answered wrong comes back the next day.</span>
              <span className={styles.code}>
                <i>{'// one point per right answer'}</i>
                {'\n'}
                <span style={{ color: 'var(--accent-active)' }}>export function</span>{' '}
                <span style={{ color: 'var(--syntax-function)' }}>score</span>(quiz:{' '}
                <span style={{ color: 'var(--syntax-type)' }}>Quiz</span>) {'{\n  '}
                <span style={{ color: 'var(--accent-active)' }}>return</span> quiz.
                <span style={{ color: 'var(--syntax-property)' }}>answers</span>.filter(isRight).length{'\n}'}
              </span>
            </span>
            <span className={styles.terminal}>
              {'~/QuizLab $ npm test\n'}
              <span style={{ color: 'var(--ok-text)' }}>✓</span>
              {' 214 passed   '}
              <span style={{ color: 'var(--danger-text)' }}>✗ 1 failed</span>
              {'\n\n~/QuizLab $ '}
              <span className={styles.cursor}> </span>
            </span>
          </span>
        </span>
      </span>
    </span>
  )
})
