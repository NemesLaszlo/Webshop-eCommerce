import { spawn } from 'node:child_process'

/** Runs the server and the pages together, both with live reload. When one of them ends, the other one does too. */
const run = (script: string, workspace: string) => spawn(`npm run ${script} -w ${workspace}`, { stdio: 'inherit', shell: true })

const processes = [run('dev', 'backend'), run('dev', 'frontend')]
for (const child of processes) {
  child.on('exit', (code) => {
    for (const other of processes) other.kill()
    process.exitCode ??= code ?? 1
  })
}
