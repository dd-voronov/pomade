import { describe, expect, it } from 'vitest'

import {
  countPtyNodes,
  nextPtyAlarm,
  parsePoolSize,
  parsePtmxHolders,
  PTY_POOL_DEFAULT,
  PTY_REARM_BELOW,
  PTY_WARN_ABOVE,
  ptyNoticeText
} from './pty-pressure-core'

describe('countPtyNodes', () => {
  it('counts only /dev/ttys<N> nodes', () => {
    const names = ['ttys000', 'ttys001', 'ttys1000', 'tty', 'ttyp0', 'ttys', 'ttysa1', 'ptmx', 'ttys002.bak', 'null', 'disk0']
    expect(countPtyNodes(names)).toBe(3)
  })

  it('is 0 for an empty /dev', () => {
    expect(countPtyNodes([])).toBe(0)
  })
})

describe('parsePoolSize', () => {
  it('reads the sysctl value', () => {
    expect(parsePoolSize('511\n')).toBe(511)
    expect(parsePoolSize(' 999 ')).toBe(999)
  })

  it('falls back to the default on anything else', () => {
    for (const bad of ['', '0', '-4', '511.5', 'kern.tty.ptmx_max: 511', 'unknown oid']) expect(parsePoolSize(bad)).toBe(PTY_POOL_DEFAULT)
  })
})

describe('parsePtmxHolders', () => {
  it('counts descriptors per process, most first', () => {
    const out = ['p101', 'cPomade', 'f16', 'f18', 'p4242', 'cnode', 'f20', 'f21', 'f22', 'p77', 'czsh', 'f3', ''].join('\n')
    expect(parsePtmxHolders(out)).toEqual([
      { name: 'node', pid: 4242, count: 3 },
      { name: 'Pomade', pid: 101, count: 2 },
      { name: 'zsh', pid: 77, count: 1 }
    ])
  })

  it('names a process lsof gave no name by its pid, and drops one with no descriptor', () => {
    expect(parsePtmxHolders('p9\nf1\np10\ncidle\n')).toEqual([{ name: 'pid 9', pid: 9, count: 1 }])
  })

  it('ignores garbage and descriptors before any process', () => {
    expect(parsePtmxHolders('f1\nlsof: WARNING: can’t stat()\npabc\nf2\n')).toEqual([])
    expect(parsePtmxHolders('')).toEqual([])
  })
})

describe('nextPtyAlarm', () => {
  it('warns once on crossing above the threshold', () => {
    expect(nextPtyAlarm(true, PTY_WARN_ABOVE)).toEqual({ armed: true, warn: false })
    expect(nextPtyAlarm(true, PTY_WARN_ABOVE + 1)).toEqual({ armed: false, warn: true })
    expect(nextPtyAlarm(false, 360)).toEqual({ armed: false, warn: false })
  })

  it('re-arms only below the re-arm level', () => {
    expect(nextPtyAlarm(false, PTY_REARM_BELOW)).toEqual({ armed: false, warn: false })
    expect(nextPtyAlarm(false, PTY_REARM_BELOW - 1)).toEqual({ armed: true, warn: false })
    expect(nextPtyAlarm(true, 100)).toEqual({ armed: true, warn: false })
  })

  it('a count hovering around the threshold warns once; a fall below the re-arm level lets it warn again', () => {
    let armed = true
    const warns: number[] = []
    for (const used of [340, 351, 360, 349, 352, 310, 355, 290, 355, 400]) {
      const next = nextPtyAlarm(armed, used)
      armed = next.armed
      if (next.warn) warns.push(used)
    }
    expect(warns).toEqual([351, 355])
  })
})

describe('ptyNoticeText', () => {
  it('names the count, the pool and the top two holders', () => {
    const t = ptyNoticeText({ used: 362, pool: 511 }, [
      { name: 'node', pid: 4242, count: 300 },
      { name: 'Pomade', pid: 101, count: 40 },
      { name: 'zsh', pid: 77, count: 1 }
    ])
    expect(t.title).toBe('The Mac is running low on terminals')
    expect(t.body).toContain('362 of 511 terminals (PTYs) are in use. node (pid 4242) holds 300, Pomade (pid 101) holds 40. ')
    expect(t.body).not.toContain('zsh')
    expect(t.body).toContain('lsof /dev/ptmx')
  })

  it('leaves the holders out when they are unknown', () => {
    expect(ptyNoticeText({ used: 351, pool: 511 }, []).body).toMatch(/^351 of 511 terminals \(PTYs\) are in use\. A process may be leaking them/)
  })
})
