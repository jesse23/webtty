// Tests for the zsh and bash integration scripts in real shells, without a server, each in a
// temporary HOME (ADR 074): the marks' order, the user's status and themes, no second set of
// marks, and startup, environment and options equal to a shell without the integration. A
// shell that is not installed is skipped.
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import fs from 'node:fs';
import path from 'node:path';
import {
  makeHome,
  SCRIPTS_DIR,
  ShellSession,
  type ShellSessionOptions,
  withShell,
} from './shell-session';

const TIMEOUT = 60_000;
const windows = process.platform === 'win32';
/** The first of `candidates` that exists; a test of a missing shell is skipped. */
const find = (...candidates: string[]) =>
  windows ? undefined : candidates.find((file) => fs.existsSync(file));

const ZSH = find('/bin/zsh', '/usr/bin/zsh') ?? '';

/** Runs `script` in a bash and returns what it printed. */
const bashSays = (shell: string, script: string) =>
  Bun.spawnSync([shell, '--norc', '-c', script]).stdout.toString().trim();

/** Every bash here: macOS's 3.2 and a current one behave differently, so both run. */
const BASHES = windows
  ? []
  : ['/bin/bash', '/usr/bin/bash', '/opt/homebrew/bin/bash', '/usr/local/bin/bash']
      .filter((file) => fs.existsSync(file))
      .map((shell) => ({
        shell,
        version: Number(bashSays(shell, 'echo $((BASH_VERSINFO[0] * 100 + BASH_VERSINFO[1]))')),
      }));

/** `rc` as the startup file of `shell`. */
const rcFiles = (shell: string, rc: string): Record<string, string> => ({
  [shell === ZSH ? '.zshrc' : '.bashrc']: rc,
});

/** The shells to run a shared case in, with whether each can send C (bash 4.4 and later). */
const SHELLS = [
  ...(ZSH ? [{ shell: ZSH, hasC: true }] : []),
  ...BASHES.map(({ shell, version }) => ({ shell, hasC: version >= 404 })),
];

// The shells inherit this process's environment: start from a bare one, so that a developer's
// own ZDOTDIR, PS1 or PROMPT_COMMAND does not reach them.
const saved = { ...process.env };
beforeAll(() => {
  for (const key of Object.keys(process.env)) delete process.env[key];
  Object.assign(process.env, { PATH: '/usr/bin:/bin:/usr/sbin:/sbin', TMPDIR: saved.TMPDIR });
  if (saved.TMPDIR === undefined) delete process.env.TMPDIR;
  process.env.BASH_SILENCE_DEPRECATION_WARNING = '1';
  // Ubuntu's own zshrc runs compinit, which asks a question where others may write to its folders
  process.env.skip_global_compinit = '1';
});
afterAll(() => {
  for (const key of Object.keys(process.env)) delete process.env[key];
  Object.assign(process.env, saved);
});

/** A plain prompt; zsh's marker for output without a newline is turned off to keep text exact. */
const prompt = (shell: string) => (shell === ZSH ? "unsetopt prompt_sp; PS1='P> '" : "PS1='P> '");

/** Types `lines` into a shell with `rc` and returns the readable output. */
const run = (
  shell: string,
  rc: string,
  last: string,
  lines: string[],
  options: Partial<ShellSessionOptions> = {},
) =>
  withShell({ shell, files: rcFiles(shell, rc), ...options }, (session) =>
    session.type(last, ...lines),
  );

