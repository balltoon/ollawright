import { execFile } from 'node:child_process'
import { sep } from 'node:path'
import { promisify } from 'node:util'

const run = promisify(execFile)
const title = 'Open ollawright tests'
const filter = 'Markdown (*.md)'

const windowsScript = `
$ErrorActionPreference = 'Stop'
if (-not [Environment]::UserInteractive) { throw 'No interactive desktop.' }
Add-Type -AssemblyName PresentationFramework
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
$picker = New-Object Microsoft.Win32.OpenFileDialog
$picker.Title = '${title}'
$picker.InitialDirectory = $env:OLLAWRIGHT_PICKER_DIRECTORY
$picker.Filter = '${filter}|*.md'
$picker.CheckFileExists = $true
$picker.Multiselect = $false
if ($picker.ShowDialog() -eq $true) { [Console]::Write($picker.FileName) }
`

const macScript = `
on run arguments
  activate
  try
    set startLocation to (POSIX file (item 1 of arguments)) as alias
    set chosenFile to choose file with prompt "${title}" of type {"md"} default location startLocation without multiple selections allowed
    return POSIX path of chosenFile
  on error number -128
    return ""
  end try
end run
`

export async function pickMarkdown(directory: string, signal: AbortSignal) {
  const desktopError = 'Could not open the native file dialog. Start ollawright from an interactive desktop session.'
  const linuxError = 'Could not open the native file dialog. Start ollawright in a desktop session with Zenity or KDialog.'
  const options = { signal, windowsHide: true }
  const pathFrom = (stdout: string) => stdout.replace(/\r?\n$/, '') || null

  if (process.platform === 'linux') {
    if (!process.env.DISPLAY && !process.env.WAYLAND_DISPLAY) throw new Error(linuxError)
    const folder = directory.endsWith(sep) ? directory : directory + sep
    const commands = [
      ['zenity', ['--file-selection', `--title=${title}`, `--filename=${folder}`, `--file-filter=${filter} | *.md`]],
      ['kdialog', ['--title', title, '--getopenfilename', folder, '*.md']],
    ] as const
    for (const [command, args] of commands) {
      try {
        return pathFrom((await run(command, args, options)).stdout)
      } catch (error) {
        const { code, stderr = '' } = error as { code?: string | number; stderr?: string }
        if (code === 'ENOENT') continue
        if (code === 1 && !/(?:cannot|could not|failed|unable to).*(?:display|wayland|xcb|gtk)/i.test(stderr)) return null
        break
      }
    }
    throw new Error(linuxError)
  }

  try {
    if (process.platform === 'win32') {
      const args = ['-NoProfile', '-STA', '-EncodedCommand', Buffer.from(windowsScript, 'utf16le').toString('base64')]
      const env = { ...process.env, OLLAWRIGHT_PICKER_DIRECTORY: directory }
      return pathFrom((await run('powershell.exe', args, { ...options, env })).stdout)
    }
    if (process.platform === 'darwin') {
      return pathFrom((await run('osascript', ['-e', macScript, directory], options)).stdout)
    }
  } catch (error) {
    throw new Error(desktopError, { cause: error })
  }
  throw new Error(desktopError)
}
