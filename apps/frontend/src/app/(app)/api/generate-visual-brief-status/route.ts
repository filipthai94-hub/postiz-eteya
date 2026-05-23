import { NextRequest, NextResponse } from 'next/server';
import { cookies } from 'next/headers';

/**
 * GET /api/generate-visual-brief-status?runId=X
 *
 * V5: Polling-endpoint för visual-brief-workflow.
 * Frontend pollar efter att /api/generate-visual-brief returnerat queued-status.
 *
 * - workflowId: vb1700673334a60a (eteya-content-engine-visual-brief)
 * - data-output-nod: "Format Visual Brief Response"
 * - match-fält: Set Input.request_id ELLER runId === query.runId
 */
export const runtime = 'nodejs';
export const maxDuration = 30;

const N8N_INTERNAL_URL = 'http://eteya-n8n:5678';
const VISUAL_BRIEF_WORKFLOW_ID = 'vb1700673334a60a';

export const GET = async (request: NextRequest) => {
  try {
    const cookieStore = await cookies();
    const auth =
      cookieStore.get('auth') ??
      cookieStore.get('jwt') ??
      cookieStore.get('postiz-auth');
    if (!auth) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const { searchParams } = new URL(request.url);
    const runId = searchParams.get('runId');
    if (!runId) {
      return NextResponse.json(
        { error: 'runId query param is required' },
        { status: 400 }
      );
    }

    const apiKey = process.env.N8N_API_KEY;
    if (!apiKey) {
      return NextResponse.json(
        { error: 'N8N_API_KEY not configured' },
        { status: 500 }
      );
    }

    const apiUrl = `${N8N_INTERNAL_URL}/api/v1/executions?workflowId=${VISUAL_BRIEF_WORKFLOW_ID}&limit=5&includeData=true`;
    const n8nResp = await fetch(apiUrl, {
      headers: { 'X-N8N-API-KEY': apiKey },
      signal: AbortSignal.timeout(20000),
    });

    if (!n8nResp.ok) {
      return NextResponse.json(
        { error: `n8n executions API returned ${n8nResp.status}` },
        { status: 502 }
      );
    }

    const data = await n8nResp.json();
    const executions = data.data ?? [];

    // Match by request_id ELLER runId in Set Input
    let matched: any = null;
    for (const exec of executions) {
      const runData = exec.data?.resultData?.runData ?? {};
      const setInputRun = runData['Set Input']?.[0];
      const setInputJson = setInputRun?.data?.main?.[0]?.[0]?.json ?? {};
      if (
        setInputJson.request_id === runId ||
        setInputJson.runId === runId
      ) {
        matched = exec;
        break;
      }
    }

    if (!matched) {
      return NextResponse.json({
        status: 'running',
        message: 'Execution not found yet, retry',
      });
    }

    const n8nStatus = matched.status;

    if (n8nStatus === 'success') {
      const runData = matched.data?.resultData?.runData ?? {};
      const fvbrRun = runData['Format Visual Brief Response']?.[0];
      const fvbrJson = fvbrRun?.data?.main?.[0]?.[0]?.json ?? null;

      if (!fvbrJson) {
        return NextResponse.json({
          status: 'running',
          message: 'Workflow finishing, runData not yet written',
        });
      }

      return NextResponse.json({
        status: 'success',
        executionId: matched.id,
        runId,
        result: fvbrJson,
      });
    }

    if (n8nStatus === 'error' || n8nStatus === 'crashed') {
      const runData = matched.data?.resultData?.runData ?? {};
      let failedNode: string | null = null;
      let failedMsg: string | null = null;
      for (const [nodeName, runs] of Object.entries(runData)) {
        const err = (runs as any)[0]?.error;
        if (err) {
          failedNode = nodeName;
          failedMsg = (err.message ?? '').toString().substring(0, 300);
          break;
        }
      }

      return NextResponse.json({
        status: 'error',
        executionId: matched.id,
        runId,
        failedNode,
        message: failedMsg,
      });
    }

    return NextResponse.json({
      status: 'running',
      executionId: matched.id,
      runId,
      startedAt: matched.startedAt,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Unknown error';
    return NextResponse.json(
      { error: 'Internal server error', details: msg },
      { status: 500 }
    );
  }
};
