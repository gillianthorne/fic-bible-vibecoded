import { app, BrowserWindow, dialog, ipcMain, shell } from 'electron'
import path from 'node:path'
import {
  closeDatabase,
  databaseCopyNotice,
  databasePath,
  dismissCopyNotice,
  openDatabase,
  schemaVersion,
  sqliteVersion
} from './db.js'
import { findConflictCopies } from './db-location.js'
import { resolveLibraryRoot, saveLibraryRoot } from './config.js'
import { readTestScene } from './scene.js'
import { createHandlers } from './handlers.js'
import { openSqlite } from './sqlite.js'
import { checkTestLibrary, TEST_DB_NAME } from './test-library.js'

// Run a check and report its result or its error, so one failure doesn't
// hide the others.
function attempt(fn) {
  try {
    return { ok: true, ...fn() }
  } catch (e) {
    return { ok: false, error: e.message }
  }
}

function collectStatus() {
  return {
    database: attempt(() => {
      const { libraryRoot } = resolveLibraryRoot()
      return {
        sqliteVersion: sqliteVersion(libraryRoot),
        schemaVersion: schemaVersion(libraryRoot),
        path: databasePath()
      }
    }),
    library: attempt(() => resolveLibraryRoot()),
    scene: attempt(() => readTestScene(resolveLibraryRoot().libraryRoot))
  }
}

