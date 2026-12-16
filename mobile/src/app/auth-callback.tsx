import { Redirect } from 'expo-router';

/** Deep-link target for Google OAuth (voxflow://auth-callback); the auth session handles the token exchange. */
export default function AuthCallback() {
  return <Redirect href="/settings" />;
}
