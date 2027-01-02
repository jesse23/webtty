// Runs the jobs of release.yml on this machine (service, ADR 083): their own commands, with
// their own conditions and values, so that a rehearsal tries the workflow and not a copy of it.

import fs from 'node:fs';
import path from 'node:path';

export interface Step {
  id?: string;
  uses?: string;
  run?: string;
  if?: string;
  with?: Record<string, string | boolean>;
  env?: Record<string, string>;
}

export interface Job {
  needs?: string | string[];
  if?: string;
  uses?: string;
  with?: Record<string, string>;
  outputs?: Record<string, string>;
  permissions?: Record<string, string>;
  steps?: Step[];
}

export interface Workflow {
  on: Record<string, { branches?: string[]; inputs?: Record<string, object> } | null>;
  permissions: Record<string, string>;
  concurrency: { group: string; queue?: string; 'cancel-in-progress': boolean };
  jobs: Record<string, Job>;
}

const FILE = path.resolve(import.meta.dirname, '../../../.github/workflows/release.yml');
export const readWorkflow = (): Workflow =>
  Bun.YAML.parse(fs.readFileSync(FILE, 'utf8')) as Workflow;

type Result = 'success' | 'failure' | 'skipped';
export interface Ran {
  result: Result;
  outputs: Record<string, string>;
  log: string;
}

/** What a run was started with. */
export interface Start {
  branch: string;
  inputs?: { tag?: string; skip?: string; major?: string };
}

/** Where the jobs run, and what stands in for the tests of ci.yml and for its artifact. */
export interface Place {
  /** A clone with the branch checked out. */
  clone: string;
  env: Record<string, string>;
  ci(version: string): Promise<{ checksum: string; packages: string }>;
}

/** One run of the workflow. Like GitHub, it can start its failed jobs again. */
export class Run {
  readonly jobs: Record<string, Ran> = {};
  private packages = '';

  constructor(
    private readonly place: Place,
    private readonly start: Start,
    private readonly workflow = readWorkflow(),
  ) {}

  /** The jobs that did not succeed, and so those that wait for one. */
  async go(): Promise<this> {
    for (const [name, job] of Object.entries(this.workflow.jobs))
      if (this.jobs[name]?.result !== 'success') this.jobs[name] = await this.job(job);
    return this;
  }

  /** In one line: `plan success, ci skipped, …`. */
  get story(): string {
    return Object.entries(this.jobs)
      .map(([name, { result }]) => `${name} ${result}`)
      .join(', ');
  }

  /** What its jobs printed. */
  get log(): string {
    return Object.entries(this.jobs)
      .map(([name, { result, log }]) => `${name}: ${result}\n${log}`)
      .join('');
  }

  /** The expressions of GitHub that the workflow uses are JavaScript too. */
  private value(text: string, steps: Record<string, { outputs: Record<string, string> }>): unknown {
    const scope = {
      github: { ref: `refs/heads/${this.start.branch}`, token: 'a-token' },
      inputs: { tag: '', skip: '', major: '', ...this.start.inputs },
      needs: this.jobs,
      steps,
      cancelled: () => false,
    };
    return new Function(...Object.keys(scope), `return (${text})`)(...Object.values(scope));
  }

  private fill(text: string, steps = {}): string {
    return text.replace(/\$\{\{(.*?)\}\}/g, (_, inner) => String(this.value(inner, steps) ?? ''));
  }

  private holds(condition: string | undefined): boolean {
    if (!condition) return true;
    return Boolean(this.value(condition.replace(/^\$\{\{(.*)\}\}$/, '$1'), {}));
  }

  private async job(job: Job): Promise<Ran> {
    const ran: Ran = { result: 'success', outputs: {}, log: '' };
    const needs = [job.needs ?? []].flat();
    // Without a status function in its condition, a job waits for success of all
    const always = job.if?.includes('cancelled()');
    if (!always && needs.some((name) => this.jobs[name].result !== 'success'))
      return { ...ran, result: 'skipped' };
    if (!this.holds(job.if)) return { ...ran, result: 'skipped' };
    if (job.uses) {
      const { checksum, packages } = await this.place.ci(this.fill(job.with?.version ?? ''));
      this.packages = packages;
      return { ...ran, outputs: { checksum } };
    }

    const { clone } = this.place;
    fs.rmSync(path.join(clone, 'packages'), { recursive: true, force: true });
    const steps: Record<string, { outputs: Record<string, string> }> = {};
    for (const step of job.steps ?? []) {
      if (!this.holds(step.if)) continue;
      if (step.uses?.startsWith('actions/download-artifact'))
        fs.cpSync(this.packages, path.join(clone, String(step.with?.path ?? '')), {
          recursive: true,
        });
      if (!step.run) continue;
      const env = Object.entries(step.env ?? {}).map(([key, text]) => [key, this.fill(text)]);
      const output = path.join(clone, '.git/output');
      fs.writeFileSync(output, '');
      const child = Bun.spawn(['bash', '-e', '-c', `exec 2>&1\n${step.run}`], {
        cwd: clone,
        env: { ...this.place.env, ...Object.fromEntries(env), GITHUB_OUTPUT: output },
        stdout: 'pipe',
      });
      ran.log += await new Response(child.stdout).text();
      if ((await child.exited) !== 0) return { ...ran, result: 'failure' };
      const lines = fs.readFileSync(output, 'utf8').trim().split('\n');
      const outputs = Object.fromEntries(lines.map((line) => line.split(/=(.*)/s).slice(0, 2)));
      if (step.id) steps[step.id] = { outputs };
    }
    for (const [key, text] of Object.entries(job.outputs ?? {}))
      ran.outputs[key] = this.fill(text, steps);
    return ran;
  }
}
