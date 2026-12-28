import {
  ArrowLeft,
  ArrowRight,
  Building2,
  KeyRound,
  LoaderCircle,
  Mail,
  ShieldCheck,
} from 'lucide-react';
import { useEffect, useState, type FormEvent, type ReactElement } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth, type AuthRole } from './use-auth';

type OrganizationOption = { id: string; name: string; role: AuthRole };
type LoginStep = 'email' | 'code' | 'organization';

export function LoginPage(): ReactElement {
  const navigate = useNavigate();
  const auth = useAuth();
  const [step, setStep] = useState<LoginStep>('email');
  const [email, setEmail] = useState('');
  const [token, setToken] = useState('');
  const [organizationId, setOrganizationId] = useState('');
  const [organizations, setOrganizations] = useState<OrganizationOption[]>([]);
  const [resendSeconds, setResendSeconds] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  useEffect(() => {
    if (resendSeconds < 1) return;
    const timer = window.setTimeout(() => setResendSeconds((seconds) => seconds - 1), 1000);
    return () => window.clearTimeout(timer);
  }, [resendSeconds]);

  async function requestCode(event?: FormEvent): Promise<void> {
    event?.preventDefault();
    setLoading(true);
    setError('');
    setNotice('');
    try {
      const response = await fetch('/api/auth/otp/request', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': auth.csrfToken },
        body: JSON.stringify({ email }),
      });
      const body = (await response.json()) as { message?: string; error?: { message?: string } };
      if (!response.ok) {
        setError(body.error?.message || 'A code could not be sent right now. Try again shortly.');
        return;
      }
      setStep('code');
      setToken('');
      setResendSeconds(60);
      setNotice(body.message || 'If this address is authorized, a sign-in code has been sent.');
    } catch {
      setError('The authentication service is unavailable. Try again.');
    } finally {
      setLoading(false);
    }
  }

  async function verifyCode(event: FormEvent): Promise<void> {
    event.preventDefault();
    setLoading(true);
    setError('');
    setNotice('');
    try {
      const response = await fetch('/api/auth/otp/verify', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': auth.csrfToken },
        body: JSON.stringify({ email, token }),
      });
      const body = (await response.json()) as {
        error?: { message?: string };
        organizationSelectionRequired?: boolean;
        organizations?: OrganizationOption[];
      };
      if (!response.ok) {
        setError(body.error?.message || 'That code could not be verified. Request a new code.');
        return;
      }
      if (body.organizationSelectionRequired) {
        setOrganizations(body.organizations || []);
        setStep('organization');
        setNotice('Choose the organization you want to open.');
        return;
      }
      await auth.refresh();
      navigate('/app', { replace: true });
    } catch {
      setError('The authentication service is unavailable. Try again.');
    } finally {
      setLoading(false);
    }
  }

  async function selectOrganization(event: FormEvent): Promise<void> {
    event.preventDefault();
    setLoading(true);
    setError('');
    try {
      const response = await fetch('/api/auth/otp/organization', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': auth.csrfToken },
        body: JSON.stringify({ organizationId }),
      });
      const body = (await response.json()) as { error?: { message?: string } };
      if (!response.ok) {
        setError(body.error?.message || 'That organization is not available.');
        return;
      }
      await auth.refresh();
      navigate('/app', { replace: true });
    } catch {
      setError('The authentication service is unavailable. Try again.');
    } finally {
      setLoading(false);
    }
  }

  const formSubmit =
    step === 'email' ? requestCode : step === 'code' ? verifyCode : selectOrganization;

  return (
    <main className="min-h-screen bg-[#f2f6f3] text-slate-950">
      <div className="mx-auto grid min-h-screen max-w-7xl lg:grid-cols-[0.88fr_1.12fr]">
        <aside className="relative hidden overflow-hidden bg-[#123b35] p-10 text-white lg:flex lg:flex-col lg:justify-between xl:p-14">
          <div className="absolute -right-20 bottom-10 h-80 w-80 rounded-full border border-white/10" />
          <div className="absolute -right-8 bottom-22 h-56 w-56 rounded-full border border-white/10" />
          <Brand light />
          <div className="relative max-w-md pb-10">
            <p className="mb-4 flex items-center gap-2 text-sm font-semibold text-[#9bd2bd]">
              <ShieldCheck size={17} /> Secure workspace access
            </p>
            <h1 className="font-serif text-5xl leading-tight">Your work, ready when you are.</h1>
            <p className="mt-6 max-w-sm text-base leading-7 text-white/70">
              Sign in to the SAGA inventory workspace for your organization.
            </p>
          </div>
          <p className="text-xs text-white/45">UNDERGRADUATE HUB · SAGA Inventory</p>
        </aside>

        <section className="flex min-h-screen items-center justify-center px-5 py-10 sm:px-10">
          <div className="w-full max-w-md">
            <div className="mb-12 lg:hidden">
              <Brand />
            </div>
            <div className="mb-8">
              <p className="mb-3 flex items-center gap-2 text-sm font-semibold text-[#176b58]">
                <ShieldCheck size={17} /> Email OTP sign in
              </p>
              <h2 className="font-serif text-4xl leading-tight">Welcome back</h2>
              <p className="mt-3 text-sm leading-6 text-slate-600">
                {step === 'email' && 'Enter your email to receive an eight-digit sign-in code.'}
                {step === 'code' && (
                  <>
                    Enter the eight-digit code sent to{' '}
                    <strong className="font-semibold text-slate-800">{email}</strong>.
                  </>
                )}
                {step === 'organization' && 'Choose an organization for this session.'}
              </p>
            </div>

            <form className="space-y-5" onSubmit={formSubmit}>
              {step === 'email' && (
                <label className="block">
                  <span className="mb-2 block text-sm font-medium text-slate-800">
                    Email address
                  </span>
                  <span className="relative block">
                    <Mail
                      className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400"
                      size={18}
                    />
                    <input
                      required
                      type="email"
                      autoComplete="email"
                      value={email}
                      onChange={(event) => setEmail(event.target.value)}
                      className="w-full rounded-lg border border-slate-300 bg-white py-3.5 pl-11 pr-3 text-sm outline-none ring-[#25856b] focus:ring-2"
                      placeholder="name@example.com"
                    />
                  </span>
                </label>
              )}
              {step === 'code' && (
                <label className="block">
                  <span className="mb-2 block text-sm font-medium text-slate-800">
                    Eight-digit verification code
                  </span>
                  <span className="relative block">
                    <KeyRound
                      className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400"
                      size={18}
                    />
                    <input
                      required
                      autoFocus
                      type="text"
                      inputMode="numeric"
                      autoComplete="one-time-code"
                      pattern="[0-9]{8}"
                      maxLength={8}
                      value={token}
                      onChange={(event) =>
                        setToken(event.target.value.replace(/\D/g, '').slice(0, 8))
                      }
                      className="w-full rounded-lg border border-slate-300 bg-white py-3.5 pl-11 pr-3 text-lg tracking-[0.25em] outline-none ring-[#25856b] focus:ring-2"
                      placeholder="12345678"
                    />
                  </span>
                </label>
              )}
              {step === 'organization' && (
                <label className="block">
                  <span className="mb-2 block text-sm font-medium text-slate-800">
                    Organization
                  </span>
                  <span className="relative block">
                    <Building2
                      className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400"
                      size={18}
                    />
                    <select
                      required
                      value={organizationId}
                      onChange={(event) => setOrganizationId(event.target.value)}
                      className="w-full appearance-none rounded-lg border border-slate-300 bg-white py-3.5 pl-11 pr-3 text-sm outline-none ring-[#25856b] focus:ring-2"
                    >
                      <option value="">Select an organization</option>
                      {organizations.map((organization) => (
                        <option key={organization.id} value={organization.id}>
                          {organization.name}
                        </option>
                      ))}
                    </select>
                  </span>
                </label>
              )}

              {notice && (
                <p
                  role="status"
                  className="rounded-md border border-[#b8d9ca] bg-[#e7f2eb] px-3.5 py-3 text-sm text-[#245b45]"
                >
                  {notice}
                </p>
              )}
              {error && (
                <p
                  role="alert"
                  className="rounded-md border border-rose-200 bg-rose-50 px-3.5 py-3 text-sm text-rose-800"
                >
                  {error}
                </p>
              )}

              <button
                disabled={loading || !auth.csrfToken || (step === 'code' && token.length !== 8)}
                className="flex w-full items-center justify-center gap-2 rounded-lg bg-[#176b58] px-4 py-3.5 text-sm font-semibold text-white transition-colors hover:bg-[#125646] disabled:cursor-not-allowed disabled:opacity-55"
              >
                {loading ? (
                  <LoaderCircle className="animate-spin" size={18} />
                ) : (
                  <ArrowRight size={18} />
                )}
                {step === 'email' && (loading ? 'Sending code...' : 'Continue')}
                {step === 'code' && (loading ? 'Verifying...' : 'Verify and Sign In')}
                {step === 'organization' &&
                  (loading ? 'Opening workspace...' : 'Continue to workspace')}
              </button>
            </form>

            {step === 'code' && (
              <div className="mt-5 flex flex-wrap items-center justify-between gap-3 text-sm">
                <button
                  type="button"
                  onClick={() => {
                    setStep('email');
                    setError('');
                    setNotice('');
                  }}
                  className="inline-flex items-center gap-1.5 font-medium text-slate-600 hover:text-slate-950"
                >
                  <ArrowLeft size={16} /> Change email
                </button>
                <button
                  type="button"
                  disabled={loading || resendSeconds > 0}
                  onClick={() => void requestCode()}
                  className="font-semibold text-[#176b58] hover:text-[#104c40] disabled:cursor-not-allowed disabled:text-slate-400"
                >
                  {resendSeconds > 0 ? `Resend code in ${resendSeconds}s` : 'Resend code'}
                </button>
              </div>
            )}
            <p className="mt-10 border-t border-slate-200 pt-5 text-xs leading-5 text-slate-500">
              Never share your sign-in code. SAGA support:{' '}
              <a className="font-medium text-slate-700" href="mailto:support@undergraduatehub.com">
                support@undergraduatehub.com
              </a>
            </p>
          </div>
        </section>
      </div>
    </main>
  );
}

function Brand({ light = false }: { light?: boolean }): ReactElement {
  return (
    <div className="flex items-center gap-3">
      <div
        className={`flex h-11 w-11 items-center justify-center rounded-lg ${light ? 'bg-[#a9d8bd] text-[#123b35]' : 'bg-[#176b58] text-white'}`}
      >
        <KeyRound size={20} />
      </div>
      <div>
        <p
          className={`text-sm font-bold tracking-[0.18em] ${light ? 'text-white' : 'text-[#176b58]'}`}
        >
          SAGA
        </p>
        <p className={`text-xs ${light ? 'text-white/60' : 'text-slate-500'}`}>UNDERGRADUATE HUB</p>
      </div>
    </div>
  );
}
