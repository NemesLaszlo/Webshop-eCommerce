import type { Database } from '../../database/database.ts'
import { withLease } from '../../database/lease.ts'
import type { Logger } from '../../log.ts'

export interface Job {
  name: string
  everySeconds: number
  run: () => Promise<void>
}

/** Runs jobs on a schedule. With several servers, only one of them runs a job at a time. */
export class JobRunner {
  private readonly database: Database
  private readonly log: Logger
  private readonly timers = new Set<NodeJS.Timeout>()
  private readonly running = new Set<Promise<void>>()
  private isStopped = false

  constructor(database: Database, log: Logger) {
    this.database = database
    this.log = log
  }

  start(jobs: Job[]): void {
    for (const job of jobs) this.plan(job)
  }

  /** No job starts after this, and it waits for those that run. */
  async stop(): Promise<void> {
    this.isStopped = true
    for (const timer of this.timers) clearTimeout(timer)
    await Promise.all(this.running)
  }

  /** The next run is planned when this one is over, so a slow job never overtakes itself. */
  private plan(job: Job): void {
    if (this.isStopped) return
    const timer = setTimeout(() => {
      this.timers.delete(timer)
      const run = this.runOnce(job).finally(() => {
        this.running.delete(run)
        this.plan(job)
      })
      this.running.add(run)
    }, job.everySeconds * 1_000)
    this.timers.add(timer)
  }

  private async runOnce(job: Job): Promise<void> {
    try {
      await withLease(this.database, job.name, job.run)
    } catch (error) {
      this.log.error({ err: error, job: job.name }, 'A job failed. It runs again at its next time')
    }
  }
}
