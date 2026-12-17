import { AuthForm } from '../../components/auth-form';
export const metadata = {
  title: 'Reset your password',
  robots: { index: false },
};
export default function ForgotPassword() {
  return <AuthForm mode="forgot-password" />;
}
