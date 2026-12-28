import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { AuthProvider } from '../../src/features/auth/auth-context';
import { LoginPage } from '../../src/features/auth/LoginPage';

function renderLogin(): void {
  render(
    <MemoryRouter>
      <QueryClientProvider client={new QueryClient()}>
        <AuthProvider>
          <LoginPage />
        </AuthProvider>
      </QueryClientProvider>
    </MemoryRouter>,
  );
}

it('renders password-free email login after an unauthenticated session check', async () => {
  vi.stubGlobal(
    'fetch',
    vi
      .fn()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ csrfToken: 'csrf-token' }), { status: 200 }),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ authenticated: false }), { status: 200 }),
      ),
  );
  renderLogin();
  expect(await screen.findByRole('heading', { name: 'Welcome back' })).toBeInTheDocument();
  expect(screen.getByLabelText('Email address')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Continue' })).toBeInTheDocument();
  expect(screen.queryByLabelText(/password/i)).not.toBeInTheDocument();
  expect(screen.queryByRole('radio')).not.toBeInTheDocument();
  expect(screen.queryByText(/forgot password/i)).not.toBeInTheDocument();
  expect(screen.queryByText(/sign in as/i)).not.toBeInTheDocument();
});

it('requests and verifies an eight-digit email code', async () => {
  const fetchMock = vi
    .fn()
    .mockResolvedValueOnce(
      new Response(JSON.stringify({ csrfToken: 'csrf-token' }), { status: 200 }),
    )
    .mockResolvedValueOnce(new Response(JSON.stringify({ authenticated: false }), { status: 200 }))
    .mockResolvedValueOnce(
      new Response(
        JSON.stringify({ message: 'If this address is authorized, a sign-in code has been sent.' }),
        { status: 200 },
      ),
    )
    .mockResolvedValueOnce(new Response(JSON.stringify({ authenticated: true }), { status: 200 }))
    .mockResolvedValueOnce(
      new Response(JSON.stringify({ csrfToken: 'csrf-token' }), { status: 200 }),
    )
    .mockResolvedValueOnce(new Response(JSON.stringify({ authenticated: false }), { status: 200 }));
  vi.stubGlobal('fetch', fetchMock);
  const user = userEvent.setup();
  renderLogin();
  await screen.findByRole('heading', { name: 'Welcome back' });
  await user.type(screen.getByLabelText('Email address'), 'admin@example.com');
  await user.click(screen.getByRole('button', { name: 'Continue' }));
  expect(await screen.findByLabelText('Eight-digit verification code')).toBeInTheDocument();
  await user.type(screen.getByLabelText('Eight-digit verification code'), '12345678');
  await user.click(screen.getByRole('button', { name: 'Verify and Sign In' }));
  await waitFor(() =>
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/auth/otp/verify',
      expect.objectContaining({
        body: JSON.stringify({ email: 'admin@example.com', token: '12345678' }),
      }),
    ),
  );
  expect(fetchMock).toHaveBeenCalledWith(
    '/api/auth/otp/request',
    expect.objectContaining({ body: JSON.stringify({ email: 'admin@example.com' }) }),
  );
});

it('disables verification until all eight digits are entered', async () => {
  vi.stubGlobal(
    'fetch',
    vi
      .fn()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ csrfToken: 'csrf-token' }), { status: 200 }),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ authenticated: false }), { status: 200 }),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            message: 'If this address is authorized, a sign-in code has been sent.',
          }),
          { status: 200 },
        ),
      ),
  );
  const user = userEvent.setup();
  renderLogin();
  await screen.findByRole('heading', { name: 'Welcome back' });
  await user.type(screen.getByLabelText('Email address'), 'admin@example.com');
  await user.click(screen.getByRole('button', { name: 'Continue' }));
  const code = await screen.findByLabelText('Eight-digit verification code');
  const verify = screen.getByRole('button', { name: 'Verify and Sign In' });
  expect(verify).toBeDisabled();
  await user.type(code, '1234567');
  expect(verify).toBeDisabled();
  await user.type(code, '8');
  expect(verify).toBeEnabled();
  expect(screen.queryByText(/forgot password/i)).not.toBeInTheDocument();
});
