# 1onmyraft.github.io

ePortfolio for Tyler Fleming (CSUMB UROC Koret Scholar), live at https://1onmyraft.github.io.

Pages: Home (`index.html`), About Me (`about.html`), CV (`cv.html`),
Research & Presentations (`research.html`), News & Awards (`news.html`) and
Additional Resources (`resources.html`). Shared styles are in `style.css`,
the theme toggle in `script.js`, and images in `images/`.

Plain HTML and CSS, no build step. Edit a page and push to `main`.
If you change the navigation, update it on every page.

The CV PDF is built from `cv-source/resume.html` with Playwright:
`node cv-source/render.js Tyler_Fleming_Resume.pdf` (public copy, no phone number).
Pass a phone number as a second argument for a private copy, and don't commit that one.
Then refresh the preview image `images/cv-preview.jpg`.
