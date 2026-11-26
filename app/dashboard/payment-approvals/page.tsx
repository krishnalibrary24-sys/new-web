"use client";
import React, { useEffect, useState, useCallback } from "react";
import { createPortal } from "react-dom";
import { useRouter } from "next/navigation";
import { useBranch } from "@/components/branch-context";
import { supabase } from "@/lib/supabase";
import { formatDate } from "@/lib/utils";
import { getTemplate, parseTemplate, formatWhatsAppNumber } from "@/lib/whatsapp";
import {
  PaymentApprovalRequest,
  ApprovalStatus,
  fetchPaymentApprovalRequests,
  approvePaymentRequest,
  rejectPaymentRequest,
  reopenRejectedPaymentRequest,
  isCurrentUserAdmin,
} from "@/lib/payment-approvals";

export default function PaymentApprovalsPage() {
  const { activeBranch } = useBranch();
  const branchLabel = activeBranch === "namnakala" ? "Namnakala" : "Bengali Chowk";
  const router = useRouter();

  const [isAdmin, setIsAdmin] = useState<boolean | null>(null);
  const [requests, setRequests] = useState<PaymentApprovalRequest[]>([]);
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState<ApprovalStatus | "all">("pending");
  const [search, setSearch] = useState("");
  const [processingId, setProcessingId] = useState<string | null>(null);
  const [toast, setToast] = useState<{ type: "success" | "error"; text: string } | null>(null);

  // Reject Modal State
  const [rejectTarget, setRejectTarget] = useState<PaymentApprovalRequest | null>(null);
  const [rejectReason, setRejectReason] = useState("");

  // Post-Approval WhatsApp / Invoice Modal State
  const [postApprovalModal, setPostApprovalModal] = useState<{
    memberName: string;
    amount: number;
    invoiceId: string | null;
    phone: string;
    whatsappMessage: string | null;
  } | null>(null);

  useEffect(() => {
    if (!isCurrentUserAdmin()) {
      router.push("/dashboard");
    } else {
      setIsAdmin(true);
    }
  }, [router]);

  const showToast = (type: "success" | "error", text: string) => {
    setToast({ type, text });
    setTimeout(() => setToast(null), 4000);
  };

  const loadRequests = useCallback(async () => {
    setLoading(true);
    try {
      const data = await fetchPaymentApprovalRequests(activeBranch);
      setRequests(data);
    } catch (err: any) {
      showToast("error", err?.message || "Failed to load approval requests.");
    } finally {
      setLoading(false);
    }
  }, [activeBranch]);

  useEffect(() => {
    if (isAdmin) {
      loadRequests();
    }
  }, [isAdmin, loadRequests]);

  const handleApprove = async (req: PaymentApprovalRequest) => {
    if (
      !confirm(
        `Approve payment of ₹${req.amount.toLocaleString("en-IN")} for ${req.member_name} (${req.member_permanent_id})?\n\nThis will immediately update the student's status, expiry/dues, invoice, and revenue totals.`
      )
    ) {
      return;
    }

    setProcessingId(req.id);
    try {
      const { invoiceId, refreshedMember } = await approvePaymentRequest(req);
      await loadRequests();
      showToast("success", `Payment of ₹${req.amount.toLocaleString("en-IN")} approved for ${req.member_name}!`);

      // Prepare optional WhatsApp message if invoice was generated
      let whatsappMsg: string | null = null;
      const mobileClean = refreshedMember?.mobile ? formatWhatsAppNumber(refreshedMember.mobile) : "";
      if (invoiceId && refreshedMember) {
        try {
          const { data: targetInvoice } = await supabase
            .from("invoices")
            .select("*")
            .eq("id", invoiceId)
            .maybeSingle();

          if (targetInvoice) {
            const seatText = refreshedMember.seat_no || "Unreserved (No seat allotted)";
            const expiryDate = refreshedMember.subscription_end_date
              ? formatDate(refreshedMember.subscription_end_date)
              : "N/A";
            const statusText =
              targetInvoice.status === "paid"
                ? "✅ FULLY PAID"
                : targetInvoice.status === "partially_paid"
                ? "⚠️ PARTIALLY PAID (Dues Pending)"
                : "❌ UNPAID";
            let dueDateLine = "";
            if (targetInvoice.due_amount > 0 && targetInvoice.due_date) {
              dueDateLine = `📅 *Payment Due Date:* ${formatDate(targetInvoice.due_date)}\n`;
            }

            const { count: paymentCount } = await supabase
              .from("payments")
              .select("*", { count: "exact", head: true })
              .eq("member_id", refreshedMember.id);

            const isFirstPayment = (paymentCount || 0) <= 1;
            const templateKey =
              req.purpose === "collect_dues"
                ? "dues_receipt_msg"
                : isFirstPayment
                ? "welcome_msg"
                : "renew_msg";

            const templateStr = await getTemplate(templateKey);
            whatsappMsg = parseTemplate(templateStr, {
              name: refreshedMember.full_name || "",
              branch: branchLabel,
              seat: seatText,
              shift: refreshedMember.shift || "",
              expiry: expiryDate,
              total_amount: String(targetInvoice.total_amount ?? 0),
              paid_amount: req.purpose === "collect_dues" ? String(req.amount) : String(targetInvoice.paid_amount ?? 0),
              due_amount: String(targetInvoice.due_amount ?? 0),
              remaining_dues: String(refreshedMember.outstanding_dues ?? 0),
              due_date_line: dueDateLine,
              status: statusText,
              invoice_link: `${window.location.origin}/invoice?id=${targetInvoice.id}`,
            });
          }
        } catch (e) {
          console.warn("Could not prepare WhatsApp receipt template:", e);
        }
      }

      setPostApprovalModal({
        memberName: req.member_name,
        amount: req.amount,
        invoiceId,
        phone: mobileClean,
        whatsappMessage: whatsappMsg,
      });
    } catch (err: any) {
      showToast("error", err?.message || "Failed to approve payment.");
    } finally {
      setProcessingId(null);
    }
  };

  const handleConfirmReject = async () => {
    if (!rejectTarget) return;
    setProcessingId(rejectTarget.id);
    try {
      await rejectPaymentRequest(rejectTarget, rejectReason);
      setRejectTarget(null);
      setRejectReason("");
      await loadRequests();
      showToast("success", `Payment for ${rejectTarget.member_name} rejected. Student status unchanged.`);
    } catch (err: any) {
      showToast("error", err?.message || "Failed to reject payment.");
    } finally {
      setProcessingId(null);
    }
  };

  const handleReopen = async (req: PaymentApprovalRequest) => {
    if (
      !confirm(
        `Move rejected payment of ₹${req.amount.toLocaleString("en-IN")} for ${req.member_name} back to Pending Approval?`
      )
    ) {
      return;
    }
    setProcessingId(req.id);
    try {
      await reopenRejectedPaymentRequest(req);
      await loadRequests();
      showToast("success", `Payment for ${req.member_name} moved back to Pending Approval.`);
    } catch (err: any) {
      showToast("error", err?.message || "Failed to re-open payment.");
    } finally {
      setProcessingId(null);
    }
  };

  if (isAdmin === null) return null;

  const pendingList = requests.filter((r) => r.approval_status === "pending");
  const approvedList = requests.filter((r) => r.approval_status === "approved");
  const rejectedList = requests.filter((r) => r.approval_status === "rejected");

  const pendingTotal = pendingList.reduce((sum, r) => sum + (Number(r.amount) || 0), 0);
  const approvedTotal = approvedList.reduce((sum, r) => sum + (Number(r.amount) || 0), 0);
  const rejectedTotal = rejectedList.reduce((sum, r) => sum + (Number(r.amount) || 0), 0);

  const filteredRequests = requests.filter((r) => {
    const matchesTab = activeTab === "all" ? true : r.approval_status === activeTab;
    const q = search.toLowerCase().trim();
    const matchesSearch =
      !q ||
      r.member_name?.toLowerCase().includes(q) ||
      r.member_permanent_id?.toLowerCase().includes(q) ||
      (r.member_student_no && r.member_student_no.toLowerCase().includes(q)) ||
      r.member_mobile?.includes(q) ||
      r.submitted_by?.toLowerCase().includes(q);
    return matchesTab && matchesSearch;
  });

  const getPurposeLabel = (req: PaymentApprovalRequest) => {
    if (req.purpose === "loss_settlement") return { text: "Loss Settlement", cls: "bg-purple-100 text-purple-800 border-purple-200" };
    if (req.purpose === "collect_dues") return { text: "Dues Collection", cls: "bg-sky-100 text-sky-800 border-sky-200" };
    if (req.purpose === "dues") {
      return req.pay_later
        ? { text: "Pay Later Setup", cls: "bg-amber-100 text-amber-800 border-amber-200" }
        : { text: "Partial Payment", cls: "bg-orange-100 text-orange-800 border-orange-200" };
    }
    return { text: "Subscription Renewal", cls: "bg-blue-100 text-blue-800 border-blue-200" };
  };

  return (
    <div className="space-y-6 animate-fade-in">
      {/* Toast Notification */}
      {toast && (
        <div
          className={`fixed bottom-6 right-6 z-50 px-5 py-3.5 rounded-xl shadow-2xl flex items-center gap-3 border text-xs font-bold font-manrope animate-scale-in ${
            toast.type === "success"
              ? "bg-[#003178] text-white border-white/10"
              : "bg-red-600 text-white border-red-400/30"
          }`}
        >
          <span className="material-symbols-outlined text-base">
            {toast.type === "success" ? "check_circle" : "error"}
          </span>
          <span>{toast.text}</span>
        </div>
      )}

      {/* Header */}
      <div className="page-header flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
        <div>
          <h1 className="page-title flex items-center gap-2">
            <span className="material-symbols-outlined text-2xl text-primary">fact_check</span>
            Payment Approvals
          </h1>
          <p className="page-subtitle">
            Admin-only payment verification queue · Payments count & update student status only after approval · {branchLabel}
          </p>
        </div>

        <div className="flex items-center gap-2 w-full sm:w-auto">
          <div className="relative flex-1 sm:w-64">
            <span className="material-symbols-outlined absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 text-sm">
              search
            </span>
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search student, ID, mobile..."
              className="input-premium !py-2 !pl-9 !pr-4 !text-xs !rounded-xl w-full"
            />
          </div>
          <button
            onClick={loadRequests}
            disabled={loading}
            className="btn-ghost px-3 py-2 text-xs font-bold rounded-xl border border-slate-200 flex items-center gap-1.5 shrink-0"
          >
            <span className={`material-symbols-outlined text-base ${loading ? "animate-spin" : ""}`}>refresh</span>
            Refresh
          </button>
        </div>
      </div>

      {/* KPI Summary Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div
          onClick={() => setActiveTab("pending")}
          className="glass-pane-elevated cursor-pointer border-l-4 border-amber-500 p-5 flex items-center justify-between hover:shadow-md transition-all"
        >
          <div>
            <div className="text-[10px] uppercase font-bold tracking-wider text-slate-500">Pending Approval</div>
            <div className="text-2xl font-black text-amber-600 font-manrope mt-1">
              {pendingList.length} <span className="text-xs font-bold text-slate-500">requests</span>
            </div>
            <div className="text-xs font-bold text-slate-600 mt-0.5">₹{pendingTotal.toLocaleString("en-IN")} awaiting review</div>
          </div>
          <div className="w-11 h-11 rounded-xl bg-amber-100 text-amber-600 flex items-center justify-center">
            <span className="material-symbols-outlined text-2xl">pending_actions</span>
          </div>
        </div>

        <div
          onClick={() => setActiveTab("approved")}
          className="glass-pane-elevated cursor-pointer border-l-4 border-emerald-500 p-5 flex items-center justify-between hover:shadow-md transition-all"
        >
          <div>
            <div className="text-[10px] uppercase font-bold tracking-wider text-slate-500">Approved Payments</div>
            <div className="text-2xl font-black text-emerald-600 font-manrope mt-1">
              {approvedList.length} <span className="text-xs font-bold text-slate-500">approved</span>
            </div>
            <div className="text-xs font-bold text-slate-600 mt-0.5">₹{approvedTotal.toLocaleString("en-IN")} counted</div>
          </div>
          <div className="w-11 h-11 rounded-xl bg-emerald-100 text-emerald-600 flex items-center justify-center">
            <span className="material-symbols-outlined text-2xl">verified</span>
          </div>
        </div>

        <div
          onClick={() => setActiveTab("rejected")}
          className="glass-pane-elevated cursor-pointer border-l-4 border-red-500 p-5 flex items-center justify-between hover:shadow-md transition-all"
        >
          <div>
            <div className="text-[10px] uppercase font-bold tracking-wider text-slate-500">Rejected Payments</div>
            <div className="text-2xl font-black text-red-600 font-manrope mt-1">
              {rejectedList.length} <span className="text-xs font-bold text-slate-500">rejected</span>
            </div>
            <div className="text-xs font-bold text-slate-600 mt-0.5">₹{rejectedTotal.toLocaleString("en-IN")} not applied</div>
          </div>
          <div className="w-11 h-11 rounded-xl bg-red-100 text-red-600 flex items-center justify-center">
            <span className="material-symbols-outlined text-2xl">cancel</span>
          </div>
        </div>
      </div>

      {/* Filter Tabs */}
      <div className="flex flex-wrap gap-2">
        {(
          [
            { key: "pending", label: "Pending", count: pendingList.length, activeCls: "bg-amber-500 text-white border-amber-500" },
            { key: "approved", label: "Approved", count: approvedList.length, activeCls: "bg-emerald-600 text-white border-emerald-600" },
            { key: "rejected", label: "Rejected", count: rejectedList.length, activeCls: "bg-red-600 text-white border-red-600" },
            { key: "all", label: "All", count: requests.length, activeCls: "bg-[#003178] text-white border-[#003178]" },
          ] as const
        ).map((tab) => (
          <button
            key={tab.key}
            onClick={() => setActiveTab(tab.key)}
            className={`px-4 py-2 rounded-xl text-xs font-bold border transition-all flex items-center gap-2 ${
              activeTab === tab.key
                ? tab.activeCls
                : "bg-white text-slate-600 border-slate-200 hover:bg-slate-50"
            }`}
          >
            <span>{tab.label}</span>
            <span
              className={`px-1.5 py-0.5 rounded-full text-[10px] font-black ${
                activeTab === tab.key ? "bg-white/20 text-white" : "bg-slate-100 text-slate-700"
              }`}
            >
              {tab.count}
            </span>
          </button>
        ))}
      </div>

      {/* Requests List */}
      <div className="space-y-3">
        {loading ? (
          <div className="glass-pane-elevated p-12 flex items-center justify-center gap-3 text-slate-500 text-sm">
            <span className="material-symbols-outlined animate-spin text-primary">progress_activity</span>
            Loading payment requests...
          </div>
        ) : filteredRequests.length === 0 ? (
          <div className="glass-pane-elevated p-12 text-center">
            <span className="material-symbols-outlined text-4xl text-slate-300 mb-2">inbox</span>
            <div className="text-sm font-bold text-slate-700">No {activeTab === "all" ? "" : activeTab} payment requests</div>
            <div className="text-xs text-slate-500 mt-1">
              When staff or admin submits a payment, it will appear here for verification.
            </div>
          </div>
        ) : (
          filteredRequests.map((req) => {
            const purposeBadge = getPurposeLabel(req);
            const isBusy = processingId === req.id;

            return (
              <div
                key={req.id}
                className={`glass-pane-elevated p-5 border-l-4 transition-all ${
                  req.approval_status === "pending"
                    ? "border-amber-500"
                    : req.approval_status === "approved"
                    ? "border-emerald-500"
                    : "border-red-500"
                }`}
              >
                <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                  {/* Left: Student & Payment Info */}
                  <div className="space-y-2 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-base font-black text-slate-900 font-manrope">
                        {req.member_name}
                      </span>
                      <span className="px-2 py-0.5 rounded-md bg-slate-100 border border-slate-200 text-[10px] font-bold text-slate-700">
                        {req.member_permanent_id}
                        {req.member_student_no ? ` · #${req.member_student_no}` : ""}
                      </span>
                      {req.member_seat_no && (
                        <span className="px-2 py-0.5 rounded-md bg-indigo-50 border border-indigo-200 text-[10px] font-bold text-indigo-700">
                          Seat {req.member_seat_no}
                        </span>
                      )}
                      <span className={`px-2 py-0.5 rounded-md border text-[10px] font-bold ${purposeBadge.cls}`}>
                        {purposeBadge.text}
                      </span>

                      {/* Approval Status Badge */}
                      {req.approval_status === "pending" && (
                        <span className="px-2.5 py-0.5 rounded-full bg-amber-100 text-amber-800 border border-amber-300 text-[10px] font-black uppercase tracking-wider flex items-center gap-1">
                          <span className="w-1.5 h-1.5 rounded-full bg-amber-500 animate-pulse" />
                          Pending Approval
                        </span>
                      )}
                      {req.approval_status === "approved" && (
                        <span className="px-2.5 py-0.5 rounded-full bg-emerald-100 text-emerald-800 border border-emerald-300 text-[10px] font-black uppercase tracking-wider flex items-center gap-1">
                          <span className="material-symbols-outlined text-[12px]">check_circle</span>
                          Approved
                        </span>
                      )}
                      {req.approval_status === "rejected" && (
                        <span className="px-2.5 py-0.5 rounded-full bg-red-100 text-red-800 border border-red-300 text-[10px] font-black uppercase tracking-wider flex items-center gap-1">
                          <span className="material-symbols-outlined text-[12px]">cancel</span>
                          Rejected
                        </span>
                      )}
                    </div>

                    {/* Financial & Plan Details Grid */}
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-1 text-xs">
                      <div className="bg-slate-50 border border-slate-200/80 rounded-xl px-3 py-2">
                        <div className="text-[10px] uppercase font-bold text-slate-400">Amount Paid</div>
                        <div className="text-sm font-black text-emerald-700">
                          ₹{(Number(req.amount) || 0).toLocaleString("en-IN")}
                        </div>
                        {req.calculated_total > 0 && req.calculated_total !== req.amount && (
                          <div className="text-[10px] text-slate-500">
                            of ₹{req.calculated_total.toLocaleString("en-IN")} total
                          </div>
                        )}
                      </div>

                      <div className="bg-slate-50 border border-slate-200/80 rounded-xl px-3 py-2">
                        <div className="text-[10px] uppercase font-bold text-slate-400">Mode & Date</div>
                        <div className="font-bold text-slate-800">{req.pay_later ? "Pay Later" : req.payment_mode}</div>
                        <div className="text-[10px] text-slate-500">{formatDate(req.paid_at)}</div>
                        {req.payment_mode === "Split" && (
                          <div className="text-[10px] text-slate-500">
                            Cash ₹{req.cash_amount} + Online ₹{req.online_amount}
                          </div>
                        )}
                      </div>

                      <div className="bg-slate-50 border border-slate-200/80 rounded-xl px-3 py-2">
                        <div className="text-[10px] uppercase font-bold text-slate-400">Validity / Duration</div>
                        <div className="font-bold text-slate-800">
                          {req.expiry_date ? `Till ${formatDate(req.expiry_date)}` : req.duration_str || "—"}
                        </div>
                        {req.due_date && (req.pay_later || req.calculated_total > req.amount) && (
                          <div className="text-[10px] text-amber-700 font-semibold">
                            Due: {formatDate(req.due_date)}
                          </div>
                        )}
                      </div>

                      <div className="bg-slate-50 border border-slate-200/80 rounded-xl px-3 py-2">
                        <div className="text-[10px] uppercase font-bold text-slate-400">Submitted By</div>
                        <div className="font-bold text-slate-800 truncate">{req.submitted_by}</div>
                        <div className="text-[10px] text-slate-500">
                          {new Date(req.submitted_at).toLocaleString("en-IN", {
                            day: "2-digit",
                            month: "short",
                            hour: "2-digit",
                            minute: "2-digit",
                          })}
                        </div>
                      </div>
                    </div>

                    {/* Notes & Rejection / Reopen Metadata */}
                    {req.notes && (
                      <div className="text-[11px] text-slate-600 bg-slate-50/70 border border-slate-200/60 rounded-lg px-3 py-1.5">
                        <span className="font-bold text-slate-700">Notes: </span>
                        {req.notes}
                      </div>
                    )}

                    {req.approval_status === "rejected" && req.rejection_reason && (
                      <div className="text-[11px] text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-1.5 flex items-center gap-1.5">
                        <span className="material-symbols-outlined text-sm">info</span>
                        <span>
                          <strong>Rejection Reason:</strong> {req.rejection_reason}
                          {req.reviewed_by ? ` (by ${req.reviewed_by})` : ""}
                        </span>
                      </div>
                    )}

                    {req.reopened_by && req.approval_status === "pending" && (
                      <div className="text-[11px] text-blue-700 bg-blue-50 border border-blue-200 rounded-lg px-3 py-1.5 flex items-center gap-1.5">
                        <span className="material-symbols-outlined text-sm">replay</span>
                        <span>Re-opened for approval by {req.reopened_by}</span>
                      </div>
                    )}

                    {req.approval_status === "approved" && req.reviewed_by && (
                      <div className="text-[11px] text-emerald-700">
                        Approved by <strong>{req.reviewed_by}</strong>
                        {req.reviewed_at
                          ? ` on ${new Date(req.reviewed_at).toLocaleString("en-IN", {
                              day: "2-digit",
                              month: "short",
                              year: "numeric",
                              hour: "2-digit",
                              minute: "2-digit",
                            })}`
                          : ""}
                      </div>
                    )}
                  </div>

                  {/* Right: Admin Actions */}
                  <div className="flex flex-row lg:flex-col gap-2 shrink-0 min-w-[170px]">
                    {req.approval_status === "pending" && (
                      <>
                        <button
                          disabled={isBusy}
                          onClick={() => handleApprove(req)}
                          className="flex-1 btn-primary !bg-emerald-600 hover:!bg-emerald-700 !text-white px-4 py-2.5 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 shadow-sm disabled:opacity-50"
                        >
                          <span className="material-symbols-outlined text-base">
                            {isBusy ? "progress_activity" : "check_circle"}
                          </span>
                          Approve Payment
                        </button>
                        <button
                          disabled={isBusy}
                          onClick={() => {
                            setRejectTarget(req);
                            setRejectReason("");
                          }}
                          className="flex-1 px-4 py-2.5 rounded-xl text-xs font-bold border border-red-300 bg-red-50 text-red-700 hover:bg-red-100 flex items-center justify-center gap-1.5 transition-all disabled:opacity-50"
                        >
                          <span className="material-symbols-outlined text-base">cancel</span>
                          Reject
                        </button>
                      </>
                    )}

                    {req.approval_status === "rejected" && (
                      <>
                        <button
                          disabled={isBusy}
                          onClick={() => handleReopen(req)}
                          className="flex-1 px-4 py-2.5 rounded-xl text-xs font-bold border border-amber-300 bg-amber-50 text-amber-800 hover:bg-amber-100 flex items-center justify-center gap-1.5 transition-all disabled:opacity-50"
                        >
                          <span className="material-symbols-outlined text-base">replay</span>
                          Re-open for Approval
                        </button>
                        <button
                          disabled={isBusy}
                          onClick={() => handleApprove(req)}
                          className="flex-1 btn-primary !bg-emerald-600 hover:!bg-emerald-700 !text-white px-4 py-2.5 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 shadow-sm disabled:opacity-50"
                        >
                          <span className="material-symbols-outlined text-base">check_circle</span>
                          Approve Now
                        </button>
                      </>
                    )}

                    {req.approval_status === "approved" && req.approved_invoice_id && (
                      <button
                        onClick={() => window.open(`/invoice?id=${req.approved_invoice_id}`, "_blank")}
                        className="px-4 py-2.5 rounded-xl text-xs font-bold border border-primary/30 bg-primary/5 text-primary hover:bg-primary/10 flex items-center justify-center gap-1.5 transition-all"
                      >
                        <span className="material-symbols-outlined text-base">receipt_long</span>
                        View Invoice
                      </button>
                    )}
                  </div>
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* Reject Reason Modal */}
      {rejectTarget &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            className="fixed inset-0 z-[10000] bg-slate-900/70 backdrop-blur-md flex items-center justify-center p-4 dashboard-light-theme"
            onClick={() => !processingId && setRejectTarget(null)}
          >
            <div
              className="bg-white rounded-3xl w-full max-w-md overflow-hidden shadow-2xl border border-red-200 animate-scale-in"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="px-6 py-4 bg-red-50 border-b border-red-100 flex items-center justify-between">
                <h3 className="text-sm font-black text-red-800 font-manrope flex items-center gap-2">
                  <span className="material-symbols-outlined text-red-600">cancel</span>
                  Reject Payment Request
                </h3>
                <button
                  disabled={!!processingId}
                  onClick={() => setRejectTarget(null)}
                  className="text-slate-400 hover:text-slate-700 p-1"
                >
                  <span className="material-symbols-outlined">close</span>
                </button>
              </div>
              <div className="p-6 space-y-4">
                <div className="bg-slate-50 border border-slate-200 rounded-xl p-3 text-xs">
                  <div className="font-bold text-slate-800">{rejectTarget.member_name} ({rejectTarget.member_permanent_id})</div>
                  <div className="text-slate-600 mt-0.5">
                    Amount: <strong>₹{rejectTarget.amount.toLocaleString("en-IN")}</strong> · Mode: {rejectTarget.payment_mode}
                  </div>
                </div>
                <div>
                  <label className="text-[10px] uppercase font-bold text-slate-600 block mb-1.5">
                    Reason for Rejection (Optional)
                  </label>
                  <textarea
                    rows={3}
                    value={rejectReason}
                    onChange={(e) => setRejectReason(e.target.value)}
                    placeholder="e.g. Payment not received in bank/UPI, wrong amount entered..."
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-xs text-slate-800 focus:outline-none focus:border-red-400"
                  />
                </div>
                <p className="text-[11px] text-slate-500">
                  Rejecting this payment ensures the student&apos;s subscription will <strong>not</strong> be renewed and revenue totals will remain unchanged. You can re-open it later if needed.
                </p>
              </div>
              <div className="px-6 py-4 bg-slate-50 border-t border-slate-100 flex justify-end gap-2">
                <button
                  disabled={!!processingId}
                  onClick={() => setRejectTarget(null)}
                  className="px-4 py-2 text-xs font-bold text-slate-600 border border-slate-200 rounded-xl hover:bg-slate-100"
                >
                  Cancel
                </button>
                <button
                  disabled={!!processingId}
                  onClick={handleConfirmReject}
                  className="px-5 py-2 text-xs font-bold text-white bg-red-600 hover:bg-red-700 rounded-xl flex items-center gap-1.5 disabled:opacity-50"
                >
                  <span className="material-symbols-outlined text-sm">cancel</span>
                  Confirm Reject
                </button>
              </div>
            </div>
          </div>,
          document.body
        )}

      {/* Post-Approval Success / Receipt Modal */}
      {postApprovalModal &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            className="fixed inset-0 z-[10000] bg-slate-900/70 backdrop-blur-md flex items-center justify-center p-4 dashboard-light-theme"
            onClick={() => setPostApprovalModal(null)}
          >
            <div
              className="bg-white rounded-3xl w-full max-w-md overflow-hidden shadow-2xl border border-emerald-200 animate-scale-in"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="px-6 py-4 bg-emerald-50 border-b border-emerald-100 flex items-center justify-between">
                <h3 className="text-sm font-black text-emerald-800 font-manrope flex items-center gap-2">
                  <span className="material-symbols-outlined text-emerald-600">verified</span>
                  Payment Approved Successfully!
                </h3>
                <button
                  onClick={() => setPostApprovalModal(null)}
                  className="text-slate-400 hover:text-slate-700 p-1"
                >
                  <span className="material-symbols-outlined">close</span>
                </button>
              </div>
              <div className="p-6 space-y-4 text-xs text-slate-600">
                <p>
                  Payment of <strong className="text-emerald-700">₹{postApprovalModal.amount.toLocaleString("en-IN")}</strong> for{" "}
                  <strong className="text-slate-900">{postApprovalModal.memberName}</strong> has been approved and applied to the student&apos;s account and library revenue.
                </p>
                <div className="flex flex-col sm:flex-row gap-2 pt-2">
                  {postApprovalModal.invoiceId && (
                    <button
                      onClick={() => window.open(`/invoice?id=${postApprovalModal.invoiceId}`, "_blank")}
                      className="flex-1 btn-primary px-4 py-2.5 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5"
                    >
                      <span className="material-symbols-outlined text-base">receipt_long</span>
                      Print Invoice
                    </button>
                  )}
                  {postApprovalModal.phone && postApprovalModal.whatsappMessage && (
                    <button
                      onClick={() => {
                        window.open(
                          `https://wa.me/${postApprovalModal.phone}?text=${encodeURIComponent(postApprovalModal.whatsappMessage!)}`,
                          "_blank"
                        );
                      }}
                      className="flex-1 bg-emerald-600 hover:bg-emerald-700 text-white px-4 py-2.5 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5"
                    >
                      <span className="material-symbols-outlined text-base">chat</span>
                      Send WhatsApp
                    </button>
                  )}
                </div>
              </div>
              <div className="px-6 py-3 bg-slate-50 border-t border-slate-100 flex justify-end">
                <button
                  onClick={() => setPostApprovalModal(null)}
                  className="px-4 py-2 text-xs font-bold text-slate-600 border border-slate-200 rounded-xl hover:bg-slate-100"
                >
                  Done
                </button>
              </div>
            </div>
          </div>,
          document.body
        )}
    </div>
  );
}