describe.each(SHELLS)('the marks in $shell (C: $hasC)', ({ shell, hasC }) => {
  const C = hasC ? '<C>' : '';
  // Without a C of its own, the prompt ends in C instead of B
  const B = hasC ? '<B>' : '<C>';

  test(
    'A prompt B command C output D;status, around each command',
    async () => {
      const text = await run(shell, prompt(shell), `P> ${B}`, ['echo hi', '(exit 3)', 'echo $?']);
      expect(text).toBe(
        `<A>P> ${B}echo hi\n${C}hi\n<D;0><A>P> ${B}(exit 3)\n${C}<D;3><A>P> ${B}echo $?\n${C}3\n<D;0><A>P> ${B}`,
      );
    },
    TIMEOUT,
  );

  test(
    'a theme that rebuilds PS1 for each prompt keeps B, and its hook sees $?',
    async () => {
      const rc =
        shell === ZSH
          ? 'unsetopt prompt_sp; precmd() { PS1="[$?] "; }; echo rc-ran; false'
          : 'PROMPT_COMMAND=\'PS1="[$?] "; # a comment\'; echo rc-ran; false';
      const text = await withShell({ shell, files: rcFiles(shell, rc) }, async (session) => {
        await session.prompts(1, `[1] ${B}`);
        session.enter('(exit 7)');
        await session.prompts(1, `[7] ${B}`);
        return session.text;
      });
      expect(text).toBe(`rc-ran\n<A>[1] ${B}(exit 7)\n${C}<D;7><A>[7] ${B}`);
    },
    TIMEOUT,
  );

  test.each([
    ['set -u', 'set -u'],
    ['set -e', 'set -e; false && true'],
    [
      'aliases on the names the script uses',
      'alias builtin=no local=no printf=no return=no trap=no',
    ],
    ['a different IFS', "IFS=':;13'"],
  ])('works with %s', async (_name, rc) => {
    const text = await run(shell, `${prompt(shell)}\n${rc}`, `P> ${B}`, ['echo hi']);
    expect(text).toBe(`<A>P> ${B}echo hi\n${C}hi\n<D;0><A>P> ${B}`);
  });

  test('an exported PS1 stays as it is; the other marks are sent', async () => {
    const text = await run(shell, `${prompt(shell)}; export PS1`, 'P> ', ['echo hi']);
    // With no C at all, an A alone would look like a prompt while a program runs
    expect(text).toBe(hasC ? '<A>P> echo hi\n<C>hi\n<D;0><A>P> ' : 'P> echo hi\nhi\nP> ');
  });

  test('"none" sends nothing', async () => {
    const text = await run(shell, prompt(shell), 'P> ', ['echo hi'], { mode: 'none' });
    expect(text).toBe('P> echo hi\nhi\nP> ');
  });

  test('the scripts run from a read-only directory with spaces in its path', async () => {
    const root = makeHome();
    const dir = path.join(root, 'read only pkg');
    fs.cpSync(SCRIPTS_DIR, dir, { recursive: true });
    const dirs = [path.join(dir, 'zsh'), path.join(dir, 'bash'), dir];
    for (const d of dirs) fs.chmodSync(d, 0o555);
    try {
      const text = await run(shell, prompt(shell), `P> ${B}`, ['echo hi'], { dir });
      expect(text).toBe(`<A>P> ${B}echo hi\n${C}hi\n<D;0><A>P> ${B}`);
    } finally {
      for (const d of dirs) fs.chmodSync(d, 0o755);
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  test('a colour with 133 in it is not taken for a mark', async () => {
    const colour = shell === ZSH ? '%{\\e[38;2;133;153;0m%}' : '\\[\\e[38;2;133;153;0m\\]';
    const rc = `${prompt(shell)}; PS1=$'${colour.replaceAll('\\[', '\\\\[').replaceAll('\\]', '\\\\]')}'"$PS1"`;
    const text = await run(shell, rc, `P> ${B}`, ['echo hi']);
    expect(text).toContain('<D;0><A>');
  });

  test('set -x shows nothing of the integration', async () => {
    const text = await run(shell, prompt(shell), `P> ${B}`, ['set -x', 'echo hi']);
    expect(text).toContain('echo hi');
    expect(text).not.toContain('webtty');
    expect(text).not.toContain('133');
  });

  test('^L in vi mode redraws and is not typed into the command line', async () => {
    const rc = `${prompt(shell)}; ${shell === ZSH ? 'bindkey -v' : 'set -o vi'}`;
    const text = await run(shell, rc, `P> ${B}`, ['\x0cecho typed']);
    expect(text).toContain('typed\n<D;0>');
    expect(text).not.toContain('not found');
  });
});

/** The snippet users paste (ADR 058), as the client SPEC prints it. */
const snippet = (lang: string) =>
  fs
    .readFileSync(path.resolve(import.meta.dir, '../../../harness/specs/client.md'), 'utf8')
    .split(`\`\`\`${lang}\n`)[1]
    .split('```')[0];

/** Startup lines after which webtty must add no marks of its own, by shell. */
const HANDS_OFF = {
  zsh: [
    ['a prompt with marks', "PS1=$'%{\\e]133;A\\a%}P> '", '<A>P> ', '<A>'],
    ["powerlevel10k's marks", '_POWERLEVEL9K_TERM_SHELL_INTEGRATION=1', 'P> ', ''],
    ["Ghostty's integration", '_ghostty_precmd() { :; }', 'P> ', ''],
    ['a hook with marks', "precmd() { printf '\\e]133;A;x=1\\a'; }", 'P> ', '<A;x=1>'],
    ['a DEBUG trap', "trap ':' DEBUG", 'P> ', ''],
    ['a read-only hook list', 'typeset -gar precmd_functions=()', 'P> ', ''],
  ],
  bash: [
    ['a prompt with marks', "PS1='\\[\\e]133;A\\a\\]P> '", '<A>P> ', '<A>'],
    ["Ghostty's integration", '__ghostty_precmd() { :; }', 'P> ', ''],
    [
      'a hook with marks',
      "mark() { printf '\\e]133;A;x=1\\a'; }; PROMPT_COMMAND='mark;'",
      'P> ',
      '<A;x=1>',
    ],
    ['a DEBUG trap', "trap ':' DEBUG", 'P> ', ''],
    ['an ERR trap', "trap ':' ERR", 'P> ', ''],
    ['a read-only PROMPT_COMMAND', "readonly PROMPT_COMMAND=':'", 'P> ', ''],
    ['an exported PROMPT_COMMAND', "export PROMPT_COMMAND=':'", 'P> ', ''],
    ['set -a', 'set -a', 'P> ', ''],
  ],
} as const;

describe.each(SHELLS)('no marks of its own in $shell', ({ shell }) => {
  test.each([...HANDS_OFF[shell === ZSH ? 'zsh' : 'bash']])(
    'with %s',
    async (_name, rc, last, theirs) => {
      const text = await run(shell, `${prompt(shell)}\n${rc}`, last, ['echo hi']);
      expect(text).toBe(`${theirs}P> echo hi\nhi\n${theirs}P> `);
    },
    TIMEOUT,
  );

  test("with ADR 058's snippet, whose marks come once", async () => {
    const rc = `${prompt(shell)}\n${snippet(shell === ZSH ? 'zsh' : 'bash')}`;
    const text = await run(shell, rc, 'P> <B>', ['echo hi']);
    expect(text.match(/<[AD][^>]*>/g)).toEqual(['<A>', '<D;0>', '<A>']);
  });
});

describe.each(BASHES)('bash specifics in $shell ($version)', ({ shell, version }) => {
  // Without a C of its own, the prompt ends in C instead of B
  const B = version >= 404 ? '<B>' : '<C>';

  test.skipIf(version < 501)('every entry of a PROMPT_COMMAND array runs and sees $?', async () => {
    const rc = `${prompt(shell)}; PROMPT_COMMAND=('echo one $?;' 'echo two $?')`;
    const text = await run(shell, rc, 'P> <B>', ['(exit 4)']);
    expect(text).toBe('<A>one 0\ntwo 0\nP> <B>(exit 4)\n<C><D;4><A>one 4\ntwo 4\nP> <B>');
  });

  test('PROMPT_COMMAND still sees $_', async () => {
    const rc = `${prompt(shell)}; PROMPT_COMMAND='echo "last $_"'`;
    const text = await run(shell, rc, `P> ${B}`, ['echo hi']);
    expect(text).toEndWith(`<A>last hi\nP> ${B}`);
  });

  test('a pattern in PROMPT_COMMAND under failglob', async () => {
    const rc = `${prompt(shell)}; PROMPT_COMMAND='case x in no*) ;; esac'; shopt -s failglob`;
    const text = await run(shell, rc, `P> ${B}`, ['echo *.none; echo hi']);
    expect(text).toStartWith(`<A>P> ${B}echo`);
    expect(text).toContain('no match');
  });

  test('no ~/.bashrc at all', async () => {
    const text = await withShell({ shell }, async (session) => {
      await session.until(() => /[$#] /.test(session.text));
      return session.text;
    });
    expect(text).toStartWith('<A>');
  });

  test('with bash-preexec the marks go through its hooks, not after its PROMPT_COMMAND', async () => {
    const rc = [
      prompt(shell),
      // biome-ignore lint/suspicious/noTemplateCurlyInString: bash
      '__bp_precmd_invoke_cmd() { local s=$? f; for f in "${precmd_functions[@]}"; do (exit $s); $f; done; }',
      'theme() { PS1="[$?] "; }; precmd_functions=(theme); PROMPT_COMMAND=__bp_precmd_invoke_cmd',
    ].join('\n');
    // This stand-in runs no preexec hooks, which are what sends C without PS0
    const C = version >= 404 ? '<C>' : '';
    const text = await withShell({ shell, files: { '.bashrc': rc } }, async (session) => {
      await session.type('[0] <B>', 'echo "$PROMPT_COMMAND"');
      return session.text;
    });
    expect(text).toBe(
      `<A>[0] <B>echo "$PROMPT_COMMAND"\n${C}__bp_precmd_invoke_cmd\n<D;0><A>[0] <B>`,
    );
  });

  test('^L in vi mode keeps what the user bound it to', async () => {
    const rc = `${prompt(shell)}; set -o vi; bind -m vi-insert '"\\C-l": "echo mine"'`;
    const text = await run(shell, rc, `P> ${B}`, ['\x0c']);
    expect(text).toContain('mine\n<D;0>');
  });
});

describe.skipIf(!ZSH)('zsh specifics', () => {
  test('a prompt that ends in a lone % gets no B, and one that ends in %% does', async () => {
    const lone = await run(ZSH, "unsetopt prompt_sp; PS1='P> %'", 'P> ', ['echo hi']);
    expect(lone).toBe('<A>P> echo hi\n<C>hi\n<D;0><A>P> ');
    const escaped = await run(ZSH, "unsetopt prompt_sp; PS1='P> %%'", 'P> %<B>', ['echo hi']);
    expect(escaped).toBe('<A>P> %<B>echo hi\n<C>hi\n<D;0><A>P> %<B>');
  });
});

/** Writes what the user's programs and files can see of the shell to `seen`. */
const DUMP = `{ echo "status=$? zdotdir=\${ZDOTDIR-unset} hist=$HISTFILE arg0=$0 flags=$-"
env | sort
if [ -n "$ZSH_VERSION" ]; then setopt; [[ -o login ]] && echo login; zsh -i -c 'echo "nested \${ZDOTDIR-unset}"'
else shopt; set -o; bash -i -c 'echo nested' 2>/dev/null; fi
} > "$HOME/seen" 2>&1; : > "$HOME/done"
`;
/** A startup file that logs its name, and its own ZDOTDIR and status, before `more`. */
const logged = (name: string, more = '') =>
  `echo "${name} $? \${ZDOTDIR-unset}" >> "$HOME/log"\n${more}\n`;

/** What a shell read and what it then looks like, in the given mode. */
async function observe(options: ShellSessionOptions, home: string) {
  for (const file of ['log', 'seen', 'done']) fs.rmSync(path.join(home, file), { force: true });
  const session = new ShellSession(home, options);
  try {
    await session.until(() => session.text.includes('P> '));
    session.enter('. "$HOME/dump"');
    await session.until(() => fs.existsSync(path.join(home, 'done')));
    const read = (file: string) => fs.readFileSync(path.join(home, file), 'utf8');
    return { log: read('log'), seen: read('seen') };
  } finally {
    await session.close();
  }
}

/** Expects "detect" and "none" to look the same from inside the shell, and returns the log without the statuses. */
async function expectSame(shell: string, files: Record<string, string>, env = {}) {
  const home = makeHome({ ...files, dump: DUMP });
  const expanded = Object.fromEntries(
    Object.entries(env).map(([k, v]) => [k, String(v).replace('~', home)]),
  );
  try {
    const none = await observe({ shell, mode: 'none', env: expanded }, home);
    const detect = await observe({ shell, mode: 'detect', env: expanded }, home);
    expect(detect).toEqual(none);
    expect(detect.seen).not.toMatch(/webtty_/i);
    return detect.log.replaceAll(home, '~').replace(/ \d+ (.*)$/gm, ' $1');
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
}

describe.skipIf(!ZSH)('zsh looks the same as without the integration', () => {
  /** All four startup files under `dir`, each logging itself. */
  const all = (dir = '', zshenv = '') => ({
    [`${dir}.zshenv`]: logged('zshenv', zshenv),
    [`${dir}.zprofile`]: logged('zprofile'),
    [`${dir}.zshrc`]: logged('zshrc', "PS1='P> '; false"),
    [`${dir}.zlogin`]: logged('zlogin'),
  });

  test(
    'with ZDOTDIR unset',
    async () => {
      expect(await expectSame(ZSH, all())).toStartWith('zshenv unset\nzshrc unset\n');
    },
    TIMEOUT,
  );

  test(
    'with ZDOTDIR in the environment',
    async () => {
      const log = await expectSame(ZSH, all('z dir/'), { ZDOTDIR: '~/z dir' });
      expect(log).toStartWith('zshenv ~/z dir\nzshrc ~/z dir\n');
    },
    TIMEOUT,
  );

  test(
    'with a .zshenv that moves ZDOTDIR',
    async () => {
      const log = await expectSame(ZSH, {
        ...all('.config/zsh/'),
        '.zshenv': logged('home zshenv', 'export ZDOTDIR="$HOME/.config/zsh"'),
      });
      expect(log).toStartWith('home zshenv unset\nzshrc ~/.config/zsh\n');
    },
    TIMEOUT,
  );

  test(
    'with options, allexport and a replaced hook list',
    async () => {
      const files = all('', 'setopt extended_glob');
      files['.zshrc'] = logged(
        'zshrc',
        "setopt allexport ksh_arrays warn_create_global; precmd_functions=(); PS1='P> '",
      );
      await expectSame(ZSH, files);
    },
    TIMEOUT,
  );
});

describe.each(BASHES)('$shell looks the same as without the integration', ({ shell }) => {
  test(
    'with a ~/.bashrc, whose last status is the first prompt’s',
    async () => {
      const log = await expectSame(shell, {
        '.bashrc': logged('bashrc', "PS1='P> '; export FOO=1; shopt -s extglob; false"),
        '.bash_profile': logged('bash_profile'),
      });
      expect(log).toStartWith('bashrc unset\n');
    },
    TIMEOUT,
  );

  test(
    'with an exported PS1 and PROMPT_COMMAND',
    async () => {
      const rc = "export PS1='P> ' PROMPT_COMMAND='true'";
      await expectSame(shell, { '.bashrc': logged('bashrc', rc) });
    },
    TIMEOUT,
  );
});
