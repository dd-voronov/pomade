// modules: projects
// Projects panel drag and drop: the list is one drop target and every pixel of it resolves to the
// nearest legal slot. Each spec drags through the real DOM — dragover / drop dispatched on whatever
// element sits under the pointer — reads the indicator the panel draws, releases, and checks the
// move landed where that indicator showed. Covers the spots that used to cancel a drop (a header's
// margin, the list's side padding, another group's project rows under a group drag, the strip
// between sections), auto-scroll near the bottom edge, snapping off an illegal nest, and the
// indicator clearing when the pointer leaves the panel.
//
// Every spec starts from the same seeded tree (restored through the store in beforeEach).

import { test, expect, type ElectronApplication, type JSHandle, type Page } from '@playwright/test'
import { promises as fs } from 'node:fs'
import { join } from 'node:path'

import { createFixtureWorkspace, type Fixture } from './fixtures/workspace'
import { launchApp } from './fixtures/app'

let fixture: Fixture
let app: ElectronApplication
let page: Page

interface GroupSnap {
  id: string
  name: string
  parentId?: string
  order: number
}
interface ProjectSnap {
  id: string
  name: string
  groupId?: string
  rootPath: string
  visibleAgents: string[]
  order: number
}

const proj = (id: string, name: string, order: number, groupId?: string): ProjectSnap => ({
  id,
  name,
  groupId,
  rootPath: 'Projects/alpha',
  visibleAgents: ['*'],
  order
})

// Work (3 projects) · Lab (2 projects + sub-group Bench with 1) · Deep1 > Deep2 > Deep3 > Deep4 ·
// Crate (+ its child Lid) · Bulk (24 projects, so the list overflows) · Ungrouped (Nora).
const BULK = Array.from({ length: 24 }, (_, i) => `bulk-${String(i).padStart(2, '0')}`)
const SEED: { groups: GroupSnap[]; projects: ProjectSnap[]; ungroupedOrder: number } = {
  groups: [
    { id: 'work', name: 'Work', order: 0 },
    { id: 'lab', name: 'Lab', order: 1 },
    { id: 'bench', name: 'Bench', order: 0, parentId: 'lab' },
    { id: 'deep1', name: 'Deep1', order: 2 },
    { id: 'deep2', name: 'Deep2', order: 0, parentId: 'deep1' },
    { id: 'deep3', name: 'Deep3', order: 0, parentId: 'deep2' },
    { id: 'deep4', name: 'Deep4', order: 0, parentId: 'deep3' },
    { id: 'crate', name: 'Crate', order: 3 },
    { id: 'lid', name: 'Lid', order: 0, parentId: 'crate' },
    { id: 'bulk', name: 'Bulk', order: 4 }
  ],
  projects: [
    proj('w1', 'QuizLab', 0, 'work'),
    proj('w2', 'Ledger', 1, 'work'),
    proj('w3', 'Atlas', 2, 'work'),
    proj('l1', 'Beaker', 0, 'lab'),
    proj('l2', 'Flask', 1, 'lab'),
    proj('b1', 'Scale', 0, 'bench'),
    proj('d4', 'Abyss', 0, 'deep4'),
    proj('c1', 'Box', 0, 'crate'),
    ...BULK.map((id, i) => proj(id, `Bulk ${i}`, i, 'bulk')),
    proj('u1', 'Nora', 0)
  ],
  ungroupedOrder: 5
}

const groupsOf = (p: Page): Promise<GroupSnap[]> =>
  p.evaluate(() => window.__pomadeStores.useWorkspaceStore.getState().groups as GroupSnap[])
const projectsOf = (p: Page): Promise<ProjectSnap[]> =>
  p.evaluate(() => window.__pomadeStores.useWorkspaceStore.getState().projects as ProjectSnap[])
const membersOf = async (groupId: string | undefined): Promise<string[]> =>
  (await projectsOf(page))
    .filter((p) => p.groupId === groupId)
    .sort((a, b) => a.order - b.order)
    .map((p) => p.id)
