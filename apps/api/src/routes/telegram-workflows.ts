import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import {
  beginTelegramPairing,
  disconnectTelegram,
  telegramStatus,
  telegramAnalysisPage,
  approveTelegramReferenceSubject,
  telegramSubjectApprovalInput,
  referenceStorage,
  telegramTriggerInput,
  saveTelegramTrigger,
  updateTelegramTrigger,
  removeTelegramTrigger,
} from '@creatoros/services';
import { makeRouter, type AppDeps } from '../http';

export function registerTelegramWorkflows(app: FastifyInstance, deps: AppDeps) {
  const route = makeRouter(app, deps),
    base = '/integrations/telegram';
  route(
    {
      method: 'GET',
      url: base + '/reference-storage',
      tag: 'Integrations',
      summary: 'Check reference storage configuration',
      role: 'OWNER',
    },
    async ({ ctx, reply }) => {
      reply.header('cache-control', 'no-store');
      return referenceStorage(ctx);
    },
  );
  route(
    { method: 'GET', url: base, tag: 'Integrations', summary: 'Telegram workflow status', role: 'OWNER' },
    async ({ ctx, reply }) => {
      reply.header('cache-control', 'no-store');
      return telegramStatus(ctx);
    },
  );
  route(
    {
      method: 'GET',
      url: base + '/analysis/:id/:page',
      tag: 'Integrations',
      summary: 'Read one private reference analysis page',
      role: 'OWNER',
      params: z.object({ id: z.uuid(), page: z.coerce.number().int().min(0).max(359) }),
    },
    async ({ ctx, params, reply }) => {
      reply.header('cache-control', 'no-store');
      return telegramAnalysisPage(ctx, params.id, params.page);
    },
  );
  route(
    {
      method: 'POST',
      url: base + '/analysis/:id/subject-approval',
      tag: 'Integrations',
      summary: 'Approve detected reference subject tracks for each occupied shot',
      role: 'OWNER',
      params: z.object({ id: z.uuid() }),
      body: telegramSubjectApprovalInput,
      rateLimit: { max: 8, timeWindow: '1 minute' },
    },
    async ({ ctx, params, body }) => approveTelegramReferenceSubject(ctx, params.id, body),
  );
  route(
    {
      method: 'POST',
      url: base + '/pair',
      tag: 'Integrations',
      summary: 'Start private Telegram pairing',
      role: 'OWNER',
      rateLimit: { max: 5, timeWindow: '1 minute' },
      body: z.object({}).strict(),
    },
    async ({ ctx, reply }) => {
      reply.header('cache-control', 'no-store');
      return beginTelegramPairing(ctx);
    },
  );
  route(
    {
      method: 'POST',
      url: base + '/disconnect',
      tag: 'Integrations',
      summary: 'Disconnect Telegram bot',
      role: 'OWNER',
      body: z.object({}).strict(),
    },
    async ({ ctx }) => disconnectTelegram(ctx),
  );
  route(
    {
      method: 'POST',
      url: base + '/triggers',
      tag: 'Integrations',
      summary: 'Save a Telegram trigger bound to a workflow revision',
      role: 'OWNER',
      body: telegramTriggerInput,
    },
    async ({ ctx, body }) => saveTelegramTrigger(ctx, body),
  );
  route(
    {
      method: 'PATCH',
      url: base + '/triggers/:id',
      tag: 'Integrations',
      summary: 'Update a Telegram trigger',
      role: 'OWNER',
      params: z.object({ id: z.uuid() }),
      body: telegramTriggerInput,
    },
    async ({ ctx, params, body }) => updateTelegramTrigger(ctx, params.id, body),
  );
  route(
    {
      method: 'POST',
      url: base + '/triggers/:id/remove',
      tag: 'Integrations',
      summary: 'Remove Telegram trigger',
      role: 'OWNER',
      params: z.object({ id: z.uuid() }),
      body: z.object({}).strict(),
    },
    async ({ ctx, params }) => removeTelegramTrigger(ctx, params.id),
  );
}
