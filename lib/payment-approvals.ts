import { supabase } from "@/lib/supabase";
import { logActivity } from "@/lib/activity";
import { formatDate, formatStaffLoginLabel } from "@/lib/utils";

export type ApprovalStatus = "pending" | "approved" | "rejected";
export type PaymentRequestSource = "record_payment" | "inline_renew" | "loss_settlement";

export interface PaymentApprovalRequest {
  id: string;
  branch: string;
  member_id: string;
  member_name: string;
  member_permanent_id: string;
  member_student_no?: string | null;
  member_mobile?: string;
  member_seat_no?: string | null;
  source: PaymentRequestSource;
  purpose: "renewal" | "dues" | "collect_dues" | "loss_settlement";
  amount: number;
  calculated_total: number;
  payment_mode: string;
  cash_amount: number;
  online_amount: number;
  paid_at: string;
  notes: string;

  // Renewal / Dues details
  joining_date?: string;
  expiry_date?: string | null;
  duration_type?: "Months" | "Days";
  duration_str?: string;
  base_price?: number;
  discount?: number;
  shift?: string;
  pay_later?: boolean;
  due_date?: string | null;

  // Loss settlement details
  reactivate_member?: boolean;

  // Previous subscription snapshot (before this payment)
  previous_joining_date?: string | null;
  previous_expiry_date?: string | null;

  // Snapshot / Metadata
  submitted_by: string;
  submitted_by_role: string;
  submitted_at: string;

  // Approval lifecycle
  approval_status: ApprovalStatus;
  reviewed_by?: string | null;
  reviewed_at?: string | null;
  rejection_reason?: string | null;
  reopened_by?: string | null;
  reopened_at?: string | null;
  approved_invoice_id?: string | null;
}

const SETTINGS_DESC = "payment_approval_request";
const KEY_PREFIX = "pay_req_";

