import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Loader2, Tv, Wifi, X } from 'lucide-react';
import { apiRequest } from '../../lib/api.ts';
import { getTodayISTClient } from '../../lib/format.ts';
import type { CustomerRecord } from '../../lib/types.ts';
import { ConfirmDialog } from '../ui/ConfirmDialog.tsx';

interface WorkerOption {
  id: string;
  name: string;
  username: string;
  role: string;
}

interface CustomerFormModalProps {
  customer: CustomerRecord | null;
  workers: WorkerOption[];
  onClose: () => void;
  onSaved: () => void;
}

export function CustomerFormModal({
  customer,
  workers,
  onClose,
  onSaved,
}: CustomerFormModalProps) {
  const initialRegDate = customer?.registrationDate || getTodayISTClient();
  const [name, setName] = useState(customer?.name ?? '');
  const [mobile, setMobile] = useState(customer?.mobile ?? '');
  const [alternateMobile, setAlternateMobile] = useState(customer?.alternateMobile ?? '');
  const [area, setArea] = useState(customer?.area ?? '');
  const [address, setAddress] = useState(customer?.address ?? '');
  const [registrationDate, setRegistrationDate] = useState(initialRegDate);
  const [isActive, setIsActive] = useState(customer?.isActive ?? true);
  const [assignedWorkerId, setAssignedWorkerId] = useState(customer?.assignedWorkerId ?? '');
  const [notes, setNotes] = useState(customer?.notes ?? '');

  // Cable TV fields
  const [cableEnabled, setCableEnabled] = useState(Boolean(customer?.cable));
  const [stbNumber, setStbNumber] = useState(customer?.cable?.stbNumber ?? '');
  const [connectionNumber, setConnectionNumber] = useState(customer?.cable?.connectionNumber ?? '');
  const initialCableMonthly =
    customer?.cable?.monthlyCharge !== null && customer?.cable?.monthlyCharge !== undefined
      ? String(customer.cable.monthlyCharge)
      : '';
  const [cableMonthly, setCableMonthly] = useState(initialCableMonthly);
  const [cableActive, setCableActive] = useState(customer?.cable?.isActive ?? true);
  const [cableNextDue, setCableNextDue] = useState(customer?.cable?.nextDueDate ?? '');

  // Internet Broadband fields
  const [internetEnabled, setInternetEnabled] = useState(Boolean(customer?.internet));
  const [broadbandUsername, setBroadbandUsername] = useState(
    customer?.internet?.broadbandUsername ?? '',
  );
  const [planName, setPlanName] = useState(customer?.internet?.planName ?? '');
  const [speed, setSpeed] = useState(customer?.internet?.speed ?? '');
  const initialInternetMonthly =
    customer?.internet?.monthlyCharge !== null && customer?.internet?.monthlyCharge !== undefined
      ? String(customer.internet.monthlyCharge)
      : '';
  const [internetMonthly, setInternetMonthly] = useState(initialInternetMonthly);
  const [internetActive, setInternetActive] = useState(customer?.internet?.isActive ?? true);
  const [internetNextDue, setInternetNextDue] = useState(customer?.internet?.nextDueDate ?? '');

  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [confirmDiscardOpen, setConfirmDiscardOpen] = useState(false);

  const isDirty = useMemo(() => {
    return (
      name !== (customer?.name ?? '') ||
      mobile !== (customer?.mobile ?? '') ||
      alternateMobile !== (customer?.alternateMobile ?? '') ||
      area !== (customer?.area ?? '') ||
      address !== (customer?.address ?? '') ||
      registrationDate !== initialRegDate ||
      isActive !== (customer?.isActive ?? true) ||
      assignedWorkerId !== (customer?.assignedWorkerId ?? '') ||
      notes !== (customer?.notes ?? '') ||
      cableEnabled !== Boolean(customer?.cable) ||
      stbNumber !== (customer?.cable?.stbNumber ?? '') ||
      connectionNumber !== (customer?.cable?.connectionNumber ?? '') ||
      cableMonthly !== initialCableMonthly ||
      cableActive !== (customer?.cable?.isActive ?? true) ||
      cableNextDue !== (customer?.cable?.nextDueDate ?? '') ||
      internetEnabled !== Boolean(customer?.internet) ||
      broadbandUsername !== (customer?.internet?.broadbandUsername ?? '') ||
      planName !== (customer?.internet?.planName ?? '') ||
      speed !== (customer?.internet?.speed ?? '') ||
      internetMonthly !== initialInternetMonthly ||
      internetActive !== (customer?.internet?.isActive ?? true) ||
      internetNextDue !== (customer?.internet?.nextDueDate ?? '')
    );
  }, [
    name,
    mobile,
    alternateMobile,
    area,
    address,
    registrationDate,
    initialRegDate,
    isActive,
    assignedWorkerId,
    notes,
    cableEnabled,
    stbNumber,
    connectionNumber,
    cableMonthly,
    initialCableMonthly,
    cableActive,
    cableNextDue,
    internetEnabled,
    broadbandUsername,
    planName,
    speed,
    internetMonthly,
    initialInternetMonthly,
    internetActive,
    internetNextDue,
    customer,
  ]);

  const requestClose = useCallback(() => {
    if (saving) return;
    if (isDirty) {
      setConfirmDiscardOpen(true);
    } else {
      onClose();
    }
  }, [saving, isDirty, onClose]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !confirmDiscardOpen) {
        requestClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [confirmDiscardOpen, requestClose]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (!name.trim()) {
      setError('Customer name is required.');
      return;
    }

    if (!cableEnabled && !internetEnabled) {
      setError('Enable at least Cable TV or Internet Broadband service.');
      return;
    }

    setSaving(true);
    try {
      const payload = {
        name: name.trim(),
        mobile: mobile.trim() || null,
        alternateMobile: alternateMobile.trim() || null,
        area: area.trim() || null,
        address: address.trim() || null,
        registrationDate,
        isActive,
        assignedWorkerId: assignedWorkerId || null,
        notes: notes.trim() || null,
        cable: {
          enabled: cableEnabled,
          stbNumber: stbNumber.trim() || null,
          connectionNumber: connectionNumber.trim() || null,
          monthlyCharge: cableMonthly.trim() !== '' ? Number(cableMonthly) : null,
          isActive: cableActive,
          nextDueDate: cableNextDue.trim() || null,
        },
        internet: {
          enabled: internetEnabled,
          broadbandUsername: broadbandUsername.trim() || null,
          planName: planName.trim() || null,
          speed: speed.trim() || null,
          monthlyCharge: internetMonthly.trim() !== '' ? Number(internetMonthly) : null,
          isActive: internetActive,
          nextDueDate: internetNextDue.trim() || null,
        },
      };

      if (customer) {
        await apiRequest(`/api/customers/${customer.id}`, {
          method: 'PATCH',
          body: JSON.stringify(payload),
        });
      } else {
        await apiRequest('/api/customers', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
      }

      onSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save customer.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <div
        role="dialog"
        aria-modal="true"
        aria-label={customer ? 'Edit Customer' : 'Add New Customer'}
        className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4 overflow-y-auto"
        onClick={requestClose}
      >
        <div
          className="w-full max-w-2xl bg-white rounded-t-2xl sm:rounded-2xl border border-slate-200 shadow-2xl overflow-hidden cablenet-modal-enter"
          onClick={(e) => e.stopPropagation()}
        >
          <div className="px-5 sm:px-6 py-4 border-b border-slate-200 flex items-center justify-between gap-4 bg-slate-50/70">
            <div>
              <h2 className="text-base sm:text-lg font-display font-semibold text-slate-900">
                {customer ? `Edit Customer (${customer.customerCode})` : 'Add New Customer'}
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                One permanent customer code links separate Cable TV and Internet Broadband service records.
              </p>
            </div>
            <button
              type="button"
              onClick={requestClose}
              aria-label="Close form"
              className="p-2 text-slate-500 hover:text-slate-900 rounded-lg hover:bg-slate-200/60"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <form onSubmit={handleSubmit} className="p-5 sm:p-6 space-y-6 max-h-[82vh] overflow-y-auto">
            {error && (
              <div className="p-3.5 rounded-xl bg-rose-50 border border-rose-200 text-sm text-rose-800">
                {error}
              </div>
            )}

            {/* Common Details */}
            <div className="space-y-4">
              <h3 className="text-sm font-display font-semibold text-slate-900">Common Customer Details</h3>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Customer Name *</label>
                  <input
                    type="text"
                    required
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    className="w-full min-h-[42px] px-3 py-2 text-sm border border-slate-300 rounded-xl"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Area</label>
                  <input
                    type="text"
                    value={area}
                    onChange={(e) => setArea(e.target.value)}
                    placeholder="e.g. SPN, AKS, NN"
                    className="w-full min-h-[42px] px-3 py-2 text-sm border border-slate-300 rounded-xl"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Mobile Number</label>
                  <input
                    type="tel"
                    value={mobile}
                    onChange={(e) => setMobile(e.target.value)}
                    placeholder="10-digit mobile"
                    className="w-full min-h-[42px] px-3 py-2 text-sm border border-slate-300 rounded-xl"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Alternate Mobile</label>
                  <input
                    type="tel"
                    value={alternateMobile}
                    onChange={(e) => setAlternateMobile(e.target.value)}
                    className="w-full min-h-[42px] px-3 py-2 text-sm border border-slate-300 rounded-xl"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Registration Date</label>
                  <input
                    type="date"
                    value={registrationDate}
                    onChange={(e) => setRegistrationDate(e.target.value)}
                    className="w-full min-h-[42px] px-3 py-2 text-sm border border-slate-300 rounded-xl"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Assigned Worker</label>
                  <select
                    value={assignedWorkerId}
                    onChange={(e) => setAssignedWorkerId(e.target.value)}
                    className="w-full min-h-[42px] px-3 py-2 text-sm border border-slate-300 rounded-xl bg-white"
                  >
                    <option value="">Unassigned (All Workers)</option>
                    {workers.map((w) => (
                      <option key={w.id} value={w.id}>
                        {w.name} ({w.role})
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Full Address</label>
                  <input
                    type="text"
                    value={address}
                    onChange={(e) => setAddress(e.target.value)}
                    className="w-full min-h-[42px] px-3 py-2 text-sm border border-slate-300 rounded-xl"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Status</label>
                  <select
                    value={isActive ? 'active' : 'inactive'}
                    onChange={(e) => setIsActive(e.target.value === 'active')}
                    className="w-full min-h-[42px] px-3 py-2 text-sm border border-slate-300 rounded-xl bg-white"
                  >
                    <option value="active">Active</option>
                    <option value="inactive">Deactive</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Notes</label>
                <input
                  type="text"
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  className="w-full min-h-[42px] px-3 py-2 text-sm border border-slate-300 rounded-xl"
                />
              </div>
            </div>

            {/* Cable TV Section (Blue) */}
            <div className="border border-blue-200 rounded-xl p-4 bg-blue-50/40 space-y-4">
              <div className="flex items-center justify-between gap-4">
                <label className="flex items-center gap-2.5 text-sm font-semibold text-blue-900 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={cableEnabled}
                    onChange={(e) => setCableEnabled(e.target.checked)}
                    className="w-4 h-4 rounded text-blue-600"
                  />
                  <Tv className="w-4 h-4 text-blue-600" />
                  Cable TV Service
                </label>
                {cableEnabled && (
                  <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={cableActive}
                      onChange={(e) => setCableActive(e.target.checked)}
                      className="w-3.5 h-3.5 rounded text-blue-600"
                    />
                    Active Connection
                  </label>
                )}
              </div>

              {cableEnabled && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">STB / Box Number</label>
                    <input
                      type="text"
                      value={stbNumber}
                      onChange={(e) => setStbNumber(e.target.value)}
                      className="w-full min-h-[42px] px-3 py-2 text-sm font-mono bg-white border border-slate-300 rounded-xl"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Connection Number</label>
                    <input
                      type="text"
                      value={connectionNumber}
                      onChange={(e) => setConnectionNumber(e.target.value)}
                      className="w-full min-h-[42px] px-3 py-2 text-sm font-mono bg-white border border-slate-300 rounded-xl"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Monthly Cable Bill (₹)</label>
                    <input
                      type="number"
                      min="0"
                      step="0.01"
                      value={cableMonthly}
                      onChange={(e) => setCableMonthly(e.target.value)}
                      placeholder="e.g. 300"
                      className="w-full min-h-[42px] px-3 py-2 text-sm font-mono bg-white border border-slate-300 rounded-xl"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Next Cable Due Date</label>
                    <input
                      type="date"
                      value={cableNextDue}
                      onChange={(e) => setCableNextDue(e.target.value)}
                      className="w-full min-h-[42px] px-3 py-2 text-sm bg-white border border-slate-300 rounded-xl"
                    />
                  </div>
                </div>
              )}
            </div>

            {/* Internet Broadband Section (Green) */}
            <div className="border border-emerald-200 rounded-xl p-4 bg-emerald-50/40 space-y-4">
              <div className="flex items-center justify-between gap-4">
                <label className="flex items-center gap-2.5 text-sm font-semibold text-emerald-900 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={internetEnabled}
                    onChange={(e) => setInternetEnabled(e.target.checked)}
                    className="w-4 h-4 rounded text-emerald-600"
                  />
                  <Wifi className="w-4 h-4 text-emerald-600" />
                  Internet Broadband Service
                </label>
                {internetEnabled && (
                  <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={internetActive}
                      onChange={(e) => setInternetActive(e.target.checked)}
                      className="w-3.5 h-3.5 rounded text-emerald-600"
                    />
                    Active Connection
                  </label>
                )}
              </div>

              {internetEnabled && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Broadband Username</label>
                    <input
                      type="text"
                      value={broadbandUsername}
                      onChange={(e) => setBroadbandUsername(e.target.value)}
                      className="w-full min-h-[42px] px-3 py-2 text-sm font-mono bg-white border border-slate-300 rounded-xl"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Internet Plan</label>
                    <input
                      type="text"
                      value={planName}
                      onChange={(e) => setPlanName(e.target.value)}
                      placeholder="e.g. Unlimited 500"
                      className="w-full min-h-[42px] px-3 py-2 text-sm bg-white border border-slate-300 rounded-xl"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Speed</label>
                    <input
                      type="text"
                      value={speed}
                      onChange={(e) => setSpeed(e.target.value)}
                      placeholder="e.g. 50 Mbps"
                      className="w-full min-h-[42px] px-3 py-2 text-sm bg-white border border-slate-300 rounded-xl"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Monthly Internet Bill (₹)</label>
                    <input
                      type="number"
                      min="0"
                      step="0.01"
                      value={internetMonthly}
                      onChange={(e) => setInternetMonthly(e.target.value)}
                      placeholder="e.g. 500"
                      className="w-full min-h-[42px] px-3 py-2 text-sm font-mono bg-white border border-slate-300 rounded-xl"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Next Internet Due Date</label>
                    <input
                      type="date"
                      value={internetNextDue}
                      onChange={(e) => setInternetNextDue(e.target.value)}
                      className="w-full min-h-[42px] px-3 py-2 text-sm bg-white border border-slate-300 rounded-xl"
                    />
                  </div>
                </div>
              )}
            </div>

            <div className="pt-4 border-t border-slate-200 flex items-center justify-end gap-3">
              <button
                type="button"
                onClick={requestClose}
                className="min-h-[42px] px-4 py-2 text-sm font-medium text-slate-700 border border-slate-300 rounded-xl hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving}
                className="min-h-[42px] inline-flex items-center justify-center gap-2 px-5 py-2 text-sm font-semibold text-white bg-[#091836] rounded-xl hover:bg-[#0f2552] disabled:opacity-60 transition-all active:scale-[0.99]"
              >
                {saving && <Loader2 className="w-4 h-4 animate-spin" />}
                {saving ? 'Saving...' : customer ? 'Save Changes' : 'Create Customer'}
              </button>
            </div>
          </form>
        </div>
      </div>

      <ConfirmDialog
        open={confirmDiscardOpen}
        title="Discard unsaved changes?"
        description="You have unsaved customer edits. Closing now will discard those changes."
        confirmLabel="Discard Changes"
        cancelLabel="Keep Editing"
        variant="warning"
        onConfirm={onClose}
        onCancel={() => setConfirmDiscardOpen(false)}
      />
    </>
  );
}
