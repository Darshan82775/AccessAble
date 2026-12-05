import { useCallback, useEffect, useState } from 'react';
import {
  DEFAULT_RESEND_COOLDOWN_SECONDS,
  getResendCooldownRemaining,
  maskEmail,
  setResendCooldown,
} from '@/lib/authUtils';
import { useAuth } from '@/state/AuthContext';

export function useResendConfirmation(initialEmail = '') {
  const { resendConfirmation } = useAuth();
  const [targetEmail, setTargetEmail] = useState(initialEmail);
  const [resending, setResending] = useState(false);
  const [cooldownSeconds, setCooldownSeconds] = useState(() =>
    initialEmail ? getResendCooldownRemaining(initialEmail) : 0,
  );
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  useEffect(() => {
    setTargetEmail(initialEmail);
    setCooldownSeconds(initialEmail ? getResendCooldownRemaining(initialEmail) : 0);
    setSuccessMessage(null);
    setErrorMessage(null);
  }, [initialEmail]);

  useEffect(() => {
    if (cooldownSeconds <= 0) return;
    const timer = window.setInterval(() => {
      setCooldownSeconds((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [cooldownSeconds]);

  const triggerResend = useCallback(
    async (explicitEmail?: string) => {
      const emailToSend = (explicitEmail ?? targetEmail).trim();
      if (resending || cooldownSeconds > 0) return;

      setSuccessMessage(null);
      setErrorMessage(null);

      if (!emailToSend || !emailToSend.includes('@')) {
        setErrorMessage('Enter a valid email address to resend the confirmation link.');
        return;
      }

      setResending(true);
      try {
        const result = await resendConfirmation(emailToSend);
        if (!result.ok) {
          setErrorMessage(result.error ?? 'Could not resend confirmation email.');
          if (result.isRateLimited || result.retryAfterSeconds) {
            const seconds = setResendCooldown(
              emailToSend,
              result.retryAfterSeconds ?? DEFAULT_RESEND_COOLDOWN_SECONDS,
            );
            setCooldownSeconds(seconds);
          }
          return;
        }

        const seconds = setResendCooldown(emailToSend, DEFAULT_RESEND_COOLDOWN_SECONDS);
        setCooldownSeconds(seconds);
        setSuccessMessage(
          `A fresh confirmation email has been sent to ${maskEmail(emailToSend)}. Please check your inbox.`,
        );
      } finally {
        setResending(false);
      }
    },
    [targetEmail, resending, cooldownSeconds, resendConfirmation],
  );

  return {
    targetEmail,
    setTargetEmail,
    resending,
    cooldownSeconds,
    successMessage,
    errorMessage,
    triggerResend,
    clearMessages: useCallback(() => {
      setSuccessMessage(null);
      setErrorMessage(null);
    }, []),
  };
}
