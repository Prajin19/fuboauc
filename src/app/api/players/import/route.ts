import { NextRequest, NextResponse } from 'next/server';
import { getCurrentUser } from '@/modules/auth/service';
import {
  parseCsvContent,
  parseJsonContent,
  validatePlayerImport,
  executePlayerImport,
  MAX_FILE_SIZE_BYTES,
} from '@/modules/players/import.service';

/**
 * Sanitizes validation report for HTTP responses.
 * Strictly excludes numerical simulation attributes (overallRating, pace, etc.)
 * and raw payload internals, exposing only safe preview fields.
 */
function sanitizeValidationReport(report: any) {
  return {
    totalRows: report.totalRows,
    validRows: report.validRows,
    invalidRows: report.invalidRows,
    duplicateRows: report.duplicateRows,
    existingSkipped: report.existingSkipped,
    newPlayers: report.newPlayers,
    existingIds: report.existingIds,
    duplicateIds: report.duplicateIds,
    errors: report.errors.map((e: any) => ({
      rowNumber: e.rowNumber,
      id: e.id,
      name: e.name,
      errors: e.errors,
    })),
    validPlayers: report.validPlayers.map((p: any) => ({
      id: p.id,
      name: p.name,
      primaryPosition: p.primaryPosition,
      secondaryPosition: p.secondaryPosition ?? null,
      nationality: p.nationality,
      age: p.age,
      basePrice: p.basePrice,
    })),
  };
}

/**
 * Helper to authenticate and authorize administrator requests.
 */
async function authenticateAdmin(req: NextRequest) {
  const authHeader = req.headers.get('authorization');
  const cookieToken = req.cookies.get('arena_token')?.value;
  const token = cookieToken || (authHeader?.startsWith('Bearer ') ? authHeader.substring(7) : null);

  if (!token) {
    return { error: 'Unauthorized: Authentication required', status: 401, user: null };
  }

  const user = await getCurrentUser(token);
  if (!user) {
    return { error: 'Unauthorized: Invalid or expired session', status: 401, user: null };
  }

  if (user.role !== 'ADMIN') {
    return { error: 'Forbidden: Administrator privileges required', status: 403, user: null };
  }

  return { error: null, status: 200, user };
}

/**
 * POST /api/players/import
 * Supports two workflows:
 * 1. action: 'validate' -> parses, checks duplicates, checks DB existence, returns report without writing.
 * 2. action: 'confirm'  -> parses, validates, and atomically inserts new valid players into PostgreSQL.
 *
 * Accepts either:
 * - JSON body: { data: string | any[], format?: 'csv' | 'json', action?: 'validate' | 'confirm' }
 * - Multipart FormData: file: File, action?: 'validate' | 'confirm'
 */
export async function POST(req: NextRequest) {
  const auth = await authenticateAdmin(req);
  if (auth.error) {
    return NextResponse.json({ success: false, error: auth.error }, { status: auth.status });
  }

  try {
    let rawContent: string | any[] = '';
    let format: 'csv' | 'json' = 'json';
    let action: 'validate' | 'confirm' = 'validate';

    const contentType = req.headers.get('content-type') || '';

    if (contentType.includes('multipart/form-data')) {
      const formData = await req.formData();
      const file = formData.get('file') as File | null;
      const actionParam = formData.get('action') as string | null;

      if (actionParam === 'confirm') {
        action = 'confirm';
      }

      if (!file) {
        return NextResponse.json(
          { success: false, error: 'No file provided in form data' },
          { status: 400 }
        );
      }

      if (file.size > MAX_FILE_SIZE_BYTES) {
        return NextResponse.json(
          { success: false, error: `File size exceeds the 5MB limit (${Math.round(file.size / 1024)} KB)` },
          { status: 400 }
        );
      }

      const fileName = file.name.toLowerCase();
      if (fileName.endsWith('.csv')) {
        format = 'csv';
      } else if (fileName.endsWith('.json')) {
        format = 'json';
      }

      rawContent = await file.text();
    } else {
      const body = await req.json();
      if (!body) {
        return NextResponse.json(
          { success: false, error: 'Request body is required' },
          { status: 400 }
        );
      }

      rawContent = body.data !== undefined ? body.data : body.players;
      if (body.format === 'csv') format = 'csv';
      if (body.action === 'confirm') action = 'confirm';
    }

    if (!rawContent || (typeof rawContent === 'string' && !rawContent.trim())) {
      return NextResponse.json(
        { success: false, error: 'Player data cannot be empty' },
        { status: 400 }
      );
    }

    // Parse data according to format
    let parsedRows: Array<Record<string, any>> = [];

    if (format === 'csv') {
      if (typeof rawContent !== 'string') {
        return NextResponse.json(
          { success: false, error: 'CSV data must be provided as a text string' },
          { status: 400 }
        );
      }
      parsedRows = parseCsvContent(rawContent);
    } else {
      // JSON format
      parsedRows = parseJsonContent(rawContent);
    }

    if (parsedRows.length === 0) {
      return NextResponse.json(
        { success: false, error: 'No data rows found to import' },
        { status: 400 }
      );
    }

    // Execute either validate or confirm
    if (action === 'confirm') {
      const result = await executePlayerImport(parsedRows);
      return NextResponse.json({
        success: true,
        action: 'confirm',
        report: sanitizeValidationReport(result.report),
        insertedCount: result.insertedCount,
        insertedPlayers: result.insertedPlayers,
      });
    } else {
      const report = await validatePlayerImport(parsedRows);
      return NextResponse.json({
        success: true,
        action: 'validate',
        report: sanitizeValidationReport(report),
      });
    }
  } catch (error: any) {
    return NextResponse.json(
      { success: false, error: error.message || 'Failed to process player import' },
      { status: 400 }
    );
  }
}
