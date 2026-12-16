'use client';

import { useWorkspace } from '@/lib/workspace';
import { UgcV2Studio } from './ugc-v2-studio';

export function UgcStudio() {
  const workspace = useWorkspace();
  if (!workspace.id) return <p className="p-4 text-sm text-muted">Select a creator workspace first.</p>;
  return (
    <UgcV2Studio key={workspace.id} brandId={workspace.id} brandName={workspace.brand?.name ?? 'Creator'} />
  );
}