const topLevel = async (): Promise<string[]> =>
  (await groupsOf(page))
    .filter((g) => g.parentId === undefined)
    .sort((a, b) => a.order - b.order)
    .map((g) => g.id)

const INDICATOR = 'projects-panel-drop-indicator'

/** One reorder drag through the real DOM: `start` it from a row, `over` any viewport point (the
 *  event goes to the element under it, as a real drag's would), then `drop` or `leave`. */
async function beginDrag(sourceTestId: string): Promise<{
  over: (x: number, y: number) => Promise<void>
  drop: (x: number, y: number) => Promise<void>
  end: () => Promise<void>
}> {
  const dt: JSHandle<DataTransfer> = await page.evaluateHandle(() => new DataTransfer())
  const source = page.getByTestId(sourceTestId)
  await source.dispatchEvent('dragstart', { dataTransfer: dt })
  const fire = (type: string, x: number, y: number): Promise<void> =>
    page.evaluate(
      ([t, cx, cy, d]) => {
        const el = document.elementFromPoint(cx, cy) ?? document.body
        el.dispatchEvent(
          new DragEvent(t, { bubbles: true, cancelable: true, clientX: cx, clientY: cy, dataTransfer: d })
        )
      },
      [type, x, y, dt] as const
    )
  return {
    over: (x, y) => fire('dragover', x, y),
    drop: async (x, y) => {
      await fire('dragover', x, y)
      await fire('drop', x, y)
      await source.dispatchEvent('dragend', { dataTransfer: dt })
    },
    end: () => source.dispatchEvent('dragend', { dataTransfer: dt })
  }
}

/** The indicator's kind and viewport box. */
async function indicator(): Promise<{ kind: string; top: number; bottom: number; left: number }> {
  const el = page.getByTestId(INDICATOR)
  await expect(el).toHaveCount(1)
  const kind = (await el.getAttribute('data-kind'))!
  const b = (await el.boundingBox())!
  return { kind, top: b.y, bottom: b.y + b.height, left: b.x }
}

/** Scroll a row to the middle of the list, clear of the auto-scroll edge bands. */
const centre = (testId: string): Promise<void> =>
  page.getByTestId(testId).evaluate((el) => el.scrollIntoView({ block: 'center' }))

const boxOf = async (testId: string): Promise<{ x: number; y: number; width: number; height: number }> => {
  const b = await page.getByTestId(testId).boundingBox()
  if (!b) throw new Error(`${testId} has no box`)
  return b
}
const midX = async (): Promise<number> => {
  const b = await boxOf('projects-panel-scroll')
  return Math.round(b.x + b.width / 2)
}

test.beforeAll(async () => {
  fixture = await createFixtureWorkspace()
  await fs.writeFile(
    join(fixture.workspaceRoot, '.pomade/workspace.json'),
    JSON.stringify(SEED, null, 2),
    'utf8'
  )
  app = await launchApp(fixture)
  page = await app.firstWindow()
  await page.waitForLoadState('domcontentloaded')
  await expect(page.getByTestId('app-shell')).toBeVisible()
})

test.beforeEach(async () => {
  await page.evaluate((seed) => {
    const s = window.__pomadeStores.useWorkspaceStore.getState()
    s.reorder(seed.groups as never, seed.projects as never, seed.ungroupedOrder)
  }, SEED)
  await page.getByTestId('projects-panel-scroll').evaluate((el) => {
    el.scrollTop = 0
  })
  await expect(page.getByTestId('group-header-work')).toBeVisible()
})

test.afterAll(async () => {
  await app?.close()
  await fixture?.cleanup()
})

