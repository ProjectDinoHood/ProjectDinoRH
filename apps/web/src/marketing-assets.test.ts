import { readFileSync, readdirSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const webRoot = resolve(import.meta.dirname, '..');
const assetMetadataRoot = resolve(webRoot, 'src/assets');
const publicRoot = resolve(webRoot, 'public');

type AssetMetadata = {
  url: string;
  size: number;
};

describe('marketing reference assets', () => {
  it('serves every immutable ZIP asset from the production public tree', () => {
    const metadataFiles = readdirSync(assetMetadataRoot).filter((name) =>
      name.endsWith('.asset.json')
    );

    expect(metadataFiles.length).toBeGreaterThan(0);

    for (const metadataFile of metadataFiles) {
      const metadata = JSON.parse(
        readFileSync(resolve(assetMetadataRoot, metadataFile), 'utf8')
      ) as AssetMetadata;
      const publicPath = resolve(publicRoot, metadata.url.replace(/^\//, ''));

      expect(
        statSync(publicPath).size,
        `${metadata.url} must match the sealed ZIP asset size`
      ).toBe(metadata.size);
    }
  });

  it('keeps a deterministic reduced-motion hero still beside the video', () => {
    expect(
      statSync(resolve(publicRoot, 'images/hero-video-still.png')).size
    ).toBeGreaterThan(0);
  });
});
