import { FC, useState } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  View,
} from 'react-native';

import { colors } from '../theme';
import * as api from './api';
import { useAuth } from './store';

// Deliberately a plain state machine, not expo-router screens: nothing here
// is reachable via deep link or back-navigation around the gate in
// app/_layout.tsx — when unauthenticated, this component is the *entire*
// rendered tree, so there's no route to the real app to slip through.
type Mode = 'login' | 'register' | 'verify' | 'forgot' | 'reset';
const validEmail = (email: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim());
const validCode = (code: string) => /^\d{6}$/.test(code.trim());

const Field: FC<{
  label: string;
  value: string;
  onChangeText: (v: string) => void;
  secure?: boolean;
  keyboardType?: 'default' | 'email-address' | 'number-pad';
  autoCapitalize?: 'none' | 'words';
}> = ({ label, value, onChangeText, secure, keyboardType, autoCapitalize }) => (
  <View className="mb-4">
    <Text className="mb-1.5 text-sm font-medium text-muted">{label}</Text>
    <TextInput
      value={value}
      onChangeText={onChangeText}
      secureTextEntry={secure}
      keyboardType={keyboardType}
      autoCapitalize={autoCapitalize ?? 'none'}
      placeholderTextColor={colors.muted}
      className="rounded-2xl bg-surface px-4 py-3.5 text-base text-foreground"
    />
  </View>
);

const PrimaryButton: FC<{ label: string; onPress: () => void; loading?: boolean }> = ({
  label,
  onPress,
  loading,
}) => (
  <Pressable
    onPress={onPress}
    disabled={loading}
    className="items-center rounded-2xl bg-primary py-4 active:opacity-80"
    style={{ opacity: loading ? 0.7 : 1 }}
  >
    {loading ? (
      <ActivityIndicator color={colors.background} />
    ) : (
      <Text className="text-base font-bold" style={{ color: colors.background }}>
        {label}
      </Text>
    )}
  </Pressable>
);

