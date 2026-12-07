'use client';

import React, { useState } from 'react';

interface PlayerPhotoProps {
  photoUrl?: string | null;
  name: string;
  className?: string;
  /** Shown instead when the player has no photo or it fails to load (their initials). */
  children: React.ReactNode;
}

/**
 * A player's photo, or `children` when there is none or it fails to load. The photos are links
 * to another site (Wikimedia Commons): they load lazily and are requested without a Referer.
 */
export default function PlayerPhoto({ photoUrl, name, className, children }: PlayerPhotoProps) {
  const [failedUrl, setFailedUrl] = useState<string | null>(null);

  if (!photoUrl || photoUrl === failedUrl) return <>{children}</>;
  return (
    // The links already point at small thumbnails, so next/image would add nothing.
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={photoUrl}
      alt={name}
      className={className}
      loading="lazy"
      decoding="async"
      referrerPolicy="no-referrer"
      onError={() => setFailedUrl(photoUrl)}
    />
  );
}
