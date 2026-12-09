import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Button,
  Card,
  DatePicker,
  Form,
  Input,
  InputNumber,
  Select,
  Space,
  Alert,
  App,
  Switch,
  Tooltip
} from 'antd';
import { useAsyncLoading } from '../hooks/useAsyncLoading';
import { disableFutureDate } from '../utils/dateConstraints';
import { usePageTabs, useTabDataRefresh, useTabPaneKey } from '../context/PageTabsContext';
import { resolveTabIdentity } from '../utils/pageTabs';
import { useNavigate, useParams, useSearchParams, useLocation, Navigate } from 'react-router-dom';
import dayjs from '../utils/dayjsSetup';
import { Voucher, isNewVoucherNav } from '../services/voucher';
import type { VoucherFormNavTarget } from '../services/voucher';
import type { Attachment, VoucherStatus } from '../types';
import { ErpApi } from '../services/erpApi';
import { useApp } from '../context/AppContext';
import { getCurrentOperatorName, getCurrentOperatorUsername, useAuth } from '../context/AuthContext';
import { useOperatorDisplayLookup } from '../hooks/useOperatorDisplayLookup';
import { useVoucherPageNavigation } from '../hooks/useVoucherPageNavigation';
import {
  normalizePreparedByForSave,
  resolveOperatorDisplayName
} from '../utils/operatorDisplayName';
import { confirmDanger, confirmWarning } from '../utils/confirmAction';
import BusinessTypeHint from '../components/BusinessTypeHint';
import VoucherPhraseAutoComplete from '../components/VoucherPhraseAutoComplete';
import { rememberVoucherPhrasesFromVoucher } from '../services/voucherPhraseCatalog';
import VoucherEntrySheet from '../components/VoucherEntrySheet';
import VoucherSheetTools from '../components/VoucherSheetTools';
import VoucherFormActions from '../components/VoucherFormActions';
import VoucherExamples from '../components/VoucherExamples';
import InvoiceRecognizeSwitch from '../components/InvoiceRecognizeSwitch';
import {
  buildAttachmentDisplayName,
  enrichAttachmentDisplayNames
} from '../utils/attachmentName';
import { isInvoiceRecognizableFile, mergeInvoiceNumbers, parseInvoiceNumbersList, removeInvoiceNumbers } from '../utils/invoiceNumberExtract';
import {
  duplicateAttachmentMessage,
  findDuplicateAttachment
} from '../utils/attachmentDuplicate';
import { recognizeInvoiceNumbersFromFile } from '../services/invoiceNumberRecognition';
import { readInvoiceRecognizeOnUpload } from '../hooks/useInvoiceRecognizeOnUpload';
import { resolveUploadFile, resolveUploadFileName } from '../utils/uploadFile';
import { syncSalesVoucherMeta } from '../utils/salesInvoiceTax';
import { INVOICE_TYPE, INVOICE_TYPE_OPTIONS } from '../constants/invoice';
import { isCarryForwardVoucher, CARRY_FORWARD_VOUCHER_READONLY_TIP } from '../utils/carryForwardVoucher';
import {
  expectedCarryForwardDate,
  expectedProfitLossClosingDate,
  formatStoredProfitLossClosingPeriod,
  formatStoredTaxExemptionPeriod
} from '../utils/reportPeriod';

const VOUCHER_TYPE = '记';
const EYE_CARE_KEY = 'voucherEyeCare';
const FULLSCREEN_KEY = 'voucherFullscreen';
const VOUCHER_LIST_PATH = '/vouchers';
const SAVE_MSG_KEY = 'voucher-save';

type VoucherNavState = {
  skipInit?: boolean;
  voucher?: Awaited<ReturnType<typeof Voucher.getById>>;
  mode?: 'new';
  presetDate?: string;
};

const BUSINESS_TYPES = [
  '日常费用',
  '销售收入',
  '采购支出',
  '工资薪酬',
  '固定资产',
  '税费缴纳',
  '银行往来',
  '其他'
];

function roundMoney(n) {
  return Math.round((parseFloat(n) || 0) * 100) / 100;
}

type FormEntry = {
  key: number;
  summary: string;
  accountId: string;
  accountCode: string;
  accountName: string;
  debit: string | number;
  credit: string | number;
};

const emptyEntry = (): FormEntry => ({
  key: Date.now() + Math.random(),
  summary: '',
  accountId: '',
  accountCode: '',
  accountName: '',
  debit: '',
  credit: ''
});

