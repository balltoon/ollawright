import { execFile } from 'node:child_process'
import { sep } from 'node:path'
import { promisify } from 'node:util'

const execute = promisify(execFile)
const title = 'Open ollawright tests'

const windowsDialog = `
$ErrorActionPreference = 'Stop'
if (-not [Environment]::UserInteractive) { throw 'No interactive desktop.' }
Add-Type -AssemblyName System.Windows.Forms
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
$dialog = New-Object System.Windows.Forms.OpenFileDialog
try {
  $dialog.Title = 'Open ollawright tests'
  $dialog.InitialDirectory = $env:OLLAWRIGHT_DIALOG_DIRECTORY
  $dialog.Filter = 'Markdown (*.md)|*.md'
  $dialog.Multiselect = $false
  $dialog.CheckFileExists = $true
  if ($dialog.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK) {
    [Console]::Write($dialog.FileName)
  }
} finally {
  $dialog.Dispose()
}
`

const macDialog = `
on run arguments
  activate
  try
    set initialFolder to (POSIX file (item 1 of arguments)) as alias
    set selectedFile to choose file with prompt "Open ollawright tests" of type {"md"} default location initialFolder without multiple selections allowed
    return POSIX path of selectedFile
  on error number -128
    return ""
  end try
end run
`

async function linuxDialog(directory: string, signal: AbortSignal) {
  const unavailable = new Error('Could not open the system file dialog. Start ollawright in a Linux desktop session with Zenity or KDialog available.')
  if (!process.env.DISPLAY && !process.env.WAYLAND_DISPLAY) throw unavailable
  const folder = directory.endsWith(sep) ? directory : directory + sep
  const options = [
    ['zenity', ['--file-selection', `--title=${title}`, `--filename=${folder}`, '--file-filter=Markdown (*.md) | *.md']],
    ['kdialog', ['--title', title, '--getopenfilename', folder, '*.md']],
  ] as const
  for (const [command, args] of options) {
    try {
      return (await execute(command, args, { signal })).stdout
    } catch (error) {
      const failure = error as { code?: string | number; stderr?: string }
      if (failure.code === 'ENOENT') continue
      const displayError = /(?:cannot|could not|failed|unable to).*(?:display|wayland|xcb|gtk)/i.test(failure.stderr ?? '')
      if (failure.code === 1 && !displayError) return ''
      throw unavailable
    }
  }
  throw unavailable
}

export async function chooseMarkdownFile(directory: string, signal: AbortSignal) {
  let selected: string
  if (process.platform === 'linux') {
    selected = await linuxDialog(directory, signal)
  } else {
    try {
      if (process.platform === 'win32') {
        const command = Buffer.from(windowsDialog, 'utf16le').toString('base64')
        selected = (await execute('powershell.exe', ['-NoProfile', '-STA', '-EncodedCommand', command], {
          windowsHide: true, signal, env: { ...process.env, OLLAWRIGHT_DIALOG_DIRECTORY: directory },
        })).stdout
      } else if (process.platform === 'darwin') {
        selected = (await execute('osascript', ['-e', macDialog, directory], { signal })).stdout
      } else {
        throw new Error('Unsupported desktop platform.')
      }
    } catch {
      throw new Error('Could not open the system file dialog. Start ollawright in an interactive desktop session.')
    }
  }
  return selected.replace(/\r?\n$/, '') || null
}
