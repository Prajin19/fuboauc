import React from 'react';
import { redirectSignedInToDashboard } from '@/lib/signed-in-redirect';

/** Sign in and register: someone already signed in goes straight to the dashboard. */
export default async function AuthLayout({ children }: { children: React.ReactNode }) {
  await redirectSignedInToDashboard();
  return <>{children}</>;
}