export default function VoucherForm() {
  const { id: routeId } = useParams();
  const location = useLocation();
  const [searchParams] = useSearchParams();
  const insertDate = searchParams.get('date');
  const insertNumber = searchParams.get('number');
  const isInsert = Boolean(!routeId && insertNumber);
  const urlPresetDate = searchParams.get('date');
  const initKey = routeId
    ? `edit:${routeId}`
    : isInsert
      ? `insert:${insertDate ?? ''}:${insertNumber ?? ''}`
      : 'new';
  const initializedKeyRef = useRef<string | null>(null);
  const skipPageInitRef = useRef(false);
  const savedSnapshotRef = useRef<string | null>(null);
  const [snapshotVersion, setSnapshotVersion] = useState(0);
  const bumpSnapshotBaseline = useCallback(() => {
    setSnapshotVersion((v) => v + 1);
  }, []);
  const navigate = useNavigate();
  const paneKey = useTabPaneKey();
  const tabDataRefresh = useTabDataRefresh();
  const handledTabRefreshRef = useRef(tabDataRefresh);
  const { closeTabAndOpen, activeKey } = usePageTabs();
  const { message, modal } = App.useApp();
  const { accounts, refresh } = useApp();
  const { user, canAccessOwnVoucher, canMutateVoucher, can } = useAuth();
  const { openNewVoucher: openNewVoucherTab } = useVoucherPageNavigation();
  const operatorLookup = useOperatorDisplayLookup();
  const [form] = Form.useForm();
  const [editingId, setEditingId] = useState<string | null>(routeId ?? null);
  const isEdit = editingId !== null;
  const [entries, setEntries] = useState<FormEntry[]>([emptyEntry(), emptyEntry()]);
  const [attachments, setAttachments] = useState<Attachment[]>([]);
  const [attachmentPanelOpen, setAttachmentPanelOpen] = useState(false);
  const attachmentsRef = useRef<Attachment[]>([]);
  const uploadQueueRef = useRef(Promise.resolve());
  const uploadToastRef = useRef({ count: 0, timer: 0 as ReturnType<typeof setTimeout> | 0 });
  const uploadBusyCountRef = useRef(0);
  const [attachmentUploadStatus, setAttachmentUploadStatus] = useState<string | null>(null);
  attachmentsRef.current = attachments;
  const [voucherNumber, setVoucherNumber] = useState('');
  const [voucherStatus, setVoucherStatus] = useState<VoucherStatus>(Voucher.STATUS.DRAFT);
  const [approvalLocked, setApprovalLocked] = useState(false);
  const [reviewedBy, setReviewedBy] = useState('');
  const [ownerAccountId, setOwnerAccountId] = useState<number | undefined>(user?.accountId);
  const [isRedLetter, setIsRedLetter] = useState(false);
  const [loading, setLoading] = useState(Boolean(routeId));
  const [adjacent, setAdjacent] = useState<{
    older: Awaited<ReturnType<typeof Voucher.getById>> | null;
    newer: VoucherFormNavTarget | null;
  }>({ older: null, newer: null });
  const [eyeCare, setEyeCare] = useState(() => localStorage.getItem(EYE_CARE_KEY) === '1');
  const [fullscreen, setFullscreen] = useState(() => localStorage.getItem(FULLSCREEN_KEY) === '1');
  const [phraseAutoRemember, setPhraseAutoRemember] = useState(false);
  const [carryForwardPeriodLabel, setCarryForwardPeriodLabel] = useState('');
  const [carryForwardReadOnly, setCarryForwardReadOnly] = useState(false);
  const [saving, setSaving] = useState(false);
  const { loading: unapproving, run: runUnapprove } = useAsyncLoading();
  const { loading: lockToggling, run: runToggleApprovalLock } = useAsyncLoading();

  const readOnly =
    user?.role === 'readonly' ||
    (isEdit && (carryForwardReadOnly || !Voucher.canEditVoucher(voucherStatus)));

  const canToggleApprovalLock =
    isEdit &&
    voucherStatus === Voucher.STATUS.DRAFT &&
    !carryForwardReadOnly &&
    canMutateVoucher({ createdByAccountId: ownerAccountId, status: voucherStatus });

  if (!isEdit && user?.role === 'readonly') {
    return <Navigate to="/" replace />;
  }

  const voucherDate = Form.useWatch('voucherDate', form);
  const businessType = Form.useWatch('businessType', form);
  const invoiceType = Form.useWatch('invoiceType', form);
  const signatory = Form.useWatch('signatory', form);
  const totals = useMemo(() => Voucher.calcTotals(entries), [entries]);
  const operatorAccountId = ownerAccountId ?? user?.accountId;
  const displaySignatory = useMemo(
    () => resolveOperatorDisplayName(signatory, operatorLookup, operatorAccountId),
    [signatory, operatorLookup, operatorAccountId]
  );
  const displayReviewedBy = useMemo(
    () => resolveOperatorDisplayName(reviewedBy, operatorLookup),
    [reviewedBy, operatorLookup]
  );

  useEffect(() => {
    const rawSignatory = String(form.getFieldValue('signatory') || '').trim();
    if (!rawSignatory || operatorLookup.byLabel.size === 0) return;
    const resolved = resolveOperatorDisplayName(
      rawSignatory,
      operatorLookup,
      operatorAccountId
    );
    if (resolved && resolved !== rawSignatory) {
      form.setFieldValue('signatory', resolved);
    }
  }, [operatorLookup, operatorAccountId, form]);

  const buildFormSnapshot = useCallback(() => {
    const values = form.getFieldsValue();
    const normAmount = (v: unknown) => {
      const n = parseFloat(String(v));
      return Number.isFinite(n) ? String(Math.round(n * 100) / 100) : '';
    };
    return JSON.stringify({
      voucherDate: values.voucherDate?.format?.('YYYY-MM-DD') ?? '',
      businessType: values.businessType ?? '',
      invoiceType: values.invoiceType ?? '',
      taxAmount: normAmount(values.taxAmount),
      invoiceNumbers: String(values.invoiceNumbers ?? '').trim(),
      remark: String(values.remark ?? '').trim(),
      signatory: String(values.signatory ?? '').trim(),
      voucherNumber,
      entries: entries.map((e) => ({
        summary: e.summary || '',
        accountId: e.accountId || '',
        debit: normAmount(e.debit),
        credit: normAmount(e.credit)
      })),
      attachmentIds: attachments.map((a) => a.id).sort()
    });
  }, [form, voucherNumber, entries, attachments]);

  const hasUnsavedChanges = useCallback(() => {
    if (savedSnapshotRef.current === null) return false;
    return buildFormSnapshot() !== savedSnapshotRef.current;
  }, [buildFormSnapshot]);

  const markFormSaved = useCallback(() => {
    savedSnapshotRef.current = buildFormSnapshot();
  }, [buildFormSnapshot]);

  useEffect(() => {
    markFormSaved();
    // 仅在翻页/加载后 bumpSnapshotBaseline 时重设基线，避免编辑过程中误重置
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [snapshotVersion]);

  const refreshFormAdjacent = useCallback(async (currentId: string | null) => {
    const next = await Voucher.getFormAdjacent(currentId);
    setAdjacent(next);
  }, []);

  const loadDefaultSignatory = useCallback(() => {
    const fromUser = String(user?.nickname || '').trim() || String(user?.username || '').trim();
    if (fromUser) return fromUser;
    return getCurrentOperatorName();
  }, [user?.nickname, user?.username]);

  const applyVoucherToForm = useCallback(
    async (v: NonNullable<Awaited<ReturnType<typeof Voucher.getById>>>) => {
      if (!v || v.status === 'locked') {
        message.error('该凭证不可编辑');
        return false;
      }
      if (!canAccessOwnVoucher(v)) {
        message.error('无权查看该凭证');
        return false;
      }
      if (!canMutateVoucher(v) && v.status === Voucher.STATUS.DRAFT) {
        message.error(
          v.createdByAccountId
            ? '无权修改他人的凭证'
            : '该凭证为历史数据、无归属人，仅管理员可修改'
        );
        return false;
      }

      setCarryForwardReadOnly(false);
      setCarryForwardPeriodLabel('');
      if (isCarryForwardVoucher(v)) {
        setCarryForwardReadOnly(true);
        message.warning(CARRY_FORWARD_VOUCHER_READONLY_TIP);
      }

      form.setFieldsValue({
        voucherDate: dayjs(
          v.isTaxExemptionCarryForward
            ? expectedCarryForwardDate(v) || v.date
            : v.isProfitLossClosing
              ? expectedProfitLossClosingDate(v) || v.date
              : v.date
        ),
        attachmentCount: v.attachmentCount || 0,
        businessType: v.businessType || '其他',
        invoiceType: v.invoiceType || INVOICE_TYPE.NONE,
        taxAmount: v.taxAmount || undefined,
        invoiceNumbers: v.invoiceNumbers || '',
        remark: v.remark || '',
        signatory: v.preparedBy || v.reviewedBy || v.postedBy || v.cashierBy || ''
      });
      setEditingId(v.id);
      setOwnerAccountId(v.createdByAccountId);
      setVoucherNumber(v.voucherNumber);
      setVoucherStatus(v.status || Voucher.STATUS.DRAFT);
      setApprovalLocked(Boolean(v.approvalLocked));
      setCarryForwardPeriodLabel(
        v.isTaxExemptionCarryForward
          ? formatStoredTaxExemptionPeriod(v)
          : v.isProfitLossClosing
            ? formatStoredProfitLossClosingPeriod(v)
            : ''
      );
      setReviewedBy(v.reviewedBy || '');
      setIsRedLetter(Voucher.isRedLetterVoucher(v));
      const autoGenerated = Boolean(
        v.isProfitLossClosing || v.isTaxExemptionCarryForward
      );
      // 系统结转凭证的数值 0 是空方；手工凭证的数值 0 是明确录入，需保留显示
      const normalizeLoadedAmount = (value) => {
        if (value === 0) return autoGenerated ? '' : '0';
        return value ?? '';
      };
      setEntries(
        v.entries.map((e) => ({
          key: Date.now() + Math.random(),
          summary: e.summary || '',
          accountId: e.accountId || '',
          accountCode: e.accountCode || '',
          accountName: e.accountName || '',
          debit: normalizeLoadedAmount(e.debit),
          credit: normalizeLoadedAmount(e.credit)
        }))
      );
      const atts: Attachment[] = [];
      if (v.attachmentIds) {
        for (const attId of v.attachmentIds) {
          const att = await Voucher.getAttachment(attId);
          if (att) atts.push(att);
        }
      }
      setAttachments(atts);
      attachmentsRef.current = atts;
      setAttachmentPanelOpen(false);
      await refreshFormAdjacent(v.id);
      bumpSnapshotBaseline();
      return true;
    },
    [
      bumpSnapshotBaseline,
      canAccessOwnVoucher,
      canMutateVoucher,
      form,
      message,
      operatorLookup,
      refreshFormAdjacent
    ]
  );

  const applyNewVoucherForm = useCallback(
    async (options: { presetDate?: string; keepDate?: ReturnType<typeof dayjs> } = {}) => {
      const signatory = loadDefaultSignatory();
      const presetDate =
        options.presetDate && !isInsert ? dayjs(options.presetDate) : null;
      const nextDate =
        options.keepDate ||
        (isInsert && insertDate ? dayjs(insertDate) : null) ||
        presetDate ||
        dayjs();

      form.setFieldsValue({
        voucherDate: nextDate,
        attachmentCount: 0,
        businessType: '日常费用',
        invoiceType: INVOICE_TYPE.NONE,
        taxAmount: undefined,
        invoiceNumbers: '',
        remark: '',
        signatory
      });
      setEditingId(null);
      setOwnerAccountId(user?.accountId);
      setEntries([emptyEntry(), emptyEntry()]);
      setAttachments([]);
      attachmentsRef.current = [];
      setAttachmentPanelOpen(false);
      setVoucherStatus(Voucher.STATUS.DRAFT);
      setApprovalLocked(false);
      setReviewedBy('');
      setIsRedLetter(false);
      setCarryForwardPeriodLabel('');
      setCarryForwardReadOnly(false);
      if (!isInsert) {
        const dateStr = nextDate.format('YYYY-MM-DD');
        setVoucherNumber(await Voucher.getNextNumber(VOUCHER_TYPE, dateStr));
      }
      await refreshFormAdjacent(null);
      bumpSnapshotBaseline();
    },
    [bumpSnapshotBaseline, form, insertDate, isInsert, loadDefaultSignatory, refreshFormAdjacent, user?.accountId]
  );

  useEffect(() => {
    if (!voucherDate || isEdit || isInsert) return;
    const dateStr = voucherDate.format('YYYY-MM-DD');
    Voucher.getNextNumber(VOUCHER_TYPE, dateStr).then(setVoucherNumber);
  }, [voucherDate, isEdit, isInsert]);

  useEffect(() => {
    if (!isInsert) return;
    setVoucherNumber(insertNumber);
  }, [isInsert, insertNumber]);

  useEffect(() => {
    const navState = location.state as VoucherNavState | null;
    if (navState?.skipInit) {
      skipPageInitRef.current = true;
      initializedKeyRef.current = initKey;
      (async () => {
        try {
          if (navState.mode === 'new') {
            await applyNewVoucherForm({ presetDate: navState.presetDate });
          } else if (navState.voucher) {
            await applyVoucherToForm(navState.voucher);
          }
        } finally {
          navigate(`${location.pathname}${location.search}`, { replace: true, state: null });
          skipPageInitRef.current = false;
        }
      })();
      return;
    }

    if (skipPageInitRef.current) {
      initializedKeyRef.current = initKey;
      return;
    }
    if (initializedKeyRef.current === initKey) return;
    const showLoading = initializedKeyRef.current === null;
    initializedKeyRef.current = initKey;
    if (showLoading) setLoading(true);

    if (!routeId) {
      (async () => {
        try {
          await applyNewVoucherForm({ presetDate: urlPresetDate || undefined });
        } finally {
          if (showLoading) setLoading(false);
        }
      })();
      return;
    }

    (async () => {
      try {
        const v = await Voucher.getById(routeId);
        if (!v) {
          message.error('凭证不存在');
          navigate('/vouchers');
          return;
        }
        const ok = await applyVoucherToForm(v);
        if (!ok) {
          navigate('/vouchers');
        }
      } finally {
        if (showLoading) setLoading(false);
      }
    })();
  }, [initKey]);

  useEffect(() => {
    if (tabDataRefresh === handledTabRefreshRef.current) return;
    handledTabRefreshRef.current = tabDataRefresh;
    skipPageInitRef.current = false;

    (async () => {
      try {
        if (routeId) {
          const v = await Voucher.getById(routeId);
          if (!v) {
            message.error('凭证不存在');
            navigate('/vouchers');
            return;
          }
          const ok = await applyVoucherToForm(v);
          if (!ok) {
            navigate('/vouchers');
          }
        } else {
          await applyNewVoucherForm({ presetDate: urlPresetDate || undefined });
        }
      } finally {
        initializedKeyRef.current = initKey;
      }
    })();
  }, [tabDataRefresh]);

  const toggleEyeCare = () => {
    setEyeCare((prev) => {
      const next = !prev;
      localStorage.setItem(EYE_CARE_KEY, next ? '1' : '0');
      return next;
    });
  };

  const toggleFullscreen = () => {
    setFullscreen((prev) => {
      const next = !prev;
      localStorage.setItem(FULLSCREEN_KEY, next ? '1' : '0');
      return next;
    });
  };

  const handlePhraseAutoRememberChange = (checked: boolean) => {
    setPhraseAutoRemember(checked);
  };

  const closeFormTabAndOpenVoucherList = useCallback(() => {
    const closingKey =
      paneKey ?? resolveTabIdentity(location.pathname, location.search).key;
    closeTabAndOpen(closingKey, VOUCHER_LIST_PATH);
  }, [paneKey, location.pathname, location.search, closeTabAndOpen]);

  const confirmDiscardIfDirty = useCallback(async () => {
    if (!hasUnsavedChanges()) return true;
    return confirmWarning(modal, {
      title: '系统提示',
      content: '您有未保存的凭证修改，离开后内容将丢失。确认要离开吗？',
      okText: '确认离开'
    });
  }, [hasUnsavedChanges, modal]);

  const handleOpenNewVoucherTab = useCallback(async () => {
    if (!(await confirmDiscardIfDirty())) return;
    openNewVoucherTab();
  }, [confirmDiscardIfDirty, openNewVoucherTab]);

  const openNewVoucher = useCallback(
    async (presetDate?: string) => {
      if (!(await confirmDiscardIfDirty())) return;
      skipPageInitRef.current = true;
      const path = presetDate ? `/vouchers/new?date=${presetDate}` : '/vouchers/new';
      const willRemount = Boolean(routeId);
      navigate(path, {
        replace: true,
        state: willRemount ? { skipInit: true, mode: 'new', presetDate } : null
      });
      if (!willRemount) {
        await applyNewVoucherForm({ presetDate });
        initializedKeyRef.current = 'new';
      }
      skipPageInitRef.current = false;
    },
    [applyNewVoucherForm, confirmDiscardIfDirty, navigate, routeId]
  );

  const openVoucher = useCallback(
    async (target: VoucherFormNavTarget | null) => {
      if (!target) return;
      if (isNewVoucherNav(target)) {
        await openNewVoucher();
        return;
      }
      if (target.status === Voucher.STATUS.LOCKED) {
        message.info('已结账凭证请在凭证列表中查看');
        return;
      }
      if (!(await confirmDiscardIfDirty())) return;

      skipPageInitRef.current = true;
      if (target.id !== editingId) {
        const willRemount = !routeId;
        navigate(`/vouchers/${target.id}/edit`, {
          replace: true,
          state: willRemount ? { skipInit: true, voucher: target } : null
        });
        if (willRemount) {
          skipPageInitRef.current = false;
          return;
        }
      }
      const ok = await applyVoucherToForm(target);
      if (!ok) {
        skipPageInitRef.current = false;
        return;
      }
      initializedKeyRef.current = `edit:${target.id}`;
      skipPageInitRef.current = false;
    },
    [
      applyVoucherToForm,
      confirmDiscardIfDirty,
      editingId,
      message,
      navigate,
      openNewVoucher,
      routeId
    ]
  );

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (loading || saving) return;
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.isContentEditable)
      ) {
        return;
      }
      if (e.key === 'ArrowLeft' && adjacent.older) {
        e.preventDefault();
        openVoucher(adjacent.older);
      } else if (e.key === 'ArrowRight' && adjacent.newer) {
        e.preventDefault();
        openVoucher(adjacent.newer);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [adjacent, loading, openVoucher, saving]);

  const updateEntry = (index, field, value) => {
    setEntries((prev) => {
      const next = [...prev];
      while (next.length <= index) {
        next.push(emptyEntry());
      }
      return next.map((e, i) => {
        if (i !== index) return e;
        let fieldValue = value;
        if (field === 'debit' || field === 'credit') {
          const n = parseFloat(String(value));
          fieldValue =
            value === '' || value === undefined || value === null
              ? ''
              : Number.isFinite(n)
                ? n === 0
                  ? '0' // 手工录入的 0 存为字符串，区别于系统生成的空值 0
                  : Math.round(n * 100) / 100
                : '';
        }
        const updated = { ...e, [field]: fieldValue };
        if (field === 'accountId') {
          const acc = accounts.find((a) => a.id === value);
          updated.accountCode = acc?.code || '';
          updated.accountName = acc?.name || '';
        }
        if (field === 'debit' && fieldValue) updated.credit = '';
        if (field === 'credit' && fieldValue) updated.debit = '';
        return updated;
      });
    });
  };

  const addEntry = () => setEntries((prev) => [...prev, emptyEntry()]);

  const insertEntryAfter = (index) => {
    setEntries((prev) => {
      const next = [...prev];
      next.splice(index + 1, 0, emptyEntry());
      return next;
    });
  };

  const copyEntry = (index: number) => {
    const source = entries[index];
    if (!source) return;
    setEntries((prev) => {
      const next = [...prev];
      next.splice(index + 1, 0, {
        ...source,
        key: Date.now() + Math.random()
      });
      return next;
    });
  };

  const ensureEntryAt = (index: number) => {
    setEntries((prev) => {
      if (prev[index]) return prev;
      const next = [...prev];
      while (next.length <= index) {
        next.push(emptyEntry());
      }
      return next;
    });
  };

  const copyRowAt = (index: number) => {
    if (entries[index]) {
      copyEntry(index);
      return;
    }
    const source = index > 0 ? entries[index - 1] : null;
    if (!source) {
      ensureEntryAt(index);
      return;
    }
    setEntries((prev) => {
      const next = [...prev];
      while (next.length < index) {
        next.push(emptyEntry());
      }
      next.splice(index, 0, {
        ...source,
        key: Date.now() + Math.random()
      });
      return next;
    });
  };

  const loadDefaultSignatoryForClear = () => loadDefaultSignatory();

  const clearForm = async () => {
    const values = form.getFieldsValue();
    const hasEntries = entries.some(
      (e) => e.summary || e.accountId || e.debit || e.credit
    );
    const hasForm =
      hasEntries ||
      attachments.length > 0 ||
      values.invoiceNumbers ||
      values.remark ||
      values.taxAmount ||
      (values.businessType && values.businessType !== '日常费用') ||
      (values.invoiceType && values.invoiceType !== INVOICE_TYPE.NONE);

    if (hasForm) {
      const ok = await confirmDanger(modal, {
        title: '确定清除全部内容？',
        content: '将清除分录明细、备注、发票号码、附件及业务类型等已填内容，此操作不可撤销。',
        okText: '确定清除'
      });
      if (!ok) return;
    }

    if (attachments.length) {
      await ErpApi.removeMany(
        'attachments',
        attachments.map((att) => att.id)
      );
    }

    const signatory = loadDefaultSignatoryForClear();
    form.setFieldsValue({
      businessType: '日常费用',
      invoiceType: INVOICE_TYPE.NONE,
      taxAmount: undefined,
      invoiceNumbers: '',
      remark: '',
      attachmentCount: 0,
      signatory
    });
    setEntries([emptyEntry(), emptyEntry()]);
    setAttachments([]);
    setAttachmentPanelOpen(false);
    markFormSaved();
    message.success('已清除全部内容');
  };

  const addBalancingDebitEntry = () => {
    const diff = roundMoney(totals.credit - totals.debit);
    if (diff <= 0) {
      message.info('当前无需补借方');
      return;
    }
    const acc = accounts.find((a) => a.code === '1002');
    setEntries((prev) => [
      ...prev,
      {
        key: Date.now() + Math.random(),
        summary: businessType === '销售收入' ? '收到项目款（含税）' : '银行收款',
        accountId: acc?.id || '',
        accountCode: acc?.code || '1002',
        accountName: acc?.name || '银行存款',
        debit: diff,
        credit: ''
      }
    ]);
    message.success('已添加借方分录，请核对摘要和科目');
  };

  const addBalancingCreditEntry = () => {
    const diff = roundMoney(totals.debit - totals.credit);
    if (diff <= 0) {
      message.info('当前无需补贷方');
      return;
    }
    const acc = accounts.find((a) => a.code === '1002');
    setEntries((prev) => [
      ...prev,
      {
        key: Date.now() + Math.random(),
        summary: '银行付款',
        accountId: acc?.id || '',
        accountCode: acc?.code || '1002',
        accountName: acc?.name || '银行存款',
        debit: '',
        credit: diff
      }
    ]);
    message.success('已添加贷方分录，请核对摘要和科目');
  };

  const removeEntry = (index: number) => {
    setEntries((prev) => prev.filter((_, i) => i !== index));
  };

  const removeAttachmentFromPanel = (index) => {
    if (!Voucher.canModifyAttachments(voucherStatus)) {
      message.warning(Voucher.ATTACHMENT_READONLY_TIP);
      return;
    }
    const removed = attachments[index];
    setAttachments((prev) => {
      const next = prev.filter((_, idx) => idx !== index);
      if (next.length === 0) setAttachmentPanelOpen(false);
      form.setFieldValue('attachmentCount', next.length);
      return next;
    });
    if (removed?.recognizedInvoiceNumbers) {
      const current = String(form.getFieldValue('invoiceNumbers') || '');
      form.setFieldValue(
        'invoiceNumbers',
        removeInvoiceNumbers(current, parseInvoiceNumbersList(removed.recognizedInvoiceNumbers))
      );
    }
  };

  const removeAttachmentsFromPanel = (indices: number[]) => {
    if (!Voucher.canModifyAttachments(voucherStatus)) {
      message.warning(Voucher.ATTACHMENT_READONLY_TIP);
      return;
    }
    const removeSet = new Set(indices || []);
    const removed = attachments.filter((_, idx) => removeSet.has(idx));
    setAttachments((prev) => {
      const next = prev.filter((_, idx) => !removeSet.has(idx));
      if (next.length === 0) setAttachmentPanelOpen(false);
      form.setFieldValue('attachmentCount', next.length);
      return next;
    });
    const numbersToRemove = removed.flatMap((att) =>
      parseInvoiceNumbersList(att.recognizedInvoiceNumbers || '')
    );
    if (numbersToRemove.length) {
      const current = String(form.getFieldValue('invoiceNumbers') || '');
      form.setFieldValue('invoiceNumbers', removeInvoiceNumbers(current, numbersToRemove));
    }
  };

  const toggleAttachmentPanel = () => {
    if (attachments.length === 0) return;
    setAttachmentPanelOpen((open) => !open);
  };

  const attachmentNameContext = useMemo(
    () => ({
      voucherNo: voucherNumber ? `${VOUCHER_TYPE}-${voucherNumber}` : `${VOUCHER_TYPE}-草稿`,
      entries,
      totals
    }),
    [voucherNumber, entries, totals]
  );

  const displayAttachments = useMemo(
    () => enrichAttachmentDisplayNames(attachmentNameContext, attachments),
    [attachmentNameContext, attachments]
  );

  const getAttachmentNameContext = () => attachmentNameContext;

  const tryAutoRecognizeInvoiceNumber = async (
    file: File,
    fileName = file.name
  ): Promise<{ numbers: string[]; hint?: string }> => {
    if (readOnly || !isInvoiceRecognizableFile({ name: fileName, type: file.type })) {
      return { numbers: [] };
    }
    try {
      const numbers = await recognizeInvoiceNumbersFromFile(file, fileName);
      if (!numbers.length) {
        return { numbers: [], hint: '未识别到发票号码，请手动填写' };
      }
      return { numbers };
    } catch (err) {
      return {
        numbers: [],
        hint: (err as Error)?.message || '发票号识别失败，请手动填写'
      };
    }
  };

  const beginAttachmentUploadStatus = (text: string) => {
    uploadBusyCountRef.current += 1;
    setAttachmentUploadStatus(text);
  };

  const updateAttachmentUploadStatus = (text: string) => {
    if (uploadBusyCountRef.current > 0) setAttachmentUploadStatus(text);
  };

  const endAttachmentUploadStatus = () => {
    uploadBusyCountRef.current = Math.max(0, uploadBusyCountRef.current - 1);
    if (uploadBusyCountRef.current === 0) setAttachmentUploadStatus(null);
  };

  const handleUpload = ({ file, onSuccess, onError }) => {
    if (!Voucher.canModifyAttachments(voucherStatus)) {
      message.warning(Voucher.ATTACHMENT_READONLY_TIP);
      onError(new Error(Voucher.ATTACHMENT_READONLY_TIP));
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      message.error(`${file.name} 超过 5MB 限制`);
      onError(new Error('文件过大'));
      return;
    }

    const noteSuccess = (recognized: string[] = [], hint?: string, invoiceLike = false) => {
      uploadToastRef.current.count += 1;
      if (uploadToastRef.current.timer) clearTimeout(uploadToastRef.current.timer);
      uploadToastRef.current.timer = setTimeout(() => {
        const n = uploadToastRef.current.count;
        uploadToastRef.current.count = 0;
        uploadToastRef.current.timer = 0;
        if (n <= 0) return;
        if (recognized.length > 0) {
          message.success(
            n > 1
              ? `已上传 ${n} 个附件，已识别发票号 ${recognized.join(', ')}`
              : `附件上传成功，已识别发票号 ${recognized.join(', ')}`
          );
          return;
        }
        if (hint && invoiceLike && readInvoiceRecognizeOnUpload()) {
          message.warning(n > 1 ? `已上传 ${n} 个附件，${hint}` : `附件上传成功，${hint}`);
          return;
        }
        message.success(n > 1 ? `已上传 ${n} 个附件` : '附件上传成功');
      }, 280);
    };

    uploadQueueRef.current = uploadQueueRef.current
      .catch(() => undefined)
      .then(async () => {
        const fileObj = resolveUploadFile(file);
        const uploadName = resolveUploadFileName(file, fileObj.name);
        const invoiceLike = isInvoiceRecognizableFile({ name: uploadName, type: fileObj.type });
        beginAttachmentUploadStatus(`正在检查 ${uploadName}…`);
        try {
          const duplicate = await findDuplicateAttachment(fileObj, attachmentsRef.current);
          if (duplicate) {
            message.warning(duplicateAttachmentMessage(uploadName));
            onSuccess();
            return;
          }
          updateAttachmentUploadStatus(`正在上传 ${uploadName}…`);
          const fileName = buildAttachmentDisplayName({
            ...getAttachmentNameContext(),
            originalName: uploadName,
            index: attachmentsRef.current.length
          });
          const att = await Voucher.saveAttachment(
            fileObj,
            fileName,
            voucherDate ? voucherDate.format('YYYY-MM-DD') : undefined
          );
          if (invoiceLike && readInvoiceRecognizeOnUpload()) {
            updateAttachmentUploadStatus('正在识别发票号…');
          }
          const { numbers: recognized, hint } = readInvoiceRecognizeOnUpload()
            ? await tryAutoRecognizeInvoiceNumber(fileObj, uploadName)
            : { numbers: [] as string[] };
          let savedAtt = att;
          if (recognized.length) {
            savedAtt = {
              ...att,
              recognizedInvoiceNumbers: mergeInvoiceNumbers('', recognized)
            };
            await Voucher.updateAttachment(savedAtt);
            const current = String(form.getFieldValue('invoiceNumbers') || '');
            form.setFieldValue('invoiceNumbers', mergeInvoiceNumbers(current, recognized));
          }
          const next = [...attachmentsRef.current, savedAtt];
          attachmentsRef.current = next;
          setAttachments(next);
          form.setFieldValue('attachmentCount', next.length);
          setAttachmentPanelOpen(true);
          noteSuccess(recognized, hint, invoiceLike);
          onSuccess();
        } catch (err) {
          message.error((err as Error)?.message || '附件上传失败');
          onError(err);
        } finally {
          endAttachmentUploadStatus();
        }
      })
      .catch((err) => {
        endAttachmentUploadStatus();
        message.error(err?.message || '附件上传失败');
        onError(err);
      });
  };

  // 支持直接粘贴截图作为附件（仅当前录凭证标签页生效）
  const handleUploadRef = useRef(handleUpload);
  handleUploadRef.current = handleUpload;

  useEffect(() => {
    const onPaste = (event: ClipboardEvent) => {
      if (!paneKey || activeKey !== paneKey) return;
      if (document.querySelector('.voucher-import-modal')) return;
      const imageItems = Array.from(event.clipboardData?.items || []).filter((item) =>
        item.type?.startsWith('image/')
      );
      if (!imageItems.length) return;
      event.preventDefault();
      if (!Voucher.canModifyAttachments(voucherStatus)) {
        message.warning(Voucher.ATTACHMENT_READONLY_TIP);
        return;
      }
      const stamp = dayjs().format('YYYYMMDD-HHmmss');
      imageItems.forEach((item, index) => {
        const blob = item.getAsFile();
        if (!blob) return;
        const ext = (blob.type.split('/')[1] || 'png').replace('jpeg', 'jpg');
        const suffix = imageItems.length > 1 ? `-${index + 1}` : '';
        const file = new File([blob], `截图-${stamp}${suffix}.${ext}`, {
          type: blob.type || 'image/png'
        });
        handleUploadRef.current({
          file,
          onSuccess: () => undefined,
          onError: () => undefined
        });
      });
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, [activeKey, paneKey, voucherStatus, message]);

  const resetForNewVoucher = async (keepDate = form.getFieldValue('voucherDate') || dayjs()) => {
    const signatoryValue =
      form.getFieldValue('signatory')?.trim() || loadDefaultSignatory();
    const currentDate = keepDate || dayjs();

    form.setFieldsValue({
      voucherDate: currentDate,
      businessType: '日常费用',
      invoiceType: INVOICE_TYPE.NONE,
      taxAmount: undefined,
      invoiceNumbers: '',
      remark: '',
      attachmentCount: 0,
      signatory: signatoryValue
    });
    setEditingId(null);
    setEntries([emptyEntry(), emptyEntry()]);
    setAttachments([]);
    attachmentsRef.current = [];
    setAttachmentPanelOpen(false);
    setVoucherStatus(Voucher.STATUS.DRAFT);
    setReviewedBy('');
    setIsRedLetter(false);
    setCarryForwardPeriodLabel('');
    setCarryForwardReadOnly(false);

    const dateStr = currentDate.format('YYYY-MM-DD');
    setVoucherNumber(await Voucher.getNextNumber(VOUCHER_TYPE, dateStr));
    markFormSaved();
    await refreshFormAdjacent(null);
  };

  const save = async ({ continueNew = false } = {}) => {
    if (saving) return;
    setSaving(true);
    message.loading({ content: '正在保存…', key: SAVE_MSG_KEY, duration: 0 });
    try {
      const values = await form.validateFields();
      let taxExemptionDone = false;
      let taxExemptionVoucherId = '';
      let isTaxExemptionCarryForward = false;
      let taxExemptionPeriod = '';
      let taxExemptionPeriodType = 'month';
      let isProfitLossClosing = false;
      let profitLossClosingPeriod = '';
      let profitLossClosingPeriodType = 'month';
      let existingPreparedBy = '';

      if (isEdit) {
        const existing = await Voucher.getById(editingId);
        taxExemptionDone = existing?.taxExemptionDone || false;
        taxExemptionVoucherId = existing?.taxExemptionVoucherId || '';
        isTaxExemptionCarryForward = existing?.isTaxExemptionCarryForward || false;
        taxExemptionPeriod = existing?.taxExemptionPeriod || '';
        taxExemptionPeriodType = existing?.taxExemptionPeriodType || 'month';
        isProfitLossClosing = existing?.isProfitLossClosing || false;
        profitLossClosingPeriod = existing?.profitLossClosingPeriod || '';
        profitLossClosingPeriodType = existing?.profitLossClosingPeriodType || 'month';
        existingPreparedBy = existing?.preparedBy || '';
      }

      const inferredTax = syncSalesVoucherMeta({
        businessType: values.businessType,
        entries,
        invoiceType: values.invoiceType
      });
      const resolvedInvoiceType =
        values.businessType === '销售收入'
          ? values.invoiceType || inferredTax.invoiceType || INVOICE_TYPE.NONE
          : INVOICE_TYPE.NONE;
      const resolvedTaxAmount =
        values.businessType === '销售收入' &&
          (resolvedInvoiceType === INVOICE_TYPE.ORDINARY ||
            resolvedInvoiceType === INVOICE_TYPE.SPECIAL)
          ? roundMoney(
            values.taxAmount != null && values.taxAmount !== ''
              ? values.taxAmount
              : inferredTax.taxAmount
          )
          : 0;

      const voucherData = {
        id: isEdit ? editingId : null,
        voucherType: VOUCHER_TYPE,
        voucherNumber: isEdit ? voucherNumber : voucherNumber,
        date:
          isTaxExemptionCarryForward && taxExemptionPeriod
            ? expectedCarryForwardDate({
              taxExemptionPeriod,
              taxExemptionPeriodType
            })
            : isProfitLossClosing && profitLossClosingPeriod
              ? expectedProfitLossClosingDate({
                profitLossClosingPeriod,
                profitLossClosingPeriodType
              })
              : values.voucherDate.format('YYYY-MM-DD'),
        attachmentCount: attachments.length,
        businessType: values.businessType,
        invoiceType: resolvedInvoiceType,
        taxAmount: resolvedTaxAmount,
        taxExemptionDone,
        taxExemptionVoucherId,
        isTaxExemptionCarryForward,
        taxExemptionPeriod,
        taxExemptionPeriodType,
        isProfitLossClosing,
        profitLossClosingPeriod,
        profitLossClosingPeriodType,
        entries,
        invoiceNumbers: values.invoiceNumbers?.trim() || '',
        remark: values.remark?.trim() || '',
        attachmentIds: attachments.map((a) => a.id),
        preparedBy: (() => {
          const operatorName = getCurrentOperatorName();
          const operatorUsername = getCurrentOperatorUsername();
          const accountId = isEdit ? ownerAccountId ?? user?.accountId : user?.accountId;
          if (existingPreparedBy.trim()) {
            return normalizePreparedByForSave(
              resolveOperatorDisplayName(existingPreparedBy, operatorLookup, accountId),
              operatorName,
              operatorUsername,
              operatorLookup
            );
          }
          return (
            normalizePreparedByForSave(
              resolveOperatorDisplayName(values.signatory, operatorLookup, accountId),
              operatorName,
              operatorUsername,
              operatorLookup
            ) || operatorName
          );
        })()
      };

      const saved = await Voucher.save(voucherData, false);
      if (phraseAutoRemember) {
        void rememberVoucherPhrasesFromVoucher(entries, values.remark);
      }
      message.success({ content: `${saved.voucherNo} 保存成功`, key: SAVE_MSG_KEY });

      if (continueNew) {
        const keepDate = values.voucherDate;
        if (isEdit) {
          initializedKeyRef.current = null;
          skipPageInitRef.current = true;
          navigate(`/vouchers/new?date=${keepDate.format('YYYY-MM-DD')}`, {
            replace: true,
            state: { skipInit: true, mode: 'new', presetDate: keepDate.format('YYYY-MM-DD') }
          });
        }
        await resetForNewVoucher(keepDate);
        refresh();
        return;
      }

      closeFormTabAndOpenVoucherList();
      refresh();
    } catch (err) {
      if ((err as { errorFields?: unknown[] })?.errorFields) {
        message.destroy(SAVE_MSG_KEY);
        return;
      }
      message.error({ content: (err as Error).message || '保存失败', key: SAVE_MSG_KEY });
    } finally {
      setSaving(false);
    }
  };

  const applyExample = (example) => {
    // 套用模板/示例：不带入发票号与附件
    form.setFieldsValue({
      businessType: example.businessType,
      invoiceType: example.invoiceType || INVOICE_TYPE.NONE,
      taxAmount: null,
      remark: '',
      invoiceNumbers: ''
    });
    form.setFieldValue('invoiceNumbers', '');
    setAttachments([]);
    attachmentsRef.current = [];
    setAttachmentPanelOpen(false);
    form.setFieldValue('attachmentCount', 0);
    setEntries(
      (example.entries || []).map((e, i) => {
        const acc = accounts.find((a) => a.code === e.accountCode);
        return {
          key: `${example.key || example.id}-${i}-${Date.now()}`,
          summary: e.summary,
          accountId: acc?.id || '',
          accountCode: acc?.code || e.accountCode,
          accountName: acc?.name || '',
          debit: e.debit || '',
          credit: e.credit || ''
        };
      })
    );
  };

  const getTemplateSnapshot = () => {
    const values = form.getFieldsValue();
    // 仅快照填单结构；发票号/附件绝不进入模板
    return {
      businessType: values.businessType,
      invoiceType: values.invoiceType,
      taxAmount: values.taxAmount,
      remark: values.remark || '',
      entries: entries.map((e) => ({
        summary: e.summary || '',
        accountCode: e.accountCode || '',
        debit: e.debit || '',
        credit: e.credit || ''
      }))
    };
  };

  const handleUnapprove = async () => {
    if (!isEdit || !editingId || voucherStatus !== Voucher.STATUS.APPROVED) return;
    const ok = await confirmWarning(modal, {
      title: '反审核',
      content: `确定将凭证 ${VOUCHER_TYPE}-${voucherNumber} 改回草稿？反审核后可继续编辑。`,
      okText: '反审核'
    });
    if (!ok) return;
    await runUnapprove(async () => {
      try {
        const updated = await Voucher.unapprove(editingId);
        setVoucherStatus(updated.status);
        setReviewedBy('');
        message.success('已反审核，凭证已改回草稿');
        refresh();
      } catch (err) {
        message.error((err as Error).message || '反审核失败');
      }
    });
  };

  const handleToggleApprovalLock = async () => {
    if (!editingId || voucherStatus !== Voucher.STATUS.DRAFT) return;
    const nextLocked = !approvalLocked;
    const voucherNo = `${VOUCHER_TYPE}-${voucherNumber}`;
    const ok = await confirmWarning(modal, {
      title: nextLocked ? '锁定凭证' : '解锁凭证',
      content: nextLocked
        ? `锁定后凭证 ${voucherNo} 将不可审核，仍可继续编辑。确定锁定？`
        : `确定解锁凭证 ${voucherNo}？解锁后可正常审核。`,
      okText: nextLocked ? '锁定' : '解锁'
    });
    if (!ok) return;
    await runToggleApprovalLock(async () => {
      try {
        const updated = nextLocked
          ? await Voucher.lockApproval(editingId)
          : await Voucher.unlockApproval(editingId);
        setApprovalLocked(Boolean(updated.approvalLocked));
        message.success(nextLocked ? '凭证已锁定，不可审核' : '凭证已解锁');
        refresh();
      } catch (err) {
        message.error((err as Error).message || (nextLocked ? '锁定失败' : '解锁失败'));
      }
    });
  };

  const formActions = (
    <VoucherFormActions
      readOnly={readOnly}
      canUnapprove={isEdit && voucherStatus === Voucher.STATUS.APPROVED}
      approvalLocked={approvalLocked}
      canToggleApprovalLock={canToggleApprovalLock}
      lockToggling={lockToggling}
      saving={saving}
      unapproving={unapproving}
      onSave={() => save()}
      onSaveAndNew={() => save({ continueNew: true })}
      onCancel={() => navigate('/vouchers')}
      onUnapprove={handleUnapprove}
      onToggleApprovalLock={handleToggleApprovalLock}
      onNew={isEdit && can('voucher.create') ? handleOpenNewVoucherTab : undefined}
    />
  );

  const sheetTools = (
    <VoucherSheetTools
      eyeCare={eyeCare}
      onEyeCareToggle={toggleEyeCare}
      fullscreen={fullscreen}
      onFullscreenToggle={toggleFullscreen}
      onPrev={() => openVoucher(adjacent.older)}
      onNext={() => openVoucher(adjacent.newer)}
      hasPrev={Boolean(adjacent.older)}
      hasNext={Boolean(adjacent.newer)}
    />
  );

  const footerActions = !readOnly ? (
    <VoucherFormActions
      readOnly={readOnly}
      variant="footer"
      saving={saving}
      unapproving={unapproving}
      onSave={() => save()}
      onSaveAndNew={() => save({ continueNew: true })}
    />
  ) : null;

  return (
    <div
      className={`page-form-layout voucher-form-page${eyeCare ? ' voucher-form-page--eye-care' : ''}${fullscreen ? ' voucher-form-page--fullscreen' : ''}`}
    >
      {/* <div className="page-header voucher-form-page__toolbar">
        <div className="voucher-form-page__toolbar-start">{formActions}</div>
      </div> */}

      <div className="page-form-body">
        <Card loading={loading} className={`voucher-form-card ${readOnly ? ' voucher-form-card--readonly' : ''}`}>
          {carryForwardReadOnly ? (
            <Alert
              type="info"
              showIcon
              message={CARRY_FORWARD_VOUCHER_READONLY_TIP}
              style={{ marginBottom: 16 }}
            />
          ) : null}
          {approvalLocked ? (
            <Alert
              type="warning"
              showIcon
              message="该凭证已锁定，不可审核；可继续编辑，解锁即可审核。"
              action={
                canToggleApprovalLock ? (
                  <Button size="small" loading={lockToggling} onClick={handleToggleApprovalLock}>
                    解锁
                  </Button>
                ) : undefined
              }
              style={{ marginBottom: 16 }}
            />
          ) : null}
          <div className="voucher-form__toolbar">
            <div className="voucher-form__toolbar-right-side">
              {formActions}
            </div>
            <div className="voucher-form__toolbar-left-side">
              {!readOnly ? (
                <>
                  <Tooltip title="辅助填单">
                    <VoucherExamples
                      accounts={accounts}
                      onApply={applyExample}
                      getSnapshot={getTemplateSnapshot}
                    />
                  </Tooltip>
                  <div className="voucher-form__toolbar-toggles">
                    <Tooltip title="开启后，保存凭证时自动将摘要和备注加入短语库">
                      <label className="voucher-sheet__phrase-auto-switch">
                        <Switch
                          size="small"
                          checked={phraseAutoRemember}
                          onChange={handlePhraseAutoRememberChange}
                        />
                        <span>保存收录短语</span>
                      </label>
                    </Tooltip>
                    <InvoiceRecognizeSwitch />
                  </div>
                  <span className="voucher-form__toolbar-divider" aria-hidden="true" />
                </>
              ) : null}
              {sheetTools}
            </div>
          </div>
          <Form form={form} layout="vertical" className="voucher-form">
            <Form.Item name="voucherDate" hidden rules={[{ required: true, message: '请选择日期' }]}>
              <DatePicker disabledDate={disableFutureDate} />
            </Form.Item>
            <Form.Item name="signatory" hidden>
              <Input />
            </Form.Item>
            <Form.Item name="attachmentCount" hidden>
              <InputNumber />
            </Form.Item>

            <VoucherEntrySheet
              voucherType={VOUCHER_TYPE}
              voucherNumber={voucherNumber}
              voucherDate={voucherDate}
              onDateChange={(d) => form.setFieldValue('voucherDate', d)}
              accountingPeriodLabel={carryForwardPeriodLabel}
              dateReadOnly={Boolean(carryForwardPeriodLabel)}
              entries={entries}
              accounts={accounts}
              totals={totals}
              attachments={displayAttachments}
              attachmentsCount={attachments.length}
              signatory={displaySignatory}
              onUpdateEntry={updateEntry}
              onInsertEntryAfter={insertEntryAfter}
              onCopyEntry={copyRowAt}
              onEnsureEntry={ensureEntryAt}
              onRemoveEntry={removeEntry}
              onUpload={handleUpload}
              uploadStatus={attachmentUploadStatus}
              onRemoveAttachment={removeAttachmentFromPanel}
              onRemoveAttachments={removeAttachmentsFromPanel}
              canModifyAttachments={Voucher.canModifyAttachments(voucherStatus)}
              readOnly={readOnly}
              redLetter={isRedLetter}
              reviewedBy={displayReviewedBy}
              showReviewedBy={voucherStatus !== Voucher.STATUS.DRAFT}
              attachmentPanelOpen={attachmentPanelOpen}
              onAttachmentPanelClose={() => setAttachmentPanelOpen(false)}
              onAttachmentPanelToggle={toggleAttachmentPanel}
              footerActions={footerActions}
              businessTypeField={
                <Space size={4} className="voucher-sheet__meta-field">
                  <span className="voucher-sheet__meta-label">
                    业务类型
                    <BusinessTypeHint />
                  </span>
                  <Form.Item name="businessType" noStyle>
                    <Select
                      style={{ width: 132 }}
                      disabled={readOnly}
                      options={BUSINESS_TYPES.map((t) => ({ value: t, label: t }))}
                    />
                  </Form.Item>
                </Space>
              }
            />

            <div className="voucher-form__extra">
              <div className="voucher-form__extra-col">
                <Form.Item name="invoiceNumbers" label="发票号">
                  <Input
                    placeholder="开启上方「识别发票号」后上传附件可自动填入，多个号码用逗号分隔"
                    readOnly={readOnly}
                  />
                </Form.Item>
                <Form.Item name="remark" label="备注">
                  <VoucherPhraseAutoComplete
                    kind="remark"
                    multiline
                    rows={3}
                    disabled={readOnly}
                    placeholder="补充说明；可输入关键词搜索，或点右侧 … 打开备注库"
                  />
                </Form.Item>
              </div>
              <div className="voucher-form__extra-col">
                {businessType === '销售收入' && (
                  <>
                    <Form.Item
                      name="invoiceType"
                      label="开票类型"
                      initialValue={INVOICE_TYPE.NONE}
                    >
                      <Select options={INVOICE_TYPE_OPTIONS} disabled={readOnly} />
                    </Form.Item>
                    {(invoiceType === INVOICE_TYPE.ORDINARY ||
                      invoiceType === INVOICE_TYPE.SPECIAL) && (
                        <Form.Item
                          name="taxAmount"
                          label="增值税额"
                          rules={[{ required: true, message: '请填写增值税额' }]}
                        >
                          <InputNumber
                            min={0}
                            precision={2}
                            style={{ width: '100%' }}
                            placeholder="0.00"
                            disabled={readOnly}
                          />
                        </Form.Item>
                      )}
                  </>
                )}
              </div>
            </div>
          </Form>
        </Card>
      </div>
    </div>
  );
}
