import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { UgcReferencePicker } from './ugc-reference-picker';

vi.mock('@/components/ui', () => ({
  Button: ({
    children,
    onClick,
    disabled,
  }: {
    children: ReactNode;
    onClick?: () => void;
    disabled?: boolean;
  }) => (
    <button onClick={onClick} disabled={disabled}>
      {children}
    </button>
  ),
  Dialog: ({ children, onClose }: { children: ReactNode; onClose: () => void }) => (
    <div>
      <button onClick={onClose}>Dismiss dialog</button>
      {children}
    </div>
  ),
  Notice: ({ children }: { children: ReactNode }) => <div>{children}</div>,
}));
vi.mock('../settings/creator-production-assets', () => ({
  ProfileLibraryPicker: ({ onAdded }: { onAdded: (id: string) => void }) => (
    <button onClick={() => onAdded('library-image')}>Pick thumbnail</button>
  ),
  ProfileUpload: ({
    onAdded,
    onBusyChange,
    maxFiles,
  }: {
    onAdded: (id: string) => void;
    onBusyChange: (busy: boolean) => void;
    maxFiles: number;
  }) => (
    <div>
      <span>Upload limit: {maxFiles}</span>
      <button onClick={() => onBusyChange(true)}>Start upload</button>
      <button
        onClick={() => {
          onAdded('uploaded-image');
          onBusyChange(false);
        }}
      >
        Complete upload
      </button>
    </div>
  ),
}));

describe('UGC reference picker', () => {
  let host: HTMLDivElement;
  let root: Root;
  beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    host = document.createElement('div');
    document.body.append(host);
    root = createRoot(host);
  });
  afterEach(() => {
    act(() => root.unmount());
    host.remove();
  });
  function click(label: string) {
    const button = [...host.querySelectorAll('button')].find((b) => b.textContent === label);
    expect(button).toBeDefined();
    act(() => button!.click());
  }
  it('selects the actual Library file ID and closes', () => {
    const onChange = vi.fn(),
      onClose = vi.fn();
    act(() =>
      root.render(
        <UgcReferencePicker
          brandId="creator"
          label="P3"
          expectedName="front.jpg"
          initialSource="library"
          value=""
          onChange={onChange}
          onClose={onClose}
          onBusyChange={vi.fn()}
        />,
      ),
    );
    click('Pick thumbnail');
    expect(onChange).toHaveBeenCalledWith('library-image');
    expect(onClose).toHaveBeenCalledOnce();
  });
  it('allows one original upload and prevents closing while indexing', () => {
    const onChange = vi.fn(),
      onClose = vi.fn(),
      onBusyChange = vi.fn();
    act(() =>
      root.render(
        <UgcReferencePicker
          brandId="creator"
          label="P4"
          expectedName="detail.jpg"
          initialSource="upload"
          value=""
          onChange={onChange}
          onClose={onClose}
          onBusyChange={onBusyChange}
        />,
      ),
    );
    expect(host.textContent).toContain('Upload limit: 1');
    click('Start upload');
    click('Dismiss dialog');
    expect(onClose).not.toHaveBeenCalled();
    click('Complete upload');
    expect(onChange).toHaveBeenCalledWith('uploaded-image');
    expect(onBusyChange.mock.calls).toEqual([[true], [false]]);
    click('Done');
    expect(onClose).toHaveBeenCalledOnce();
  });
});
