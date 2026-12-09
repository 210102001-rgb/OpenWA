import { SwaggerCustomOptions } from '@nestjs/swagger';
import { EMAIL_LOGO_PNG_BASE64 } from '../modules/mail/email-logo-asset';

/**
 * Goffi Beacon branding for the Swagger UI page (/api/docs).
 *
 * Presentation only: this changes the HTML shell SwaggerModule serves
 * (title, favicon, CSS) and never touches the OpenAPI document itself —
 * `openapi.json` stays byte-identical and Authorize / Try it out / Execute
 * keep working untouched. Branding is pure CSS (no custom script): the
 * app's CSP only allows nonce'd inline scripts, and CSS needs no nonce.
 *
 * Palette and tokens mirror the dashboard Beacon theme
 * (dashboard/src/App.css `[data-theme='beacon']` + Layout.css): beacon blue
 * #0085b5, the logo tri-color bar #0085b5 → #a9cd38 → #d2ae34 → #e32127,
 * cool light base #d7e5f0, slate text. Dark mode follows the dashboard's
 * prefers-color-scheme tokens (#0f172a base, #1e293b cards).
 *
 * The logo is the same embedded 96×96 PNG the branded emails use
 * (src/modules/mail/email-logo-asset.ts), referenced as a data URI so the
 * docs page needs no extra static route or external asset.
 */

export const SWAGGER_SITE_TITLE = 'Goffi Beacon — API Documentation';

const LOGO_DATA_URI = `data:image/png;base64,${EMAIL_LOGO_PNG_BASE64}`;

