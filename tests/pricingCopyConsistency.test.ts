import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const currentPricingCopyFiles = [
  'src/features/homepage/pricing.ts',
  'src/features/homepage/Homepage.tsx',
  'src/features/homepage/sections/PriceAndClose.tsx',
  'src/features/homepage/cinematic/CinematicHomepage.tsx',
  'src/features/homepage/cinematic/cinematicModel.ts',
  'src/features/homepage/sections/TrySampleSection.tsx',
  'src/features/homepage/sections/Footer.tsx',
  'src/features/homepage/sections/FundraiserSection.tsx',
  'src/features/homepage/sections/CompareSection.tsx',
  'pages/Terms.tsx',
  'pages/HowToRunSquares.tsx',
  'pages/RunYourPoolAlternative.tsx',
  'seo/publicRouteMetadata.ts',
  'index.html',
  'public/llms.txt',
  'README.md',
  'PRODUCT.md',
  'docs/marketing/gridone-launch-social-pack-2026-04-19.md',
];

const read = (path: string) => readFileSync(resolve(process.cwd(), path), 'utf8');

// Surfaces that quote GridOne's own prices. The server charges from PAID_TIERS;
// every price a customer reads must be one of those amounts (or the $0 free tier).
const gridOnePriceSurfaces = [
  ...currentPricingCopyFiles.filter((path) => !path.endsWith('.md')),
];

describe('launch pricing copy', () => {
  it('does not advertise retired commercial offers', () => {
    for (const path of gridOnePriceSurfaces) {
      expect(read(path)).not.toMatch(/\$(?:9\.99|69\.01|79)(?!\d)/);
    }
    expect(read('PRODUCT.md')).toContain('GridOne is completely free');
  });

  it('uses a single free offer in raw homepage metadata and removes paid launch copy', () => {
    const html = read('index.html');
    const json = html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)?.[1];
    expect(json).toBeDefined();
    const app = JSON.parse(json!)['@graph'];
    const software = app.find((node: Record<string, unknown>) => node['@type'] === 'SoftwareApplication');
    expect(software.offers).toHaveLength(1);
    expect(software.offers[0]).toMatchObject({ price: '0', priceCurrency: 'USD' });
    expect(software.offers[0].description).not.toMatch(/one published board|per season/i);
    expect(read('AGENTS.md')).not.toMatch(/\$9\.99|\$79|1 published board per account/i);
    expect(read('pages/ArticlesHub.tsx')).not.toMatch(/first published board is free/i);
    expect(read('pages/Privacy.tsx')).not.toMatch(/process plan payments|Stripe for payments/i);
    expect(read('wrangler.toml')).not.toMatch(/PAID_SIGNUP_ENABLED\s*=\s*"true"/);
  });

  it('keeps reviewed Beta import and the money boundary explicit in landing copy', () => {
    const landing = currentPricingCopyFiles
      .filter((path) => path.startsWith('src/features/homepage/'))
      .map(read)
      .join('\n');

    // These are approved disclosures, not exceptions to a vocabulary blacklist.
    expect(landing).toContain('Already have a paper board?');
    expect(landing).toContain('Upload a photo to import it (Beta). Sign in, then review every square before publishing.');
    expect(landing).toContain('does not collect square money, hold funds, settle payments, or pay winners');
    expect(landing).not.toMatch(/digitizes it in seconds|(?:perfect|100% accurate) (?:scan|scanning|import)/i);
  });

  it('does not ship invented payout amounts in live board surfaces', () => {
    const payoutSurfaces = [
      read('src/features/organizer/workspace/OrganizerWorkspace.tsx'),
      read('src/features/organizer/workspace/PayoutRulesCard.tsx'),
      read('src/features/viewer/shell/ViewerShell.tsx'),
      read('src/features/viewer/details/BoardDetailsDisclosure.tsx'),
      read('hooks/usePoolData.ts'),
    ].join('\n');

    expect(payoutSurfaces).not.toMatch(/\$(?:125|250)\b/);
    expect(payoutSurfaces).not.toMatch(/payout[^\n]*(?:\?\?|:)\s*(?:125|250)\b/i);
  });
});