function createWindow() {
  const win = new BrowserWindow({
    width: 1100,
    height: 720,
    webPreferences: {
      preload: path.join(__dirname, '..', 'preload', 'index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  })

  // The prose editor refuses to unload while it has unsaved changes.
  // Electron then cancels the close (or reload) silently; ask instead, and
  // let it go ahead if the author says so.
  win.webContents.on('will-prevent-unload', (event) => {
    const response = dialog.showMessageBoxSync(win, {
      type: 'question',
      title: 'Unsaved changes',
      message: 'This scene has unsaved changes.',
      detail: 'If you leave now, your changes since the last save will be lost.',
      buttons: ['Leave without saving', 'Stay'],
      defaultId: 1,
      cancelId: 1,
      noLink: true
    })
    if (response === 0) event.preventDefault()
  })

  // electron-vite sets this in dev so the renderer loads from its local dev server.
  if (process.env.ELECTRON_RENDERER_URL) {
    win.loadURL(process.env.ELECTRON_RENDERER_URL)
  } else {
    win.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'))
  }

  // Smoke mode: print what React actually rendered, then quit. Lets the spike
  // be checked from a terminal without looking at the window.
  if (process.env.FIC_BIBLE_SMOKE === '1') {
    win.webContents.on('did-finish-load', async () => {
      await new Promise((resolve) => setTimeout(resolve, 1500))
      const text = await win.webContents.executeJavaScript('document.body.innerText')
      console.log('--- renderer text ---\n' + text + '\n--- end ---')
      app.quit()
    })
  }
}

ipcMain.handle('status:get', () => collectStatus())

// Dev only: FIC_BIBLE_TEST_LIBRARY points the screens at a seeded test
// library (see `npm run dev:test`). Ignored in a packaged build. The test
// database is opened read-only and never migrated.
const testLibraryEnv = app.isPackaged ? undefined : process.env.FIC_BIBLE_TEST_LIBRARY
let testLibrary = null

function openTestLibrary() {
  if (!testLibrary) {
    const libraryRoot = checkTestLibrary(testLibraryEnv)
    const db = openSqlite(path.join(libraryRoot, TEST_DB_NAME), { readonly: true })
    testLibrary = { db, libraryRoot }
  }
  return testLibrary
}

// The data the screens read. Opened per request so a database or config
// that was broken at startup is retried, and its error shown.
function openLibrary() {
  if (testLibraryEnv) return openTestLibrary()
  const { libraryRoot } = resolveLibraryRoot()
  return { db: openDatabase(libraryRoot), libraryRoot }
}

// What changing the library needs from Electron: native dialogs and the
// config file. Not offered with a test library.
const MAX_LISTED = 10

const library = testLibraryEnv
  ? null
  : {
      current: () => resolveLibraryRoot(),
      chooseFolder: async () => {
        const result = await dialog.showOpenDialog(BrowserWindow.getFocusedWindow(), {
          title: 'Choose library folder',
          properties: ['openDirectory']
        })
        return result.canceled ? null : result.filePaths[0] ?? null
      },
      openAt: (root) => openDatabase(root),
      confirmMissing: async (works, root) => {
        const listed = works.slice(0, MAX_LISTED).map((w) => `  • ${w.title}`)
        if (works.length > MAX_LISTED) listed.push(`  …and ${works.length - MAX_LISTED} more`)
        const buttons = ['Keep them', 'Clear them', 'Cancel']
        const { response } = await dialog.showMessageBox(BrowserWindow.getFocusedWindow(), {
          type: 'question',
          title: 'Works not in this folder',
          message: `${works.length === 1 ? '1 work' : `${works.length} works`} in the database ${
            works.length === 1 ? 'has' : 'have'
          } no folder in ${root}.`,
          detail:
            `${listed.join('\n')}\n\n` +
            'Keep them: they stay in the sidebar, and their scenes show as missing files.\n' +
            'Clear them: their chapters, scenes and beats are deleted from the database. ' +
            'No files are touched.',
          buttons,
          defaultId: 0,
          cancelId: 2,
          noLink: true
        })
        return ['keep', 'clear', 'cancel'][response]
      },
      save: (root) => saveLibraryRoot(root)
    }

// Links go to the default browser through the OS. The handler has already
// refused anything but http(s).
const links = { openExternal: (url) => shell.openExternal(url) }

// The save dialog for chapter exports, starting in Documents. The handler
// refuses an existing file or a path inside the library, whatever is picked.
const exporter = {
  chooseFile: async (defaultName, format) => {
    const result = await dialog.showSaveDialog(BrowserWindow.getFocusedWindow(), {
      title: format === 'html' ? 'Export chapter as HTML' : 'Export chapter as Markdown',
      defaultPath: path.join(app.getPath('documents'), defaultName),
      filters:
        format === 'html'
          ? [{ name: 'HTML', extensions: ['html'] }]
          : [{ name: 'Markdown', extensions: ['md'] }]
    })
    return result.canceled ? null : result.filePath || null
  }
}

// The open dialog for chapter imports, starting in Downloads. Not offered
// with a test library, whose database is read-only.
const importer = testLibraryEnv
  ? null
  : {
      chooseFile: async () => {
        const result = await dialog.showOpenDialog(BrowserWindow.getFocusedWindow(), {
          title: 'Import chapter',
          defaultPath: app.getPath('downloads'),
          properties: ['openFile'],
          filters: [{ name: 'Markdown', extensions: ['md', 'markdown', 'txt'] }]
        })
        return result.canceled ? null : result.filePaths[0] ?? null
      }
    }

// The synced database: the notice that the pre-v2 database was copied in,
// and conflict copies beside it. Nothing to report for a test library.
const sync = testLibraryEnv
  ? null
  : {
      copyNotice: () => databaseCopyNotice(),
      dismissCopyNotice: () => dismissCopyNotice(),
      conflictCopies: () => findConflictCopies(resolveLibraryRoot().libraryRoot)
    }

for (const [channel, handler] of Object.entries(createHandlers(openLibrary, library, links, exporter, importer, sync))) {
  ipcMain.handle(channel, (_event, ...args) => handler(...args))
}

app.on('will-quit', () => {
  closeDatabase()
  testLibrary?.db.close()
  testLibrary = null
})

app.whenReady().then(() => {
  // Open and migrate the database at start. A failure isn't fatal here:
  // openDatabase() is retried by the status check, which shows the error.
  try {
    if (!testLibraryEnv) openDatabase(resolveLibraryRoot().libraryRoot)
  } catch (e) {
    console.error(`Database not ready: ${e.message}`)
  }
  createWindow()
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
