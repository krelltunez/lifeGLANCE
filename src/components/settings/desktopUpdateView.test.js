import { describe, expect, it } from 'vitest'
import { updateSectionView } from './desktopUpdateView.js'

// dayGLANCE's updateSectionView cases (src/components/DesktopUpdateSection.test.jsx).

const snapshot = (over = {}) => ({
  supported: true, phase: 'idle', version: null, percent: null, error: null, checkedAt: null, checkFailed: false,
  ...over,
})

describe('updateSectionView', () => {
  it('each phase has its notice or status line', () => {
    expect(updateSectionView(snapshot({ phase: 'available', version: '5.19.0' }), null)).toMatchObject({ notice: 'available', dismissible: true, busy: false })
    expect(updateSectionView(snapshot({ phase: 'downloading', version: '5.19.0' }), null)).toMatchObject({ notice: 'downloading', dismissible: false, busy: true })
    expect(updateSectionView(snapshot({ phase: 'ready', version: '5.19.0' }), null)).toMatchObject({ notice: 'ready', dismissible: true })
    expect(updateSectionView(snapshot({ phase: 'error', version: '5.19.0' }), null)).toMatchObject({ notice: 'error', dismissible: false })
    expect(updateSectionView(snapshot({ phase: 'idle' }), null)).toMatchObject({ notice: null, status: null })
    expect(updateSectionView(snapshot({ phase: 'current' }), null)).toMatchObject({ notice: null, status: 'current' })
    expect(updateSectionView(snapshot({ phase: 'checking' }), null)).toMatchObject({ notice: null, status: 'checking', busy: true })
  })

  it('an install the package manager is running is shown, dismissed or not, and nothing else can be started', () => {
    const installing = snapshot({ phase: 'installing', version: '5.19.0', installsOnQuit: false })
    expect(updateSectionView(installing, null)).toMatchObject({ notice: 'installing', dismissible: false, busy: true })
    expect(updateSectionView(installing, '5.19.0')).toMatchObject({ notice: 'installing', busy: true })
  })

  it('a dismissed .deb update does not claim to install on quit: it waits', () => {
    expect(updateSectionView(snapshot({ phase: 'ready', version: '5.19.0', installsOnQuit: false }), '5.19.0'))
      .toMatchObject({ notice: null, status: 'ready' })
    expect(updateSectionView(snapshot({ phase: 'ready', version: '5.19.0', installsOnQuit: true }), '5.19.0'))
      .toMatchObject({ notice: null, status: 'installsOnQuit' })
  })

  it('a dismissed version drops to the status line, and only that version', () => {
    expect(updateSectionView(snapshot({ phase: 'ready', version: '5.19.0' }), '5.19.0')).toMatchObject({ notice: null, status: 'installsOnQuit' })
    expect(updateSectionView(snapshot({ phase: 'available', version: '5.19.0' }), '5.19.0')).toMatchObject({ notice: null, status: 'available' })
    expect(updateSectionView(snapshot({ phase: 'ready', version: '5.20.0' }), '5.19.0')).toMatchObject({ notice: 'ready', status: null })
  })

  it('a download or a failure is shown even for a dismissed version', () => {
    expect(updateSectionView(snapshot({ phase: 'downloading', version: '5.19.0' }), '5.19.0').notice).toBe('downloading')
    expect(updateSectionView(snapshot({ phase: 'error', version: '5.19.0' }), '5.19.0').notice).toBe('error')
  })
})