const BEACON_CSS = `
:root {
  --beacon-blue: #0085b5;
  --beacon-blue-dark: #00587c;
  --beacon-blue-hover: #006e97;
  --beacon-bg: #d7e5f0;
  --beacon-card: #ffffff;
  --beacon-text: #0f172a;
  --beacon-border: #c2d4e2;
}
body {
  background: var(--beacon-bg);
  font-family: 'Plus Jakarta Sans', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif;
}
.swagger-ui, .swagger-ui .info .title, .swagger-ui .opblock-tag, .swagger-ui select, .swagger-ui input, .swagger-ui textarea, .swagger-ui button {
  font-family: 'Plus Jakarta Sans', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif;
}
.swagger-ui .topbar {
  background: linear-gradient(90deg, var(--beacon-blue-dark) 0%, var(--beacon-blue) 55%, var(--beacon-blue-hover) 100%);
  padding: 10px 0 14px;
  box-shadow: 0 2px 10px rgba(0, 88, 124, 0.35);
  position: relative;
}
.swagger-ui .topbar::after {
  content: '';
  position: absolute;
  left: 0; right: 0; bottom: 0;
  height: 4px;
  background: linear-gradient(90deg, #0085b5 0%, #a9cd38 38%, #d2ae34 68%, #e32127 100%);
}
.swagger-ui .topbar-wrapper {
  display: flex;
  align-items: center;
  gap: 12px;
  max-width: 1460px;
  margin: 0 auto;
  padding: 0 20px;
  box-sizing: border-box;
}
.swagger-ui .topbar-wrapper a.link {
  display: flex;
  align-items: center;
  gap: 12px;
}
.swagger-ui .topbar-wrapper a.link svg { display: none; }
.swagger-ui .topbar-wrapper a.link::before {
  content: '';
  width: 44px;
  height: 44px;
  border-radius: 10px;
  background: #ffffff url("${LOGO_DATA_URI}") center / contain no-repeat;
  flex: none;
}
.swagger-ui .topbar-wrapper a.link::after {
  content: 'Goffi Beacon — API Documentation';
  color: #ffffff;
  font-size: 19px;
  font-weight: 800;
  letter-spacing: 0.2px;
  white-space: nowrap;
}
.swagger-ui .info .title { color: var(--beacon-text); }
.swagger-ui .info a, .swagger-ui a { color: var(--beacon-blue); }
.swagger-ui .info a:hover, .swagger-ui a:hover { color: var(--beacon-blue-hover); }
.swagger-ui .btn.authorize {
  color: var(--beacon-blue);
  border-color: var(--beacon-blue);
  border-radius: 8px;
}
.swagger-ui .btn.authorize svg { fill: var(--beacon-blue); }
.swagger-ui .btn.execute {
  background: var(--beacon-blue);
  border-color: var(--beacon-blue);
  border-radius: 8px;
}
.swagger-ui .btn.execute:hover { background: var(--beacon-blue-hover); }
.swagger-ui .opblock {
  border-radius: 10px;
  box-shadow: 0 1px 3px rgba(15, 23, 42, 0.08);
}
.swagger-ui .opblock-tag { border-bottom: 2px solid var(--beacon-border); }
.swagger-ui .opblock-tag:hover { background: rgba(0, 133, 181, 0.06); }
.swagger-ui .scheme-container {
  background: var(--beacon-card);
  border: 1px solid var(--beacon-border);
  border-radius: 10px;
  box-shadow: none;
  margin: 16px 20px;
  padding: 16px 20px;
}
.swagger-ui section.models { border: 1px solid var(--beacon-border); border-radius: 10px; background: var(--beacon-card); }
.swagger-ui .markdown code, .swagger-ui .renderedMarkdown code {
  background: rgba(0, 133, 181, 0.12);
  color: var(--beacon-blue-dark);
  border-radius: 4px;
  padding: 1px 5px;
}
@media (max-width: 640px) {
  .swagger-ui .topbar-wrapper { padding: 0 14px; flex-wrap: wrap; }
  .swagger-ui .topbar-wrapper a.link::before { width: 38px; height: 38px; }
  .swagger-ui .topbar-wrapper a.link::after { font-size: 16px; white-space: normal; }
  .swagger-ui .scheme-container { margin: 12px; }
}
@media (prefers-color-scheme: dark) {
  :root {
    --beacon-bg: #0f172a;
    --beacon-card: #1e293b;
    --beacon-text: #f1f5f9;
    --beacon-border: #334155;
  }
  body { background: var(--beacon-bg); }
  .swagger-ui, .swagger-ui .info .title, .swagger-ui .opblock-tag, .swagger-ui .opblock .opblock-summary-description,
  .swagger-ui .parameter__name, .swagger-ui .parameter__type, .swagger-ui table thead tr td, .swagger-ui table thead tr th,
  .swagger-ui .model-title, .swagger-ui .model, .swagger-ui .markdown p, .swagger-ui .renderedMarkdown p,
  .swagger-ui .info p, .swagger-ui .info li, .swagger-ui label, .swagger-ui .opblock-description-wrapper p,
  .swagger-ui .response-col_status, .swagger-ui .response-col_description, .swagger-ui .tab li { color: var(--beacon-text); }
  .swagger-ui .opblock .opblock-section-header { background: #16233a; }
  .swagger-ui .opblock { background: var(--beacon-card); }
  .swagger-ui .scheme-container { background: var(--beacon-card); }
  .swagger-ui section.models { background: var(--beacon-card); }
  .swagger-ui input[type=text], .swagger-ui input[type=password], .swagger-ui input[type=email], .swagger-ui textarea, .swagger-ui select {
    background: #0b1526; color: var(--beacon-text); border-color: var(--beacon-border);
  }
  .swagger-ui .markdown code, .swagger-ui .renderedMarkdown code { color: #7dd3fc; }
}
`;

/** SwaggerModule.setup options carrying the Beacon brand shell. */
export function swaggerUiOptions(): SwaggerCustomOptions {
  return {
    customSiteTitle: SWAGGER_SITE_TITLE,
    customfavIcon: LOGO_DATA_URI,
    customCss: BEACON_CSS,
    swaggerOptions: {
      // Keep the long endpoint list scannable: groups start collapsed,
      // matching how the dashboard presents dense catalogs.
      docExpansion: 'list',
      filter: true,
      persistAuthorization: true,
    },
  };
}
