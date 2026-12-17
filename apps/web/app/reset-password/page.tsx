import { AuthForm } from '../../components/auth-form';
export const metadata = {
  title: 'Choose a new password',
  robots: { index: false },
};
export default async function ResetPassword({
  searchParams,
}: {
  searchParams: Promise<{ token?: string }>;
}) {
  return (
    <AuthForm mode="reset-password" token={(await searchParams).token ?? ''} />
  );
}