export const AuthFlow: FC = () => {
  const [mode, setMode] = useState<Mode>('login');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // login fields
  const [loginEmail, setLoginEmail] = useState('');
  const [loginPassword, setLoginPassword] = useState('');

  // register fields
  const [username, setUsername] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');

  // verify fields
  const [otpToken, setOtpToken] = useState<string | null>(null);
  const [code, setCode] = useState('');

  // forgot/reset-password fields
  const [forgotEmail, setForgotEmail] = useState('');
  const [resetOtpToken, setResetOtpToken] = useState<string | null>(null);
  const [resetCode, setResetCode] = useState('');
  const [newPassword, setNewPassword] = useState('');

  const loginWithPassword = useAuth((s) => s.loginWithPassword);
  const setSession = useAuth((s) => s.setSession);

  const handleLogin = async () => {
    if (!validEmail(loginEmail)) return setError('Enter a valid email address.');
    if (!loginPassword) return setError('Enter your password.');
    setError(null);
    setLoading(true);
    try {
      await loginWithPassword(loginEmail.trim(), loginPassword);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not log in.');
    } finally {
      setLoading(false);
    }
  };

  const handleRegister = async () => {
    if (username.trim().length < 3) return setError('Use at least 3 characters for your username.');
    if (!validEmail(email)) return setError('Enter a valid email address.');
    if (password.length < 8) return setError('Use at least 8 characters for your password.');
    setError(null);
    setLoading(true);
    try {
      const { otpToken: token } = await api.register(username.trim(), email.trim(), password);
      setOtpToken(token);
      setMode('verify');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not register.');
    } finally {
      setLoading(false);
    }
  };

  const handleVerify = async () => {
    if (!otpToken) {return;}
    if (!validCode(code)) return setError('Enter the 6-digit verification code.');
    setError(null);
    setLoading(true);
    try {
      const { token, user } = await api.verifyOtp(otpToken, code.trim());
      await setSession(token, user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not verify that code.');
    } finally {
      setLoading(false);
    }
  };

  const handleResend = async () => {
    if (!otpToken || loading) {return;}
    setError(null);
    setLoading(true);
    try {
      const { otpToken: token } = await api.resendOtp(otpToken);
      setOtpToken(token);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not resend the code.');
    } finally {
      setLoading(false);
    }
  };

  const handleForgotPassword = async () => {
    if (loading) return;
    if (!validEmail(forgotEmail)) return setError('Enter a valid email address.');
    setError(null);
    setLoading(true);
    try {
      const { otpToken: token } = await api.forgotPassword(forgotEmail.trim());
      setResetOtpToken(token ?? null);
      setResetCode('');
      setMode('reset');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not send a reset code.');
    } finally {
      setLoading(false);
    }
  };

  const handleResetPassword = async () => {
    if (!validCode(resetCode)) return setError('Enter the 6-digit reset code.');
    if (newPassword.length < 8) return setError('Use at least 8 characters for your new password.');
    if (!resetOtpToken) return setError('That reset code is invalid or expired. Request a new code.');
    setError(null);
    setLoading(true);
    try {
      const { token, user } = await api.resetPassword(resetOtpToken, resetCode.trim(), newPassword);
      await setSession(token, user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not reset your password.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <KeyboardAvoidingView
      className="flex-1 bg-background"
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      <ScrollView
        contentContainerStyle={{ flexGrow: 1, justifyContent: 'center', padding: 24 }}
        keyboardShouldPersistTaps="handled"
      >
        <Text className="mb-1 text-3xl font-bold text-foreground">
          {mode === 'login'
            ? 'Welcome back'
            : mode === 'register'
              ? 'Create an account'
              : mode === 'verify'
                ? 'Check your email'
                : mode === 'forgot'
                  ? 'Reset your password'
                  : 'Check your email'}
        </Text>
        <Text className="mb-8 text-base text-muted">
          {mode === 'login'
            ? 'Log in to keep listening.'
            : mode === 'register'
              ? 'A verification code will be emailed to you.'
              : mode === 'verify'
                ? `Enter the code sent to ${email || 'your email'}.`
                : mode === 'forgot'
                  ? "Enter your account's email and we'll send you a reset code."
                  : `Enter the code sent to ${forgotEmail || 'your email'}, then choose a new password.`}
        </Text>

        {error && (
          <View className="mb-4 rounded-xl bg-surface px-4 py-3">
            <Text className="text-sm text-accent">{error}</Text>
          </View>
        )}

        {mode === 'login' && (
          <>
            <Field label="Email" value={loginEmail} onChangeText={setLoginEmail} keyboardType="email-address" />
            <Field label="Password" value={loginPassword} onChangeText={setLoginPassword} secure />
            <Pressable
              className="mb-5 items-end"
              onPress={() => { setError(null); setForgotEmail(loginEmail); setMode('forgot'); }}
            >
              <Text className="text-sm font-semibold text-primary">Forgot password?</Text>
            </Pressable>
            <PrimaryButton label="Log In" onPress={handleLogin} loading={loading} />
            <Pressable className="mt-5 items-center" onPress={() => { setError(null); setMode('register'); }}>
              <Text className="text-sm text-muted">
                New here? <Text className="font-semibold text-primary">Create an account</Text>
              </Text>
            </Pressable>
          </>
        )}

        {mode === 'register' && (
          <>
            <Field label="Username" value={username} onChangeText={setUsername} autoCapitalize="none" />
            <Field label="Email" value={email} onChangeText={setEmail} keyboardType="email-address" />
            <Field label="Password" value={password} onChangeText={setPassword} secure />
            <PrimaryButton label="Send Code" onPress={handleRegister} loading={loading} />
            <Pressable className="mt-5 items-center" onPress={() => { setError(null); setMode('login'); }}>
              <Text className="text-sm text-muted">
                Already have an account? <Text className="font-semibold text-primary">Log in</Text>
              </Text>
            </Pressable>
          </>
        )}

        {mode === 'verify' && (
          <>
            <Field label="Verification Code" value={code} onChangeText={setCode} keyboardType="number-pad" />
            <PrimaryButton label="Verify" onPress={handleVerify} loading={loading} />
            <Pressable className="mt-5 items-center" onPress={handleResend}>
              <Text className="text-sm font-semibold text-primary">Resend code</Text>
            </Pressable>
          </>
        )}

        {mode === 'forgot' && (
          <>
            <Field
              label="Email"
              value={forgotEmail}
              onChangeText={setForgotEmail}
              keyboardType="email-address"
            />
            <PrimaryButton label="Send Reset Code" onPress={handleForgotPassword} loading={loading} />
            <Pressable className="mt-5 items-center" onPress={() => { setError(null); setMode('login'); }}>
              <Text className="text-sm text-muted">
                Remembered it? <Text className="font-semibold text-primary">Log in</Text>
              </Text>
            </Pressable>
          </>
        )}

        {mode === 'reset' && (
          <>
            <Text className="mb-4 text-sm text-muted">If this email is registered, you’ll receive a reset code.</Text>
            <Field
              label="Reset Code"
              value={resetCode}
              onChangeText={setResetCode}
              keyboardType="number-pad"
            />
            <Field label="New Password" value={newPassword} onChangeText={setNewPassword} secure />
            <PrimaryButton label="Reset Password" onPress={handleResetPassword} loading={loading} />
            <Pressable className="mt-5 items-center" disabled={loading} onPress={handleForgotPassword}>
              <Text className="text-sm font-semibold text-primary">Resend code</Text>
            </Pressable>
            <Pressable className="mt-5 items-center" onPress={() => { setError(null); setMode('forgot'); }}>
              <Text className="text-sm text-muted">Change email address</Text>
            </Pressable>
          </>
        )}
      </ScrollView>
    </KeyboardAvoidingView>
  );
};
