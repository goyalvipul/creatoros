'use client';

import { Suspense } from 'react';
import { useSearchParams } from 'next/navigation';
import { PageHeader, Spinner } from '@/components/ui';
import { CreatorProfiles } from '../settings/creator-profiles';

function ProfilesPage() {
  const params = useSearchParams();
  return (
    <>
      <PageHeader title="Creator profiles" />
      <CreatorProfiles initialBrandId={params.get('brandId')} />
    </>
  );
}

export default function Page() {
  return (
    <Suspense fallback={<Spinner />}>
      <ProfilesPage />
    </Suspense>
  );
}
