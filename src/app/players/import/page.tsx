'use client';

import React, { useState, useEffect } from 'react';
import Link from 'next/link';
import { ArrowLeft, Check, Alert, Info, Spinner, Plus, Upload } from '@/components/icons';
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
        <Spinner className="w-8 h-8 animate-spin text-arena-cyan" />
      </div>
    );
  }

  if (!user || user.role !== 'ADMIN') {
    return (
      <div className="max-w-3xl mx-auto px-4 py-16 text-center space-y-6">
        <div className="w-16 h-16 border-l-4 border-arena-rose bg-arena-rose/5 flex items-center justify-center mx-auto text-arena-rose">
          <Alert className="w-8 h-8" />
        </div>
        <h1 className="text-2xl font-black text-ink font-display uppercase tracking-wide">
          Administrator Access Required
        </h1>
        <p className="text-sm text-arena-muted max-w-md mx-auto">
          The player database management and import system is restricted to administrators. Ordinary users cannot modify the global catalog.
        </p>
        <div>
          <Link
            href="/players"
            className="inline-flex items-center gap-2 px-5 py-2.5 rounded-full bg-arena-surface border border-arena-cardBorder text-ink text-sm hover:border-arena-cyan transition"
          >
            <ArrowLeft className="w-4 h-4" />
            Back to Player Catalog
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-10">
      {/* Top Navigation & Header */}
      <div className="border-b-2 border-ink pb-5 flex flex-col md:flex-row md:items-end justify-between gap-4">
        <div>
          <Link
            href="/players"
            className="kicker inline-flex items-center gap-1.5 mb-3 hover:!text-ink transition-colors"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            Back to Player Catalog
          </Link>
          <h1 className="font-display text-5xl sm:text-6xl leading-[0.88] tracking-wide text-ink">
            Player Database Management & Import
          </h1>
          <p className="text-xs sm:text-sm text-arena-muted mt-1">
            Safely extend the global football player catalog using standardized CSV or JSON import files
          </p>
        </div>

        <span className="self-start md:self-end inline-flex items-center gap-2 h-8 px-3 rounded-full bg-ink text-white font-cond text-xs font-bold uppercase tracking-[0.14em] shrink-0">
          <span className="w-2 h-2 rounded-full bg-signal" />
          Admin Authorized
        </span>
      </div>

      {/* Success Notification */}
      {importSuccess && (
        <div className="band band-pitch pitch-marks animate-rise">
          <div className="relative p-6 sm:p-8 space-y-4">
            <div className="flex items-center gap-3">
              <span className="w-10 h-10 rounded-full bg-signal text-pitch flex items-center justify-center shrink-0">
                <Check className="w-6 h-6" />
              </span>
              <h3 className="font-display text-4xl leading-none tracking-wide">Import Completed Successfully!</h3>
            </div>
            <p className="text-sm text-white/70">
              Successfully inserted <strong className="font-display text-2xl text-signal align-middle">{importSuccess.insertedCount}</strong> new player(s) into PostgreSQL.
              {importSuccess.report.existingSkipped > 0 && (
                <span> Skipped {importSuccess.report.existingSkipped} existing record(s).</span>
              )}
            </p>
            <div className="flex flex-wrap items-center gap-3 pt-2">
              <Link
                href="/players"
                className="h-10 px-5 inline-flex items-center rounded-full bg-white text-ink hover:bg-signal font-cond font-bold text-sm uppercase tracking-[0.12em] transition-colors press"
              >
                View Player Catalog
              </Link>
              <button
                onClick={resetForm}
                className="h-10 px-5 rounded-full border border-white/25 hover:border-white text-white font-cond font-bold text-sm uppercase tracking-[0.12em] transition-colors press"
              >
                Import More Players
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Error Alert */}
      {errorMessage && (
        <div className="p-4 border-l-4 border-arena-rose bg-arena-rose/5 flex items-start gap-3 text-arena-rose text-sm">
          <Alert className="w-5 h-5 text-arena-rose shrink-0 mt-0.5" />
          <div className="flex-1">
            <p className="font-cond font-bold uppercase tracking-[0.1em] text-arena-rose">Validation Error</p>
            <p className="text-sm text-arena-rose/90">{errorMessage}</p>
          </div>
        </div>
      )}

      {/* Import Configuration */}
      {!importSuccess && (
        <section className="space-y-6">
          <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 border-b-2 border-ink pb-2">
            <h2 className="flex items-baseline gap-3 font-display text-3xl leading-none tracking-wide text-ink">
              <span className="text-arena-green">01</span>
              <span>Upload File or Paste Data</span>
            </h2>

            <div className="grid grid-cols-2 gap-1 p-1 border-2 border-ink rounded-full mb-2 sm:mb-1.5">
              <button
                type="button"
                onClick={() => setInputMode('file')}
                className={`h-8 px-4 rounded-full font-cond text-xs font-bold uppercase tracking-[0.12em] transition-colors ${
                  inputMode === 'file'
                    ? 'bg-ink text-white'
                    : 'text-arena-muted hover:text-ink'
                }`}
              >
                File Upload
              </button>
              <button
                type="button"
                onClick={() => setInputMode('text')}
                className={`h-8 px-4 rounded-full font-cond text-xs font-bold uppercase tracking-[0.12em] transition-colors ${
                  inputMode === 'text'
                    ? 'bg-ink text-white'
                    : 'text-arena-muted hover:text-ink'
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
                className={`dot-grid flex flex-col items-center justify-center px-8 py-12 border-2 border-dashed cursor-pointer transition-colors group ${
                  file ? 'border-arena-green' : 'border-hairline hover:border-ink'
                }`}
              >
                <div className="w-14 h-14 rounded-full bg-ink text-white flex items-center justify-center mb-4 group-hover:bg-arena-green transition-colors">
                  <Upload className="w-6 h-6" />
                </div>
                <p className="font-cond text-lg font-semibold uppercase tracking-[0.04em] text-ink mb-1 text-center">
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
              <div className="flex items-center justify-between gap-3 text-xs text-arena-muted">
                <span>Paste CSV or JSON formatted player data:</span>
                <div className="flex items-center gap-2">
                  <span className="kicker">Format:</span>
                  <select
                    value={format}
                    onChange={(e: any) => setFormat(e.target.value)}
                    className="h-8 bg-canvas border border-hairline rounded-full px-3 font-cond text-xs font-bold uppercase tracking-[0.08em] text-ink focus:outline-none focus:border-ink"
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
                placeholder={`Same columns as prisma/data/players.csv:\nPlayer Name,Offensive Awareness,Ball Control,...,Best Fit,LWF,LMF,LB,CF,SS,AMF,CMF,DMF,CB,GK,RWF,RMF,RB`}
                className="w-full px-4 py-3 bg-ink text-white/90 placeholder:text-white/30 text-sm font-mono border-l-4 border-arena-green focus:outline-none resize-y"
              />
            </div>
          )}

          {/* Validation Action */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-1">
            <div className="text-xs text-arena-muted flex items-center gap-1.5">
              <Info className="w-4 h-4 text-ink" />
              <span>Step 1: Validate file structure and check database for duplicates.</span>
            </div>

            <button
              onClick={handleValidate}
              disabled={validating || (inputMode === 'file' && !file) || (inputMode === 'text' && !rawText.trim())}
              className="h-11 px-6 rounded-full bg-ink hover:bg-arena-green disabled:opacity-40 disabled:hover:bg-ink text-white font-cond font-bold text-sm uppercase tracking-[0.12em] transition-colors flex items-center justify-center gap-2 press"
            >
              {validating ? (
                <>
                  <Spinner className="w-4 h-4 animate-spin" />
                  Validating...
                </>
              ) : (
                <>
                  Validate Player File
                </>
              )}
            </button>
          </div>
        </section>
      )}

      {/* Validation Report & Confirmation Preview */}
      {report && !importSuccess && (
        <section className="space-y-6 animate-rise">
          <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 border-b-2 border-ink pb-2">
            <div>
              <h2 className="flex items-baseline gap-3 font-display text-3xl leading-none tracking-wide text-ink">
                <span className="text-arena-green">02</span>
                <span>Validation & Preview Report</span>
              </h2>
              <p className="text-xs text-arena-muted mt-1">
                Review valid records, existing duplicates, and syntax errors before committing to the database.
              </p>
            </div>

            {report.newPlayers > 0 && (
              <button
                onClick={handleConfirmImport}
                disabled={importing}
                className="h-11 px-6 mb-2 sm:mb-1.5 rounded-full bg-arena-green hover:bg-arena-green-hover disabled:opacity-50 text-white font-cond font-bold text-sm uppercase tracking-[0.12em] transition-colors flex items-center justify-center gap-2 shrink-0 press"
              >
                {importing ? (
                  <>
                    <Spinner className="w-4 h-4 animate-spin" />
                    Committing Import...
                  </>
                ) : (
                  <>
                    <Plus className="w-4 h-4" />
                    Confirm & Insert {report.newPlayers} Player(s)
                  </>
                )}
              </button>
            )}
          </div>

          {/* Metric Summary */}
          <dl className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-px bg-hairline-soft border border-hairline-soft">
            {[
              ['Total Rows', report.totalRows, 'text-ink'],
              ['New to Add', report.newPlayers, 'text-arena-green'],
              ['Valid Rows', report.validRows, 'text-ink'],
              ['Skipped (Exists)', report.existingSkipped, 'text-ink'],
              ['Invalid Rows', report.invalidRows, report.invalidRows > 0 ? 'text-arena-rose' : 'text-ink'],
              ['File Duplicates', report.duplicateRows, 'text-ink'],
            ].map(([label, value, tone]) => (
              <div key={label as string} className="bg-canvas p-4">
                <dt className="kicker">{label}</dt>
                <dd className={`font-display text-4xl leading-none mt-1.5 ${tone}`}>{value}</dd>
              </div>
            ))}
          </dl>

          {/* Tab Navigation */}
          <div className="flex items-center gap-6 border-b border-hairline overflow-x-auto no-scrollbar" role="tablist">
            <button
              onClick={() => setPreviewTab('valid')}
              role="tab"
              aria-selected={previewTab === 'valid'}
              className={`py-3 -mb-px border-b-[3px] font-cond text-sm font-bold uppercase tracking-[0.1em] whitespace-nowrap transition-colors flex items-center gap-1.5 ${
                previewTab === 'valid'
                  ? 'border-arena-green text-ink'
                  : 'border-transparent text-arena-muted hover:text-ink'
              }`}
            >
              <Check className="w-3.5 h-3.5" />
              Valid New Players ({report.newPlayers})
            </button>
            <button
              onClick={() => setPreviewTab('existing')}
              role="tab"
              aria-selected={previewTab === 'existing'}
              className={`py-3 -mb-px border-b-[3px] font-cond text-sm font-bold uppercase tracking-[0.1em] whitespace-nowrap transition-colors flex items-center gap-1.5 ${
                previewTab === 'existing'
                  ? 'border-ink text-ink'
                  : 'border-transparent text-arena-muted hover:text-ink'
              }`}
            >
              <Info className="w-3.5 h-3.5" />
              Skipped Existing ({report.existingSkipped})
            </button>
            <button
              onClick={() => setPreviewTab('invalid')}
              role="tab"
              aria-selected={previewTab === 'invalid'}
              className={`py-3 -mb-px border-b-[3px] font-cond text-sm font-bold uppercase tracking-[0.1em] whitespace-nowrap transition-colors flex items-center gap-1.5 ${
                previewTab === 'invalid'
                  ? 'border-arena-rose text-arena-rose'
                  : 'border-transparent text-arena-muted hover:text-ink'
              }`}
            >
              <Alert className="w-3.5 h-3.5" />
              Validation Errors ({report.invalidRows})
            </button>
          </div>

          {/* Tab 1: Valid New Players */}
          {previewTab === 'valid' && (
            <div className="space-y-3">
              {report.validPlayers.length === 0 ? (
                <p className="dot-grid text-sm text-arena-muted py-10 px-6 text-center">
                  No new valid players found to add. All records were either duplicates, already in catalog, or had validation errors.
                </p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-sm">
                    <thead className="border-b-2 border-ink">
                      <tr className="kicker">
                        <th className="py-2.5 pr-3 font-semibold">Player ID</th>
                        <th className="py-2.5 pr-3 font-semibold">Name</th>
                        <th className="py-2.5 pr-3 font-semibold">Position</th>
                        <th className="py-2.5 pr-3 font-semibold">Nation</th>
                        <th className="py-2.5 pr-3 font-semibold">Age</th>
                        <th className="py-2.5 font-semibold text-right">Base Price</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-hairline-soft font-cond">
                      {report.validPlayers.slice(0, 100).map((p) => (
                        <tr key={p.id} className="hover:bg-arena-surface transition-colors">
                          <td className="py-2.5 pr-3 text-arena-muted tracking-[0.06em]">{p.id}</td>
                          <td className="py-2.5 pr-3 text-ink font-sans font-semibold">{p.name}</td>
                          <td className="py-2.5 pr-3">
                            <span className="inline-block px-2 py-0.5 rounded-full bg-ink text-white text-xs font-bold tracking-[0.1em]">
                              {p.primaryPosition}
                            </span>
                          </td>
                          <td className="py-2.5 pr-3 text-arena-muted uppercase">{p.nationality}</td>
                          <td className="py-2.5 pr-3 text-arena-muted">{p.age}</td>
                          <td className="py-2.5 text-right font-display text-lg text-arena-green">${p.basePrice}M</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  {report.validPlayers.length > 100 && (
                    <p className="kicker text-center py-3 border-t border-hairline-soft">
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
                <p className="dot-grid text-sm text-arena-muted py-10 px-6 text-center">
                  No existing players detected in this import batch.
                </p>
              ) : (
                <div className="space-y-3">
                  <p className="text-sm text-arena-muted">
                    The following player IDs already exist in the database and will be skipped to protect existing auction and match history:
                  </p>
                  <div className="flex flex-wrap gap-2 p-4 bg-arena-surface max-h-60 overflow-y-auto">
                    {report.existingIds.map((id) => (
                      <span
                        key={id}
                        className="px-3 py-1 rounded-full border border-hairline bg-canvas text-ink text-xs font-cond font-semibold tracking-[0.06em]"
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
                <p className="dot-grid font-cond text-base font-semibold uppercase tracking-[0.06em] text-arena-green py-10 px-6 text-center">
                  Zero syntax or validation errors found in this import batch!
                </p>
              ) : (
                <div className="overflow-x-auto border-l-4 border-arena-rose">
                  <table className="w-full text-left text-sm">
                    <thead className="border-b-2 border-arena-rose">
                      <tr className="kicker !text-arena-rose">
                        <th className="py-2.5 px-3 w-16 font-semibold">Row #</th>
                        <th className="py-2.5 px-3 w-40 font-semibold">Identifier</th>
                        <th className="py-2.5 px-3 font-semibold">Validation Errors</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-hairline-soft">
                      {report.errors.map((err, i) => (
                        <tr key={i} className="hover:bg-arena-rose/5 transition-colors align-top">
                          <td className="py-2.5 px-3 font-display text-lg text-arena-muted">{err.rowNumber}</td>
                          <td className="py-2.5 px-3 font-cond font-semibold text-ink">
                            {err.id || err.name || 'Unnamed Record'}
                          </td>
                          <td className="py-2.5 px-3 text-arena-rose">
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
        </section>
      )}

      {/* Guide & Rules Reference */}
      <section className="bg-arena-surface p-6 sm:p-8">
        <h3 className="kicker flex items-center gap-2 mb-5">
          <span className="inline-block w-6 h-[3px] bg-arena-green" />
          Import Guidelines & Safeguards
        </h3>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-x-10 text-sm text-arena-muted">
          <div className="ledger">
            <p className="py-3">
              <strong className="block font-cond text-base uppercase tracking-[0.06em] text-ink">Idempotent & Safe:</strong> Re-uploading the same file skips already existing player IDs without duplicating records or throwing errors.
            </p>
            <p className="py-3">
              <strong className="block font-cond text-base uppercase tracking-[0.06em] text-ink">Preserves History:</strong> Existing players, bids, squads, and auction lots are never modified or deleted during an import.
            </p>
            <p className="py-3">
              <strong className="block font-cond text-base uppercase tracking-[0.06em] text-ink">Atomicity:</strong> All validated new players are inserted inside an atomic database transaction. If any database write fails, the entire transaction rolls back.
            </p>
          </div>
          <div className="ledger">
            <p className="py-3">
              <strong className="block font-cond text-base uppercase tracking-[0.06em] text-ink">Ratings:</strong> Overall is the player&apos;s best position rating (at his Best Fit). Player views show it with five key stats for his position; the other stats feed the match engine.
            </p>
            <p className="py-3">
              <strong className="block font-cond text-base uppercase tracking-[0.06em] text-ink">Positions:</strong> GK, CB, LB, RB, DMF, CMF, AMF, LMF, RMF, LWF, RWF, SS, CF, each with its own rating column (40: cannot play there).
            </p>
            <p className="py-3">
              <strong className="block font-cond text-base uppercase tracking-[0.06em] text-ink">Base Price:</strong> One flat price per tier of overall rating: 108-110 $18M, 105-107 $12M, 101-104 $6.5M, 100 and below $2.5M.
            </p>
          </div>
        </div>
      </section>
    </div>
  );
}
