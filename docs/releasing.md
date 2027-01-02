# Releasing webtty 3

How it works is in the [release process](../harness/specs/release-process.md). This page is for the one who releases.

| What you do | What comes out |
|---|---|
| Push or merge to `next` | Nothing |
| `gh workflow run release.yml --ref next` | `3.0.0-beta.N`, as `webtty@next`. `npx webtty` stays as it is |
| Merge `next` into `main` | Nothing yet. The run stops and names the next command |
| `gh workflow run release.yml --ref main -f major=3.0.0` | `3.0.0`, for everybody |
| Push or merge to `main` after that | A release if a commit since the last one is a `fix`, `feat` or breaking change, else nothing |

The button "Run workflow" on GitHub shows only once `release.yml` on `main` has it too. Until then, use the command.

## Once, before the first release

npm lets a workflow publish a package only if it exists. So you publish an empty first version of the four system packages by hand, and then name the workflow that may publish them. Do it right before the first release, whether that is a beta or 3.0.0: npm wants the first one through the workflow within two days. That counts for each package: if the release stops after two of the four and stays so for longer, the other two have to be set up again with step 3 before you go on. `webtty` itself is set up already.

You need Node 22.14 or later, npm 11.15 or later (`npm --version`), Bun, and two-factor login on your npm account. The packages are in the npm organisation `cd6oy`, so the account has to be one of its owners.

1. **Log in and make the placeholders.**

   ```sh
   npm login
   npm whoami
   git clone -b next https://github.com/jesse23/webtty webtty-next && cd webtty-next
   bun scripts/release/placeholders.ts placeholders
   ```

   You should see your npm name, then four lines such as `placeholders/darwin-arm64: @cd6oy/webtty-darwin-arm64@0.0.0-placeholder`.

2. **Publish them.** npm may ask you to confirm in the browser.

   ```sh
   for folder in ./placeholders/*; do npm publish "$folder" --access public --tag placeholder; done
   ```

   You should see four lines that start with `+`, such as `+ @cd6oy/webtty-darwin-arm64@0.0.0-placeholder`. npm shows a package only some minutes later. Until then it answers with 404, or with a version `0.0.0-stage` that nobody has published. Don't publish it again; wait until `npm view @cd6oy/webtty-darwin-arm64 version` says `0.0.0-placeholder`.

3. **Let the workflow publish them.** This asks for two-factor login.

   ```sh
   for folder in ./placeholders/*; do
     name=$(node -p "require('$folder/package.json').name")
     npm trust github "$name" --file release.yml --repo jesse23/webtty --allow-publish --yes
     npm trust list "$name"
   done
   ```

   For each you should see `jesse23/webtty`, `release.yml` and the permission to publish. The same can be done on the website: the package, "Settings", "Trusted Publisher", "GitHub Actions", with organization or user `jesse23`, repository `webtty`, workflow filename `release.yml`, no environment, and `npm publish` allowed.

