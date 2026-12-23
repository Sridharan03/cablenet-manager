import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Database,
  Download,
  FileSpreadsheet,
  MessageCircle,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Upload,
  UserPlus,
} from 'lucide-react';
import { apiRequest } from '../../lib/api.ts';
import {
  getBusinessWhatsappNumber,
  setActiveBusinessWhatsappNumber,
  formatDateTimeIST,
  formatINR,
} from '../../lib/format.ts';
import type {
  AuthUser,
  ImportPreviewItem,
  SystemStatusResponse,
  WhatsappTemplateRecord,
} from '../../lib/types.ts';
import { useToast } from '../ui/ToastProvider.tsx';

interface WorkerRecord {
  id: string;
  username: string;
  name: string;
  role: 'OWNER' | 'WORKER';
  phone: string | null;
  isActive: boolean;
}

interface SettingsViewProps {
  user: AuthUser;
  templates: WhatsappTemplateRecord[];
  autoPreviewAttached?: boolean;
  onAutoPreviewConsumed?: () => void;
  onRefreshAll: () => void;
}

async function fileToBase64(file: File): Promise<string> {
  const buf = await file.arrayBuffer();
  const bytes = new Uint8Array(buf);
  let binary = '';
  for (let i = 0; i < bytes.byteLength; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

export function SettingsView({
  user,
  templates,
  autoPreviewAttached,
  onAutoPreviewConsumed,
  onRefreshAll,
}: SettingsViewProps) {
  const isOwner = user.role === 'OWNER';
  const [tab, setTab] = useState<'import' | 'workers' | 'whatsapp' | 'database'>(
    isOwner ? 'import' : 'whatsapp',
  );

  // Import state
  const [importStatus, setImportStatus] = useState<{
    initialImportCompleted: boolean;
    hasAttachedSheets: boolean;
  } | null>(null);
  const [cableFile, setCableFile] = useState<File | null>(null);
  const [internetFile, setInternetFile] = useState<File | null>(null);
  const [cableSheetUrl, setCableSheetUrl] = useState('');
  const [internetSheetUrl, setInternetSheetUrl] = useState('');
  const [previewRows, setPreviewRows] = useState<ImportPreviewItem[] | null>(null);
  const [previewStats, setPreviewStats] = useState<{
    cableRowsCount: number;
    internetRowsCount: number;
    mergedCount: number;
    warningCount: number;
    errorCount: number;
    duplicateExistingCount: number;
  } | null>(null);
  const [previewFilter, setPreviewFilter] = useState<'ALL' | 'WARNINGS' | 'MERGED'>('ALL');
  const [importLoading, setImportLoading] = useState(false);
  const [importConfirming, setImportConfirming] = useState(false);
  const [importMsg, setImportMsg] = useState<string | null>(null);
  const [importErr, setImportErr] = useState<string | null>(null);

  // Workers state
  const [workers, setWorkers] = useState<WorkerRecord[]>([]);
  const [newName, setNewName] = useState('');
  const [newUsername, setNewUsername] = useState('');
  const [newPhone, setNewPhone] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [newRole, setNewRole] = useState<'WORKER' | 'OWNER'>('WORKER');
  const [workerErr, setWorkerErr] = useState<string | null>(null);
  const [workerMsg, setWorkerMsg] = useState<string | null>(null);

  // WhatsApp templates state
  const { showToast } = useToast();
  const [editingTemplates, setEditingTemplates] = useState<Record<string, { title: string; body: string }>>({});
  const [tplMsg, setTplMsg] = useState<string | null>(null);
  const [whatsappNumber, setWhatsappNumber] = useState(getBusinessWhatsappNumber());
  const [waSaving, setWaSaving] = useState(false);
  const [waErr, setWaErr] = useState<string | null>(null);
  const [waMsg, setWaMsg] = useState<string | null>(null);

  // Database monitoring & backups state
  const [sysStatus, setSysStatus] = useState<SystemStatusResponse | null>(null);
  const [sysLoading, setSysLoading] = useState(false);
  const [sysErr, setSysErr] = useState<string | null>(null);
  const [sysMsg, setSysMsg] = useState<string | null>(null);
  const [restoreTargetId, setRestoreTargetId] = useState<string | null>(null);
  const [restoreConfirmText, setRestoreConfirmText] = useState('');

  const loadImportStatus = async () => {
    try {
      const res = await apiRequest<{ initialImportCompleted: boolean; hasAttachedSheets: boolean }>(
        '/api/import/status',
      );
      setImportStatus(res);
    } catch {
      // ignore
    }
  };

  const loadWorkers = async () => {
    try {
      const res = await apiRequest<{ users: WorkerRecord[] }>('/api/auth/users');
      setWorkers(res.users);
    } catch {
      // ignore
    }
  };

  const loadSystemStatus = async () => {
    if (!isOwner) return;
    setSysLoading(true);
    setSysErr(null);
    try {
      const res = await apiRequest<SystemStatusResponse>('/api/system/status');
      setSysStatus(res);
    } catch (err) {
      setSysErr(err instanceof Error ? err.message : 'Failed to load database status.');
    } finally {
      setSysLoading(false);
    }
  };

  const loadWhatsappSettings = async () => {
    try {
      const res = await apiRequest<{ businessWhatsappNumber: string }>('/api/whatsapp/settings');
      setWhatsappNumber(res.businessWhatsappNumber);
      setActiveBusinessWhatsappNumber(res.businessWhatsappNumber);
    } catch {
      // keep default number if endpoint unavailable
    }
  };

  useEffect(() => {
    loadImportStatus();
    loadWhatsappSettings();
    if (isOwner) {
      loadWorkers();
      loadSystemStatus();
    }
  }, [isOwner]);

  useEffect(() => {
    if (autoPreviewAttached && isOwner) {
      setTab('import');
      handlePreviewImport(true);
      onAutoPreviewConsumed?.();
    }
  }, [autoPreviewAttached, isOwner]);

  useEffect(() => {
    const map: Record<string, { title: string; body: string }> = {};
    for (const t of templates) {
      map[t.key] = { title: t.title, body: t.body };
    }
    setEditingTemplates(map);
  }, [templates]);

  const handlePreviewImport = async (useAttachedSheets = false) => {
    setImportErr(null);
    setImportMsg(null);
    setImportLoading(true);
    try {
      const payload: Record<string, unknown> = { useAttachedSheets };
      if (!useAttachedSheets) {
        if (cableFile) {
          payload.cableFileBase64 = await fileToBase64(cableFile);
          payload.cableFileName = cableFile.name;
        } else if (cableSheetUrl.trim()) {
          payload.cableSheetUrl = cableSheetUrl.trim();
        }
        if (internetFile) {
          payload.internetFileBase64 = await fileToBase64(internetFile);
          payload.internetFileName = internetFile.name;
        } else if (internetSheetUrl.trim()) {
          payload.internetSheetUrl = internetSheetUrl.trim();
        }
      }

      const res = await apiRequest<{
        stats: NonNullable<typeof previewStats>;
        preview: ImportPreviewItem[];
      }>('/api/import/preview', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      setPreviewStats(res.stats);
      setPreviewRows(res.preview);
    } catch (err) {
      setImportErr(err instanceof Error ? err.message : 'Failed to preview customer sheets.');
    } finally {
      setImportLoading(false);
    }
  };

  const handleConfirmImport = async () => {
    if (!previewRows) return;
    setImportErr(null);
    setImportMsg(null);
    setImportConfirming(true);
    try {
      const res = await apiRequest<{ importedCount: number; skippedDuplicates: number }>(
        '/api/import/confirm',
        {
          method: 'POST',
          body: JSON.stringify({
            rows: previewRows.map((r) => ({
              name: r.name,
              mobile: r.mobile,
              area: r.area,
              include: r.include,
              cable: r.cable
                ? {
                    stbNumber: r.cable.stbNumber,
                    monthlyCharge: r.cable.monthlyCharge,
                    isActive: r.cable.isActive,
                    initialPaidNote: r.cable.initialPaidNote,
                  }
                : null,
              internet: r.internet
                ? {
                    monthlyCharge: r.internet.monthlyCharge,
                    isActive: r.internet.isActive,
                    initialPaidNote: r.internet.initialPaidNote,
                  }
                : null,
            })),
          }),
        },
      );
      setImportMsg(
        `Saved ${res.importedCount} customers permanently into PostgreSQL (${res.skippedDuplicates} duplicates skipped).`,
      );
      setPreviewRows(null);
      setPreviewStats(null);
      await loadImportStatus();
      onRefreshAll();
    } catch (err) {
      setImportErr(err instanceof Error ? err.message : 'Import confirmation failed.');
    } finally {
      setImportConfirming(false);
    }
  };

  const handleCreateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    setWorkerErr(null);
    setWorkerMsg(null);
    try {
      await apiRequest('/api/auth/users', {
        method: 'POST',
        body: JSON.stringify({
          name: newName,
          username: newUsername,
          phone: newPhone || null,
          password: newPassword,
          role: newRole,
        }),
      });
      setNewName('');
      setNewUsername('');
      setNewPhone('');
      setNewPassword('');
      setWorkerMsg('Team account created.');
      await loadWorkers();
    } catch (err) {
      setWorkerErr(err instanceof Error ? err.message : 'Failed to create account.');
    }
  };

  const handleToggleUserActive = async (w: WorkerRecord) => {
    setWorkerErr(null);
    try {
      await apiRequest(`/api/auth/users/${w.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ isActive: !w.isActive }),
      });
      await loadWorkers();
    } catch (err) {
      setWorkerErr(err instanceof Error ? err.message : 'Failed to update account.');
    }
  };

  const handleSaveWhatsappNumber = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isOwner) return;
    setWaErr(null);
    setWaMsg(null);
    setWaSaving(true);
    try {
      const res = await apiRequest<{ businessWhatsappNumber: string }>('/api/whatsapp/settings', {
        method: 'PUT',
        body: JSON.stringify({ businessWhatsappNumber: whatsappNumber }),
      });
      setWhatsappNumber(res.businessWhatsappNumber);
      setActiveBusinessWhatsappNumber(res.businessWhatsappNumber);
      setWaMsg(`Business WhatsApp number updated to ${res.businessWhatsappNumber}.`);
      showToast({
        title: 'WhatsApp number saved',
        description: `Fallback business number is now ${res.businessWhatsappNumber}.`,
        variant: 'success',
      });
    } catch (err) {
      setWaErr(err instanceof Error ? err.message : 'Failed to update WhatsApp number.');
    } finally {
      setWaSaving(false);
    }
  };

  const handleSaveTemplate = async (key: string) => {
    const val = editingTemplates[key];
    if (!val) return;
    setTplMsg(null);
    try {
      await apiRequest(`/api/whatsapp/templates/${key}`, {
        method: 'PUT',
        body: JSON.stringify(val),
      });
      setTplMsg(`Saved template "${val.title}".`);
      onRefreshAll();
    } catch (err) {
      setTplMsg(err instanceof Error ? err.message : 'Failed to save template.');
    }
  };

  const handleRunHealthCheck = async () => {
    setSysErr(null);
    setSysMsg(null);
    try {
      await apiRequest('/api/system/health-check', { method: 'POST' });
      setSysMsg('Database health check verified and logged.');
      await loadSystemStatus();
    } catch (err) {
      setSysErr(err instanceof Error ? err.message : 'Health check failed.');
    }
  };

  const handleCreateBackup = async () => {
    setSysErr(null);
    setSysMsg(null);
    try {
      await apiRequest('/api/system/backups', {
        method: 'POST',
        body: JSON.stringify({ notes: 'Manual owner backup' }),
      });
      setSysMsg('Verified database backup snapshot saved.');
      await loadSystemStatus();
    } catch (err) {
      setSysErr(err instanceof Error ? err.message : 'Backup failed.');
    }
  };

  const handleRestoreBackup = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!restoreTargetId) return;
    setSysErr(null);
    setSysMsg(null);
    try {
      await apiRequest(`/api/system/backups/${restoreTargetId}/restore`, {
        method: 'POST',
        body: JSON.stringify({ confirmation: restoreConfirmText }),
      });
      setRestoreTargetId(null);
      setRestoreConfirmText('');
      setSysMsg('Database restored successfully from verified snapshot.');
      await loadSystemStatus();
      onRefreshAll();
    } catch (err) {
      setSysErr(err instanceof Error ? err.message : 'Restore failed.');
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-200/70 rounded-xl w-full sm:w-fit">
        {isOwner && (
          <button
            type="button"
            onClick={() => setTab('import')}
            className={`min-h-[38px] px-3.5 py-1.5 text-xs font-semibold rounded-lg transition-all duration-150 ${
              tab === 'import' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Data Import
          </button>
        )}
        {isOwner && (
          <button
            type="button"
            onClick={() => setTab('workers')}
            className={`min-h-[38px] px-3.5 py-1.5 text-xs font-semibold rounded-lg transition-all duration-150 ${
              tab === 'workers' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Team Accounts
          </button>
        )}
        <button
          type="button"
          onClick={() => setTab('whatsapp')}
          className={`min-h-[38px] px-3.5 py-1.5 text-xs font-semibold rounded-lg transition-all duration-150 ${
            tab === 'whatsapp' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          WhatsApp
        </button>
        {isOwner && (
          <button
            type="button"
            onClick={() => setTab('database')}
            className={`min-h-[38px] px-3.5 py-1.5 text-xs font-semibold rounded-lg transition-all duration-150 ${
              tab === 'database' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Backups &amp; DB
          </button>
        )}
      </div>

      {/* 1. One-Time Initial Excel / Google Sheets Import */}
      {tab === 'import' && isOwner && (
        <div className="space-y-4">
          <div className="bg-white border border-slate-200/90 rounded-xl p-6 space-y-5 shadow-[0_1px_3px_rgba(15,23,42,0.04)]">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-semibold text-slate-900 flex items-center gap-2">
                  <FileSpreadsheet className="w-4 h-4 text-blue-600" />
                  One-Time Initial Customer Data Import
                </h2>
                <p className="text-xs text-slate-500 mt-1">
                  Import your Cable TV and Internet Broadband spreadsheets once into PostgreSQL. After import, manage all customers directly here without sheet synchronization.
                </p>
              </div>
              {importStatus?.initialImportCompleted && (
                <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-700 whitespace-nowrap">
                  <CheckCircle2 className="w-4 h-4" />
                  Initial Import Completed
                </span>
              )}
            </div>

            {importErr && (
              <div className="p-3.5 rounded-lg bg-rose-50 border border-rose-200 text-sm text-rose-800">
                {importErr}
              </div>
            )}
            {importMsg && (
              <div className="p-3.5 rounded-lg bg-emerald-50 border border-emerald-200 text-sm text-emerald-800">
                {importMsg}
              </div>
            )}

            {importStatus?.hasAttachedSheets && (
              <div className="p-4 rounded-xl bg-blue-50/70 border border-blue-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="text-xs text-blue-950">
                  <p className="font-semibold">Attached Customer Sheets Detected</p>
                  <p className="mt-0.5 text-blue-800">
                    Your uploaded Cable TV (<code className="font-mono">cable_34ebba98</code>) and Internet (<code className="font-mono">internet_084b7539</code>) files are ready to preview and import safely.
                  </p>
                </div>
                <button
                  type="button"
                  disabled={importLoading}
                  onClick={() => handlePreviewImport(true)}
                  className="px-4 py-2 text-xs font-semibold text-white bg-blue-600 rounded-lg hover:bg-blue-700 whitespace-nowrap shrink-0"
                >
                  {importLoading ? 'Analyzing...' : 'Preview Attached Sheets'}
                </button>
              </div>
            )}

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-2">
              <div className="border border-blue-200 rounded-xl p-4 space-y-3">
                <p className="text-sm font-semibold text-blue-900">Cable TV Sheet (Excel / CSV / Google Sheets)</p>
                <input
                  type="file"
                  accept=".csv,.xlsx,.xls"
                  onChange={(e) => setCableFile(e.target.files?.[0] ?? null)}
                  className="block w-full text-xs text-slate-600 file:mr-3 file:py-1.5 file:px-3 file:rounded-lg file:border-0 file:bg-blue-50 file:text-blue-700 file:font-semibold"
                />
                <input
                  type="url"
                  value={cableSheetUrl}
                  onChange={(e) => setCableSheetUrl(e.target.value)}
                  placeholder="Or paste public Google Sheets URL..."
                  className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
                />
              </div>

              <div className="border border-emerald-200 rounded-xl p-4 space-y-3">
                <p className="text-sm font-semibold text-emerald-900">Internet Broadband Sheet (Excel / CSV / Google Sheets)</p>
                <input
                  type="file"
                  accept=".csv,.xlsx,.xls"
                  onChange={(e) => setInternetFile(e.target.files?.[0] ?? null)}
                  className="block w-full text-xs text-slate-600 file:mr-3 file:py-1.5 file:px-3 file:rounded-lg file:border-0 file:bg-emerald-50 file:text-emerald-700 file:font-semibold"
                />
                <input
                  type="url"
                  value={internetSheetUrl}
                  onChange={(e) => setInternetSheetUrl(e.target.value)}
                  placeholder="Or paste public Google Sheets URL..."
                  className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
                />
              </div>
            </div>

            <button
              type="button"
              disabled={importLoading}
              onClick={() => handlePreviewImport(false)}
              className="inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold text-white bg-slate-900 rounded-lg hover:bg-slate-800 disabled:opacity-60"
            >
              <Upload className="w-4 h-4" />
              {importLoading ? 'Generating Preview...' : 'Preview Uploaded / Linked Sheets'}
            </button>
          </div>

          {previewRows && previewStats && (
            <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
              <div className="p-5 border-b border-slate-200 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                <div className="space-y-1">
                  <h3 className="text-sm font-semibold text-slate-900">
                    Import Preview ({previewRows.length} Unique Customer Records)
                  </h3>
                  <p className="text-xs text-slate-600">
                    Cable rows: {previewStats.cableRowsCount} · Internet rows: {previewStats.internetRowsCount} · Merged Cable+Internet: {previewStats.mergedCount} · Warnings: {previewStats.warningCount} · Existing duplicates skipped by default: {previewStats.duplicateExistingCount}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <select
                    value={previewFilter}
                    onChange={(e) =>
                      setPreviewFilter(e.target.value as 'ALL' | 'WARNINGS' | 'MERGED')
                    }
                    className="px-3 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="ALL">All Rows ({previewRows.length})</option>
                    <option value="MERGED">Merged Cable + Internet ({previewStats.mergedCount})</option>
                    <option value="WARNINGS">Warnings / Duplicates ({previewStats.warningCount})</option>
                  </select>

                  <button
                    type="button"
                    disabled={importConfirming}
                    onClick={handleConfirmImport}
                    className="px-4 py-2 text-xs font-semibold text-white bg-emerald-600 rounded-lg hover:bg-emerald-700 disabled:opacity-60"
                  >
                    {importConfirming
                      ? 'Importing to PostgreSQL...'
                      : `Confirm & Save ${previewRows.filter((r) => r.include).length} Customers`}
                  </button>
                </div>
              </div>

              <div className="table-scroll overflow-x-auto max-h-[55vh]">
                <table className="w-full text-left border-collapse text-xs">
                  <thead className="sticky top-0 bg-slate-50 border-b border-slate-200 text-slate-700">
                    <tr>
                      <th className="py-2.5 px-3 font-semibold">Import</th>
                      <th className="py-2.5 px-3 font-semibold">Code</th>
                      <th className="py-2.5 px-3 font-semibold">Name</th>
                      <th className="py-2.5 px-3 font-semibold">Area</th>
                      <th className="py-2.5 px-3 font-semibold">Mobile</th>
                      <th className="py-2.5 px-3 font-semibold text-blue-800">Cable STB / Fee</th>
                      <th className="py-2.5 px-3 font-semibold text-emerald-800">Internet Fee</th>
                      <th className="py-2.5 px-3 font-semibold">Match / Warnings</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {previewRows
                      .filter((r) => {
                        if (previewFilter === 'MERGED') return r.matchType === 'MERGED_CABLE_INTERNET';
                        if (previewFilter === 'WARNINGS') return r.warnings.length > 0 || r.errors.length > 0;
                        return true;
                      })
                      .map((row) => (
                        <tr key={row.tempId} className={row.errors.length > 0 ? 'bg-rose-50/40' : ''}>
                          <td className="py-2 px-3">
                            <input
                              type="checkbox"
                              checked={row.include}
                              disabled={row.errors.length > 0}
                              onChange={(e) =>
                                setPreviewRows((prev) =>
                                  prev
                                    ? prev.map((p) =>
                                        p.tempId === row.tempId
                                          ? { ...p, include: e.target.checked }
                                          : p,
                                      )
                                    : null,
                                )
                              }
                            />
                          </td>
                          <td className="py-2 px-3 font-mono">{row.proposedCode}</td>
                          <td className="py-2 px-3 font-medium text-slate-900">{row.name}</td>
                          <td className="py-2 px-3">{row.area || '—'}</td>
                          <td className="py-2 px-3 font-mono">{row.mobile || '—'}</td>
                          <td className="py-2 px-3 font-mono text-blue-800">
                            {row.cable
                              ? `${row.cable.stbNumber || 'No STB'} · ${
                                  row.cable.isActive
                                    ? row.cable.monthlyCharge !== null
                                      ? formatINR(row.cable.monthlyCharge)
                                      : row.cable.initialPaidNote
                                        ? 'Paid (Blank fee)'
                                        : 'Blank'
                                    : 'Deactive (DA)'
                                }`
                              : '—'}
                          </td>
                          <td className="py-2 px-3 font-mono text-emerald-800">
                            {row.internet
                              ? row.internet.isActive
                                ? row.internet.monthlyCharge !== null
                                  ? formatINR(row.internet.monthlyCharge)
                                  : row.internet.initialPaidNote
                                    ? 'Paid (Blank fee)'
                                    : 'Blank'
                                : 'Deactive'
                              : '—'}
                          </td>
                          <td className="py-2 px-3 max-w-xs">
                            {row.matchReason && (
                              <div className="text-blue-700 font-medium">{row.matchReason}</div>
                            )}
                            {row.warnings.map((w, idx) => (
                              <div key={idx} className="text-amber-700">
                                {w}
                              </div>
                            ))}
                            {row.errors.map((err, idx) => (
                              <div key={idx} className="text-rose-700 font-semibold">
                                {err}
                              </div>
                            ))}
                          </td>
                        </tr>
                      ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}

      {/* 2. Workers & Users */}
      {tab === 'workers' && isOwner && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <form
            onSubmit={handleCreateUser}
            className="bg-white border border-slate-200 rounded-xl p-5 space-y-4 h-fit"
          >
            <div className="flex items-center gap-2">
              <UserPlus className="w-4 h-4 text-slate-700" />
              <h2 className="text-sm font-semibold text-slate-900">Create Worker / Owner Account</h2>
            </div>

            {workerErr && (
              <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-800">
                {workerErr}
              </div>
            )}
            {workerMsg && (
              <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-800">
                {workerMsg}
              </div>
            )}

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Full Name *</label>
              <input
                type="text"
                required
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Username *</label>
              <input
                type="text"
                required
                value={newUsername}
                onChange={(e) => setNewUsername(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Role</label>
                <select
                  value={newRole}
                  onChange={(e) => setNewRole(e.target.value as 'WORKER' | 'OWNER')}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                >
                  <option value="WORKER">Worker</option>
                  <option value="OWNER">Owner</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Mobile</label>
                <input
                  type="tel"
                  value={newPhone}
                  onChange={(e) => setNewPhone(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Password (min 6 chars) *</label>
              <input
                type="password"
                required
                minLength={6}
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>

            <button
              type="submit"
              className="w-full py-2 text-sm font-semibold text-white bg-slate-900 rounded-lg hover:bg-slate-800"
            >
              Create Account
            </button>
          </form>

          <div className="lg:col-span-2 bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200">
              <h2 className="text-sm font-semibold text-slate-900">Team Accounts</h2>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs sm:text-sm">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-700">
                  <tr>
                    <th className="py-2.5 px-3.5 font-semibold">Name</th>
                    <th className="py-2.5 px-3.5 font-semibold">Username</th>
                    <th className="py-2.5 px-3.5 font-semibold">Role</th>
                    <th className="py-2.5 px-3.5 font-semibold">Mobile</th>
                    <th className="py-2.5 px-3.5 font-semibold">Status</th>
                    <th className="py-2.5 px-3.5 font-semibold">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {workers.map((w) => (
                    <tr key={w.id}>
                      <td className="py-2.5 px-3.5 font-medium">{w.name}</td>
                      <td className="py-2.5 px-3.5 font-mono text-xs">{w.username}</td>
                      <td className="py-2.5 px-3.5 text-xs font-semibold">{w.role}</td>
                      <td className="py-2.5 px-3.5 font-mono text-xs">{w.phone || '—'}</td>
                      <td className="py-2.5 px-3.5 text-xs font-semibold">
                        {w.isActive ? (
                          <span className="text-emerald-700">Active</span>
                        ) : (
                          <span className="text-slate-400">Disabled</span>
                        )}
                      </td>
                      <td className="py-2.5 px-3.5">
                        {w.id !== user.id && (
                          <button
                            type="button"
                            onClick={() => handleToggleUserActive(w)}
                            className="text-xs font-medium text-blue-700 hover:underline"
                          >
                            {w.isActive ? 'Disable' : 'Enable'}
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* 3. WhatsApp Templates */}
      {tab === 'whatsapp' && (
        <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-5">
          <div>
            <h2 className="text-base font-semibold text-slate-900 flex items-center gap-2">
              <MessageCircle className="w-4 h-4 text-emerald-600" />
              Manual WhatsApp Click-to-Chat Templates
            </h2>
            <p className="text-xs text-slate-500 mt-1">
              Messages always open in WhatsApp for manual review before sending. Placeholders: <code className="font-mono">{'{name}'}</code>, <code className="font-mono">{'{code}'}</code>, <code className="font-mono">{'{service}'}</code>, <code className="font-mono">{'{pending}'}</code>, <code className="font-mono">{'{amount}'}</code>, <code className="font-mono">{'{receipt}'}</code>, <code className="font-mono">{'{date}'}</code>, <code className="font-mono">{'{dueDate}'}</code>, <code className="font-mono">{'{monthlyCharge}'}</code>.
            </p>
          </div>

          <form
            onSubmit={handleSaveWhatsappNumber}
            className="rounded-xl border border-emerald-200 bg-emerald-50/50 p-4 space-y-3"
          >
            <div className="flex flex-col sm:flex-row sm:items-end gap-3">
              <div className="flex-1 max-w-xs">
                <label
                  htmlFor="business-whatsapp-input"
                  className="block text-xs font-semibold text-emerald-950 mb-1"
                >
                  Business WhatsApp Number (Fallback)
                </label>
                <div className="flex items-center">
                  <span className="min-h-[40px] px-2.5 inline-flex items-center rounded-l-lg border border-r-0 border-emerald-200 bg-white text-xs font-mono text-slate-500">
                    +91
                  </span>
                  <input
                    id="business-whatsapp-input"
                    type="tel"
                    inputMode="numeric"
                    maxLength={12}
                    readOnly={!isOwner}
                    value={whatsappNumber}
                    onChange={(e) => setWhatsappNumber(e.target.value)}
                    placeholder="8907358175"
                    className="w-full min-h-[40px] px-3 py-2 text-sm font-mono font-semibold text-slate-900 bg-white border border-emerald-200 rounded-r-lg focus:outline-none focus:border-emerald-500 read-only:bg-slate-50 read-only:text-slate-600"
                  />
                </div>
              </div>
              {isOwner && (
                <button
                  type="submit"
                  disabled={waSaving}
                  className="min-h-[40px] px-4 py-2 text-xs font-semibold text-white bg-emerald-700 rounded-lg hover:bg-emerald-800 disabled:opacity-60 shrink-0 self-start sm:self-auto"
                >
                  {waSaving ? 'Saving...' : 'Save Number'}
                </button>
              )}
            </div>
            <p className="text-[11px] text-emerald-900/80">
              {isOwner
                ? 'Used whenever a customer does not have a valid 10-digit WhatsApp mobile number saved. Changes apply immediately for Owner and Workers.'
                : 'Managed by Owner. Used automatically when a customer has no saved mobile number.'}
            </p>
            {waErr && (
              <p className="text-xs font-medium text-rose-700">{waErr}</p>
            )}
            {waMsg && (
              <p className="text-xs font-medium text-emerald-800">{waMsg}</p>
            )}
          </form>

          {tplMsg && (
            <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-800">
              {tplMsg}
            </div>
          )}

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {templates.map((t) => {
              const draft = editingTemplates[t.key] ?? { title: t.title, body: t.body };
              return (
                <div key={t.key} className="border border-slate-200 rounded-xl p-4 space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="text-sm font-semibold text-slate-900">{draft.title}</span>
                    <span className="text-[11px] font-mono text-slate-400">{t.key}</span>
                  </div>
                  <textarea
                    rows={4}
                    readOnly={!isOwner}
                    value={draft.body}
                    onChange={(e) =>
                      setEditingTemplates((prev) => ({
                        ...prev,
                        [t.key]: { ...draft, body: e.target.value },
                      }))
                    }
                    className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
                  />
                  {isOwner && (
                    <button
                      type="button"
                      onClick={() => handleSaveTemplate(t.key)}
                      className="px-3.5 py-1.5 text-xs font-semibold text-white bg-slate-900 rounded-lg hover:bg-slate-800"
                    >
                      Save Template
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* 4. Owner-Only Database Monitoring & Backups */}
      {tab === 'database' && isOwner && (
        <div className="space-y-6">
          {sysErr && (
            <div className="p-3.5 rounded-lg bg-rose-50 border border-rose-200 text-sm text-rose-800">
              {sysErr}
            </div>
          )}
          {sysMsg && (
            <div className="p-3.5 rounded-lg bg-emerald-50 border border-emerald-200 text-sm text-emerald-800">
              {sysMsg}
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
            <div className="bg-white border border-slate-200 rounded-xl p-4">
              <p className="text-xs text-slate-500">Database Status</p>
              <p className="text-base font-semibold mt-1.5 text-emerald-700 flex items-center gap-1.5">
                <Database className="w-4 h-4" />
                {sysLoading ? 'Checking...' : sysStatus?.connectionStatus ?? 'Unknown'}
              </p>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-4">
              <p className="text-xs text-slate-500">Actual Customers</p>
              <p className="text-lg font-mono font-bold mt-1 tabular-nums">
                {sysStatus ? sysStatus.customerCount : '—'}
              </p>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-4">
              <p className="text-xs text-slate-500">Actual Payments</p>
              <p className="text-lg font-mono font-bold mt-1 tabular-nums">
                {sysStatus ? sysStatus.paymentCount : '—'}
              </p>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-4">
              <p className="text-xs text-slate-500">Latest Health Check</p>
              <p className="text-xs font-medium mt-1.5 text-slate-800">
                {formatDateTimeIST(sysStatus?.latestSuccessfulCheck)}
              </p>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-4">
              <p className="text-xs text-slate-500">Latest Verified Backup</p>
              <p className="text-xs font-medium mt-1.5 text-slate-800">
                {sysStatus?.latestVerifiedBackup
                  ? formatDateTimeIST(sysStatus.latestVerifiedBackup.createdAt)
                  : 'None yet'}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={handleRunHealthCheck}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-slate-800 bg-white border border-slate-300 rounded-lg hover:bg-slate-50"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              Run Health Check
            </button>
            <button
              type="button"
              onClick={handleCreateBackup}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-slate-900 rounded-lg hover:bg-slate-800"
            >
              <ShieldCheck className="w-3.5 h-3.5" />
              Create Verified Backup Now
            </button>
          </div>

          {/* Backups Table */}
          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200">
              <h3 className="text-sm font-semibold text-slate-900">
                Verified Database Backups (Automatic &amp; Manual)
              </h3>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs sm:text-sm">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-700">
                  <tr>
                    <th className="py-2.5 px-3.5 font-semibold">Created</th>
                    <th className="py-2.5 px-3.5 font-semibold">Type</th>
                    <th className="py-2.5 px-3.5 font-semibold text-right">Customers</th>
                    <th className="py-2.5 px-3.5 font-semibold text-right">Payments</th>
                    <th className="py-2.5 px-3.5 font-semibold text-right">Bills</th>
                    <th className="py-2.5 px-3.5 font-semibold">Notes</th>
                    <th className="py-2.5 px-3.5 font-semibold">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {sysStatus?.backups.map((b) => (
                    <tr key={b.id}>
                      <td className="py-2.5 px-3.5 whitespace-nowrap text-xs">
                        {formatDateTimeIST(b.createdAt)}
                      </td>
                      <td className="py-2.5 px-3.5 text-xs font-semibold">{b.backupType}</td>
                      <td className="py-2.5 px-3.5 text-right font-mono tabular-nums">{b.customerCount}</td>
                      <td className="py-2.5 px-3.5 text-right font-mono tabular-nums">{b.paymentCount}</td>
                      <td className="py-2.5 px-3.5 text-right font-mono tabular-nums">{b.billCount}</td>
                      <td className="py-2.5 px-3.5 text-xs text-slate-600">{b.notes || '—'}</td>
                      <td className="py-2.5 px-3.5 whitespace-nowrap">
                        <div className="inline-flex items-center gap-3 text-xs">
                          <a
                            href={`/api/system/backups/${b.id}/download`}
                            className="inline-flex items-center gap-1 text-blue-700 hover:underline font-medium"
                          >
                            <Download className="w-3.5 h-3.5" />
                            JSON
                          </a>
                          <button
                            type="button"
                            onClick={() => setRestoreTargetId(b.id)}
                            className="inline-flex items-center gap-1 text-rose-700 hover:underline font-medium"
                          >
                            <RotateCcw className="w-3.5 h-3.5" />
                            Restore
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                  {(!sysStatus || sysStatus.backups.length === 0) && (
                    <tr>
                      <td colSpan={7} className="py-8 text-center text-slate-500">
                        No backups recorded yet.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* Recent Errors */}
          {sysStatus && sysStatus.recentErrors.length > 0 && (
            <div className="bg-white border border-rose-200 rounded-xl overflow-hidden">
              <div className="px-5 py-3.5 border-b border-rose-200 bg-rose-50/50">
                <h3 className="text-sm font-semibold text-rose-900">Recent Database Errors</h3>
              </div>
              <div className="divide-y divide-rose-100 text-xs">
                {sysStatus.recentErrors.map((e) => (
                  <div key={e.id} className="px-5 py-3 flex justify-between gap-4">
                    <span className="text-rose-800">{e.message}</span>
                    <span className="text-slate-500 whitespace-nowrap">
                      {formatDateTimeIST(e.checkedAt)}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Restore Confirmation Modal */}
          {restoreTargetId && (
            <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4">
              <form
                onSubmit={handleRestoreBackup}
                className="w-full max-w-md bg-white rounded-xl border border-slate-200 p-6 space-y-4 shadow-xl"
              >
                <div className="flex items-start gap-3">
                  <AlertTriangle className="w-5 h-5 text-rose-600 shrink-0 mt-0.5" />
                  <div>
                    <h3 className="text-base font-semibold text-slate-900">
                      Confirm Database Restoration
                    </h3>
                    <p className="text-xs text-slate-600 mt-1">
                      Warning: Restoring a backup replaces current customers, bills, and payments with the selected snapshot. This cannot be undone without another backup.
                    </p>
                  </div>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Type <code className="font-mono font-bold">RESTORE BACKUP</code> to confirm
                  </label>
                  <input
                    type="text"
                    required
                    value={restoreConfirmText}
                    onChange={(e) => setRestoreConfirmText(e.target.value)}
                    placeholder="RESTORE BACKUP"
                    className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
                  />
                </div>
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setRestoreTargetId(null);
                      setRestoreConfirmText('');
                    }}
                    className="px-4 py-2 text-sm border border-slate-300 rounded-lg"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    className="px-4 py-2 text-sm font-semibold text-white bg-rose-600 rounded-lg hover:bg-rose-700"
                  >
                    Restore Snapshot
                  </button>
                </div>
              </form>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
