# Bark & Budget

The app is Bark & Budget; the repository, its address and the Google Sheet's menu keep the name Receipt Logger.

A household receipt tracker for two people, on one page. Come in with the household passcode, photograph a receipt or
type it in, and it lands as rows in the household's own Google Sheet. A photo is kept the moment it is added, and
saving is never blocked by prices that do not add up.

- **Live page:** https://azsha-white.github.io/receipt-logger/
- **Repository:** https://github.com/azsha-white/receipt-logger (public; no secrets live here by design)
- **Releases:** https://github.com/azsha-white/receipt-logger/releases · history in [CHANGELOG.md](CHANGELOG.md)

## How it is built

| Part | Where | Notes |
|---|---|---|
| Web page | `src/`, `index.html` | Vite + TypeScript, deployed to GitHub Pages by `.github/workflows/deploy.yml` on every push to `main` |
| API | `apps-script/` | Google Apps Script web app bound to the Sheet, runs as the Sheet's owner; deployed by the owner with `npm run gas:deploy` |
| Record | the owner's Google Sheet | photos in a private Drive folder the script makes |

Setting up a household (copy the Sheet, set a passcode, send the phone link): [docs/OWNER-SETUP.md](docs/OWNER-SETUP.md). The developer path with clasp, and how the template Sheet is made: [docs/SETUP.md](docs/SETUP.md).

## Versions and updates

The version number is `"version"` in `package.json` (x.y.z). The build bakes it into the page and writes
`version.json` next to it. An open page re-reads `version.json` when it opens, when it comes back to the foreground,
and every 15 minutes. When the server has a different release, an **Update available · vX.Y.Z** bar appears at
the top; **Get it** reloads the page onto the new version.

To ship a release:

```sh
# write what changed under "## Unreleased" in CHANGELOG.md, commit, then:
npm run release -- patch    # or minor / major
```

That bumps the version, moves the changelog notes under it, commits, tags `vX.Y.Z`, and pushes. GitHub Actions
deploys the page and creates the GitHub Release. Changes under `apps-script/` reach the API only when the owner runs
`npm run gas:deploy`; the web app URL stays the same.

## Developing

```sh
npm install
npm run dev        # local page at http://localhost:5173/receipt-logger/ on a fake backend; it prints the passcode to use
npm test           # node tests for the page helpers and the real apps-script files (run against fakes)
npm run build      # typecheck + production build into dist/
```
