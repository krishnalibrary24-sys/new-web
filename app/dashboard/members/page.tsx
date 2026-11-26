"use client";
import React, { useEffect, useState, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { useBranch } from "@/components/branch-context";
import { supabase } from "@/lib/supabase";
import { useRouter } from 'next/navigation';
import { logActivity } from "@/lib/activity";
import { getLibrarySetting } from "@/lib/settings";
import { getMemberStatus, checkAndReleaseSeats, formatDate, calculateSubscriptionExpiryDate, formatStaffLoginLabel } from "@/lib/utils";
import { formatWhatsAppNumber } from "@/lib/whatsapp";
import { createPaymentApprovalRequest, fetchMemberApprovalRequests, PaymentApprovalRequest, isCurrentUserAdmin, deleteMemberApprovalRequests } from "@/lib/payment-approvals";

export default function MembersPage() {
  const { activeBranch } = useBranch();
  const branchName = activeBranch === 'namnakala' ? 'Namnakala' : 'Bengali Chowk';
  
  const [members, setMembers] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [selectedMember, setSelectedMember] = useState<any | null>(null);
  const [isActionLoading, setIsActionLoading] = useState(false);
  const [filterStatus, setFilterStatus] = useState<'all' | 'active' | 'inactive' | 'unreserved' | 'pending' | 'overdue' | 'due-soon' | 'left'>('all');
  const [sortBy, setSortBy] = useState<'newest' | 'oldest' | 'name-asc' | 'name-desc' | 'seat-asc' | 'seat-desc'>('newest');
  const router = useRouter();

  // Renewal dynamic pricing states
  const [isRenewingInline, setIsRenewingInline] = useState(false);
  const [renewPrice, setRenewPrice] = useState(1000);
  const [renewDiscount, setRenewDiscount] = useState(0);
  const [renewPaymentMode, setRenewPaymentMode] = useState("Cash");

  // Renewal duration states
  const [renewDuration, setRenewDuration] = useState<number>(1);
  const [renewCustomMonths, setRenewCustomMonths] = useState<string>("");
  const [renewIsCustomDuration, setRenewIsCustomDuration] = useState<boolean>(false);
  const [renewDurationType, setRenewDurationType] = useState<"Months" | "Days">("Months");
  const [renewDurationDays, setRenewDurationDays] = useState<number | "">(30);

  const handleDurationTypeChange = (type: "Months" | "Days") => {
    if (type === renewDurationType) return;
    setRenewDurationType(type);
    const val = Number(renewPrice);
    if (type === "Days") {
      setRenewPrice(Math.round(val / 30));
    } else {
      setRenewPrice(val * 30);
    }
  };

  // Mark as Left states
  const [isMarkingLeft, setIsMarkingLeft] = useState<boolean>(false);
  const [leftWithDues, setLeftWithDues] = useState<boolean>(false);
  const [leftLossAmount, setLeftLossAmount] = useState<number | "">(0);
  const [leftDate, setLeftDate] = useState<string>(() => new Date().toISOString().split('T')[0]);
  const [leftReason, setLeftReason] = useState<string>("");

  const [isSettlingLoss, setIsSettlingLoss] = useState<boolean>(false);
  const [settleLossAmount, setSettleLossAmount] = useState<number | "">("");
  const [settleLossPaymentMode, setSettleLossPaymentMode] = useState<string>("Cash");
  const [settleLossDate, setSettleLossDate] = useState<string>(() => new Date().toISOString().split('T')[0]);
  const [settleLossNotes, setSettleLossNotes] = useState<string>("");
  const [settleLossReactivate, setSettleLossReactivate] = useState<boolean>(false);

  // Display style toggler (tiles vs list)
  const [viewMode, setViewMode] = useState<'tiles' | 'list'>('tiles');

  const [isEditingProfile, setIsEditingProfile] = useState<boolean>(false);
  const [editFullName, setEditFullName] = useState("");
  const [editStudentNo, setEditStudentNo] = useState("");
  const [editMobile, setEditMobile] = useState("");
  const [editFatherName, setEditFatherName] = useState("");
  const [editDob, setEditDob] = useState("");
  const [editGender, setEditGender] = useState("");
  const [editAddress, setEditAddress] = useState("");
  const [editShift, setEditShift] = useState("");
  const [editSeatNo, setEditSeatNo] = useState("");
  const [editJoiningDate, setEditJoiningDate] = useState("");
  const [editSubscriptionEndDate, setEditSubscriptionEndDate] = useState("");
  const [editAadharNo, setEditAadharNo] = useState("");
  const [editTargetingExam, setEditTargetingExam] = useState("");

  const [memberPayments, setMemberPayments] = useState<any[]>([]);
  const [memberApprovals, setMemberApprovals] = useState<PaymentApprovalRequest[]>([]);

  const fetchMembers = useCallback(async () => {
    setLoading(true);
    const { data } = await supabase
      .from('members')
      .select('*')
      .eq('branch', activeBranch)
      .order('created_at', { ascending: false });
    
    if (data) {
      const { updatedMembers } = await checkAndReleaseSeats(data, activeBranch);
      setMembers(updatedMembers);
    }
    setLoading(false);
  }, [activeBranch]);

  useEffect(() => {
    fetchMembers();
  }, [fetchMembers]);

  // Reset renewal and left states when selectedMember changes
  useEffect(() => {
    if (selectedMember) {
      setIsRenewingInline(false);
      setRenewPrice(selectedMember.plan_amount || (selectedMember.shift === "Full Day" ? 1000 : 600));
      setRenewDiscount(0);
      setRenewDuration(1);
      setRenewPaymentMode("Cash");
      setRenewCustomMonths("");
      setRenewIsCustomDuration(false);
      setRenewDurationType(selectedMember.permanent_id?.includes('U') ? "Days" : "Months");
      setRenewDurationDays(30);

      setIsMarkingLeft(false);
      setLeftWithDues(false);
      setLeftLossAmount(selectedMember.outstanding_dues || 0);
      setLeftDate(new Date().toISOString().split('T')[0]);
      setLeftReason("");

      setIsSettlingLoss(false);
      setSettleLossAmount(selectedMember.loss_amount || 0);
      setSettleLossPaymentMode("Cash");
      setSettleLossDate(new Date().toISOString().split('T')[0]);
      setSettleLossNotes(`Loss Payment Settlement — Cleared loss fee for ${selectedMember.full_name}`);
      setSettleLossReactivate(false);

      // Initialize Edit Profile states
      setIsEditingProfile(false);
      setEditFullName(selectedMember.full_name || "");
      setEditStudentNo(selectedMember.student_no || "");
      setEditMobile(selectedMember.mobile || "");
      setEditFatherName(selectedMember.father_name || "");
      setEditDob(selectedMember.dob ? selectedMember.dob.split('T')[0] : "");
      setEditGender(selectedMember.gender || "");
      setEditAddress(selectedMember.address || "");
      setEditShift(selectedMember.shift || "Full Day");
      setEditSeatNo(selectedMember.seat_no || "");
      setEditJoiningDate(selectedMember.joining_date ? selectedMember.joining_date.split('T')[0] : "");
      setEditSubscriptionEndDate(selectedMember.subscription_end_date ? selectedMember.subscription_end_date.split('T')[0] : "");
      setEditAadharNo(selectedMember.aadhar_no || "");
      setEditTargetingExam(selectedMember.targeting_exam || "");
    }

    if (selectedMember) {
      supabase.from('payments').select('*').eq('member_id', selectedMember.id).order('paid_at', { ascending: false }).then(({ data }) => {
        if (data) setMemberPayments(data);
        else setMemberPayments([]);
      });
      fetchMemberApprovalRequests(selectedMember.id).then((reqs) => {
        setMemberApprovals(reqs);
      });
    } else {
      setMemberPayments([]);
      setMemberApprovals([]);
    }
  }, [selectedMember]);

  const filteredMembers = members.filter(m => {
    const matchesSearch = m.full_name.toLowerCase().includes(search.toLowerCase()) || 
      m.permanent_id.toLowerCase().includes(search.toLowerCase()) ||
      (m.student_no && m.student_no.toLowerCase().includes(search.toLowerCase())) ||
      m.mobile.includes(search);
      
    const statusInfo = getMemberStatus(m);
    let matchesFilter = false;
    if (filterStatus === 'all') {
      matchesFilter = statusInfo.type !== 'left';
    } else if (filterStatus === 'active') {
      matchesFilter = statusInfo.type === 'active-paid' || statusInfo.type === 'unassigned';
    } else if (filterStatus === 'inactive') {
      matchesFilter = statusInfo.type === 'inactive';
    } else if (filterStatus === 'unreserved') {
      matchesFilter = (!m.seat_no || m.seat_no.trim() === '' || m.seat_no.trim() === '-') && statusInfo.type !== 'left';
    } else if (filterStatus === 'pending') {
      matchesFilter = statusInfo.type === 'pending';
    } else if (filterStatus === 'overdue') {
      matchesFilter = statusInfo.type === 'overdue';
    } else if (filterStatus === 'due-soon') {
      matchesFilter = statusInfo.type === 'due-soon';
    } else if (filterStatus === 'left') {
      matchesFilter = statusInfo.type === 'left';
    }
    return matchesSearch && matchesFilter;
  }).sort((a, b) => {
    // If viewing Left members (or sorting Left members), sort by latest left_at timestamp first!
    if (filterStatus === 'left' || (a.status === 'LEFT' && b.status === 'LEFT')) {
      const leftTimeA = a.left_at ? new Date(a.left_at).getTime() : (a.updated_at ? new Date(a.updated_at).getTime() : 0);
      const leftTimeB = b.left_at ? new Date(b.left_at).getTime() : (b.updated_at ? new Date(b.updated_at).getTime() : 0);
      if (leftTimeA !== leftTimeB && !isNaN(leftTimeA) && !isNaN(leftTimeB)) {
        return leftTimeB - leftTimeA; // Latest left student comes at TOP!
      }
    }

    if (sortBy === 'name-asc') {
      return (a.full_name || '').localeCompare(b.full_name || '');
    }
    if (sortBy === 'name-desc') {
      return (b.full_name || '').localeCompare(a.full_name || '');
    }
    if (sortBy === 'oldest') {
      const timeA = a.created_at ? new Date(a.created_at).getTime() : (a.joining_date ? new Date(a.joining_date).getTime() : 0);
      const timeB = b.created_at ? new Date(b.created_at).getTime() : (b.joining_date ? new Date(b.joining_date).getTime() : 0);
      if (timeA !== timeB && !isNaN(timeA) && !isNaN(timeB)) {
        return timeA - timeB;
      }
      const numA = parseInt((a.permanent_id || '').replace(/\D/g, ''), 10) || 0;
      const numB = parseInt((b.permanent_id || '').replace(/\D/g, ''), 10) || 0;
      if (numA !== numB) return numA - numB;
      return (a.id || '').localeCompare(b.id || '');
    }
    if (sortBy === 'seat-asc' || sortBy === 'seat-desc') {
      const rawA = a.seat_no;
      const rawB = b.seat_no;
      
      // Unassigned/null seats always go to the bottom
      if (!rawA && !rawB) return 0;
      if (!rawA) return 1;
      if (!rawB) return -1;

      // Extract numeric prefix/digits
      const seatA = parseInt(rawA.replace(/\D/g, ''), 10);
      const seatB = parseInt(rawB.replace(/\D/g, ''), 10);
      
      const isNumA = !isNaN(seatA);
      const isNumB = !isNaN(seatB);
      
      if (!isNumA && !isNumB) {
        return sortBy === 'seat-asc' ? rawA.localeCompare(rawB) : rawB.localeCompare(rawA);
      }
      if (!isNumA) return 1;
      if (!isNumB) return -1;
      
      if (seatA !== seatB) {
        return sortBy === 'seat-asc' ? seatA - seatB : seatB - seatA;
      }
      
      // Secondary alphabetical tie-breaker (e.g. "12A" vs "12B")
      return sortBy === 'seat-asc' ? rawA.localeCompare(rawB) : rawB.localeCompare(rawA);
    }

    // Default: 'newest'
    const timeA = a.created_at ? new Date(a.created_at).getTime() : (a.joining_date ? new Date(a.joining_date).getTime() : 0);
    const timeB = b.created_at ? new Date(b.created_at).getTime() : (b.joining_date ? new Date(b.joining_date).getTime() : 0);
    if (timeA !== timeB && !isNaN(timeA) && !isNaN(timeB)) {
      return timeB - timeA;
    }
    const numA = parseInt((a.permanent_id || '').replace(/\D/g, ''), 10) || 0;
    const numB = parseInt((b.permanent_id || '').replace(/\D/g, ''), 10) || 0;
    if (numA !== numB) {
      return numB - numA;
    }
    return (b.id || '').localeCompare(a.id || '');
  });

  const activeCount = members.filter(m => {
    const type = getMemberStatus(m).type;
    return type === 'active-paid' || type === 'unassigned';
  }).length;

  const inactiveCount = members.filter(m => getMemberStatus(m).type === 'inactive').length;
  const unreservedCount = members.filter(m => (!m.seat_no || m.seat_no.trim() === '' || m.seat_no.trim() === '-') && getMemberStatus(m).type !== 'left').length;
  const pendingCount = members.filter(m => getMemberStatus(m).type === 'pending').length;
  const overdueCount = members.filter(m => getMemberStatus(m).type === 'overdue').length;
  const dueSoonCount = members.filter(m => getMemberStatus(m).type === 'due-soon').length;
  const leftCount = members.filter(m => getMemberStatus(m).type === 'left').length;

  const handleDelete = async (id: string) => {
    if (!isCurrentUserAdmin()) {
      alert("Only Admin can delete student records.");
      return;
    }
    if (!confirm("Are you sure you want to permanently delete this member? This cannot be undone.")) return;
    setIsActionLoading(true);
    const member = members.find(m => m.id === id);
    await supabase.from('members').delete().eq('id', id);
    await deleteMemberApprovalRequests(id);
    if (member) {
      logActivity(activeBranch, "student_delete", `Permanently deleted member: ${member.full_name} (${member.permanent_id}${member.student_no ? ` [#${member.student_no}]` : ''})`);
    }
    setMembers(prev => prev.filter(m => m.id !== id));
    setSelectedMember(null);
    setIsActionLoading(false);
  };

  const handleRenew = async (member: any) => {
    setIsActionLoading(true);
    const isDays = renewDurationType === "Days";
    const durationDaysVal = Math.max(1, Number(renewDurationDays) || 30);
    const months = renewIsCustomDuration ? Math.max(1, parseInt(renewCustomMonths) || 1) : renewDuration;
    
    const currentEnd = member.subscription_end_date ? new Date(member.subscription_end_date) : null;
    const today = new Date();
    const todayZero = new Date(today.getFullYear(), today.getMonth(), today.getDate());
    const baseDate = (currentEnd && currentEnd > todayZero) ? currentEnd : todayZero;
    
    const yyyy = baseDate.getFullYear();
    const mm = String(baseDate.getMonth() + 1).padStart(2, '0');
    const dd = String(baseDate.getDate()).padStart(2, '0');
    const joiningDateStr = `${yyyy}-${mm}-${dd}`;

    let totalPayable = 0;
    let durationStr = "";
    let newEnd: Date;
    if (isDays) {
      totalPayable = Math.max(0, (renewPrice * durationDaysVal) - renewDiscount);
      durationStr = `${durationDaysVal} day(s)`;
      const bDate = new Date(baseDate);
      bDate.setDate(bDate.getDate() + durationDaysVal - 1);
      newEnd = bDate;
    } else {
      totalPayable = Math.max(0, (renewPrice * months) - renewDiscount);
      durationStr = `${months} month(s)`;
      newEnd = calculateSubscriptionExpiryDate(baseDate, months);
    }

    const currentRole = typeof window !== 'undefined' ? localStorage.getItem("krishna_role") || "staff" : "staff";
    const currentStaffId = typeof window !== 'undefined' ? localStorage.getItem("krishna_staff_id") || currentRole : currentRole;
    const operatorLabel = formatStaffLoginLabel(currentStaffId, currentRole, activeBranch);

    try {
      await createPaymentApprovalRequest({
        branch: member.branch || activeBranch,
        member_id: member.id,
        member_name: member.full_name,
        member_permanent_id: member.permanent_id || "",
        member_student_no: member.student_no || null,
        member_mobile: member.mobile || "",
        member_seat_no: member.seat_no || null,
        source: "inline_renew",
        purpose: "renewal",
        amount: totalPayable,
        calculated_total: totalPayable,
        payment_mode: renewPaymentMode,
        cash_amount: renewPaymentMode === "Cash" ? totalPayable : 0,
        online_amount: renewPaymentMode !== "Cash" ? totalPayable : 0,
        paid_at: new Date().toISOString(),
        notes: `Subscription Renewal — Joining: ${formatDate(joiningDateStr)}, Expiry: ${formatDate(newEnd)}. Duration: ${durationStr}. Base Price: ₹${renewPrice}/${isDays ? "day" : "mo"}, Discount: ₹${renewDiscount} [Logged by: ${operatorLabel}]`,
        joining_date: joiningDateStr,
        expiry_date: newEnd.toISOString(),
        duration_type: renewDurationType,
        duration_str: durationStr,
        base_price: renewPrice,
        discount: renewDiscount,
        shift: member.shift,
        pay_later: false,
        due_date: null,
      });

      const updatedReqs = await fetchMemberApprovalRequests(member.id);
      setMemberApprovals(updatedReqs);
      setIsRenewingInline(false);
      alert(`Renewal payment of ₹${totalPayable.toLocaleString('en-IN')} submitted for Admin Approval! Subscription will renew once approved by Admin.`);
    } catch (err: any) {
      alert("Failed to submit renewal for approval: " + (err.message || err));
    } finally {
      setIsActionLoading(false);
    }
  };

  const handleMarkLeft = async (member: any) => {
    if (!confirm("Are you sure you want to mark this member as LEFT? This will release their seat.")) return;
    setIsActionLoading(true);
    
    try {
      const leftPayload = {
        is_active: false,
        previous_seat_no: null,
        seat_no: null, // Release the seat!
        left_with_dues: leftWithDues,
        loss_amount: leftWithDues ? (Number(leftLossAmount) || 0) : 0,
        left_at: new Date(leftDate).toISOString(),
        left_reason: leftReason || "Member left the library",
        status: 'LEFT',
        payment_status: leftWithDues ? 'LOSS' : 'PAID',
        outstanding_dues: 0
      };

      const { error } = await supabase
        .from('members')
        .update(leftPayload)
        .eq('id', member.id);

      if (error) throw new Error(error.message);

      logActivity(
        activeBranch, 
        "student_left", 
        `Student ${member.full_name} (${member.permanent_id}${member.student_no ? ` [#${member.student_no}]` : ''}) marked as LEFT. Active outstanding dues converted to bad-debt loss of ₹${leftWithDues ? leftLossAmount : 0}. Reason: ${leftReason || "Member left the library"}`
      );

      setMembers(prev => prev.map(m => m.id === member.id ? { ...m, ...leftPayload } : m));
      setSelectedMember(null); // Close the profile modal
      setIsMarkingLeft(false);
    } catch (err: any) {
      alert(err.message || "Failed to mark member as left.");
    } finally {
      setIsActionLoading(false);
    }
  };

  const handleSettleLossPayment = async (member: any) => {
    const paidAmt = Number(settleLossAmount);
    if (isNaN(paidAmt) || paidAmt <= 0) {
      alert("Please enter a valid payment amount greater than ₹0.");
      return;
    }
    setIsActionLoading(true);
    try {
      await createPaymentApprovalRequest({
        branch: member.branch || activeBranch,
        member_id: member.id,
        member_name: member.full_name,
        member_permanent_id: member.permanent_id || "",
        member_student_no: member.student_no || null,
        member_mobile: member.mobile || "",
        member_seat_no: member.seat_no || null,
        source: "loss_settlement",
        purpose: "loss_settlement",
        amount: paidAmt,
        calculated_total: member.loss_amount || paidAmt,
        payment_mode: settleLossPaymentMode,
        cash_amount: settleLossPaymentMode === "Cash" ? paidAmt : 0,
        online_amount: settleLossPaymentMode !== "Cash" ? paidAmt : 0,
        paid_at: new Date(settleLossDate).toISOString(),
        notes: settleLossNotes || `Loss Payment Settlement — Cleared loss fee for ${member.full_name}`,
        reactivate_member: settleLossReactivate,
      });

      const updatedReqs = await fetchMemberApprovalRequests(member.id);
      setMemberApprovals(updatedReqs);
      setIsSettlingLoss(false);
      alert(`Submitted! Loss payment of ₹${paidAmt.toLocaleString('en-IN')} for ${member.full_name} has been sent for Admin Approval.`);
    } catch (err: any) {
      alert("Failed to submit loss payment for approval: " + (err.message || err));
    } finally {
      setIsActionLoading(false);
    }
  };

  const handleUpdateProfile = async () => {
    if (!editFullName.trim()) {
      alert("Name is required");
      return;
    }
    if (!editMobile.trim()) {
      alert("Mobile is required");
      return;
    }
    setIsActionLoading(true);
    try {
      const seatVal = editSeatNo.trim() || null;
      if (seatVal) {
        const { data: duplicateSeat } = await supabase
          .from('members')
          .select('id, full_name')
          .eq('branch', activeBranch)
          .eq('shift', editShift)
          .eq('seat_no', seatVal)
          .eq('is_active', true)
          .neq('id', selectedMember.id)
          .maybeSingle();

        if (duplicateSeat) {
          alert(`Seat number ${seatVal} is already occupied by ${duplicateSeat.full_name} in ${editShift} shift.`);
          setIsActionLoading(false);
          return;
        }
      }

      const updatedFields = {
        full_name: editFullName.trim(),
        student_no: editStudentNo.trim(),
        mobile: editMobile.trim(),
        father_name: editFatherName.trim(),
        dob: editDob ? new Date(editDob).toISOString() : null,
        gender: editGender,
        address: editAddress.trim(),
        shift: editShift,
        seat_no: seatVal,
        joining_date: editJoiningDate ? new Date(editJoiningDate).toISOString().split('T')[0] : null,
        subscription_end_date: editSubscriptionEndDate ? new Date(editSubscriptionEndDate).toISOString() : null,
        aadhar_no: editAadharNo.trim() || null,
        targeting_exam: editTargetingExam.trim() || null,
      };

      const { error } = await supabase
        .from('members')
        .update(updatedFields)
        .eq('id', selectedMember.id);

      if (error) throw error;

      logActivity(activeBranch, "student_update", `Updated profile/subscription for ${editFullName} (${selectedMember.permanent_id}${editStudentNo ? ` [#${editStudentNo}]` : ''})`);

      setMembers(prev => prev.map(m => m.id === selectedMember.id ? { ...m, ...updatedFields } : m));
      setSelectedMember((prev: any) => ({ ...prev, ...updatedFields }));
      setIsEditingProfile(false);
    } catch (err: any) {
      alert(err.message || "Failed to update profile.");
    } finally {
      setIsActionLoading(false);
    }
  };

  const handleToggleStatus = async (member: any) => {
    setIsActionLoading(true);
    try {
      if (member.is_active) {
        const payload = {
          is_active: false,
          previous_seat_no: member.seat_no || member.previous_seat_no || null,
          seat_no: null,
          status: 'INACTIVE'
        };
        const { error } = await supabase.from('members').update(payload).eq('id', member.id);
        if (error) throw error;
        logActivity(activeBranch, "student_deactivate", `Deactivated membership of ${member.full_name} (${member.permanent_id}${member.student_no ? ` [#${member.student_no}]` : ''})`);
        setMembers(prev => prev.map(m => m.id === member.id ? { ...m, ...payload } : m));
        setSelectedMember({ ...member, ...payload });
      } else {
        const payload = {
          is_active: true,
          seat_no: null,
          previous_seat_no: null,
          status: 'ACTIVE',
          left_at: null,
          left_with_dues: false,
          left_reason: null,
          loss_amount: 0,
          updated_at: new Date().toISOString()
        };
        const { error } = await supabase.from('members').update(payload).eq('id', member.id);
        if (error) throw error;
        logActivity(activeBranch, "student_activate", `Re-activated membership of ${member.full_name} (${member.permanent_id}${member.student_no ? ` [#${member.student_no}]` : ''})`);
        setMembers(prev => prev.map(m => m.id === member.id ? { ...m, ...payload } : m));
        setSelectedMember({ ...member, ...payload });
      }
    } catch (err: any) {
      alert(err.message || "Failed to toggle member status.");
    } finally {
      setIsActionLoading(false);
    }
  };

  const handleExportPDF = async () => {
    try {
      const { jsPDF } = await import('jspdf');
      const { default: autoTable } = await import('jspdf-autotable');
      
      const doc = new jsPDF();
      
      // Header Banner Style
      doc.setFillColor(0, 49, 120); // #003178 Krishna Blue
      doc.rect(0, 0, 210, 35, 'F');
      
      // Title
      doc.setTextColor(255, 255, 255);
      doc.setFont("helvetica", "bold");
      doc.setFontSize(22);
      doc.text("KRISHNA LIBRARY", 14, 18);
      
      // Subtitle
      doc.setFont("helvetica", "normal");
      doc.setFontSize(10);
      doc.setTextColor(220, 230, 255);
      doc.text(`${branchName} Branch  |  Student Directory Report`, 14, 25);
      
      // Generation Info (Date & Time)
      const nowStr = new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' });
      doc.text(`Generated: ${nowStr}`, 130, 25);
      
      // Add current filter category and total records count under header
      doc.setTextColor(51, 65, 85); // Slate 700
      doc.setFont("helvetica", "bold");
      doc.setFontSize(12);
      
      const filterLabels: Record<string, string> = {
        active: "Active (Paid)",
        inactive: "Inactive",
        unreserved: "Unreserved",
        pending: "Pending",
        overdue: "Overdue",
        'due-soon': "Due Soon",
        left: "Left",
        all: "All Students"
      };
      
      const activeFilterName = filterLabels[filterStatus] || filterStatus;
      doc.text(`Report Category: ${activeFilterName} (${filteredMembers.length} records)`, 14, 45);
      
      // Table Generation
      const tableHeaders = [["S No.", "ID", "Name", "Mobile", "Seat", "Shift", "Status", "Validity Expiry"]];
      const tableRows = filteredMembers.map((m, index) => {
        const statusInfo = getMemberStatus(m);
        let statusText = "Active (Paid)";
        if (statusInfo.type === 'active-paid') statusText = "Active (Paid)";
        else if (statusInfo.type === 'unassigned') statusText = "Active (Unassigned)";
        else if (statusInfo.type === 'inactive') statusText = "Inactive";
        else if (statusInfo.type === 'unreserved') statusText = "Unreserved";
        else if (statusInfo.type === 'pending') statusText = `Pending (Rs. ${m.outstanding_dues || 0})`;
        else if (statusInfo.type === 'overdue') statusText = `Overdue (Rs. ${m.outstanding_dues || 0})`;
        else if (statusInfo.type === 'due-soon') statusText = "Due Soon";
        else if (statusInfo.type === 'left') {
          statusText = m.left_with_dues ? `Left with Dues (Rs. ${m.loss_amount || 0})` : "Left (Clear)";
        }
        
        return [
          String(index + 1),
          m.permanent_id || "N/A",
          m.full_name || "N/A",
          m.mobile || "N/A",
          m.seat_no || "—",
          m.shift || "N/A",
          statusText,
          m.subscription_end_date ? formatDate(m.subscription_end_date) : "N/A"
        ];
      });
      
      autoTable(doc, {
        head: tableHeaders,
        body: tableRows,
        startY: 52,
        theme: 'striped',
        headStyles: { fillColor: [0, 49, 120], textColor: [255, 255, 255], fontSize: 9, fontStyle: 'bold' },
        bodyStyles: { fontSize: 8, textColor: [51, 65, 85] },
        alternateRowStyles: { fillColor: [248, 250, 252] }, // Light blue-slate tint
        margin: { left: 14, right: 14 },
        didDrawPage: (data) => {
          // Footer
          const pageCount = (doc as any).internal.getNumberOfPages();
          doc.setFont("helvetica", "normal");
          doc.setFontSize(8);
          doc.setTextColor(148, 163, 184); // Slate 400
          doc.text(
            `Page ${data.pageNumber} of ${pageCount}`,
            14,
            doc.internal.pageSize.height - 10
          );
          doc.text(
            "Confidential - Krishna Library Management System",
            doc.internal.pageSize.width - 90,
            doc.internal.pageSize.height - 10
          );
        }
      });
      
      const fileName = `Student_Directory_${activeFilterName.replace(/\s+/g, '_')}_${new Date().toISOString().split('T')[0]}.pdf`;
      doc.save(fileName);
      
      logActivity(activeBranch, "student_export_pdf", `Exported student directory (${activeFilterName}) to PDF`);
    } catch (error) {
      console.error("PDF export failed:", error);
      alert("Failed to export PDF. Please check console for details.");
    }
  };

  const handleExportMemberPDF = async (member: any) => {
    try {
      const { jsPDF } = await import('jspdf');
      const { default: autoTable } = await import('jspdf-autotable');
      
      const doc = new jsPDF();
      
      // Try loading logo
      let logoImg: HTMLImageElement | null = null;
      try {
        logoImg = await loadImage('/assets/logo.png');
      } catch (err) {
        console.error("Logo failed to load", err);
      }
      
      // Clean up special characters for PDF rendering compatibility
      const cleanPDFText = (val: any) => {
        if (val === undefined || val === null) return '';
        return String(val)
          .replace(/₹/g, 'Rs. ')
          .replace(/—/g, '-')
          .replace(/–/g, '-');
      };

      // --- Minimalistic Header (Print-Optimized) ---
      // Draw Logo at top right
      if (logoImg) {
        doc.addImage(logoImg, 'PNG', 178, 10, 18, 18);
      }
      
      // Title
      doc.setTextColor(0, 49, 120); // #003178 Krishna Blue
      doc.setFont("helvetica", "bold");
      doc.setFontSize(20);
      doc.text("KRISHNA LIBRARY", 14, 18);
      
      // Subtitle
      doc.setFont("helvetica", "bold");
      doc.setFontSize(9.5);
      doc.setTextColor(71, 85, 105); // Slate 600
      doc.text("OFFICIAL MEMBER PROFILE REPORT", 14, 24);
      
      // Metadata (Branch, Generation Date/Time)
      doc.setFont("helvetica", "normal");
      doc.setFontSize(8.5);
      doc.setTextColor(100, 116, 139); // Slate 500
      const branchLabel = member.branch === 'namnakala' ? 'Namnakala' : 'Bengali Chowk';
      const nowStr = new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' });
      doc.text(`Branch: ${branchLabel} Branch  |  Generated: ${nowStr}`, 14, 29);
      
      // Elegant Divider Line
      doc.setDrawColor(203, 213, 225); // Slate 300
      doc.setLineWidth(0.5);
      doc.line(14, 33, 196, 33);
      
      // Section 1: Personal Details
      doc.setTextColor(51, 65, 85); // Slate 700
      doc.setFont("helvetica", "bold");
      doc.setFontSize(11);
      doc.text("1. PERSONAL & ADMISSION DETAILS", 14, 41);
      
      const detailsRows = [
        ["Full Name", cleanPDFText(member.full_name || 'N/A'), "Permanent ID", cleanPDFText(member.permanent_id || 'N/A')],
        ["Student/Allotment No", cleanPDFText(member.student_no ? `#${member.student_no}` : 'N/A'), "Mobile Number", cleanPDFText(member.mobile || 'N/A')],
        ["Father's Name", cleanPDFText(member.father_name || 'N/A'), "DOB", cleanPDFText(member.dob ? member.dob.split('T')[0] : 'N/A')],
        ["Gender", cleanPDFText(member.gender || 'N/A'), "Aadhar Number", cleanPDFText(member.aadhar_no || 'N/A')],
        ["Targeting Exam", cleanPDFText(member.targeting_exam || 'N/A'), "Shift Name", cleanPDFText(member.shift || 'N/A')],
        ["Allocated Seat", cleanPDFText(member.seat_no ? `Seat ${member.seat_no}` : 'Not Allocated'), "Active Status", member.is_active ? 'Active' : 'Inactive'],
        ["Joining Date", cleanPDFText(member.joining_date ? formatDate(member.joining_date) : 'N/A'), "Validity Expiry", cleanPDFText(member.subscription_end_date ? formatDate(member.subscription_end_date) : 'N/A')],
        ["Residential Address", { content: cleanPDFText(member.address || 'N/A'), colSpan: 3 }]
      ];
      
      autoTable(doc, {
        startY: 45,
        body: detailsRows,
        theme: 'grid',
        bodyStyles: { fontSize: 9, textColor: [51, 65, 85] },
        columnStyles: {
          0: { fontStyle: 'bold', fillColor: [248, 250, 252], cellWidth: 45 },
          1: { cellWidth: 55 },
          2: { fontStyle: 'bold', fillColor: [248, 250, 252], cellWidth: 45 },
          3: { cellWidth: 45 }
        },
        margin: { left: 14, right: 14 }
      });
      
      // Section 2: Payment Ledger
      const currentY = (doc as any).lastAutoTable.finalY + 10;
      doc.setTextColor(51, 65, 85); // Slate 700
      doc.setFont("helvetica", "bold");
      doc.setFontSize(11);
      doc.text("2. PAYMENT & TRANSACTION LEDGER", 14, currentY);
      
      const tableHeaders = [["Receipt Date", "Amount Paid", "Payment Mode", "Ledger Description / Renewal Notes"]];
      const tableRows = memberPayments.map(p => {
        return [
          formatDate(p.paid_at || p.created_at),
          cleanPDFText(`Rs. ${p.amount?.toLocaleString('en-IN')}`),
          cleanPDFText(p.payment_mode || "Cash"),
          cleanPDFText(p.notes || "Subscription fee payment")
        ];
      });
      
      autoTable(doc, {
        startY: currentY + 4,
        head: tableHeaders,
        body: tableRows.length > 0 ? tableRows : [["—", "No payment history found", "—", "—"]],
        theme: 'striped',
        headStyles: { fillColor: [0, 49, 120], textColor: [255, 255, 255], fontSize: 9.5, fontStyle: 'bold' },
        bodyStyles: { fontSize: 9, textColor: [51, 65, 85] },
        columnStyles: {
          0: { cellWidth: 35 },
          1: { fontStyle: 'bold', textColor: [21, 128, 61], cellWidth: 30 },
          2: { cellWidth: 30 },
          3: { cellWidth: 95 }
        },
        margin: { left: 14, right: 14 },
        didDrawPage: (data) => {
          // Footer
          const pageCount = (doc as any).internal.getNumberOfPages();
          doc.setFont("helvetica", "normal");
          doc.setFontSize(8);
          doc.setTextColor(148, 163, 184); // Slate 400
          doc.text(
            `Page ${data.pageNumber} of ${pageCount}`,
            14,
            doc.internal.pageSize.height - 10
          );
          doc.text(
            "Confidential - Krishna Library Management System",
            doc.internal.pageSize.width - 90,
            doc.internal.pageSize.height - 10
          );
        }
      });
      
      const fileName = `Profile_${member.full_name.replace(/\s+/g, '_')}_${member.permanent_id}.pdf`;
      doc.save(fileName);
      
      logActivity(activeBranch, "student_export_pdf", `Exported individual member profile PDF for: ${member.full_name} (${member.permanent_id})`);
    } catch (error) {
      console.error("Member PDF export failed:", error);
      alert("Failed to export PDF. Please check console for details.");
    }
  };
  
  const [isAdmin, setIsAdmin] = useState(false);
  useEffect(() => {
    setIsAdmin(isCurrentUserAdmin());
  }, []);

  return (
    <div className="space-y-6 animate-fade-in">
      {/* Page Header */}
      <div className="page-header">
        <div>
          <h1 className="page-title">Student Directory</h1>
          <p className="page-subtitle">
            {members.length} total members · {branchName} Branch
          </p>
        </div>
        <div className="flex gap-3 w-full md:w-auto">
          <div className="relative flex-1 md:w-56 md:flex-none">
            <span className="material-symbols-outlined absolute left-3 top-1/2 -translate-y-1/2 text-on-surface-variant/60 text-sm">search</span>
            <input 
              type="text" 
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search name, ID, phone..." 
              className="input-premium !py-2.5 !pl-9 !pr-4 !text-sm !rounded-xl w-full"
            />
          </div>
          {isAdmin && (
            <button 
              onClick={handleExportPDF}
              className="btn-ghost px-4 py-2.5 text-sm flex items-center gap-2 shrink-0 text-[#003178] border border-[#003178]/20 hover:bg-[#003178]/5 transition-all"
            >
              <span className="material-symbols-outlined text-base">picture_as_pdf</span>
              Export PDF
            </button>
          )}
        </div>
      </div>

      {/* Filter Tabs & Sorting */}
      <div className="flex flex-col xl:flex-row items-start xl:items-center justify-between gap-4 border-b border-white/[0.04] pb-4">
        <div className="flex gap-2 overflow-x-auto w-full xl:w-auto pb-3 custom-scrollbar">
          {[
            { key: 'all' as const, label: `All (${members.length - leftCount})` },
            { key: 'active' as const, label: `Active (Paid) (${activeCount})` },
            { key: 'inactive' as const, label: `Inactive (${inactiveCount})` },
            { key: 'unreserved' as const, label: `Unreserved (${unreservedCount})` },
            { key: 'pending' as const, label: `Pending (${pendingCount})` },
            { key: 'overdue' as const, label: `Overdue (${overdueCount})` },
            { key: 'due-soon' as const, label: `Due Soon (${dueSoonCount})` },
            { key: 'left' as const, label: `Left (${leftCount})` },
          ].map(tab => (
            <button
              key={tab.key}
              onClick={() => setFilterStatus(tab.key)}
              className={`shrink-0 whitespace-nowrap px-4 py-2 rounded-xl text-xs font-semibold transition-all border ${
                filterStatus === tab.key
                  ? (tab.key === 'overdue' ? 'bg-red-500/15 text-red-400 border-red-500/30 shadow-sm' :
                     tab.key === 'left' ? 'bg-red-500/15 text-red-400 border-red-500/30 shadow-sm' :
                     tab.key === 'due-soon' ? 'bg-orange-500/15 text-orange-400 border-orange-500/30 shadow-sm' :
                     tab.key === 'pending' ? 'bg-amber-500/15 text-amber-400 border-amber-500/30 shadow-sm' :
                     'bg-primary/15 text-primary border-primary/20 shadow-sm')
                  : 'bg-white/[0.03] text-on-surface-variant border-white/[0.06] hover:bg-white/[0.06]'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
        <div className="flex items-center gap-3">
          {/* View Toggle */}
          <div className="flex bg-white/[0.02] p-1 rounded-xl border border-white/[0.04] gap-1">
            <button
              onClick={() => setViewMode('tiles')}
              className={`p-1.5 rounded-lg flex items-center justify-center transition-all ${
                viewMode === 'tiles' 
                  ? 'bg-primary/10 text-primary border border-primary/20 shadow-sm font-bold' 
                  : 'text-on-surface-variant/60 hover:text-on-surface-variant'
              }`}
              title="Tiles View"
            >
              <span className="material-symbols-outlined text-base">grid_view</span>
            </button>
            <button
              onClick={() => setViewMode('list')}
              className={`p-1.5 rounded-lg flex items-center justify-center transition-all ${
                viewMode === 'list' 
                  ? 'bg-primary/10 text-primary border border-primary/20 shadow-sm font-bold' 
                  : 'text-on-surface-variant/60 hover:text-on-surface-variant'
              }`}
              title="List View"
            >
              <span className="material-symbols-outlined text-base">list</span>
            </button>
          </div>

          {/* Sort By Dropdown */}
          <div className="flex items-center gap-2 bg-white/[0.02] p-1.5 rounded-xl border border-white/[0.04]">
            <span className="material-symbols-outlined text-on-surface-variant text-sm pl-2">sort</span>
            <select 
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as any)}
              className="bg-transparent text-slate-800 text-xs font-bold focus:outline-none pr-7 pl-1 cursor-pointer appearance-none [&>option]:bg-white [&>option]:text-slate-800 bg-[url('data:image/svg+xml,%3csvg xmlns=%27http://www.w3.org/2000/svg%27 fill=%27none%27 viewBox=%270 0 20 20%27%3e%3cpath stroke=%27%23475569%27 stroke-linecap=%27round%27 stroke-linejoin=%27round%27 stroke-width=%271.5%27 d=%27M6 8l4 4 4-4%27/%3e%3c/svg%3e')] bg-[position:right_0.25rem_center] bg-no-repeat bg-[size:1rem_1rem]"
            >
              <option value="newest">Newest Members</option>
              <option value="oldest">Oldest Members</option>
              <option value="name-asc">Name (A-Z)</option>
              <option value="name-desc">Name (Z-A)</option>
              <option value="seat-asc">Seat (Low to High)</option>
              <option value="seat-desc">Seat (High to Low)</option>
            </select>
          </div>
        </div>
      </div>
      
      {/* Responsive Card Grid */}
      <div className="relative min-h-[400px]">
        {loading && (
          <div className="absolute inset-0 z-10 bg-surface/60 backdrop-blur-sm flex items-center justify-center rounded-2xl">
            <div className="flex items-center gap-3">
              <span className="material-symbols-outlined animate-spin text-2xl text-primary">progress_activity</span>
              <span className="text-sm font-medium text-on-surface-variant">Loading directory...</span>
            </div>
          </div>
        )}

        {filteredMembers.length === 0 && !loading ? (
          <div className="glass-pane-elevated flex flex-col items-center justify-center py-16">
            <span className="material-symbols-outlined text-4xl text-on-surface-variant/30 mb-3">search_off</span>
            <div className="text-white font-bold text-lg mb-1">No Results</div>
            <div className="text-on-surface-variant text-sm">No members match your search criteria.</div>
          </div>
        ) : viewMode === 'tiles' ? (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
            {filteredMembers.map((member) => (
              <div key={member.id} onClick={() => setSelectedMember(member)} className="glass-pane-elevated !p-5 cursor-pointer group hover:border-primary/30 transition-all hover:-translate-y-1 hover:shadow-[0_12px_40px_rgba(0,0,0,0.3)]">
                <div className="flex flex-wrap justify-between items-start gap-3 mb-4">
                  <div className="flex items-center gap-3 min-w-[140px] max-w-full">
                    <div className="w-12 h-12 shrink-0 rounded-2xl bg-blue-100 border border-blue-200 flex items-center justify-center text-[#003178] font-black text-lg shadow-[inset_0_2px_4px_rgba(0,49,120,0.1)]">
                      {member.full_name.charAt(0)}
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="text-white font-bold text-sm tracking-wide group-hover:text-primary transition-colors truncate pr-2">{member.full_name}</div>
                      <span className="badge badge-info text-[9px] mt-1 tracking-widest inline-block whitespace-nowrap">{member.permanent_id}</span>
                      {member.student_no && <span className="badge bg-purple-500/10 text-purple-400 border border-purple-500/20 text-[9px] mt-1 ml-1 tracking-widest inline-block whitespace-nowrap">#{member.student_no}</span>}
                    </div>
                  </div>
                  {(() => {
                    const status = getMemberStatus(member);
                    return (
                      <span className={`${status.badgeClass} shrink-0 max-w-full truncate inline-flex items-center gap-1`}>
                        {status.type === 'overdue' && <span className="material-symbols-outlined text-[12px] shrink-0">warning</span>}
                        {status.type === 'due-soon' && <span className="material-symbols-outlined text-[12px] shrink-0">schedule</span>}
                        {status.type === 'pending' && <span className="material-symbols-outlined text-[12px] shrink-0">payments</span>}
                        {status.type === 'unassigned' && <span className="material-symbols-outlined text-[12px] shrink-0">event_seat</span>}
                        {status.type === 'unreserved' && <span className="material-symbols-outlined text-[12px] shrink-0">bookmark_border</span>}
                        {status.type === 'active-paid' && <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 shrink-0" />}
                        {status.type === 'left' && <span className="material-symbols-outlined text-[12px] shrink-0">directions_run</span>}
                        <span className="truncate">{status.label}</span>
                      </span>
                    );
                  })()}
                </div>
                <div className="grid grid-cols-2 gap-2 text-xs mb-4">
                  <div className="bg-white/[0.03] p-3 rounded-xl border border-white/[0.05]">
                    <div className="flex items-center gap-1.5 text-[10px] text-on-surface-variant uppercase tracking-widest mb-1 font-bold">
                      <span className="material-symbols-outlined text-[14px]">event_seat</span>
                      Seat
                    </div>
                    <div className="font-black text-white text-sm">{member.seat_no || '—'}</div>
                  </div>
                  <div className="bg-white/[0.03] p-3 rounded-xl border border-white/[0.05]">
                    <div className="flex items-center gap-1.5 text-[10px] text-on-surface-variant uppercase tracking-widest mb-1 font-bold">
                      <span className="material-symbols-outlined text-[14px]">schedule</span>
                      Shift
                    </div>
                    <div className="font-black text-white text-sm truncate">{member.shift}</div>
                  </div>
                </div>
                <div className="flex items-center justify-between border-t border-white/[0.06] pt-3">
                  <div className="text-on-surface-variant text-xs font-medium">{member.mobile}</div>
                  <a href={`https://wa.me/${formatWhatsAppNumber(member.mobile)}`} target="_blank" rel="noreferrer" onClick={(e) => e.stopPropagation()} className="w-8 h-8 rounded-full bg-emerald-500/15 text-emerald-400 flex items-center justify-center hover:bg-emerald-500 hover:text-white transition-all text-sm border border-emerald-500/20">
                    <span className="material-symbols-outlined text-sm">chat</span>
                  </a>
                </div>
              </div>
            ))}
          </div>
        ) : (
          <div className="glass-pane-elevated !p-0 overflow-hidden">
            <div className="overflow-x-auto" data-lenis-prevent="true">
              <table className="w-full text-left text-sm whitespace-nowrap table-premium">
                <thead>
                  <tr className="border-b border-[#e2e8f0]">
                    <th className="px-6 py-4 font-bold text-xs uppercase text-slate-500">ID</th>
                    <th className="px-6 py-4 font-bold text-xs uppercase text-slate-500">Name & Contact</th>
                    <th className="px-6 py-4 font-bold text-xs uppercase text-slate-500">Seat & Shift</th>
                    <th className="px-6 py-4 font-bold text-xs uppercase text-slate-500">Status</th>
                    <th className="px-6 py-4 font-bold text-xs uppercase text-slate-500">Validity</th>
                    <th className="px-6 py-4 font-bold text-xs uppercase text-slate-500 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredMembers.map((member) => (
                    <tr key={member.id} onClick={() => setSelectedMember(member)} className="cursor-pointer hover:bg-slate-50 transition-colors group animate-fade-in-fast">
                      <td className="px-6 py-4 border-b border-[#f1f5f9]">
                        <span className="badge badge-info">{member.permanent_id}</span>
                        {member.student_no && <div className="mt-1"><span className="badge bg-purple-500/10 text-purple-400 border border-purple-500/20 text-[10px] tracking-widest">#{member.student_no}</span></div>}
                      </td>
                      <td className="px-6 py-4 border-b border-[#f1f5f9]">
                        <div className="font-bold text-slate-800">{member.full_name}</div>
                        <div className="text-xs text-slate-500 mt-0.5">{member.mobile}</div>
                      </td>
                      <td className="px-6 py-4 border-b border-[#f1f5f9]">
                        <div className="flex items-center gap-2">
                          <span className="w-7 h-7 rounded-md bg-emerald-500/15 text-emerald-500 flex items-center justify-center font-bold text-xs border border-emerald-500/20">
                            {member.seat_no || '—'}
                          </span>
                          <span className="text-slate-600 text-xs font-semibold">{member.shift}</span>
                        </div>
                      </td>
                      <td className="px-6 py-4 border-b border-[#f1f5f9]">
                          {(() => {
                            const status = getMemberStatus(member);
                            return (
                              <span className={status.badgeClass}>
                                {status.type === 'overdue' && <span className="material-symbols-outlined text-[10px]">warning</span>}
                                {status.type === 'due-soon' && <span className="material-symbols-outlined text-[10px]">schedule</span>}
                                {status.type === 'pending' && <span className="material-symbols-outlined text-[10px]">payments</span>}
                                {status.type === 'unassigned' && <span className="material-symbols-outlined text-[10px]">event_seat</span>}
                                {status.type === 'unreserved' && <span className="material-symbols-outlined text-[10px]">bookmark_border</span>}
                                {status.type === 'active-paid' && <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />}
                                {status.type === 'left' && <span className="material-symbols-outlined text-[10px]">directions_run</span>}
                                {status.label}
                              </span>
                            );
                          })()}
                      </td>
                      <td className="px-6 py-4 border-b border-[#f1f5f9]">
                        <div className="text-xs font-bold text-[#003178]">
                          {formatDate(member.subscription_end_date)}
                        </div>
                      </td>
                      <td className="px-6 py-4 border-b border-[#f1f5f9] text-right">
                        <a 
                          href={`https://wa.me/${formatWhatsAppNumber(member.mobile)}`} 
                          target="_blank" rel="noreferrer" 
                          onClick={(e) => e.stopPropagation()} 
                          className="inline-flex w-8 h-8 rounded-full bg-emerald-500/15 text-emerald-400 items-center justify-center hover:bg-emerald-500 hover:text-white transition-all text-sm border border-emerald-500/20"
                        >
                          <span className="material-symbols-outlined text-sm">chat</span>
                        </a>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>

      {/* ═══ Member Profile Modal ═══ */}
      {selectedMember && typeof document !== 'undefined' && createPortal(
        <div className="fixed inset-0 z-[9999] bg-surface-container-lowest/80 backdrop-blur-md flex items-center justify-center p-4 dashboard-light-theme" onClick={() => setSelectedMember(null)}>
          <div className="glass-pane-elevated rounded-3xl w-full max-w-2xl overflow-hidden animate-scale-in max-h-[90vh] flex flex-col" onClick={(e) => e.stopPropagation()}>
            {/* Modal Header */}
            <div className="px-4 sm:px-6 py-4 border-b border-white/[0.06] flex justify-between items-center bg-white/[0.02]">
              <h2 className="text-lg font-bold text-white font-manrope">Member Profile</h2>
              <button onClick={() => setSelectedMember(null)} className="text-on-surface-variant hover:text-white p-1.5 rounded-lg hover:bg-white/[0.04] transition-all">
                <span className="material-symbols-outlined">close</span>
              </button>
            </div>

            {/* Modal Body */}
            <div className="p-4 sm:p-6 overflow-y-auto flex-1" data-lenis-prevent="true">
              <div className="flex gap-4 sm:gap-5 items-start mb-4 sm:mb-6 pb-4 sm:pb-6 border-b border-white/[0.06]">
                <div className="w-14 h-14 sm:w-16 sm:h-16 rounded-2xl bg-blue-100 border border-blue-200 flex items-center justify-center text-[#003178] text-xl sm:text-2xl font-bold shrink-0">
                  {selectedMember.full_name.charAt(0)}
                </div>
                <div className="flex-1 min-w-0">
                  <div className="flex justify-between items-start gap-4">
                    <div>
                      <h3 className="text-xl font-bold text-white">{selectedMember.full_name}</h3>
                      <div className="flex items-center gap-2 mt-0.5">
                        <p className="text-primary font-semibold text-sm">{selectedMember.permanent_id}</p>
                        {selectedMember.student_no && (
                          <span className="badge bg-purple-500/15 text-purple-400 border border-purple-500/30 text-[10px] tracking-widest px-2 py-0.5 shadow-sm">
                            #{selectedMember.student_no}
                          </span>
                        )}
                      </div>
                    </div>
                    <div className="flex flex-col items-end gap-1.5 shrink-0">
                      {(() => {
                        const status = getMemberStatus(selectedMember);
                        return (
                          <span className={status.badgeClass}>
                            {status.type === 'overdue' && <span className="material-symbols-outlined text-[12px]">warning</span>}
                            {status.type === 'due-soon' && <span className="material-symbols-outlined text-[12px]">schedule</span>}
                            {status.type === 'pending' && <span className="material-symbols-outlined text-[12px]">payments</span>}
                            {status.type === 'active-no-seat' && <span className="material-symbols-outlined text-[12px]">event_seat</span>}
                            {status.type === 'active' && <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />}
                            {status.label}
                          </span>
                        );
                      })()}
                      {/* Pay Later badge removed */}
                      <span className="text-[10px] text-on-surface-variant font-medium">
                        Valid till: {formatDate(selectedMember.subscription_end_date)}
                      </span>
                    </div>
                  </div>

                  {/* Dynamic Descriptive Badges */}
                  <div className="flex gap-1.5 mt-3 flex-wrap">
                    {/* 1. Status Badge */}
                    {(() => {
                      let label = "Active";
                      let color = "bg-emerald-100 border-emerald-300 text-emerald-900";
                      if (selectedMember.status === 'LEFT' || selectedMember.left_at) {
                        label = "Left";
                        color = "bg-red-100 border-red-300 text-red-900";
                      } else if (!selectedMember.is_active) {
                        label = "Inactive";
                        color = "bg-slate-200 border-slate-300 text-slate-800";
                      }
                      return (
                        <span className={`px-2 py-0.5 rounded-md border text-[10px] font-bold ${color}`}>
                          {label}
                        </span>
                      );
                    })()}

                    {/* 2. Seat Category Badge */}
                    {(() => {
                      const isUnreserved = !!(selectedMember.permanent_id && selectedMember.permanent_id.includes('U'));
                      return isUnreserved ? (
                        <span className="px-2 py-0.5 rounded-md border bg-purple-100 border-purple-300 text-purple-900 text-[10px] font-bold">
                          Unreserved Category
                        </span>
                      ) : (
                        <span className="px-2 py-0.5 rounded-md border bg-indigo-100 border-indigo-300 text-indigo-900 text-[10px] font-bold">
                          Reserved Category (Seat {selectedMember.seat_no || 'Unassigned'})
                        </span>
                      );
                    })()}

                    {/* 3. Dues/Payment Tag */}
                    {(() => {
                      let label = "Paid (Clear)";
                      let color = "bg-emerald-100 border-emerald-300 text-emerald-900";
                      
                      if (selectedMember.status === 'LEFT' || selectedMember.left_at) {
                        if (selectedMember.left_with_dues) {
                          label = `Left with Dues (₹${selectedMember.loss_amount || selectedMember.outstanding_dues || 0})`;
                          color = "bg-red-100 border-red-300 text-red-900";
                        } else {
                          label = "Left (Clear)";
                          color = "bg-slate-200 border-slate-300 text-slate-800";
                        }
                      } else if (selectedMember.pay_later === true && (selectedMember.outstanding_dues || 0) > 0) {
                        label = `Pay Later (Pending ₹${selectedMember.outstanding_dues || selectedMember.plan_amount || 0})`;
                        color = "bg-[#fef3c7] border-[#f59e0b]/40 text-[#78350f] animate-pulse";
                      } else if ((selectedMember.outstanding_dues || 0) > 0) {
                        label = `Partial Dues (₹${selectedMember.outstanding_dues})`;
                        color = "bg-orange-100 border-orange-300 text-orange-950 animate-pulse";
                      }
                      return (
                        <span className={`px-2 py-0.5 rounded-md border text-[10px] font-bold ${color}`}>
                          {label}
                        </span>
                      );
                    })()}

                    {/* 4. Payment Approval Status Badge */}
                    {(() => {
                      const latestApproval = memberApprovals[0];
                      if (!latestApproval) return null;
                      if (latestApproval.approval_status === 'pending') {
                        return (
                          <span
                            title={`₹${latestApproval.amount} (${latestApproval.payment_mode}) awaiting Admin approval`}
                            className="px-2 py-0.5 rounded-md border bg-amber-100 border-amber-300 text-amber-900 text-[10px] font-bold flex items-center gap-1"
                          >
                            <span className="w-1.5 h-1.5 rounded-full bg-amber-500 animate-pulse" />
                            Approval: Pending (₹{latestApproval.amount})
                          </span>
                        );
                      }
                      if (latestApproval.approval_status === 'rejected') {
                        return (
                          <span
                            title={latestApproval.rejection_reason || 'Payment rejected by Admin'}
                            className="px-2 py-0.5 rounded-md border bg-red-100 border-red-300 text-red-900 text-[10px] font-bold flex items-center gap-1"
                          >
                            <span className="material-symbols-outlined text-[11px]">cancel</span>
                            Approval: Rejected (₹{latestApproval.amount})
                          </span>
                        );
                      }
                      return (
                        <span className="px-2 py-0.5 rounded-md border bg-emerald-100 border-emerald-300 text-emerald-900 text-[10px] font-bold flex items-center gap-1">
                          <span className="material-symbols-outlined text-[11px]">verified</span>
                          Approval: Approved
                        </span>
                      );
                    })()}
                  </div>

                  {/* Compact Pending/Rejected Payment Approval Banner */}
                  {memberApprovals[0] && memberApprovals[0].approval_status !== 'approved' && (
                    <div
                      className={`mt-2.5 px-3 py-2 rounded-xl border text-[11px] flex items-center justify-between gap-2 ${
                        memberApprovals[0].approval_status === 'pending'
                          ? 'bg-amber-50 border-amber-200 text-amber-900'
                          : 'bg-red-50 border-red-200 text-red-900'
                      }`}
                    >
                      <div className="flex items-center gap-1.5">
                        <span className="material-symbols-outlined text-sm">
                          {memberApprovals[0].approval_status === 'pending' ? 'pending_actions' : 'error'}
                        </span>
                        <span>
                          {memberApprovals[0].approval_status === 'pending' ? (
                            <>
                              <strong>Pending Approval:</strong> ₹{memberApprovals[0].amount.toLocaleString('en-IN')} ({memberApprovals[0].payment_mode}) submitted on {formatDate(memberApprovals[0].submitted_at)}
                            </>
                          ) : (
                            <>
                              <strong>Payment Rejected:</strong> ₹{memberApprovals[0].amount.toLocaleString('en-IN')}
                              {memberApprovals[0].rejection_reason ? ` — ${memberApprovals[0].rejection_reason}` : ''}
                            </>
                          )}
                        </span>
                      </div>
                      {isAdmin && (
                        <button
                          onClick={() => {
                            setSelectedMember(null);
                            router.push('/dashboard/payment-approvals');
                          }}
                          className="shrink-0 text-[10px] font-black underline hover:opacity-80"
                        >
                          Review
                        </button>
                      )}
                    </div>
                  )}
                  {isEditingProfile ? (
                    <div className="mt-4 grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-4 text-sm bg-white/[0.01] p-4 rounded-2xl border border-white/[0.04]">
                      <div className="space-y-1">
                        <label className="text-[10px] text-on-surface-variant uppercase font-bold tracking-wider">Full Name</label>
                        <input
                          type="text"
                          value={editFullName}
                          onChange={(e) => setEditFullName(e.target.value)}
                          className="input-premium !py-1.5 !text-xs w-full"
                        />
                      </div>
                      <div className="space-y-1">
                        <label className="text-[10px] text-on-surface-variant uppercase font-bold tracking-wider">Student/Allotment No</label>
                        <input
                          type="text"
                          value={editStudentNo}
                          onChange={(e) => setEditStudentNo(e.target.value)}
                          className="input-premium !py-1.5 !text-xs w-full"
                          placeholder="e.g. STU-101"
                        />
                      </div>
                      <div className="space-y-1">
                        <label className="text-[10px] text-on-surface-variant uppercase font-bold tracking-wider">Mobile</label>
                        <input
                          type="text"
                          value={editMobile}
                          onChange={(e) => setEditMobile(e.target.value)}
                          className="input-premium !py-1.5 !text-xs w-full"
                        />
                      </div>
                      <div className="space-y-1">
                        <label className="text-[10px] text-on-surface-variant uppercase font-bold tracking-wider">Father's Name</label>
                        <input
                          type="text"
                          value={editFatherName}
                          onChange={(e) => setEditFatherName(e.target.value)}
                          className="input-premium !py-1.5 !text-xs w-full"
                        />
                      </div>
                      <div className="space-y-1">
                        <label className="text-[10px] text-on-surface-variant uppercase font-bold tracking-wider">DOB</label>
                        <input
                          type="date"
                          value={editDob}
                          onChange={(e) => setEditDob(e.target.value)}
                          className="input-premium !py-1.5 !text-xs w-full"
                        />
                      </div>
                      <div className="space-y-1">
                        <label className="text-[10px] text-on-surface-variant uppercase font-bold tracking-wider">Gender</label>
                        <select
                          value={editGender}
                          onChange={(e) => setEditGender(e.target.value)}
                          className="input-premium !py-1.5 !text-xs w-full appearance-none [&>option]:bg-white [&>option]:text-slate-800"
                        >
                          <option value="">Select</option>
                          <option value="Male">Male</option>
                          <option value="Female">Female</option>
                          <option value="Other">Other</option>
                        </select>
                      </div>
                      <div className="space-y-1">
                        <label className="text-[10px] text-on-surface-variant uppercase font-bold tracking-wider">Address</label>
                        <input
                          type="text"
                          value={editAddress}
                          onChange={(e) => setEditAddress(e.target.value)}
                          className="input-premium !py-1.5 !text-xs w-full"
                        />
                      </div>
                      <div className="space-y-1">
                        <label className="text-[10px] text-on-surface-variant uppercase font-bold tracking-wider">Assigned Seat</label>
                        <input
                          type="text"
                          placeholder="e.g. 42"
                          value={editSeatNo}
                          onChange={(e) => setEditSeatNo(e.target.value)}
                          className="input-premium !py-1.5 !text-xs w-full"
                        />
                      </div>
                      <div className="space-y-1">
                        <label className="text-[10px] text-on-surface-variant uppercase font-bold tracking-wider">Shift</label>
                        <select
                          value={editShift}
                          onChange={(e) => setEditShift(e.target.value)}
                          className="input-premium !py-1.5 !text-xs w-full appearance-none [&>option]:bg-white [&>option]:text-slate-800"
                        >
                          <option value="Full Day">Full Day</option>
                          <option value="Morning">Morning</option>
                          <option value="Evening">Evening</option>
                        </select>
                      </div>
                      <div className="space-y-1">
                        <label className="text-[10px] text-on-surface-variant uppercase font-bold tracking-wider">Joining Date</label>
                        <input
                          type="date"
                          value={editJoiningDate}
                          onChange={(e) => setEditJoiningDate(e.target.value)}
                          className="input-premium !py-1.5 !text-xs w-full"
                        />
                      </div>
                      <div className="space-y-1">
                        <label className="text-[10px] text-on-surface-variant uppercase font-bold tracking-wider">Validity Expiry Date</label>
                        <input
                          type="date"
                          value={editSubscriptionEndDate}
                          onChange={(e) => setEditSubscriptionEndDate(e.target.value)}
                          className="input-premium !py-1.5 !text-xs w-full"
                        />
                      </div>
                      <div className="space-y-1">
                        <label className="text-[10px] text-on-surface-variant uppercase font-bold tracking-wider">Aadhar Number</label>
                        <input
                          type="text"
                          value={editAadharNo}
                          onChange={(e) => setEditAadharNo(e.target.value)}
                          className="input-premium !py-1.5 !text-xs w-full"
                          maxLength={12}
                        />
                      </div>
                      <div className="space-y-1">
                        <label className="text-[10px] text-on-surface-variant uppercase font-bold tracking-wider">Targeting Exam</label>
                        <input
                          type="text"
                          value={editTargetingExam}
                          onChange={(e) => setEditTargetingExam(e.target.value)}
                          className="input-premium !py-1.5 !text-xs w-full"
                          placeholder="e.g. UPSC, NEET"
                        />
                      </div>
                    </div>
                  ) : (
                    <div className="mt-4 grid grid-cols-2 sm:grid-cols-3 gap-3 sm:gap-4 text-sm">
                      <InfoField label="Father's Name" value={selectedMember.father_name || 'N/A'} />
                      <InfoField label="Mobile" value={selectedMember.mobile} />
                      <InfoField label="DOB / Gender" value={`${selectedMember.dob ? selectedMember.dob.split('T')[0] : 'N/A'} / ${selectedMember.gender || 'N/A'}`} />
                      <InfoField label="Aadhar Number" value={selectedMember.aadhar_no || 'N/A'} />
                      <InfoField label="Targeting Exam" value={selectedMember.targeting_exam || 'N/A'} />
                      <InfoField label="Address" value={selectedMember.address || 'N/A'} />
                      <InfoField label="Assigned Seat" value={selectedMember.seat_no ? `Seat ${selectedMember.seat_no}` : 'Not Allocated'} />
                      <InfoField label="Shift" value={selectedMember.shift || 'N/A'} />
                      <InfoField label="Joining Date" value={selectedMember.joining_date ? formatDate(selectedMember.joining_date) : 'N/A'} />
                      {(() => {
                        let label = "";
                        let colorClass = "text-emerald-700 font-bold";
                        
                        if (selectedMember.status === 'LEFT' || selectedMember.left_at) {
                          if (selectedMember.left_with_dues) {
                            label = `Left with Dues (Remaining: ₹${selectedMember.loss_amount || selectedMember.outstanding_dues || 0})`;
                            colorClass = "text-red-600 font-bold animate-pulse";
                          } else {
                            label = "Left (Clear)";
                            colorClass = "text-slate-600 font-bold";
                          }
                        } else if (selectedMember.pay_later === true && (selectedMember.outstanding_dues || 0) > 0) {
                          label = `Pay Later (Pending: ₹${selectedMember.outstanding_dues || selectedMember.plan_amount || 0})`;
                          colorClass = "text-amber-800 font-bold animate-pulse";
                        } else if ((selectedMember.outstanding_dues || 0) > 0) {
                          label = `Partial Payment (Pending: ₹${selectedMember.outstanding_dues})`;
                          colorClass = "text-orange-700 font-bold animate-pulse";
                        } else {
                          label = "Paid (Clear)";
                          colorClass = "text-emerald-700 font-bold";
                        }

                        return (
                          <div className="col-span-2">
                            <div className="text-[10px] text-on-surface-variant uppercase font-bold tracking-wider mb-0.5">Payment Status</div>
                            <div className={`${colorClass} text-sm`}>{label}</div>
                          </div>
                        );
                      })()}
                    </div>
                  )}
                </div>
              </div>

              {/* Transaction Ledger */}
              <h4 className="text-xs font-bold text-on-surface-variant mb-3 uppercase tracking-widest">Payment History</h4>
              <div className="bg-white/[0.03] border border-white/[0.04] rounded-xl overflow-x-auto max-h-48 overflow-y-auto" data-lenis-prevent="true">
                <table className="w-full min-w-[500px] text-left text-sm relative">
                  <thead className="bg-slate-900 sticky top-0 text-on-surface-variant text-xs uppercase tracking-wider">
                    <tr>
                      <th className="px-4 py-2.5">Date</th>
                      <th className="px-4 py-2.5">Amount</th>
                      <th className="px-4 py-2.5">Mode</th>
                      <th className="px-4 py-2.5">Notes / Plan Details</th>
                    </tr>
                  </thead>
                  <tbody className="text-white divide-y divide-white/[0.04]">
                    {memberPayments.length === 0 ? (
                      <tr>
                        <td colSpan={4} className="text-center py-4 text-on-surface-variant italic">
                          No payment records found.
                        </td>
                      </tr>
                    ) : (
                      memberPayments.map(p => (
                        <tr key={p.id} className="hover:bg-white/[0.02]">
                          <td className="px-4 py-3 whitespace-nowrap">
                            {formatDate(p.paid_at || p.created_at)}
                          </td>
                          <td className="px-4 py-3 font-bold text-emerald-400">
                            ₹{p.amount?.toLocaleString('en-IN')}
                          </td>
                          <td className="px-4 py-3">
                            <span className="badge badge-info">{p.payment_mode || "Cash"}</span>
                          </td>
                          <td className="px-4 py-3 text-xs text-on-surface-variant min-w-[120px] max-w-[200px] break-words whitespace-normal">
                            {p.notes || "—"}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>

              {/* Dynamic Renewal Options Expandable Card */}
              {/* Dynamic Renewal Options Expandable Card */}
              {isRenewingInline && (
                <div className="mt-5 p-5 rounded-2xl bg-white/[0.02] border border-amber-200 space-y-4 animate-fade-in-fast">
                  <div className="flex items-center gap-2 text-amber-700 text-xs font-bold uppercase tracking-wider">
                    <span className="material-symbols-outlined text-base">payments</span>
                    Renewal Payment Customization
                  </div>
                  
                  {/* Duration Period Type */}
                  <div className="space-y-2">
                    <label className="text-[10px] uppercase font-bold text-on-surface-variant">Duration Period Type</label>
                    <div className="flex gap-2">
                      <button
                        type="button"
                        onClick={() => handleDurationTypeChange("Months")}
                        className={`py-1.5 px-3 rounded-lg text-xs font-bold transition-all border ${
                          renewDurationType === "Months"
                            ? "bg-[#1e40af] text-white border-[#1e40af]"
                            : "bg-slate-200 hover:bg-slate-300 text-slate-800 border-slate-300"
                        }`}
                      >
                        Months System
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDurationTypeChange("Days")}
                        className={`py-1.5 px-3 rounded-lg text-xs font-bold transition-all border ${
                          renewDurationType === "Days"
                            ? "bg-[#1e40af] text-white border-[#1e40af]"
                            : "bg-slate-200 hover:bg-slate-300 text-[#003178] border-[#003178]"
                        }`}
                      >
                        Days System
                      </button>
                    </div>
                  </div>

                  {/* Membership Duration Selection */}
                  {renewDurationType === "Months" ? (
                    <div className="space-y-2">
                      <label className="text-[10px] uppercase font-bold text-on-surface-variant block">Membership Duration (Months)</label>
                      <div className="grid grid-cols-5 gap-1.5">
                        {[1, 3, 6, 12].map((m) => (
                          <button
                            key={m}
                            type="button"
                            onClick={() => {
                              setRenewDuration(m);
                              setRenewIsCustomDuration(false);
                            }}
                            className={`py-1.5 px-2 rounded-xl text-xs font-bold transition-all border ${
                              !renewIsCustomDuration && renewDuration === m
                                ? "bg-[#1e40af] text-white border-[#1e40af] shadow-md"
                                : "bg-slate-200 hover:bg-slate-300 text-slate-800 border-slate-300"
                            }`}
                          >
                            {m}M
                          </button>
                        ))}
                        <button
                          type="button"
                          onClick={() => setRenewIsCustomDuration(true)}
                          className={`py-1.5 px-2 rounded-xl text-xs font-bold transition-all border ${
                            renewIsCustomDuration
                              ? "bg-[#1e40af] text-white border-[#1e40af] shadow-md"
                              : "bg-slate-200 hover:bg-slate-300 text-slate-800 border-slate-300"
                          }`}
                        >
                          Custom
                        </button>
                      </div>
                      {renewIsCustomDuration && (
                        <div className="max-w-[150px] mt-1.5">
                          <input
                            type="number"
                            min="1"
                            value={renewCustomMonths}
                            onChange={(e) => setRenewCustomMonths(e.target.value)}
                            className="input-premium !py-1.5 !text-xs w-full"
                            placeholder="Enter months..."
                          />
                        </div>
                      )}
                    </div>
                  ) : (
                    <div className="space-y-1">
                      <label className="text-[10px] uppercase font-bold text-on-surface-variant block">Membership Duration (Days)</label>
                      <input
                        type="number"
                        min="1"
                        required
                        value={renewDurationDays}
                        onChange={(e) => setRenewDurationDays(e.target.value === "" ? "" : Math.max(1, Number(e.target.value)))}
                        className="input-premium !py-1.5 !text-xs max-w-[150px]"
                        placeholder="e.g. 15"
                      />
                    </div>
                  )}

                  {/* Pricing Configurations */}
                  <div className="grid grid-cols-3 gap-4">
                    <div>
                      <label className="text-[10px] uppercase font-bold text-on-surface-variant mb-1 block">
                        Base Price (₹/{renewDurationType === "Days" ? "day" : "mo"})
                      </label>
                      <input
                        type="number"
                        min="0"
                        value={renewPrice}
                        onChange={(e) => setRenewPrice(Math.max(0, Number(e.target.value)))}
                        className="input-premium !py-2 !text-sm w-full"
                      />
                    </div>
                    <div>
                      <label className="text-[10px] uppercase font-bold text-on-surface-variant mb-1 block">Total Discount (₹)</label>
                      <input
                        type="number"
                        min="0"
                        value={renewDiscount}
                        onChange={(e) => setRenewDiscount(Math.max(0, Number(e.target.value)))}
                        className="input-premium !py-2 !text-sm w-full"
                      />
                    </div>
                    <div>
                      <label className="text-[10px] uppercase font-bold text-on-surface-variant mb-1 block">Payment Mode</label>
                      <select
                        disabled={isActionLoading}
                        value={renewPaymentMode}
                        onChange={(e) => setRenewPaymentMode(e.target.value)}
                        className="input-premium !py-2 !text-sm w-full appearance-none [&>option]:bg-white [&>option]:text-slate-800 disabled:opacity-50"
                      >
                        <option value="Cash">Cash</option>
                        <option value="UPI">UPI</option>
                        <option value="Card">Card</option>
                        <option value="Online">Online</option>
                      </select>
                    </div>
                  </div>

                  <div className="flex justify-between items-center bg-white/[0.02] border border-white/[0.04] p-3 rounded-xl text-xs mt-2">
                    <span className="text-on-surface-variant">
                      {renewDurationType === "Days" ? (
                        <>Calculated: ₹{renewPrice.toLocaleString('en-IN')}/day * {renewDurationDays || '30'} day(s) - ₹{renewDiscount.toLocaleString('en-IN')}</>
                      ) : (
                        <>Calculated: ₹{renewPrice.toLocaleString('en-IN')}/mo * {renewIsCustomDuration ? (renewCustomMonths || '1') : renewDuration} month(s) - ₹{renewDiscount.toLocaleString('en-IN')}</>
                      )}
                    </span>
                    <span className="font-bold text-emerald-400">
                      {renewDurationType === "Days" ? (
                        <span>Final Price: ₹{Math.max(0, (renewPrice * (Number(renewDurationDays) || 30)) - renewDiscount).toLocaleString('en-IN')}</span>
                      ) : (
                        <span>Final Price: ₹{Math.max(0, (renewPrice * (renewIsCustomDuration ? (parseInt(renewCustomMonths) || 1) : renewDuration)) - renewDiscount).toLocaleString('en-IN')}</span>
                      )}
                    </span>
                  </div>
                </div>
              )}

              {/* Mark as Left sub-form */}
              {isMarkingLeft && (
                <div className="mt-5 p-5 rounded-2xl bg-white/[0.02] border border-red-500/20 space-y-4 animate-fade-in-fast">
                  <div className="flex items-center gap-2 text-red-400 text-xs font-bold uppercase tracking-wider">
                    <span className="material-symbols-outlined text-base">directions_run</span>
                    Mark Member as Left (Release Seat)
                  </div>
                  
                  {/* Left Date and Reason */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label className="text-[10px] uppercase font-bold text-on-surface-variant mb-1 block">Left Date</label>
                      <input
                        type="date"
                        value={leftDate}
                        onChange={(e) => setLeftDate(e.target.value)}
                        className="input-premium !py-2 !text-sm w-full"
                      />
                    </div>
                    <div>
                      <label className="text-[10px] uppercase font-bold text-on-surface-variant mb-1 block">Left Reason / Notes</label>
                      <input
                        type="text"
                        value={leftReason}
                        onChange={(e) => setLeftReason(e.target.value)}
                        className="input-premium !py-2 !text-sm w-full"
                        placeholder="e.g. Finished exams / shifted out"
                      />
                    </div>
                  </div>

                  {/* Left with Unpaid Dues? (Loss Payment) */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-1">
                    <div 
                      className={`flex items-center gap-2 border p-3 rounded-xl transition-all cursor-pointer select-none ${
                        leftWithDues 
                          ? 'bg-red-500/10 border-red-500/30' 
                          : 'bg-slate-200 hover:bg-slate-300 border-slate-300'
                      }`}
                      onClick={() => setLeftWithDues(!leftWithDues)}
                    >
                      <input
                        type="checkbox"
                        checked={leftWithDues}
                        onChange={(e) => setLeftWithDues(e.target.checked)}
                        onClick={(e) => e.stopPropagation()}
                        className="w-4 h-4 rounded text-red-500 focus:ring-red-500 border-slate-300 cursor-pointer"
                      />
                      <div>
                        <span className="text-xs font-bold text-slate-800 block">Left with Unpaid Dues (Loss)</span>
                        <span className="text-[9px] text-slate-500">Record unpaid fees as loss</span>
                      </div>
                    </div>
                    
                    {leftWithDues && (
                      <div className="animate-scale-in">
                        <label className="text-[10px] uppercase font-bold text-on-surface-variant mb-1 block">Outstanding Dues (₹)</label>
                        <input
                          type="number"
                          min="0"
                          value={leftLossAmount}
                          onChange={(e) => {
                            const val = e.target.value;
                            setLeftLossAmount(val === "" ? "" : Math.max(0, Number(val)));
                          }}
                          className="input-premium !py-2 !text-sm w-full"
                        />
                      </div>
                    )}
                  </div>
                </div>
              )}

              {/* Settle Loss Payment sub-form */}
              {isSettlingLoss && (
                <div className="mt-5 p-5 rounded-2xl bg-emerald-50/50 border border-emerald-500/30 space-y-4 animate-fade-in-fast">
                  <div className="flex items-center gap-2 text-emerald-700 text-xs font-bold uppercase tracking-wider">
                    <span className="material-symbols-outlined text-base">price_check</span>
                    Settle Loss Fee (Unpaid Amount: ₹{(selectedMember.loss_amount || 0).toLocaleString('en-IN')})
                  </div>
                  
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div>
                      <label className="text-[10px] uppercase font-bold text-slate-600 mb-1 block">Amount Paid (₹)</label>
                      <input
                        type="number"
                        min="1"
                        value={settleLossAmount}
                        onChange={(e) => setSettleLossAmount(e.target.value === "" ? "" : Number(e.target.value))}
                        className="input-premium !py-2 !text-sm w-full font-bold"
                      />
                    </div>
                    <div>
                      <label className="text-[10px] uppercase font-bold text-slate-600 mb-1 block">Payment Mode</label>
                      <select
                        value={settleLossPaymentMode}
                        onChange={(e) => setSettleLossPaymentMode(e.target.value)}
                        className="input-premium !py-2 !text-sm w-full"
                      >
                        <option value="Cash">Cash</option>
                        <option value="Online">Online</option>
                        <option value="UPI">UPI</option>
                        <option value="Card">Card</option>
                      </select>
                    </div>
                    <div>
                      <label className="text-[10px] uppercase font-bold text-slate-600 mb-1 block">Payment Date</label>
                      <input
                        type="date"
                        value={settleLossDate}
                        onChange={(e) => setSettleLossDate(e.target.value)}
                        className="input-premium !py-2 !text-sm w-full"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="text-[10px] uppercase font-bold text-slate-600 mb-1 block">Remarks / Notes</label>
                    <input
                      type="text"
                      value={settleLossNotes}
                      onChange={(e) => setSettleLossNotes(e.target.value)}
                      className="input-premium !py-2 !text-sm w-full"
                      placeholder="e.g. Cleared loss payment in cash"
                    />
                  </div>

                  <div className="flex items-center gap-2 cursor-pointer select-none" onClick={() => setSettleLossReactivate(!settleLossReactivate)}>
                    <input
                      type="checkbox"
                      checked={settleLossReactivate}
                      onChange={(e) => setSettleLossReactivate(e.target.checked)}
                      onClick={(e) => e.stopPropagation()}
                      className="w-4 h-4 rounded text-emerald-600 focus:ring-emerald-500 border-slate-300 cursor-pointer"
                    />
                    <span className="text-xs font-bold text-slate-800">Reactivate Student Membership</span>
                  </div>
                </div>
              )}
            </div>

            {/* Modal Actions */}
            <div className="px-4 sm:px-6 py-4 border-t border-white/[0.06] grid grid-cols-2 sm:flex sm:flex-wrap gap-2 sm:gap-3 bg-white/[0.02]">
              {isEditingProfile ? (
                <>
                  <button disabled={isActionLoading} onClick={() => setIsEditingProfile(false)} className="col-span-1 btn-ghost px-4 py-2.5 disabled:opacity-50 text-xs font-bold border border-slate-300 text-slate-700 hover:bg-slate-50">
                    Cancel
                  </button>
                  <button disabled={isActionLoading} onClick={handleUpdateProfile} className="col-span-1 btn-primary px-4 py-2.5 sm:flex-1 flex justify-center items-center gap-2 disabled:opacity-50 text-xs font-bold">
                    {isActionLoading ? <span className="material-symbols-outlined animate-spin text-base">progress_activity</span> : null}
                    Save
                  </button>
                </>
              ) : !isRenewingInline && !isMarkingLeft && !isSettlingLoss ? (
                <>
                  {isAdmin && (
                    <button disabled={isActionLoading} onClick={() => handleDelete(selectedMember.id)} className="col-span-1 btn-danger px-2 sm:px-4 py-2 disabled:opacity-50 flex justify-center items-center gap-1 text-[11px] sm:text-xs font-bold">
                      <span className="material-symbols-outlined text-sm sm:text-base">delete</span>
                      Delete
                    </button>
                  )}
                  <button disabled={isActionLoading} onClick={() => handleToggleStatus(selectedMember)} className="col-span-1 btn-ghost px-2 sm:px-4 py-2 disabled:opacity-50 text-[#1e40af] border border-[#1e40af]/30 hover:bg-[#1e40af]/5 text-[11px] sm:text-xs font-bold flex justify-center items-center gap-1">
                    <span className="material-symbols-outlined text-sm sm:text-base">{selectedMember.is_active ? 'toggle_off' : 'toggle_on'}</span>
                    {selectedMember.is_active ? 'Deactivate' : 'Activate'}
                  </button>
                  <button disabled={isActionLoading} onClick={() => setIsMarkingLeft(true)} className="col-span-1 btn-ghost px-2 sm:px-4 py-2 disabled:opacity-50 text-red-500 border border-red-500/20 hover:bg-red-500/10 text-[11px] sm:text-xs font-bold flex justify-center items-center gap-1">
                    <span className="material-symbols-outlined text-sm sm:text-base">directions_run</span>
                    Mark Left
                  </button>
                  {isAdmin && (
                    <button disabled={isActionLoading} onClick={() => handleExportMemberPDF(selectedMember)} className="col-span-1 btn-ghost px-2 sm:px-4 py-2 disabled:opacity-50 text-indigo-500 border border-indigo-500/20 hover:bg-indigo-500/10 text-[11px] sm:text-xs font-bold flex justify-center items-center gap-1">
                      <span className="material-symbols-outlined text-sm sm:text-base">picture_as_pdf</span>
                      Print PDF
                    </button>
                  )}
                  <button disabled={isActionLoading} onClick={() => setIsEditingProfile(true)} className="col-span-1 btn-ghost px-2 sm:px-4 py-2 disabled:opacity-50 text-[11px] sm:text-xs font-bold border border-slate-300 text-slate-700 hover:bg-slate-50 flex items-center justify-center gap-1">
                    <span className="material-symbols-outlined text-sm sm:text-base">edit</span>
                    Edit Profile
                  </button>
                  <button disabled={isActionLoading} onClick={() => {
                    setSelectedMember(null);
                    router.push(`/dashboard/admission?edit=${selectedMember.id}`);
                  }} className="col-span-1 btn-ghost px-2 sm:px-4 py-2 disabled:opacity-50 text-[11px] sm:text-xs font-bold border border-slate-300 text-slate-700 hover:bg-slate-50 flex items-center justify-center gap-1">
                    <span className="material-symbols-outlined text-sm sm:text-base">app_registration</span>
                    Edit in Admission
                  </button>

                  {(selectedMember.left_with_dues || (selectedMember.loss_amount || 0) > 0) ? (
                    <button disabled={isActionLoading} onClick={() => setIsSettlingLoss(true)} className="col-span-2 btn-primary !bg-emerald-600 hover:!bg-emerald-700 !text-white px-4 py-2.5 flex justify-center items-center gap-2 disabled:opacity-50 text-xs font-bold mt-1 sm:mt-0">
                      <span className="material-symbols-outlined text-base">payments</span>
                      Settle Loss Fee (₹{(selectedMember.loss_amount || 0).toLocaleString('en-IN')})
                    </button>
                  ) : (
                    <button disabled={isActionLoading} onClick={() => setIsRenewingInline(true)} className="col-span-2 btn-primary px-4 py-2.5 sm:flex-1 flex justify-center items-center gap-2 disabled:opacity-50 text-xs font-bold mt-1 sm:mt-0">
                      Renew Subscription
                    </button>
                  )}
                </>
              ) : isRenewingInline ? (
                <>
                  <button disabled={isActionLoading} onClick={() => setIsRenewingInline(false)} className="btn-ghost px-4 py-2.5 disabled:opacity-50 text-xs font-bold">
                    Cancel
                  </button>
                  <button disabled={isActionLoading} onClick={() => handleRenew(selectedMember)} className="btn-primary px-4 py-2.5 flex-1 flex justify-center items-center gap-2 disabled:opacity-50 text-xs font-bold">
                    {isActionLoading ? <span className="material-symbols-outlined animate-spin text-base">progress_activity</span> : null}
                    Confirm Renewal & Print
                  </button>
                </>
              ) : isSettlingLoss ? (
                <>
                  <button disabled={isActionLoading} onClick={() => setIsSettlingLoss(false)} className="btn-ghost px-4 py-2.5 disabled:opacity-50 text-xs font-bold border border-slate-300 text-slate-700">
                    Cancel
                  </button>
                  <button disabled={isActionLoading} onClick={() => handleSettleLossPayment(selectedMember)} className="btn-primary !bg-emerald-600 hover:!bg-emerald-700 !text-white px-4 py-2.5 flex-1 flex justify-center items-center gap-2 disabled:opacity-50 text-xs font-bold">
                    {isActionLoading ? <span className="material-symbols-outlined animate-spin text-base">progress_activity</span> : null}
                    Confirm Loss Settlement
                  </button>
                </>
              ) : (
                <>
                  <button disabled={isActionLoading} onClick={() => setIsMarkingLeft(false)} className="btn-ghost px-4 py-2.5 disabled:opacity-50 text-xs font-bold">
                    Cancel
                  </button>
                  <button disabled={isActionLoading} onClick={() => handleMarkLeft(selectedMember)} className="btn-danger px-4 py-2.5 flex-1 flex justify-center items-center gap-2 disabled:opacity-50 text-xs font-bold">
                    {isActionLoading ? <span className="material-symbols-outlined animate-spin text-base">progress_activity</span> : null}
                    Confirm Member Left
                  </button>
                </>
              )}
            </div>
          </div>
        </div>,
        document.body
      )}
    </div>
  );
}

function InfoField({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <div className="text-[10px] text-on-surface-variant uppercase font-bold tracking-wider mb-0.5">{label}</div>
      <div className="text-white text-sm break-words whitespace-normal">{value}</div>
    </div>
  );
}

const loadImage = (url: string): Promise<HTMLImageElement> => {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.src = url;
    img.onload = () => resolve(img);
    img.onerror = (err) => reject(err);
  });
}

