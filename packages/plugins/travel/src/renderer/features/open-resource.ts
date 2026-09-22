import { useNavigate } from 'react-router-dom';
import { hrefFromLocation, useRendererPlatform } from '@true-north/plugin-sdk/renderer';

export function useOpenResource() {
  const navigate = useNavigate();
  const platform = useRendererPlatform();
  return (uri?: string) => {
    if (!uri) return false;
    const request = platform.openResource(uri);
    if (!request) return false;
    navigate(hrefFromLocation(request.pluginId, request.location));
    return true;
  };
}
