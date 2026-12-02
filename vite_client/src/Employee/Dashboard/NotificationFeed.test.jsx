import React from 'react';
import { configureStore } from '@reduxjs/toolkit';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { Provider } from 'react-redux';
import { afterEach, expect, it, vi } from 'vitest';
import notifications from '../../context/notificationSlice';
import axios from '../../utils/axios';
import NotificationFeed from './NotificationFeed';

vi.mock('../../utils/axios', () => ({
  default: { get: vi.fn(), patch: vi.fn() },
  getBackendBaseURL: () => '',
}));

afterEach(() => vi.unstubAllGlobals());

it('updates the empty dashboard when announcements arrive and removes an item after it is read', async () => {
  let stream;
  vi.stubGlobal('EventSource', class {
    constructor() {
      stream = this;
    }
    close() {}
  });
  axios.get.mockResolvedValue({ data: { notifications: [] } });
  axios.patch.mockResolvedValue({});
  const store = configureStore({ reducer: { notifications } });

  render(<Provider store={store}><NotificationFeed /></Provider>);
  expect(await screen.findByText('No unread announcements')).toBeInTheDocument();

  act(() => stream.onmessage({ data: JSON.stringify([
    { _id: 'regular', type: 'announcement', message: 'Office hours have changed', createdAt: '2026-12-02' },
    { _id: 'important', type: 'announcement', metadata: { title: 'Office closure' }, message: '<b>Work remotely on Friday.</b>', priority: 'high', createdAt: '2026-12-01' },
    { _id: 'other', type: 'task', message: 'A task was assigned' },
  ]) }));

  const list = screen.getByRole('list', { name: 'Unread announcements' });
  const [important, regular] = within(list).getAllByRole('listitem');
  expect(important).toHaveTextContent('Office closure');
  expect(important).toHaveTextContent('Work remotely on Friday.');
  expect(regular).toHaveTextContent('Office hours have changed');
  expect(screen.queryByText('A task was assigned')).not.toBeInTheDocument();

  fireEvent.click(within(important).getByRole('button', { name: 'Mark as read' }));
  await waitFor(() => expect(important).not.toBeInTheDocument());
  fireEvent.click(within(regular).getByRole('button', { name: 'Mark as read' }));
  expect(await screen.findByText('No unread announcements')).toBeInTheDocument();
});
