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

## Once, before the first beta

npm lets a workflow publish a package only if it exists. So you publish an empty first version of the four system packages by hand, and then name the workflow that may publish them. Do it right before the beta: npm wants the first release through the workflow within two days. That counts for each package: if the beta stops after two of the four and stays so for longer, the other two have to be set up again with step 4 before you go on. `webtty` itself is set up already.

You need Node 22.14 or later, npm 11.15 or later (`npm --version`), Bun, and two-factor login on your npm account.

1. **Get the organisation.** On [npmjs.com](https://www.npmjs.com), click your picture, then "Add an Organization". Name: `webtty`. Choose "Unlimited public packages", which is free, and "Create". You should see the page of the organisation `webtty`.

   **If the name is not to be had,** use your own scope, which needs no organisation. In `scripts/npm-packages/packages.ts` change `'@webtty/'` to `'@jesse23/webtty-'`, change the names in the release process, and merge that into `next`. Then go on here; the commands are the same.

2. **Log in and make the placeholders.**

   ```sh
   npm login
   npm whoami
   git clone -b next https://github.com/jesse23/webtty webtty-next && cd webtty-next
   bun scripts/release/placeholders.ts placeholders
   ```

   You should see your npm name, then four lines such as `placeholders/darwin-arm64: @webtty/darwin-arm64@0.0.0-placeholder`.

3. **Publish them.** npm may ask you to confirm in the browser.

   ```sh
   for folder in ./placeholders/*; do npm publish "$folder" --access public --tag placeholder; done
   ```

   You should see four lines that start with `+`, such as `+ @webtty/darwin-arm64@0.0.0-placeholder`.

4. **Let the workflow publish them.** This asks for two-factor login.

   ```sh
   for folder in ./placeholders/*; do
     name=$(node -p "require('$folder/package.json').name")
     npm trust github "$name" --file release.yml --repo jesse23/webtty --allow-publish --yes
     npm trust list "$name"
   done
   ```

   For each you should see `jesse23/webtty`, `release.yml` and the permission to publish. The same can be done on the website: the package, "Settings", "Trusted Publisher", "GitHub Actions", with organization or user `jesse23`, repository `webtty`, workflow filename `release.yml`, no environment, and `npm publish` allowed.

5. **Start the beta,** as below.

## A beta

```sh
gh workflow run release.yml --ref next
gh run list --workflow release.yml --limit 1
gh run watch <id>
```

The jobs are `plan`, which says the version, `ci`, `publish the system packages`, `git tag and GitHub release` and `publish webtty`. Then try it: `npx webtty@next --version`.

## 3.0.0

The first release of a new major version reaches everybody who has an older one, so it needs a command of its own. A push to `main` never does it, whatever its commits are called.

1. Keep the tree of version 2 in a branch, [as below](#version-2-after-300).
2. Merge `next` into `main`. If you do it with a pull request, GitHub deletes the branch `next` after it, as the repository is set to. Press "Restore branch" on the pull request. The run that this starts fails in `plan`, and says the command of step 3. Nothing is published. Don't wait long with step 3: until 3.0.0 is out, `2.x` cannot release a repair of version 2.
3. When you want it out:

   ```sh
   gh workflow run release.yml --ref main -f major=3.0.0
   ```

   The version has to be the one that comes next, else the run stops. Follow it as you do a beta.
4. Merge `main` into `next`, [as below](#after-each-release-on-main).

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

Until the last job is done, everybody still gets the version before. Look at what the failed job says, then start the failed jobs again. They take the same files:

```sh
gh run rerun <id> --failed
```

What is published already is skipped. This works for 30 days after the run was started.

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
