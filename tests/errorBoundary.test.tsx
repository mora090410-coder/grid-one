import React from 'react';
import { render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import ErrorBoundary from '../components/ErrorBoundary';

afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); });

it('shows a safe reload recovery without raw exception details in production', () => {
  vi.stubEnv('DEV', false);
  const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);
  function Broken(): React.ReactElement { throw new Error('internal-example-token-123'); }
  render(<ErrorBoundary><Broken /></ErrorBoundary>);
  expect(screen.getByRole('alert')).toHaveTextContent('GridOne needs to reload.');
  expect(screen.getByRole('button', { name: 'Reload GridOne' })).toBeInTheDocument();
  expect(screen.queryByText(/internal-example-token/)).not.toBeInTheDocument();
  expect(consoleError.mock.calls.some(args => args[0] === 'Uncaught error:')).toBe(false);
});
