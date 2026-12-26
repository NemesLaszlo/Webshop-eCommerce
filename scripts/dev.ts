import { spawn, type ChildProcess } from 'node:child_process'

/** Runs the server and the pages together, both with live reload. When one of them ends, the other one does too. */
const run = (script: string, workspace: string) => spawn(`npm run ${script} -w ${workspace}`, { stdio: 'inherit', shell: true })

const end = (child: ChildProcess) => {
  if (child.exitCode !== null || child.signalCode !== null) return
  // On Windows, `kill` only reaches the shell, and what runs inside of it would go on.
  if (process.platform === 'win32') spawn('taskkill', ['/pid', String(child.pid), '/t', '/f'])
  else child.kill()
}

const processes = [run('dev', 'backend'), run('dev', 'frontend')]
for (const child of processes) {
  child.on('exit', (code) => {
    process.exitCode ??= code ?? 1
    processes.forEach(end)
  })
}