test("a header's bottom margin is not dead: a project lands first in that group, where the line shows", async () => {
  const header = await boxOf('group-header-work')
  const first = await boxOf('project-w1')
  // The 2px seam between Work's header and its first row.
  const y = Math.floor((header.y + header.height + first.y) / 2)
  expect(first.y - (header.y + header.height)).toBeGreaterThan(0)
  const drag = await beginDrag('project-l1')
  await drag.over(await midX(), y)
  const ind = await indicator()
  expect(ind.kind).toBe('line')
  expect(Math.abs((ind.top + ind.bottom) / 2 - first.y)).toBeLessThanOrEqual(2)
  await drag.drop(await midX(), y)
  await expect.poll(() => membersOf('work')).toEqual(['l1', 'w1', 'w2', 'w3'])
  await expect(page.getByTestId(INDICATOR)).toHaveCount(0)
})

test("the list's side padding beside a row is not dead: the row's halves still decide", async () => {
  const scroll = await boxOf('projects-panel-scroll')
  const w2 = await boxOf('project-w2')
  const x = Math.round(scroll.x + 3) // left of the row button, inside the list's padding
  expect(x).toBeLessThan(w2.x)
  const y = Math.round(w2.y + w2.height * 0.75)
  const drag = await beginDrag('project-w1')
  await drag.over(x, y)
  const ind = await indicator()
  expect(ind.kind).toBe('line')
  expect(Math.abs((ind.top + ind.bottom) / 2 - (w2.y + w2.height))).toBeLessThanOrEqual(2)
  await drag.drop(x, y)
  await expect.poll(() => membersOf('work')).toEqual(['w2', 'w1', 'w3'])
})

test('the strip between two sections is not dead for a project: it lands where the indicator shows', async () => {
  const gap = await boxOf('group-gap-crate')
  const header = await boxOf('group-header-crate')
  // The gap's lower half belongs to Crate's header: into Crate.
  const y = Math.round(gap.y + gap.height * 0.75)
  const drag = await beginDrag('project-w1')
  await drag.over(await midX(), y)
  const ind = await indicator()
  expect(ind.kind).toBe('into')
  expect(Math.abs(ind.top - header.y)).toBeLessThanOrEqual(1)
  await drag.drop(await midX(), y)
  await expect.poll(() => membersOf('crate')).toEqual(['c1', 'w1'])
})

test("a group dragged over another group's project rows lands before or after that group", async () => {
  const workGap = await boxOf('group-gap-work')
  // Upper row of Work → before Work: the line sits in Work's gap.
  const w1 = await boxOf('project-w1')
  let drag = await beginDrag('group-header-crate')
  await drag.over(await midX(), Math.round(w1.y + w1.height / 2))
  let ind = await indicator()
  expect(ind.kind).toBe('line')
  expect(ind.top).toBeGreaterThanOrEqual(workGap.y - 1)
  expect(ind.bottom).toBeLessThanOrEqual(workGap.y + workGap.height + 1)
  await drag.drop(await midX(), Math.round(w1.y + w1.height / 2))
  await expect.poll(topLevel).toEqual(['crate', 'work', 'lab', 'deep1', 'bulk'])

  // Lowest row of Work → after Work = before Lab: the line sits in Lab's gap.
  const w3 = await boxOf('project-w3')
  drag = await beginDrag('group-header-crate')
  await drag.over(await midX(), Math.round(w3.y + w3.height / 2))
  ind = await indicator()
  expect(ind.kind).toBe('line')
  const labGapNow = await boxOf('group-gap-lab')
  expect(ind.top).toBeGreaterThanOrEqual(labGapNow.y - 1)
  expect(ind.bottom).toBeLessThanOrEqual(labGapNow.y + labGapNow.height + 1)
  await drag.drop(await midX(), Math.round(w3.y + w3.height / 2))
  await expect.poll(topLevel).toEqual(['work', 'crate', 'lab', 'deep1', 'bulk'])
})

test('the strip between two sections is not dead for a group: it lands before the section below', async () => {
  const gap = await boxOf('group-gap-deep1')
  const y = Math.round(gap.y + gap.height / 2)
  const drag = await beginDrag('group-header-bulk')
  await drag.over(await midX(), y)
  expect((await indicator()).kind).toBe('line')
  await drag.drop(await midX(), y)
  await expect.poll(topLevel).toEqual(['work', 'lab', 'bulk', 'deep1', 'crate'])
})

