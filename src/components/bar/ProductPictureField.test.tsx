import { renderToStaticMarkup } from 'react-dom/server';
import { NextIntlClientProvider } from 'next-intl';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '@/messages/en.json';

const uploads = vi.hoisted(() => ({ items: {} as Record<string, string>, canUpload: true as boolean | null }));
vi.mock('@/lib/productImageOverrides', () => ({ useProductImageOverrides: () => uploads, uploadProductPicture: vi.fn() }));

import { ProductPictureField } from './ProductPictureField';

const copy = messages.products.picture;
const render = (name: string, typedName?: string) => renderToStaticMarkup(
  <NextIntlClientProvider locale="en" messages={messages}>
    <ProductPictureField name={name} typedName={typedName} onResult={() => undefined} onUploadingChange={() => undefined} />
  </NextIntlClientProvider>,
);
const button = (html: string) => html.match(/<button[\s\S]*?<\/button>/)?.[0] ?? '';

describe('ProductPictureField', () => {
  beforeEach(() => { Object.assign(uploads, { items: {}, canUpload: true }); });

  it('offers to add a picture to a product with none and to change one from the library or an upload', () => {
    expect(button(render('Stakan'))).toContain(copy.add);
    expect(button(render('Orbit'))).toContain(copy.change);
    uploads.items = { stakan: 'c-1.webp' };
    const html = render('Stakan');
    expect(button(html)).toContain(copy.change);
    expect(html).toContain('/api/bar-product-images/c-1.webp');
    expect(html).toContain('accept="image/*"');
  });

  it('shows the picture large with the button under it on a product\'s own sheet, needing no form name', () => {
    const large = renderToStaticMarkup(
      <NextIntlClientProvider locale="en" messages={messages}>
        <ProductPictureField large name="Orbit" onResult={() => undefined} onUploadingChange={() => undefined} />
      </NextIntlClientProvider>,
    );
    expect(large).toContain('w-56');
    expect(large).not.toContain('w-20');
    expect(render('Orbit')).toContain('w-20');
    expect(button(large)).not.toContain('disabled=""');
    expect(large).toContain(copy.hint);
  });

  it('is off, with the reason, only when the server says uploads are not set up', () => {
    uploads.canUpload = false;
    expect(button(render('Orbit'))).toContain('disabled=""');
    expect(render('Orbit')).toContain(copy.notConfigured);
    for (const canUpload of [true, null]) {
      uploads.canUpload = canUpload;
      expect(button(render('Orbit'))).not.toContain('disabled=""');
      expect(render('Orbit')).toContain(copy.hint);
    }
  });

  it('waits for a new name to be saved, but not for one that keeps the same picture', () => {
    for (const typed of ['Orbit XL', '']) {
      const html = render('Orbit', typed);
      expect(button(html), typed).toContain('disabled=""');
      expect(html, typed).toContain(copy.saveNameFirst);
      expect(html, typed).not.toContain(copy.hint);
    }
    expect(button(render('Orbit', ' ORBIT '))).not.toContain('disabled=""');
    uploads.canUpload = false;
    expect(render('Orbit', 'Orbit XL')).toContain(copy.notConfigured);
  });
});
