import { swaggerUiOptions, SWAGGER_SITE_TITLE } from './swagger-ui-theme';

describe('swaggerUiOptions (Beacon brand shell)', () => {
  const options = swaggerUiOptions();

  it('sets a professional Beacon site title', () => {
    expect(options.customSiteTitle).toBe(SWAGGER_SITE_TITLE);
    expect(SWAGGER_SITE_TITLE).toContain('Goffi Beacon');
  });

  it('uses the Beacon logo as favicon (embedded PNG data URI)', () => {
    expect(options.customfavIcon).toMatch(/^data:image\/png;base64,/);
  });

  it('carries the Beacon palette and tri-color bar in CSS', () => {
    const css = options.customCss ?? '';
    expect(css).toContain('#0085b5');
    expect(css).toContain('#a9cd38');
    expect(css).toContain('#d2ae34');
    expect(css).toContain('#e32127');
    expect(css).toContain('Plus Jakarta Sans');
    expect(css).toContain('prefers-color-scheme: dark');
  });

  it('never hides functional Swagger UI controls via CSS', () => {
    const css = options.customCss ?? '';
    // The only display:none allowed is the stock Swagger wordmark SVG in the
    // topbar link, replaced by the Beacon logo + wordmark on the same link.
    const hidden = css.match(/[^{}]*\{[^}]*display: none[^}]*\}/g) ?? [];
    expect(hidden).toHaveLength(1);
    expect(hidden[0]).toContain('topbar-wrapper a.link svg');
    expect(css).not.toContain('visibility: hidden');
  });

  it('brands the topbar via CSS only (logo swap + wordmark, no custom script)', () => {
    const css = options.customCss ?? '';
    expect(css).toContain('topbar-wrapper a.link::before');
    expect(css).toContain('url("data:image/png;base64,');
    expect(css).toContain("content: 'Goffi Beacon — API Documentation'");
    expect(options.customJsStr).toBeUndefined();
  });

  it('keeps Authorize/try-out usable (filter + persisted authorization)', () => {
    expect(options.swaggerOptions?.filter).toBe(true);
    expect(options.swaggerOptions?.persistAuthorization).toBe(true);
  });
});
