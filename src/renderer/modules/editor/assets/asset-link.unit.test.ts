import { describe, expect, it } from 'vitest'

import type { FsChange, PathProbe } from '@shared/types'
import {
  foundFolder,
  likelyMatches,
  nodeTarget,
  pictureWidth,
  touchedBy,
  typeLabel,
  writtenTarget,
  type AssetState
} from './asset-link'

const probe = (wsRel: string): PathProbe => ({ abs: `/ws/${wsRel}`, wsRel, isFile: true, isSymbolicLink: false })
const change = (path: string, exists = true): FsChange => ({ path, exists })

describe('likelyMatches', () => {
  const both = ['alpha/shots/a.png', 'beta/a.png']
  it('takes the one that ends as the link does', () => {
    expect(likelyMatches('shots/a.png', both)).toEqual(['alpha/shots/a.png'])
    expect(likelyMatches('../../Shots/A.png', both)).toEqual(['alpha/shots/a.png'])
  })
  it('takes all when the link says no folder, none ends so, or several do', () => {
    expect(likelyMatches('a.png', both)).toEqual(both)
    expect(likelyMatches('../a.png', both)).toEqual(both)
    expect(likelyMatches('old/a.png', both)).toEqual(both)
    expect(likelyMatches('s/a.png', ['x/s/a.png', 'y/s/a.png'])).toEqual(['x/s/a.png', 'y/s/a.png'])
  })
  it('matches whole folder names', () => {
    expect(likelyMatches('shots/a.png', ['old-shots/a.png', 'b/a.png'])).toHaveLength(2)
  })
})

describe('foundFolder', () => {
  it.each([
    ['Projects/quiz/roadmap/a.png', 'roadmap/'],
    ['Projects/quiz/roadmap/done/a.png', 'roadmap/done/'],
    ['Projects/quiz/a.png', 'quiz/'],
    ['Projects/quizlab/a.png', 'Projects/quizlab/'],
    ['Pictures/a.png', 'Pictures/'],
    ['a.png', 'work/']
  ])('%s is found in %s', (match, folder) => {
    expect(foundFolder(match, 'Projects/quiz', 'work')).toBe(folder)
  })
  it('names folders from the workspace in the Workspace project', () => {
    expect(foundFolder('Pictures/a.png', '', 'work')).toBe('Pictures/')
    expect(foundFolder('a.png', '', 'work')).toBe('work/')
  })
})

describe('touchedBy', () => {
  const works: AssetState = { kind: 'picture', probe: probe('alpha/shots/a.png'), src: 'x' }
  it('hears the file, its name anywhere, and the folders on the way to it', () => {
    expect(touchedBy('shots/a.png', works, [change('alpha/shots/a.png')])).toBe(true)
    expect(touchedBy('shots/a.png', works, [change('beta/A.png')])).toBe(true)
    expect(touchedBy('shots/a.png', works, [change('alpha', false)])).toBe(true)
    expect(touchedBy('shots/a.png', works, [change('alpha/shots', false)])).toBe(true)
  })
  it('does not hear other files, nor a new folder while the link works', () => {
    expect(touchedBy('shots/a.png', works, [change('alpha/b.png'), change('alpha/shots/aa.png')])).toBe(false)
    expect(touchedBy('shots/a.png', works, [change('alpha/new')])).toBe(false)
    expect(touchedBy('shots/a.png', works, [])).toBe(false)
  })
  it('a broken link hears a folder that came, and the file it was found at', () => {
    const moved: AssetState = { kind: 'moved', match: 'beta/old/a.png' }
    expect(touchedBy('shots/a.png', { kind: 'missing' }, [change('alpha/new')])).toBe(true)
    expect(touchedBy('shots/a.png', { kind: 'missing' }, [change('alpha/new', false)])).toBe(false)
    expect(touchedBy('shots/a.png', { kind: 'missing' }, [change('alpha/notes.md')])).toBe(false)
    expect(touchedBy('shots/a.png', moved, [change('beta/old', false)])).toBe(true)
  })
})

describe('a target typed by hand', () => {
  it.each([
    ['shots/a.png', 'shots/a.png'],
    ['  shots/a.png ', 'shots/a.png'],
    ['two words.png', '<two words.png>'],
    ['<two words.png>', '<two words.png>'],
    ['a_(1).png', 'a_(1).png'],
    ['a_(1.png', '<a_(1.png>'],
    ['a)(.png', '<a)(.png>'],
    ['a<b.png', '<a%3Cb.png>'],
    ['', '']
  ])('%j is written as %j', (typed, written) => {
    expect(writtenTarget(typed)).toBe(written)
  })
  it('is held bare in Rendered', () => {
    expect(nodeTarget(' <two words.png> ')).toBe('two words.png')
    expect(nodeTarget('a.png')).toBe('a.png')
  })
})

it('a picture is never above its own size nor over 500 px tall', () => {
  expect(pictureWidth(400, 200)).toBe(400)
  expect(pictureWidth(1600, 900)).toBeCloseTo(888.9, 1)
  expect(pictureWidth(1000, 4000)).toBe(125)
})

it('types read as people name them', () => {
  expect(['a/plan.pdf', 'a.tar.gz', 'LICENSE', '.env'].map(typeLabel)).toEqual(['PDF', 'GZ', '', ''])
})