test("a nest past depth 4 snaps to the nearest legal slot: beside the header, never into it", async () => {
  // Crate + its child Lid is two levels deep; into Deep3 (depth 3) would put Lid at depth 5.
  await centre('group-header-deep3')
  const h = await boxOf('group-header-deep3')
  const y = Math.round(h.y + h.height / 2)
  const drag = await beginDrag('group-header-crate')
  await drag.over(await midX(), y)
  expect((await indicator()).kind).toBe('line')
  await drag.drop(await midX(), y)
  await expect
    .poll(async () => (await groupsOf(page)).find((g) => g.id === 'crate')?.parentId)
    .toBe('deep2')
  const groups = await groupsOf(page)
  const depth = (id: string): number => {
    let d = 0
    let cur = groups.find((g) => g.id === id)
    while (cur) {
      d++
      cur = groups.find((g) => g.id === cur!.parentId)
    }
    return d
  }
  expect(Math.max(...groups.map((g) => depth(g.id)))).toBe(4)
})

test('a group over its own sub-group snaps to the place it holds — never into itself', async () => {
  await centre('group-header-lid')
  const lid = await boxOf('group-header-lid')
  const y = Math.round(lid.y + lid.height / 2)
  const drag = await beginDrag('group-header-crate')
  await drag.over(await midX(), y)
  expect((await indicator()).kind).toBe('line')
  await drag.drop(await midX(), y)
  // Nothing moved: Lid is still Crate's child and Crate is still fourth.
  const groups = await groupsOf(page)
  expect(groups.find((g) => g.id === 'lid')?.parentId).toBe('crate')
  expect(groups.find((g) => g.id === 'crate')?.parentId).toBeUndefined()
  expect(await topLevel()).toEqual(['work', 'lab', 'deep1', 'crate', 'bulk'])
})

test('holding a drag near the bottom edge scrolls the list; the drop lands on a row that was off-screen', async () => {
  const scroll = await boxOf('projects-panel-scroll')
  const target = 'project-bulk-20'
  const before = await boxOf(target)
  expect(before.y).toBeGreaterThan(scroll.y + scroll.height) // off-screen below
  const drag = await beginDrag('project-w1')
  await drag.over(await midX(), Math.round(scroll.y + scroll.height - 6))
  // The list keeps scrolling while the pointer stays in the edge band.
  await expect
    .poll(async () => {
      const b = await boxOf(target)
      return b.y + b.height < scroll.y + scroll.height - 50
    })
    .toBe(true)
  const row = await boxOf(target)
  const y = Math.round(row.y + row.height * 0.25)
  await drag.over(await midX(), y)
  const ind = await indicator()
  expect(Math.abs((ind.top + ind.bottom) / 2 - row.y)).toBeLessThanOrEqual(2)
  await drag.drop(await midX(), y)
  await expect
    .poll(async () => {
      const m = await membersOf('bulk')
      return m[m.indexOf('bulk-20') - 1]
    })
    .toBe('w1')
})

test('the indicator clears when the pointer leaves the panel', async () => {
  const w2 = await boxOf('project-w2')
  const scroll = await boxOf('projects-panel-scroll')
  const drag = await beginDrag('project-w1')
  await drag.over(await midX(), Math.round(w2.y + 4))
  await expect(page.getByTestId(INDICATOR)).toHaveCount(1)
  await page.getByTestId('projects-panel-scroll').dispatchEvent('dragleave', {
    clientX: Math.round(scroll.x + scroll.width + 40),
    clientY: Math.round(w2.y + 4)
  })
  await expect(page.getByTestId(INDICATOR)).toHaveCount(0)
  await drag.end()
  expect(await membersOf('work')).toEqual(['w1', 'w2', 'w3'])
})