function generateRequestId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `${KEY_PREFIX}${crypto.randomUUID()}`;
  }
  return `${KEY_PREFIX}${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}

export function isCurrentUserAdmin(): boolean {
  if (typeof window === "undefined") return false;
  const role = localStorage.getItem("krishna_role") || "";
  const staffId = (localStorage.getItem("krishna_staff_id") || "").toUpperCase();
  return role === "admin" && !staffId.includes("NAMNAKALA") && !staffId.includes("BENGALI");
}

export function getCurrentOperatorInfo(activeBranch: string): {
  role: string;
  staffId: string;
  label: string;
} {
  const role = typeof window !== "undefined" ? localStorage.getItem("krishna_role") || "staff" : "staff";
  const staffId = typeof window !== "undefined" ? localStorage.getItem("krishna_staff_id") || role : role;
  const label = formatStaffLoginLabel(staffId, role, activeBranch);
  return { role, staffId, label };
}

export async function createPaymentApprovalRequest(
  input: Omit<
    PaymentApprovalRequest,
    "id" | "submitted_by" | "submitted_by_role" | "submitted_at" | "approval_status"
  >
): Promise<PaymentApprovalRequest> {
  const { role, label } = getCurrentOperatorInfo(input.branch);
  const id = generateRequestId();

  // Capture student's previous joining/renewal & expiry dates before this payment is applied
  let prevJoiningDate: string | null = input.previous_joining_date ?? null;
  let prevExpiryDate: string | null = input.previous_expiry_date ?? null;
  if (!prevJoiningDate && !prevExpiryDate && input.member_id) {
    try {
      const [{ data: memSnap }, { data: recentPays }] = await Promise.all([
        supabase
          .from("members")
          .select("joining_date, subscription_end_date, created_at")
          .eq("id", input.member_id)
          .maybeSingle(),
        supabase
          .from("payments")
          .select("paid_at, notes")
          .eq("member_id", input.member_id)
          .order("paid_at", { ascending: false })
          .limit(5),
      ]);
      if (memSnap) {
        const lastSubPay = (recentPays || []).find((p: any) => /Joining:|Expiry:/i.test(p.notes || "")) || (recentPays || [])[0];
        const joinMatch = lastSubPay?.notes?.match(/Joining:\s*([0-9\/\-]+)/i);
        const expMatch = lastSubPay?.notes?.match(/Expiry:\s*([0-9\/\-]+)/i);
        prevJoiningDate = joinMatch?.[1] || memSnap.joining_date || lastSubPay?.paid_at || memSnap.created_at || null;
        prevExpiryDate = memSnap.subscription_end_date || expMatch?.[1] || null;
      }
    } catch {
      // Non-blocking snapshot lookup
    }
  }

  const requestObj: PaymentApprovalRequest = {
    ...input,
    id,
    previous_joining_date: prevJoiningDate,
    previous_expiry_date: prevExpiryDate,
    submitted_by: label,
    submitted_by_role: role,
    submitted_at: new Date().toISOString(),
    approval_status: "pending",
    reviewed_by: null,
    reviewed_at: null,
    rejection_reason: null,
    reopened_by: null,
    reopened_at: null,
    approved_invoice_id: null,
  };

  const { error } = await supabase.from("library_settings").upsert([
    {
      id,
      value: JSON.stringify(requestObj),
      description: SETTINGS_DESC,
      updated_at: new Date().toISOString(),
    },
  ]);

  if (error) {
    throw new Error("Failed to submit payment for approval: " + error.message);
  }

  const studentRef = `${input.member_permanent_id}${input.member_student_no ? ` [#${input.member_student_no}]` : ""}`;
  await logActivity(
    input.branch,
    "payment_submitted",
    `Submitted payment of ₹${input.amount} (${input.payment_mode}) for ${input.member_name} (${studentRef}) — awaiting Admin approval.`
  );

  // Notify layout badge listeners
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("krishna-approvals-updated"));
  }

  return requestObj;
}

export async function fetchPaymentApprovalRequests(branch?: string): Promise<PaymentApprovalRequest[]> {
  const { data, error } = await supabase
    .from("library_settings")
    .select("id, value, updated_at")
    .eq("description", SETTINGS_DESC)
    .order("updated_at", { ascending: false });

  if (error || !data) {
    if (error) console.error("Error fetching payment approval requests:", error);
    return [];
  }

  const parsed: PaymentApprovalRequest[] = [];
  for (const row of data) {
    try {
      const obj = JSON.parse(row.value) as PaymentApprovalRequest;
      if (!branch || obj.branch === branch) {
        parsed.push(obj);
      }
    } catch {
      // Skip malformed entries
    }
  }

  parsed.sort((a, b) => new Date(b.submitted_at).getTime() - new Date(a.submitted_at).getTime());

  // Keep approvals linked with live members: auto-clean orphaned requests whose student was deleted
  if (parsed.length > 0) {
    const memberIds = Array.from(new Set(parsed.map((r) => r.member_id).filter(Boolean)));
    if (memberIds.length > 0) {
      const { data: existingMembers, error: memErr } = await supabase
        .from("members")
        .select("id")
        .in("id", memberIds);

      if (!memErr && existingMembers) {
        const validIdSet = new Set(existingMembers.map((m: any) => m.id));
        const orphanedIds = parsed.filter((r) => !validIdSet.has(r.member_id)).map((r) => r.id);
        if (orphanedIds.length > 0) {
          await supabase.from("library_settings").delete().in("id", orphanedIds);
          if (typeof window !== "undefined") {
            window.dispatchEvent(new CustomEvent("krishna-approvals-updated"));
          }
          return parsed.filter((r) => validIdSet.has(r.member_id));
        }
      }
    }
  }

  return parsed;
}

export async function fetchMemberApprovalRequests(memberId: string): Promise<PaymentApprovalRequest[]> {
  const all = await fetchPaymentApprovalRequests();
  return all.filter((r) => r.member_id === memberId);
}

export async function getPendingApprovalsCount(branch: string): Promise<number> {
  const all = await fetchPaymentApprovalRequests(branch);
  return all.filter((r) => r.approval_status === "pending").length;
}

async function saveUpdatedRequest(req: PaymentApprovalRequest): Promise<void> {
  const { error } = await supabase.from("library_settings").upsert([
    {
      id: req.id,
      value: JSON.stringify(req),
      description: SETTINGS_DESC,
      updated_at: new Date().toISOString(),
    },
  ]);

  if (error) {
    throw new Error("Failed to update approval status: " + error.message);
  }

  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("krishna-approvals-updated"));
  }
}

/**
 * Executes the exact payment, invoice, and member updates once Admin approves.
 */
export async function approvePaymentRequest(
  req: PaymentApprovalRequest
): Promise<{
  updatedRequest: PaymentApprovalRequest;
  invoiceId: string | null;
  refreshedMember: any;
}> {
  if (!isCurrentUserAdmin()) {
    throw new Error("Only Admin can approve payments.");
  }
  if (req.approval_status === "approved") {
    throw new Error("This payment has already been approved.");
  }

  // Fetch latest member state from DB
  const { data: member, error: memberFetchErr } = await supabase
    .from("members")
    .select("*")
    .eq("id", req.member_id)
    .single();

  if (memberFetchErr || !member) {
    throw new Error("Student record not found. It may have been deleted.");
  }

  const { label: adminLabel } = getCurrentOperatorInfo(req.branch);
  const amountVal = req.pay_later ? 0 : Number(req.amount) || 0;
  let invoiceIdToLink: string | null = null;

  if (req.purpose === "loss_settlement") {
    // 1. Insert payment record
    const paymentNotes = `${req.notes} [Submitted by: ${req.submitted_by} | Approved by: ${adminLabel}]`;
    const { error: payErr } = await supabase.from("payments").insert([
      {
        member_id: member.id,
        invoice_id: null,
        amount: amountVal,
        branch: member.branch || req.branch,
        payment_mode: req.payment_mode || "Cash",
        paid_at: req.paid_at || new Date().toISOString(),
        notes: paymentNotes,
      },
    ]);
    if (payErr) throw new Error(payErr.message);

    // 2. Update member loss balance
    const remainingLoss = Math.max(0, (member.loss_amount || 0) - amountVal);
    const memberPayload: any = {
      loss_amount: remainingLoss,
      left_with_dues: remainingLoss > 0,
      payment_status: remainingLoss > 0 ? "LOSS" : "PAID",
      updated_at: new Date().toISOString(),
    };

    if (req.reactivate_member) {
      memberPayload.is_active = true;
      memberPayload.status = "ACTIVE";
      memberPayload.seat_no = null;
      memberPayload.previous_seat_no = null;
      memberPayload.left_at = null;
      memberPayload.left_reason = null;
      memberPayload.left_with_dues = false;
      memberPayload.loss_amount = 0;
    }

    const { error: memberErr } = await supabase
      .from("members")
      .update(memberPayload)
      .eq("id", member.id);
    if (memberErr) throw new Error(memberErr.message);

    await logActivity(
      req.branch,
      "payment_recorded",
      `Approved & recorded Loss Payment clearance of ₹${amountVal} (${req.payment_mode}) for ${member.full_name} (${member.permanent_id}). Remaining Loss: ₹${remainingLoss}${req.reactivate_member ? " (Student Reactivated)" : ""}`
    );
  } else if (req.source === "inline_renew") {
    const finalNewEnd = req.expiry_date ? new Date(req.expiry_date) : new Date();
    const wasLeft = member.status === "LEFT" || !!member.left_at;
    const seatToAllot = wasLeft ? null : member.seat_no || null;

    const updatedData = {
      subscription_end_date: finalNewEnd.toISOString(),
      plan_amount: req.base_price || member.plan_amount || 1000,
      is_active: true,
      pay_later: false,
      payment_due_date: null,
      left_with_dues: false,
      loss_amount: 0,
      left_at: null,
      left_reason: null,
      seat_no: seatToAllot,
      previous_seat_no: null,
      joining_date: req.joining_date || member.joining_date || new Date().toISOString().split("T")[0],
      discount: req.discount || 0,
      status: "ACTIVE",
      payment_status: "PAID",
      outstanding_dues: 0,
    };

    const { error: memberErr } = await supabase.from("members").update(updatedData).eq("id", member.id);
    if (memberErr) throw new Error(memberErr.message);

    const { data: newInv, error: invErr } = await supabase
      .from("invoices")
      .insert([
        {
          member_id: member.id,
          total_amount: amountVal,
          paid_amount: amountVal,
          due_amount: 0,
          status: "paid",
          due_date: null,
        },
      ])
      .select()
      .single();

    if (invErr) throw new Error("Invoice creation failed: " + invErr.message);
    if (newInv) invoiceIdToLink = newInv.id;

    const { error: payErr } = await supabase.from("payments").insert([
      {
        member_id: member.id,
        invoice_id: invoiceIdToLink,
        amount: amountVal,
        branch: member.branch || req.branch,
        payment_mode: req.payment_mode || "Cash",
        paid_at: req.paid_at || new Date().toISOString(),
        notes: `${req.notes} [Approved by: ${adminLabel}]`,
      },
    ]);
    if (payErr) throw new Error(payErr.message);

    await logActivity(
      req.branch,
      "student_renew",
      `Approved & renewed subscription for ${member.full_name} (${member.permanent_id}${member.student_no ? ` [#${member.student_no}]` : ""}) by ${req.duration_str || "1 month(s)"}`
    );
  } else {
    // Standard record_payment flow: renewal | dues | collect_dues
    const isDuesCollection = req.purpose === "collect_dues";
    const payLater = !!req.pay_later;
    const calculatedTotal = Number(req.calculated_total) || 0;

    // 1. Create or Update Invoice
    if (isDuesCollection) {
      const { data: unpaidInvs } = await supabase
        .from("invoices")
        .select("*")
        .eq("member_id", member.id)
        .neq("status", "paid")
        .order("created_at", { ascending: true })
        .limit(1);

      if (unpaidInvs && unpaidInvs.length > 0) {
        const targetInv = unpaidInvs[0];
        invoiceIdToLink = targetInv.id;

        const newPaidAmount = targetInv.paid_amount + amountVal;
        const newDueAmount = Math.max(0, targetInv.total_amount - newPaidAmount);
        const newStatus = newDueAmount === 0 ? "paid" : "partially_paid";

        const { error: updInvErr } = await supabase
          .from("invoices")
          .update({
            paid_amount: newPaidAmount,
            due_amount: newDueAmount,
            status: newStatus,
            due_date: newDueAmount > 0 ? targetInv.due_date : null,
          })
          .eq("id", targetInv.id);

        if (updInvErr) throw new Error("Failed to update invoice: " + updInvErr.message);
      } else {
        const totalAmt = member.outstanding_dues || amountVal;
        const dueAmt = Math.max(0, totalAmt - amountVal);
        const { data: newInv, error: newInvErr } = await supabase
          .from("invoices")
          .insert([
            {
              member_id: member.id,
              total_amount: totalAmt,
              paid_amount: amountVal,
              due_amount: dueAmt,
              status: dueAmt === 0 ? "paid" : "partially_paid",
              due_date: member.payment_due_date || null,
            },
          ])
          .select()
          .single();

        if (newInvErr) throw new Error("Failed to create backup invoice: " + newInvErr.message);
        if (newInv) invoiceIdToLink = newInv.id;
      }
    } else {
      const totalAmt = calculatedTotal;
      const paidAmt = payLater ? 0 : amountVal;
      const dueAmt = payLater ? totalAmt : Math.max(0, totalAmt - amountVal);
      const statusVal = payLater ? "unpaid" : dueAmt === 0 ? "paid" : "partially_paid";

      const { data: newInv, error: newInvErr } = await supabase
        .from("invoices")
        .insert([
          {
            member_id: member.id,
            total_amount: totalAmt,
            paid_amount: paidAmt,
            due_amount: dueAmt,
            status: statusVal,
            due_date: payLater || dueAmt > 0 ? req.due_date || null : null,
          },
        ])
        .select()
        .single();

      if (newInvErr) throw new Error("Invoice creation failed: " + newInvErr.message);
      if (newInv) invoiceIdToLink = newInv.id;
    }

    // 2. Insert Payment Record (with same schema fallback as record-payment)
    const paymentPayload: any = {
      member_id: member.id,
      invoice_id: invoiceIdToLink,
      amount: amountVal,
      branch: req.branch,
      payment_mode: payLater ? "Cash" : req.payment_mode,
      cash_amount: req.cash_amount || 0,
      online_amount: req.online_amount || 0,
      paid_at: req.paid_at || new Date().toISOString(),
      notes: `${req.notes} [Approved by: ${adminLabel}]`,
    };

    let { error: paymentErr } = await supabase.from("payments").insert([paymentPayload]);
    if (paymentErr) {
      let needRetry = false;
      if (paymentErr.message?.includes("payment_mode_check") || paymentErr.message?.includes("check constraint")) {
        paymentPayload.payment_mode = "Cash";
        needRetry = true;
      }
      if (
        paymentErr.message?.includes("cash_amount") ||
        paymentErr.message?.includes("schema cache") ||
        paymentErr.message?.includes("column")
      ) {
        delete paymentPayload.cash_amount;
        delete paymentPayload.online_amount;
        needRetry = true;
      }

      if (needRetry) {
        const fallbackRes = await supabase.from("payments").insert([paymentPayload]);
        paymentErr = fallbackRes.error;
        if (
          paymentErr &&
          (paymentErr.message?.includes("cash_amount") ||
            paymentErr.message?.includes("schema cache") ||
            paymentErr.message?.includes("column"))
        ) {
          delete paymentPayload.cash_amount;
          delete paymentPayload.online_amount;
          const fallbackRes2 = await supabase.from("payments").insert([paymentPayload]);
          paymentErr = fallbackRes2.error;
        }
      }
    }

    if (paymentErr) throw new Error(paymentErr.message);

    // 3. Update Member Record
    let memberUpdatePayload: any = {};
    const remainingDues = isDuesCollection ? Math.max(0, (member.outstanding_dues || 0) - amountVal) : 0;

    if (isDuesCollection) {
      memberUpdatePayload = {
        outstanding_dues: remainingDues,
        pay_later: remainingDues > 0 ? member.pay_later : false,
        payment_due_date: remainingDues > 0 ? member.payment_due_date : null,
        left_with_dues: remainingDues > 0,
        payment_status: remainingDues > 0 ? "PENDING" : "PAID",
      };
      if (remainingDues === 0) {
        memberUpdatePayload.loss_amount = 0;
        memberUpdatePayload.left_at = null;
        memberUpdatePayload.left_reason = null;
        memberUpdatePayload.is_active = true;
        memberUpdatePayload.status = "ACTIVE";
      }
      if (member.status === "INACTIVE") {
        memberUpdatePayload.is_active = true;
        memberUpdatePayload.status = "ACTIVE";
      }
    } else {
      const hasDues = payLater || amountVal < calculatedTotal;
      const basePriceVal = Number(req.base_price) || member.plan_amount || 1000;
      memberUpdatePayload = {
        plan_amount: req.duration_type === "Days" ? basePriceVal * 30 : basePriceVal,
        pay_later: payLater,
        payment_due_date: hasDues ? req.due_date || null : null,
        left_with_dues: hasDues,
        loss_amount: 0,
        left_at: null,
        left_reason: null,
        joining_date:
          member.status === "LEFT" || member.left_at
            ? req.joining_date || new Date().toISOString().split("T")[0]
            : member.joining_date || req.joining_date || new Date().toISOString().split("T")[0],
        discount: req.discount || 0,
        shift: req.shift || member.shift,
        subscription_end_date: req.expiry_date ? new Date(req.expiry_date).toISOString() : member.subscription_end_date,
        is_active: true,
        status: "ACTIVE",
        payment_status: hasDues ? "PENDING" : "PAID",
        outstanding_dues: hasDues ? (payLater ? calculatedTotal : Math.max(0, calculatedTotal - amountVal)) : 0,
      };
    }

    const { error: memberErr } = await supabase
      .from("members")
      .update(memberUpdatePayload)
      .eq("id", member.id);

    if (memberErr) throw new Error(memberErr.message);

    // 4. Log Activity
    const studentRef = `${member.permanent_id}${member.student_no ? ` [#${member.student_no}]` : ""}`;
    const logDetails = isDuesCollection
      ? `Approved & recorded dues payment of ₹${amountVal} for ${member.full_name} (${studentRef}). Remaining dues: ₹${remainingDues}.`
      : req.purpose === "renewal"
      ? `Approved & recorded full payment of ₹${amountVal} for ${member.full_name} (${studentRef}). Expiry: ${req.expiry_date ? formatDate(req.expiry_date) : "N/A"}.`
      : payLater
      ? `Approved deferred payment (Pay Later) for ${member.full_name} (${studentRef}). Due: ${req.due_date ? formatDate(req.due_date) : "N/A"}, Expiry: ${req.expiry_date ? formatDate(req.expiry_date) : "N/A"}.`
      : `Approved partial payment of ₹${amountVal} (Dues: ₹${Math.max(0, calculatedTotal - amountVal)}) for ${member.full_name} (${studentRef}). Due: ${req.due_date ? formatDate(req.due_date) : "N/A"}, Expiry: ${req.expiry_date ? formatDate(req.expiry_date) : "N/A"}.`;

    await logActivity(req.branch, "payment_recorded", logDetails);
  }

  // Mark request as approved
  const updatedRequest: PaymentApprovalRequest = {
    ...req,
    approval_status: "approved",
    reviewed_by: adminLabel,
    reviewed_at: new Date().toISOString(),
    rejection_reason: null,
    approved_invoice_id: invoiceIdToLink,
  };

  await saveUpdatedRequest(updatedRequest);

  const { data: refreshedMember } = await supabase
    .from("members")
    .select("*")
    .eq("id", member.id)
    .single();

  return {
    updatedRequest,
    invoiceId: invoiceIdToLink,
    refreshedMember: refreshedMember || member,
  };
}

export async function rejectPaymentRequest(
  req: PaymentApprovalRequest,
  reason?: string
): Promise<PaymentApprovalRequest> {
  if (!isCurrentUserAdmin()) {
    throw new Error("Only Admin can reject payments.");
  }
  if (req.approval_status === "approved") {
    throw new Error("Cannot reject a payment that has already been approved.");
  }

  const { label: adminLabel } = getCurrentOperatorInfo(req.branch);
  const updatedRequest: PaymentApprovalRequest = {
    ...req,
    approval_status: "rejected",
    reviewed_by: adminLabel,
    reviewed_at: new Date().toISOString(),
    rejection_reason: reason?.trim() || "Rejected by Admin",
  };

  await saveUpdatedRequest(updatedRequest);

  const studentRef = `${req.member_permanent_id}${req.member_student_no ? ` [#${req.member_student_no}]` : ""}`;
  await logActivity(
    req.branch,
    "payment_rejected",
    `Rejected payment of ₹${req.amount} (${req.payment_mode}) for ${req.member_name} (${studentRef}). Reason: ${updatedRequest.rejection_reason}`
  );

  return updatedRequest;
}

export async function reopenRejectedPaymentRequest(
  req: PaymentApprovalRequest
): Promise<PaymentApprovalRequest> {
  if (!isCurrentUserAdmin()) {
    throw new Error("Only Admin can re-open rejected payments for approval.");
  }
  if (req.approval_status !== "rejected") {
    throw new Error("Only rejected payments can be sent back for approval.");
  }

  const { label: adminLabel } = getCurrentOperatorInfo(req.branch);
  const updatedRequest: PaymentApprovalRequest = {
    ...req,
    approval_status: "pending",
    reopened_by: adminLabel,
    reopened_at: new Date().toISOString(),
    rejection_reason: null,
  };

  await saveUpdatedRequest(updatedRequest);

  const studentRef = `${req.member_permanent_id}${req.member_student_no ? ` [#${req.member_student_no}]` : ""}`;
  await logActivity(
    req.branch,
    "payment_reopened",
    `Re-opened rejected payment of ₹${req.amount} for ${req.member_name} (${studentRef}) for approval.`
  );

  return updatedRequest;
}

/**
 * Cascade-delete all payment approval records when one or more students are deleted.
 */
export async function deleteMemberApprovalRequests(memberIds: string | string[]): Promise<void> {
  const idList = Array.isArray(memberIds) ? memberIds : [memberIds];
  if (idList.length === 0) return;
  const idSet = new Set(idList);

  const { data } = await supabase
    .from("library_settings")
    .select("id, value")
    .eq("description", SETTINGS_DESC);

  if (!data || data.length === 0) return;

  const keysToDelete: string[] = [];
  for (const row of data) {
    try {
      const obj = JSON.parse(row.value) as PaymentApprovalRequest;
      if (idSet.has(obj.member_id)) {
        keysToDelete.push(row.id);
      }
    } catch {
      // Ignore malformed rows
    }
  }

  if (keysToDelete.length > 0) {
    await supabase.from("library_settings").delete().in("id", keysToDelete);
    if (typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent("krishna-approvals-updated"));
    }
  }
}

/**
 * Cascade-delete the matching payment approval record when a payment is deleted from Payments Ledger History.
 */
export async function deleteApprovalRequestForPayment(payment: {
  member_id: string;
  invoice_id?: string | null;
  amount?: number;
  paid_at?: string;
}): Promise<void> {
  if (!payment?.member_id) return;

  const { data } = await supabase
    .from("library_settings")
    .select("id, value")
    .eq("description", SETTINGS_DESC);

  if (!data || data.length === 0) return;

  const keysToDelete: string[] = [];
  const payDateStr = payment.paid_at ? new Date(payment.paid_at).toISOString().split("T")[0] : "";

  for (const row of data) {
    try {
      const obj = JSON.parse(row.value) as PaymentApprovalRequest;
      if (obj.member_id !== payment.member_id) continue;

      // Exact match by linked invoice_id
      if (payment.invoice_id && obj.approved_invoice_id === payment.invoice_id) {
        keysToDelete.push(row.id);
        continue;
      }

      // Fallback match for payments without invoice_id (e.g. loss settlements) by amount & date
      if (!payment.invoice_id && obj.approval_status === "approved") {
        const reqDateStr = obj.paid_at ? new Date(obj.paid_at).toISOString().split("T")[0] : "";
        if (Number(obj.amount) === Number(payment.amount) && (!payDateStr || reqDateStr === payDateStr)) {
          keysToDelete.push(row.id);
          break;
        }
      }
    } catch {
      // Ignore malformed rows
    }
  }

  if (keysToDelete.length > 0) {
    await supabase.from("library_settings").delete().in("id", keysToDelete);
    if (typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent("krishna-approvals-updated"));
    }
  }
}

/**
 * Cascade-delete all payment approval records for a branch (used by Erase Database).
 */
export async function deleteBranchApprovalRequests(branch: string): Promise<void> {
  const { data } = await supabase
    .from("library_settings")
    .select("id, value")
    .eq("description", SETTINGS_DESC);

  if (!data || data.length === 0) return;

  const keysToDelete: string[] = [];
  for (const row of data) {
    try {
      const obj = JSON.parse(row.value) as PaymentApprovalRequest;
      if (obj.branch === branch) {
        keysToDelete.push(row.id);
      }
    } catch {
      // Ignore malformed rows
    }
  }

  if (keysToDelete.length > 0) {
    await supabase.from("library_settings").delete().in("id", keysToDelete);
    if (typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent("krishna-approvals-updated"));
    }
  }
}
