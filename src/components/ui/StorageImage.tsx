import React, { useEffect, useState } from 'react';
import { sanitizeImageUrl } from '../../lib/format';
import { isManagedStorageRef, resolveStorageUrl } from '../../lib/storageClient';

interface StorageImageProps extends Omit<React.ImgHTMLAttributes<HTMLImageElement>, 'src'> {
  src: string | null | undefined;
  fallback?: React.ReactNode;
}

/**
 * Renders public URLs, legacy Base64 images, or private storage references (`storage://private/...`).
 * Private references are resolved dynamically through authenticated signed-URL requests.
 */
export const StorageImage: React.FC<StorageImageProps> = ({ src, fallback = null, alt = '', onError, ...imgProps }) => {
  const sanitized = sanitizeImageUrl(src);
  const [resolvedUrl, setResolvedUrl] = useState<string>(() =>
    sanitized && !isManagedStorageRef(sanitized) ? sanitized : '',
  );
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let active = true;
    setFailed(false);
    if (!sanitized) {
      setResolvedUrl('');
      return;
    }
    if (!isManagedStorageRef(sanitized)) {
      setResolvedUrl(sanitized);
      return;
    }

    resolveStorageUrl(sanitized)
      .then((url) => {
        if (active) setResolvedUrl(url);
      })
      .catch(() => {
        if (active) setResolvedUrl('');
      });

    return () => {
      active = false;
    };
  }, [sanitized]);

  if (!resolvedUrl || failed) {
    return <>{fallback}</>;
  }

  return (
    <img
      src={resolvedUrl}
      alt={alt}
      onError={(e) => {
        setFailed(true);
        onError?.(e);
      }}
      {...imgProps}
    />
  );
};
