# screenshot-origin

Turn a bug screenshot into the exact commit, page and window size of your web app.

Someone sends a picture and writes "this is broken". Which version? Which page? How large was the window? With `screenshot-origin`, preview builds of your app show a small square code in one corner. Every screenshot then answers these questions by itself:

```
$ npx screenshot-origin read bug.png

Commit   a1b2c3d4e5   (24 Dec 2026, "Fix invoice total")
Page     /orders/:id
Window   1440 x 900
Open     https://github.com/acme/shop/tree/a1b2c3d4e5

This commit is 14 behind main
```

It needs no account and no server, and it sends nothing anywhere. The production build has no code and no script, unless you ask for it.

## Set it up with Vite

You need Node 22.12 or newer, and Vite 5 or newer.

```sh
npm install --save-dev screenshot-origin
```

```ts
// vite.config.ts
import { screenshotOrigin } from "screenshot-origin/vite";

export default {
  plugins: [screenshotOrigin()],
};
```

Start your app, take a screenshot, and run `npx screenshot-origin read` with the file.

Frameworks that make the HTML on a server skip that step of Vite. There, also add this line to the code that starts in the browser, which is `src/hooks.client.js` in SvelteKit:

```js
import "virtual:screenshot-origin";
```

### Which builds show the code

| `show` | Meaning |
|---|---|
| `"preview"` (default) | While developing, and in every build except production |
| `"always"` | Every build, for everyone |
| `"key"` | Every build, but hidden until somebody presses `Alt+Shift+O`. Choose another with `key: "F8"` |

`vite build` counts as production. These are previews:

- `vite build --mode staging`, or any other mode without "prod" in its name
- Previews on Vercel, Netlify and Render, which are recognised by themselves

Other hosts do not say it in a way that is certain, so there the code stays off. Tell it yourself, for example on Cloudflare Pages:

```ts
screenshotOrigin({ show: process.env.CF_PAGES_BRANCH === "main" ? "preview" : "always" })
```

When a deployment has no `.git` folder, the commit is read from the host's build environment when it is available. Vercel, Netlify, Cloudflare Pages, Render, GitHub Actions, GitLab CI, CircleCI, Buildkite, Travis CI and Drone are recognised. Use the `commit` option for another host.

### Other options

| Option | Meaning |
|---|---|
| `corner` | `"bottom-right"` (default), `"bottom-left"`, `"top-right"` or `"top-left"`. With a list, there is a code in each of them, for people who crop their pictures |
| `pages` | Page patterns, such as `["/customers/:name", "/docs/*"]`. The first one that fits is used |
| `commit` | The commit, when neither Git nor the host knows it, as in many Docker builds |

## Without Vite

Write the script to a file before each build, and load it in your HTML:

```sh
npx screenshot-origin script --mode preview --out public/screenshot-origin.js
```

```html
<script src="/screenshot-origin.js"></script>
```

**Use `--mode production` for your production build.** The file is then empty. `NODE_ENV=production` does the same, but many build tools set it only for themselves, and not for the command before them. Without a mode, the file shows the code, and the command warns you.

For Webpack, there is [a sample plugin](examples/webpack-plugin.mjs), and [Adding a build tool](docs/build-tools.md) explains how to write one.

## Reading pictures

| | |
|---|---|
| Command | `npx screenshot-origin read bug.png`. Run it in your repo, or add `--dir`, to also see the commit message and the distance from main. That distance is as new as your last `git fetch` |
| Web page | `npx screenshot-origin page --out reader.html` writes a single file. Open it, or put it on any web server. Choose, drop or paste a picture. The page is not allowed to connect to anything, so pictures stay on the computer |
| Code | `import { read } from "screenshot-origin"`, and `await read(image)` gives the commit, page and window size, or `null` |

The command ends with 0 when every picture has a code, with 1 when one has none, and with 2 when a picture could not be opened. `--format json` is for scripts.

## What the code says

`1|a1b2c3d4e5|/orders/:id|1440x900`: the version of this format, the commit, the page and the window size. A `+` after the commit means that the build had uncommitted changes.

**Anyone with the picture can read this.** Do not show the code to people who may not know the commit or the names of your pages.

The real address is never in it. `/orders/991?q=asha` becomes `/orders/:id`: everything after the `?` is left out, and so is each part with a number, a sign or a long key.

**A single word cannot be told from the name of a page.** `/customers/asha` stays as it is, unless you list `/customers/:name` in `pages`. Your router can also tell the pattern after each change of page, for example with Vue Router:

```ts
router.afterEach((to) => window.screenshotOrigin?.setPage(to.matched.at(-1)?.path ?? "/"));
```

For TypeScript, add `"screenshot-origin/client"` to `types` in your `tsconfig.json`.

## In your app

- The code is about 66 pixels wide, and larger for long page names and very wide windows.
- Clicks go through it, screen readers do not see it, and open dialogs do not cover it. This is tested in Chrome, Firefox and WebKit, the engine of Safari.
- The script is 10 KB, and only in builds that show the code.
- Tests that compare pictures of your app see a change with every commit. Hide the code there: `canvas[data-screenshot-origin]`.

## Limits

- The corner has to be in the picture. When it is cut off, the reader says so.
- The code survives JPEG at quality 60, half the size, and shrinking to 1280 pixels wide. When a picture gets much smaller than that, it cannot be read.
- Photos of a screen are not supported.
- Web apps only. There is nothing for mobile apps yet.

## Contributing

Bug reports, ideas and plugins for other build tools are welcome. Start with [CONTRIBUTING.md](CONTRIBUTING.md).

## Licence

[MIT](LICENSE)
