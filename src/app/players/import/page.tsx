'use client';

import React, { useState, useEffect } from 'react';
import Link from 'next/link';
import {
  Upload,
  FileText,
  AlertTriangle,
  CheckCircle,
  XCircle,
  ArrowLeft,
  Loader2,
  Database,
  ShieldAlert,
  Info,
  RefreshCw,
  PlusCircle,
} from 'lucide-react';
import { PlayerImportValidationReport } from '@/modules/players/types';

export default function PlayerImportPage() {
  const [user, setUser] = useState<any | null>(null);
  const [authLoading, setAuthLoading] = useState(true);

  // File upload state
  const [file, setFile] = useState<File | null>(null);
  const [rawText, setRawText] = useState('');
  const [inputMode, setInputMode] = useState<'file' | 'text'>('file');
  const [format, setFormat] = useState<'auto' | 'csv' | 'json'>('auto');

  // Operation state
  const [validating, setValidating] = useState(false);
  const [importing, setImporting] = useState(false);
  const [report, setReport] = useState<PlayerImportValidationReport | null>(null);
  const [importSuccess, setImportSuccess] = useState<any | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  // Active view tab in preview
  const [previewTab, setPreviewTab] = useState<'valid' | 'invalid' | 'existing'>('valid');

  useEffect(() => {
    async function checkAuth() {
      try {
        const res = await fetch('/api/auth/me');
        const data = await res.json();
        if (data.success && data.user) {
          setUser(data.user);
        }
      } catch (err) {
        console.error('Failed to check user auth:', err);
      } finally {
        setAuthLoading(false);
      }
    }
    checkAuth();
  }, []);

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files[0]) {
      const selected = e.target.files[0];
      setFile(selected);
      setReport(null);
      setImportSuccess(null);
      setErrorMessage(null);

      if (selected.name.toLowerCase().endsWith('.csv')) {
        setFormat('csv');
      } else if (selected.name.toLowerCase().endsWith('.json')) {
        setFormat('json');
      }
    }
  };

  const getPayload = async () => {
    if (inputMode === 'file') {
      if (!file) throw new Error('Please select a file to import');
      const text = await file.text();
      let resolvedFormat = format;
      if (resolvedFormat === 'auto') {
        resolvedFormat = file.name.toLowerCase().endsWith('.csv') ? 'csv' : 'json';
      }
      return { data: text, format: resolvedFormat };
    } else {
      if (!rawText.trim()) throw new Error('Please paste CSV or JSON content');
      let resolvedFormat = format;
      if (resolvedFormat === 'auto') {
        resolvedFormat = rawText.trim().startsWith('[') || rawText.trim().startsWith('{') ? 'json' : 'csv';
      }
      return { data: rawText, format: resolvedFormat };
    }
  };

  const handleValidate = async () => {
    setValidating(true);
    setErrorMessage(null);
    setReport(null);
    setImportSuccess(null);

    try {
      const { data, format: detectedFormat } = await getPayload();

      const res = await fetch('/api/players/import', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          data,
          format: detectedFormat,
          action: 'validate',
        }),
      });

      const result = await res.json();
      if (!res.ok || !result.success) {
        throw new Error(result.error || 'Validation failed');
      }

      setReport(result.report);
      if (result.report.validPlayers.length > 0) {
        setPreviewTab('valid');
      } else if (result.report.errors.length > 0) {
        setPreviewTab('invalid');
      } else {
        setPreviewTab('existing');
      }
    } catch (err: any) {
      setErrorMessage(err.message || 'Validation request failed');
    } finally {
      setValidating(false);
    }
  };

  const handleConfirmImport = async () => {
    if (!report || report.newPlayers === 0) return;

    setImporting(true);
    setErrorMessage(null);

    try {
      const { data, format: detectedFormat } = await getPayload();

      const res = await fetch('/api/players/import', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          data,
          format: detectedFormat,
          action: 'confirm',
        }),
      });

      const result = await res.json();
      if (!res.ok || !result.success) {
        throw new Error(result.error || 'Import failed');
      }

      setImportSuccess(result);
      setReport(result.report);
    } catch (err: any) {
      setErrorMessage(err.message || 'Import transaction failed');
    } finally {
      setImporting(false);
    }
  };

  const resetForm = () => {
    setFile(null);
    setRawText('');
    setReport(null);
    setImportSuccess(null);
    setErrorMessage(null);
  };

  if (authLoading) {
    return (
      <div className="min-h-[60vh] flex items-center justify-center">
        <Loader2 className="w-8 h-8 animate-spin text-arena-cyan" />
      </div>
    );
  }

  if (!user || user.role !== 'ADMIN') {
    return (
      <div className="max-w-3xl mx-auto px-4 py-16 text-center space-y-6">
        <div className="w-16 h-16 bg-red-500/10 border border-red-500/30 rounded-2xl flex items-center justify-center mx-auto text-red-400">
          <ShieldAlert className="w-8 h-8" />
        </div>
        <h1 className="text-2xl font-black text-white font-display uppercase tracking-wide">
          Administrator Access Required
        </h1>
        <p className="text-sm text-arena-muted max-w-md mx-auto">
          The player database management and import system is restricted to administrators. Ordinary users cannot modify the global catalog.
        </p>
        <div>
          <Link
            href="/players"
            className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-arena-surface border border-arena-cardBorder text-white text-sm hover:border-arena-cyan transition"
          >
            <ArrowLeft className="w-4 h-4" />
            Back to Player Catalog
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-8">
      {/* Top Navigation & Header */}
      <div className="border-b border-arena-cardBorder/60 pb-6 flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <Link
            href="/players"
            className="inline-flex items-center gap-2 text-xs font-semibold text-arena-cyan hover:underline mb-2"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            Back to Player Catalog
          </Link>
          <div className="flex items-center gap-3">
            <div className="p-2 rounded-xl bg-arena-cyan/10 border border-arena-cyan/30 text-arena-cyan">
              <Database className="w-6 h-6" />
            </div>
            <div>
              <h1 className="text-2xl sm:text-3xl font-black text-white font-display uppercase tracking-wide">
                Player Database Management & Import
              </h1>
              <p className="text-xs sm:text-sm text-arena-muted">
                Safely extend the global football player catalog using standardized CSV or JSON import files
              </p>
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <span className="px-3 py-1 rounded-full bg-emerald-500/10 border border-emerald-500/30 text-emerald-400 text-xs font-bold uppercase tracking-wider">
            Admin Authorized
          </span>
        </div>
      </div>

      {/* Success Notification */}
      {importSuccess && (
        <div className="p-6 rounded-2xl bg-emerald-950/40 border border-emerald-500/40 space-y-4">
          <div className="flex items-center gap-3 text-emerald-400">
            <CheckCircle className="w-6 h-6" />
            <h3 className="text-lg font-bold">Import Completed Successfully!</h3>
          </div>
          <p className="text-sm text-arena-muted">
            Successfully inserted <strong className="text-white">{importSuccess.insertedCount}</strong> new player(s) into PostgreSQL.
            {importSuccess.report.existingSkipped > 0 && (
              <span> Skipped {importSuccess.report.existingSkipped} existing record(s).</span>
            )}
          </p>
          <div className="flex items-center gap-3 pt-2">
            <Link
              href="/players"
              className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-semibold text-xs tracking-wider uppercase transition shadow-lg shadow-emerald-950"
            >
              View Player Catalog
            </Link>
            <button
              onClick={resetForm}
              className="px-4 py-2 rounded-xl bg-arena-surface border border-arena-cardBorder text-arena-muted hover:text-white text-xs font-semibold tracking-wider uppercase transition"
            >
              Import More Players
            </button>
          </div>
        </div>
      )}

      {/* Error Alert */}
      {errorMessage && (
        <div className="p-4 rounded-xl bg-red-950/40 border border-red-500/40 flex items-start gap-3 text-red-300 text-sm">
          <AlertTriangle className="w-5 h-5 text-red-400 shrink-0 mt-0.5" />
          <div className="flex-1">
            <p className="font-semibold text-red-200">Validation Error</p>
            <p className="text-xs text-red-300/90">{errorMessage}</p>
          </div>
        </div>
      )}

      {/* Import Configuration Card */}
      {!importSuccess && (
        <div className="p-6 rounded-2xl bg-arena-card border border-arena-cardBorder space-y-6">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-arena-cardBorder/60 pb-4">
            <div className="flex items-center gap-2">
              <Upload className="w-5 h-5 text-arena-cyan" />
              <h2 className="text-base font-bold text-white uppercase tracking-wider font-display">
                Upload File or Paste Data
              </h2>
            </div>

            <div className="flex items-center gap-3 text-xs">
              <button
                type="button"
                onClick={() => setInputMode('file')}
                className={`px-3 py-1.5 rounded-lg font-semibold transition ${
                  inputMode === 'file'
                    ? 'bg-arena-cyan text-black'
                    : 'bg-arena-surface text-arena-muted hover:text-white'
                }`}
              >
                File Upload
              </button>
              <button
                type="button"
                onClick={() => setInputMode('text')}
                className={`px-3 py-1.5 rounded-lg font-semibold transition ${
                  inputMode === 'text'
                    ? 'bg-arena-cyan text-black'
                    : 'bg-arena-surface text-arena-muted hover:text-white'
                }`}
              >
                Direct Text
              </button>
            </div>
          </div>

          {/* Mode 1: File Upload */}
          {inputMode === 'file' ? (
            <div className="space-y-4">
              <label
                htmlFor="player-file-input"
                className="flex flex-col items-center justify-center p-8 border-2 border-dashed border-arena-cardBorder hover:border-arena-cyan/60 rounded-2xl cursor-pointer bg-arena-surface/40 hover:bg-arena-surface/80 transition group"
              >
                <div className="w-12 h-12 rounded-xl bg-arena-cyan/10 border border-arena-cyan/20 flex items-center justify-center text-arena-cyan mb-3 group-hover:scale-110 transition">
                  <FileText className="w-6 h-6" />
                </div>
                <p className="text-sm font-semibold text-white mb-1">
                  {file ? file.name : 'Click to select or drag and drop a CSV or JSON file'}
                </p>
                <p className="text-xs text-arena-muted">
                  {file
                    ? `${(file.size / 1024).toFixed(1)} KB — Click to change`
                    : 'Supported formats: .csv, .json (Max 5MB / 2,000 rows)'}
                </p>
                <input
                  id="player-file-input"
                  type="file"
                  accept=".csv, .json, text/csv, application/json"
                  className="hidden"
                  onChange={handleFileChange}
                />
              </label>
            </div>
          ) : (
            /* Mode 2: Direct Text Area */
            <div className="space-y-3">
              <div className="flex items-center justify-between text-xs text-arena-muted">
                <span>Paste CSV or JSON formatted player data:</span>
                <div className="flex items-center gap-2">
                  <span className="text-arena-muted">Format:</span>
                  <select
                    value={format}
                    onChange={(e: any) => setFormat(e.target.value)}
                    className="bg-arena-surface border border-arena-cardBorder rounded px-2 py-1 text-white text-xs"
                  >
                    <option value="auto">Auto-detect</option>
                    <option value="csv">CSV</option>
                    <option value="json">JSON</option>
                  </select>
                </div>
              </div>
              <textarea
                rows={8}
                value={rawText}
                onChange={(e) => {
                  setRawText(e.target.value);
                  setReport(null);
                  setErrorMessage(null);
                }}
                placeholder={`id,name,position,nationality,age,basePrice,pace,shooting,passing,dribbling,defending,physical,overallRating\nplayer_001,Example Player,ST,Brazil,25,5.0,90,85,75,88,40,78,88`}
                className="w-full px-4 py-3 rounded-xl bg-arena-surface border border-arena-cardBorder text-white text-xs font-mono focus:border-arena-cyan outline-none resize-y"
              />
            </div>
          )}

          {/* Validation Action */}
          <div className="flex items-center justify-between pt-2">
            <div className="text-xs text-arena-muted flex items-center gap-1.5">
              <Info className="w-4 h-4 text-arena-cyan" />
              <span>Step 1: Validate file structure and check database for duplicates.</span>
            </div>

            <button
              onClick={handleValidate}
              disabled={validating || (inputMode === 'file' && !file) || (inputMode === 'text' && !rawText.trim())}
              className="px-6 py-2.5 rounded-xl bg-arena-cyan hover:bg-cyan-400 disabled:opacity-50 text-black font-bold text-xs tracking-wider uppercase transition flex items-center gap-2 shadow-lg shadow-cyan-950"
            >
              {validating ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  Validating...
                </>
              ) : (
                <>
                  <RefreshCw className="w-4 h-4" />
                  Validate Player File
                </>
              )}
            </button>
          </div>
        </div>
      )}

      {/* Validation Report & Confirmation Preview */}
      {report && !importSuccess && (
        <div className="p-6 rounded-2xl bg-arena-card border border-arena-cardBorder space-y-6">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-arena-cardBorder/60 pb-4">
            <div>
              <h2 className="text-lg font-bold text-white uppercase tracking-wider font-display">
                Validation & Preview Report
              </h2>
              <p className="text-xs text-arena-muted">
                Review valid records, existing duplicates, and syntax errors before committing to the database.
              </p>
            </div>

            {report.newPlayers > 0 && (
              <button
                onClick={handleConfirmImport}
                disabled={importing}
                className="px-6 py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-50 text-black font-black text-xs tracking-wider uppercase transition flex items-center gap-2 shadow-lg shadow-emerald-950"
              >
                {importing ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    Committing Import...
                  </>
                ) : (
                  <>
                    <PlusCircle className="w-4 h-4" />
                    Confirm & Insert {report.newPlayers} Player(s)
                  </>
                )}
              </button>
            )}
          </div>

          {/* Metric Summary Cards */}
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
            <div className="p-3 rounded-xl bg-arena-surface border border-arena-cardBorder text-center">
              <span className="text-[10px] uppercase font-bold text-arena-muted">Total Rows</span>
              <p className="text-xl font-black text-white font-display mt-0.5">{report.totalRows}</p>
            </div>
            <div className="p-3 rounded-xl bg-emerald-950/20 border border-emerald-500/30 text-center">
              <span className="text-[10px] uppercase font-bold text-emerald-400">New to Add</span>
              <p className="text-xl font-black text-emerald-400 font-display mt-0.5">{report.newPlayers}</p>
            </div>
            <div className="p-3 rounded-xl bg-arena-surface border border-arena-cardBorder text-center">
              <span className="text-[10px] uppercase font-bold text-arena-muted">Valid Rows</span>
              <p className="text-xl font-black text-white font-display mt-0.5">{report.validRows}</p>
            </div>
            <div className="p-3 rounded-xl bg-amber-950/20 border border-amber-500/30 text-center">
              <span className="text-[10px] uppercase font-bold text-amber-400">Skipped (Exists)</span>
              <p className="text-xl font-black text-amber-400 font-display mt-0.5">{report.existingSkipped}</p>
            </div>
            <div className="p-3 rounded-xl bg-red-950/20 border border-red-500/30 text-center">
              <span className="text-[10px] uppercase font-bold text-red-400">Invalid Rows</span>
              <p className="text-xl font-black text-red-400 font-display mt-0.5">{report.invalidRows}</p>
            </div>
            <div className="p-3 rounded-xl bg-purple-950/20 border border-purple-500/30 text-center">
              <span className="text-[10px] uppercase font-bold text-purple-400">File Duplicates</span>
              <p className="text-xl font-black text-purple-400 font-display mt-0.5">{report.duplicateRows}</p>
            </div>
          </div>

          {/* Tab Navigation */}
          <div className="flex items-center gap-2 border-b border-arena-cardBorder/60 pb-2 text-xs">
            <button
              onClick={() => setPreviewTab('valid')}
              className={`px-3 py-1.5 rounded-lg font-bold transition flex items-center gap-1.5 ${
                previewTab === 'valid'
                  ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40'
                  : 'text-arena-muted hover:text-white'
              }`}
            >
              <CheckCircle className="w-3.5 h-3.5" />
              Valid New Players ({report.newPlayers})
            </button>
            <button
              onClick={() => setPreviewTab('existing')}
              className={`px-3 py-1.5 rounded-lg font-bold transition flex items-center gap-1.5 ${
                previewTab === 'existing'
                  ? 'bg-amber-500/20 text-amber-300 border border-amber-500/40'
                  : 'text-arena-muted hover:text-white'
              }`}
            >
              <Info className="w-3.5 h-3.5" />
              Skipped Existing ({report.existingSkipped})
            </button>
            <button
              onClick={() => setPreviewTab('invalid')}
              className={`px-3 py-1.5 rounded-lg font-bold transition flex items-center gap-1.5 ${
                previewTab === 'invalid'
                  ? 'bg-red-500/20 text-red-300 border border-red-500/40'
                  : 'text-arena-muted hover:text-white'
              }`}
            >
              <XCircle className="w-3.5 h-3.5" />
              Validation Errors ({report.invalidRows})
            </button>
          </div>

          {/* Tab 1: Valid New Players */}
          {previewTab === 'valid' && (
            <div className="space-y-3">
              {report.validPlayers.length === 0 ? (
                <p className="text-xs text-arena-muted py-6 text-center">
                  No new valid players found to add. All records were either duplicates, already in catalog, or had validation errors.
                </p>
              ) : (
                <div className="overflow-x-auto rounded-xl border border-arena-cardBorder">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-arena-surface text-arena-muted uppercase font-mono text-[10px]">
                      <tr>
                        <th className="p-3">Player ID</th>
                        <th className="p-3">Name</th>
                        <th className="p-3">Position</th>
                        <th className="p-3">Nation</th>
                        <th className="p-3">Age</th>
                        <th className="p-3">Base Price</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-arena-cardBorder/40 font-mono">
                      {report.validPlayers.slice(0, 100).map((p) => (
                        <tr key={p.id} className="hover:bg-white/[0.02]">
                          <td className="p-3 text-arena-cyan font-bold">{p.id}</td>
                          <td className="p-3 text-white font-sans font-semibold">{p.name}</td>
                          <td className="p-3 text-arena-gold font-bold">{p.primaryPosition}</td>
                          <td className="p-3 text-arena-muted">{p.nationality}</td>
                          <td className="p-3 text-arena-muted">{p.age}</td>
                          <td className="p-3 text-emerald-400 font-bold">${p.basePrice}M</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  {report.validPlayers.length > 100 && (
                    <p className="text-center py-2 text-[11px] text-arena-muted bg-arena-surface/40">
                      Showing first 100 of {report.validPlayers.length} valid players
                    </p>
                  )}
                </div>
              )}
            </div>
          )}

          {/* Tab 2: Skipped Existing Players */}
          {previewTab === 'existing' && (
            <div className="space-y-3">
              {report.existingIds.length === 0 ? (
                <p className="text-xs text-arena-muted py-6 text-center">
                  No existing players detected in this import batch.
                </p>
              ) : (
                <div className="space-y-2">
                  <p className="text-xs text-arena-muted">
                    The following player IDs already exist in the database and will be skipped to protect existing auction and match history:
                  </p>
                  <div className="flex flex-wrap gap-2 p-4 rounded-xl bg-arena-surface/40 border border-arena-cardBorder max-h-60 overflow-y-auto">
                    {report.existingIds.map((id) => (
                      <span
                        key={id}
                        className="px-2.5 py-1 rounded-md bg-amber-500/10 border border-amber-500/30 text-amber-300 text-xs font-mono font-semibold"
                      >
                        {id}
                      </span>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Tab 3: Invalid Records & Errors */}
          {previewTab === 'invalid' && (
            <div className="space-y-3">
              {report.errors.length === 0 ? (
                <p className="text-xs text-emerald-400 py-6 text-center">
                  Zero syntax or validation errors found in this import batch!
                </p>
              ) : (
                <div className="overflow-x-auto rounded-xl border border-red-500/30 bg-red-950/10">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-red-950/30 text-red-300 uppercase font-mono text-[10px]">
                      <tr>
                        <th className="p-3 w-16">Row #</th>
                        <th className="p-3 w-40">Identifier</th>
                        <th className="p-3">Validation Errors</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-red-950/40">
                      {report.errors.map((err, i) => (
                        <tr key={i} className="hover:bg-red-500/5">
                          <td className="p-3 font-mono text-arena-muted">{err.rowNumber}</td>
                          <td className="p-3 font-mono text-white">
                            {err.id || err.name || 'Unnamed Record'}
                          </td>
                          <td className="p-3 text-red-300">
                            <ul className="list-disc list-inside space-y-0.5">
                              {err.errors.map((msg, mIdx) => (
                                <li key={mIdx}>{msg}</li>
                              ))}
                            </ul>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* Guide & Rules Reference Card */}
      <div className="p-6 rounded-2xl bg-arena-surface/60 border border-arena-cardBorder/60 space-y-4">
        <h3 className="text-sm font-bold text-white uppercase tracking-wider font-display flex items-center gap-2">
          <Info className="w-4 h-4 text-arena-cyan" />
          Import Guidelines & Safeguards
        </h3>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs text-arena-muted">
          <div className="space-y-2">
            <p>
              <strong className="text-white">Idempotent & Safe:</strong> Re-uploading the same file skips already existing player IDs without duplicating records or throwing errors.
            </p>
            <p>
              <strong className="text-white">Preserves History:</strong> Existing players, bids, squads, and auction lots are never modified or deleted during an import.
            </p>
            <p>
              <strong className="text-white">Atomicity:</strong> All validated new players are inserted inside an atomic database transaction. If any database write fails, the entire transaction rolls back.
            </p>
          </div>
          <div className="space-y-2">
            <p>
              <strong className="text-white">Ratings Privacy:</strong> Numerical player attributes are safely stored for the match simulation engine, but are strictly hidden from public-facing player views.
            </p>
            <p>
              <strong className="text-white">Supported Positions:</strong> GK, CB, LB, RB, CDM, CM, CAM, LW, RW, ST.
            </p>
            <p>
              <strong className="text-white">Base Price Calculation:</strong> If omitted or set to 0, base price is automatically calculated based on the overall rating and position tier.
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}
