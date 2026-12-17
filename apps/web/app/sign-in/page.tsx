import { AuthForm } from '../../components/auth-form';
export const metadata = { title: 'Sign in', robots: { index: false } };
export default function SignIn() {
  return <AuthForm mode="sign-in" />;
}
