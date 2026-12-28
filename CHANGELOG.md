# Changelog

## v0.1.0

The first release of **react-nona-compat** brings React 19.0.0 components
to Nona GTK windows on Linux x86-64.

- Open and close a native window with `mount` and `unmount`.
- Render keyed rows, columns, labels, buttons, controlled inputs, password
  fields and multiline text. Pass native file and folder pickers to a component.
- Bundle JSX with `react-nona-compat/build`. Configure module aliases, Nona
  built-ins, injected files and build-time definitions.

Download `react-nona-compat-0.1.0.tgz` and its `.sha256` file from
[GitHub Releases](https://github.com/nona-friends/react-nona-compat/releases/tag/v0.1.0).
Follow the [installation and counter example](https://github.com/nona-friends/react-nona-compat/blob/v0.1.0/README.md#install-from-github-releases)
with Nona 0.38.0. The Bruno application remains a repository test project.
This release does not provide a browser DOM, CSS, hydration, portals or
Suspense.
