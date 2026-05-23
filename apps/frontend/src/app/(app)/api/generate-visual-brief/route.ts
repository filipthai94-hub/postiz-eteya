import { NextRequest, NextResponse } from 'next/server';
import { cookies } from 'next/headers';

/**
 * POST /api/generate-visual-brief
 *
 * V5: Separate flow för visual brief efter text-preview. Triggar n8n
 * visual-brief-workflow och returnerar IMMEDIATELY med queued-status.
 *
 * Body:
 * {
 *   topic: string,
 *   request_id: string,
 *   runId: string,
 *   edited_texts: Record<string, string>  // Användarens redigerade texter som kontext
 * }
 */
export const runtime = 'nodejs';
export const maxDuration = 30;

export const POST = async (request: NextRequest) => {
  try {
    const cookieStore = await cookies();
    const auth =
      cookieStore.get('auth') ??
      cookieStore.get('jwt') ??
      cookieStore.get('postiz-auth');
    if (!auth) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const body = await request.json().catch(() => null);
    const topic = (body?.topic ?? '').toString().trim();
    const request_id = (body?.request_id ?? '').toString().trim();
    const runId = (body?.runId ?? '').toString().trim();
    const edited_texts = body?.edited_texts ?? {};

    if (!topic) {
      return NextResponse.json({ error: 'topic is required' }, { status: 400 });
    }
    if (!request_id) {
      return NextResponse.json({ error: 'request_id is required' }, { status: 400 });
    }

    const webhookUrl = process.env.N8N_VISUAL_BRIEF_WEBHOOK_URL;
    if (!webhookUrl) {
      return NextResponse.json(
        { error: 'N8N_VISUAL_BRIEF_WEBHOOK_URL not configured' },
        { status: 500 }
      );
    }

    const secret = process.env.N8N_SHARED_SECRET ?? '';
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (secret) headers['X-Webhook-Secret'] = secret;

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 25000);

    try {
      const n8nResponse = await fetch(webhookUrl, {
        method: 'POST',
        headers,
        body: JSON.stringify({ topic, request_id, runId, edited_texts }),
        signal: controller.signal,
      });

      clearTimeout(timeout);

      if (!n8nResponse.ok) {
        const errText = await n8nResponse.text();
        return NextResponse.json(
          {
            error: `n8n visual-brief returned ${n8nResponse.status}`,
            details: errText.substring(0, 500),
          },
          { status: 502 }
        );
      }

      const queuedBody = await n8nResponse.json().catch(() => ({}));
      return NextResponse.json({
        ...queuedBody,
        runId: runId || request_id,
        request_id,
      });
    } catch (fetchErr) {
      clearTimeout(timeout);
      if (fetchErr instanceof Error && fetchErr.name === 'AbortError') {
        return NextResponse.json(
          {
            error: 'n8n visual-brief queue timeout (>25s)',
            hint: 'n8n may be down or workflow not active',
          },
          { status: 504 }
        );
      }
      throw fetchErr;
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Unknown error';
    return NextResponse.json(
      { error: 'Internal server error', details: msg },
      { status: 500 }
    );
  }
};