4. **Start the release,** as below: [3.0.0](#300), or [a beta](#a-beta) before it.

## A beta

It is there to try a release before everybody gets it. No release needs one.

```sh
gh workflow run release.yml --ref next
gh run list --workflow release.yml --limit 1
gh run watch <id>
```

The jobs are:

1. `plan`, which says the version
2. `ci`
3. `publish darwin-arm64` and the three other systems
4. `wait for the system packages`
5. `git tag and GitHub release`
6. `publish webtty`
7. `wait for webtty`

npm takes a package at once, but shows it only some minutes later. So the two jobs that wait may take long; each asks npm for up to 30 minutes before it gives up. When the last one is done, try it: `npx webtty@next --version`.

## 3.0.0

The first release of a new major version reaches everybody who has an older one, so it needs a command of its own. A push to `main` never does it, whatever its commits are called.

1. Keep the tree of version 2 in a branch, [as below](#version-2-after-300).
2. Bring `next` into `main`. `next` has all commits of `main`, so `main` only has to move on to it. That keeps the commits, and with them the lines of the release's text:

   ```sh
   git fetch origin
   git merge-base --is-ancestor origin/main origin/next && git push origin origin/next:main
   ```

   `main` is protected, so only an admin can do this. If the command prints nothing, `main` has a commit that `next` has not: merge `main` into `next` first, [as below](#after-each-release-on-main).

   A pull request works too. It makes one commit of all, and so one line of text. GitHub then deletes the branch `next`, as the repository is set to: press "Restore branch" on the pull request.

   Both start a run that fails in `plan`, and says the command of step 3. Nothing is published. Don't wait long with step 3: until 3.0.0 is out, `2.x` cannot release a repair of version 2.
3. When you want it out:

   ```sh
   gh workflow run release.yml --ref main -f major=3.0.0
   ```

   The version has to be the one that comes next, else the run stops. Follow it as you do a beta, then try it: `npx webtty@latest --version`.
4. If you used a pull request in step 2, merge `main` into `next`, [as below](#after-each-release-on-main). Else `next` has the tag already.

From then on, a `fix` or `feat` that is merged to `main` is released by itself. 4.0.0 will need its command again. So does 3.0.1 if you have taken `latest` back to version 2.

If something was merged into `main` by mistake, revert it there.

## After each release on `main`

Before the next beta, `next` needs the tag of that release, or the beta is refused as older. It has to be a real merge, and the repository allows only squashed ones for pull requests. So push it by hand:

```sh
git fetch origin
git checkout next && git merge --ff-only origin/next
git merge origin/main
git push origin next
```

Nothing is released by this.

## When it stops halfway

Until `publish webtty` is done, everybody still gets the version before. Look at what the failed job says, then start the failed jobs again. They take the same files:

```sh
gh run rerun <id> --failed
```

What is published already is not published again, also if npm does not show it yet. This works for 30 days after the run was started.

- **A job that waits for npm has given up.** npm was slow, and nothing is wrong with the release. Start the failed jobs again; they only wait.
- **"this beta is npm's latest now".** `npx webtty` gives people the beta. Look up the version before it with `npm view webtty versions`, and put it back: `npm dist-tag add webtty@2.3.2 latest`.
- **The tag is set, and only `webtty` is missing.** A new start with `-f tag=v3.0.0-beta.1` finishes it too, from the files of the GitHub release. Without `-f tag` it does so only if nothing was added to the branch since.
- **"has its tag, but is not on npm, and this is a later commit".** You decide: finish that version with `-f tag=…`, or give it up with `-f skip=…`. The run says both commands. A push to `main` stops in the same way, so merging a repair never publishes the version it repairs.
- **The GitHub release is refused.** Make it yourself, then start the failed jobs again:

  ```sh
  gh run download <id> -n npm-packages -D packages
  bun scripts/release/tag.ts 3.0.0-beta.1 <commit> packages
  ```

- **It cannot be finished,** as its code is broken. Repair it, then give the version up. The next number is taken: `gh workflow run release.yml --ref next -f skip=3.0.0-beta.1`. If that one has to be given up too, name both: `-f skip=3.0.0-beta.1,3.0.0-beta.2`. A new major version needs `-f major=…` as well; the run says it.
- **"is another file".** npm has a package of this version that the run did not make. Nothing was published. Find out where it came from, then give the version up.

## Taking a bad version back

npm never lets a version be replaced, so people are sent to another one. Log in with `npm login`, then:

```sh
npm dist-tag add webtty@3.0.0 latest       # the last good one; for a beta: next
npm deprecate webtty@3.0.1 'Broken: use 3.0.0'
gh release edit v3.0.0 --latest            # not for a beta
```

Before you move a tag, look at where it is: `npm dist-tag ls webtty`. A release of version 2 may have come out in the meantime.

From then on `npx webtty` gives 3.0.0, and whoever installs 3.0.1 by its number sees the text. The system packages can stay as they are. Leave the git tag too: the next release counts on from it.

## Version 2 after 3.0.0

Before you merge `next`, keep the tree of version 2: `git push origin origin/main:refs/heads/2.x`. This releases nothing.

When 3.0.0 is out, and there is something to repair in version 2, a pull request to `2.x` has to change three lines along with it:

- `.releaserc.json`: `"branches": ["2.x", "main"]`
- `.github/workflows/release.yml`: `2.x` instead of `main` under `push`
- `.github/workflows/ci.yml`: `2.x` under `pull_request`

A `fix` then gives 2.3.3 as `webtty@release-2.x`; `webtty@2` finds it, and `latest` stays. In the settings of `webtty` on npmjs.com, the trusted publisher must also be allowed `npm dist-tag`, as the first run there sets this tag for 2.3.2.
