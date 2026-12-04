# PDF Analyzer

[日本語](README.ja.md)

PDF Analyzer is a web app for inspecting a PDF's internal structure, drawing commands, embedded fonts, and glyphs. Whether you use the public site or host it with Docker, the app analyzes PDFs in your browser and keeps them on your device.

[Features and setup](https://pdfanalyzer-info.doratex.jp/)

## Getting started

1. [Open the public app](https://pdfanalyzer.doratex.jp/). Select **Prepare for offline use** to make the app available offline.
2. [Download the Docker image](#run-the-docker-image) and host the app locally.
3. [Build the Docker image from source](#build-the-docker-image).

### Run the Docker image

The image supports `linux/amd64` and `linux/arm64`.

```sh
docker pull doratex/pdfanalyzer:latest
docker run -d --name pdfanalyzer -p 127.0.0.1:8080:8000 doratex/pdfanalyzer:latest
```

Open [http://localhost:8080/](http://localhost:8080/) in your browser. Use `docker stop pdfanalyzer` to stop the container and `docker start pdfanalyzer` to start it again.

### Build the Docker image

Run these commands from the source directory.

```sh
docker build -f docker/Dockerfile -t pdfanalyzer:local .
docker run -d --name pdfanalyzer -p 127.0.0.1:8080:8000 pdfanalyzer:local
```

Open [http://localhost:8080/](http://localhost:8080/). See the [Docker guide (Japanese)](docker/README.md) for Compose, updates, and running with reduced privileges.

## Local development

Use Node.js 24 or later and Python 3. Set `PYTHON` to select a Python executable. The build downloads and verifies dependencies. The running app uses its bundled assets.

```sh
npm ci
npm run build
npm run preview
```

Open [http://localhost:8011/](http://localhost:8011/). The developer documentation covers the [specification](docs/specification.md), [testing](docs/browser-testing.md), and [deployment](docs/browser-deployment.md) in Japanese.

### Tests

After building the app, install Playwright's Chromium browser and start the preview server. Run the release checks in a separate terminal.

```sh
npx playwright install chromium
./scripts/test-release.sh
```

The release checks run the Python unit tests and the Playwright suite. Use `BASE_URL` to point the browser tests at a different preview server. For Python tests alone, use `./scripts/test-python.sh` with Python 3.13 and `venv`. The script installs the pinned pure-Python wheels into `.venv-tests`. Set `PYTHON` and `TEST_VENV` to select the interpreter and environment.

## License

The project's code and documentation are available under the [MIT License](LICENSE). Copyright (c) 2026 Yusuke Terada. See the [third-party notices](third_party/README.md) and [dependency licenses](docs/licenses.md) for the terms that apply to bundled software and assets. Builds include the notices in `dist/licenses/`.
