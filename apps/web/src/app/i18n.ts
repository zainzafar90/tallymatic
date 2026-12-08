export type AppLocale = 'en' | 'roman' | 'ur';

export interface LocaleDictionary {
  localeCode: AppLocale;
  shortLabel: string;
  isRtl: boolean;
  currencyPrefix: string;
  navKhata: string;
  navPurchases: string;
  navBanking: string;
  navMasters: string;
  navWarranty: string;
  navAccounting: string;
  navReports: string;
  youWillGet: string;
  cashCollected: string;
  atRiskLots: string;
  openRmas: string;
  searchParties: string;
  gotPayment: string;
  newBill: string;
  logClaim: string;
  whatsAppReminder: string;
  liveKhataLink: string;
  openKhataBalance: string;
  settled: string;
  youWillGetShort: string;
  backToParties: string;
  combinedBillsTitle: string;
  trancheReceiptsTitle: string;
  claimsClearingTitle: string;
  retryLabel: string;
  toastTranchePosted: string;
  toastInvoicePosted: string;
  toastClaimLogged: string;
  toastRmaSettled: string;
}

const DICTIONARIES: Record<AppLocale, LocaleDictionary> = {
  en: {
    localeCode: 'en',
    shortLabel: 'EN',
    isRtl: false,
    currencyPrefix: 'PKR',
    navKhata: 'Customer Ledger',
    navPurchases: 'Purchases & Suppliers',
    navBanking: 'Banks & Cheques',
    navMasters: 'Directory & Catalog',
    navWarranty: 'Stock Warranty & Claims',
    navAccounting: 'General Ledger',
    navReports: 'Reports Center',
    youWillGet: 'Money to Receive',
    cashCollected: 'Payments Collected',
    atRiskLots: 'Expiring Stock Warranty',
    openRmas: 'Open Supplier Claims',
    searchParties: 'Search customer ledger...',
    gotPayment: 'Receive Payment',
    newBill: 'New Bill',
    logClaim: 'Log Claim',
    whatsAppReminder: 'WhatsApp',
    liveKhataLink: 'Live Statement Link',
    openKhataBalance: 'Open Ledger Balance',
    settled: 'Settled',
    youWillGetShort: "You'll get",
    backToParties: 'All Parties',
    combinedBillsTitle: 'Combined Bills & Division Settlement',
    trancheReceiptsTitle: 'Payment Receipts',
    claimsClearingTitle: 'Warranty Claims & Clearing',
    retryLabel: 'Retry',
    toastTranchePosted: 'Posted payment receipt',
    toastInvoicePosted: 'Posted combined invoice',
    toastClaimLogged: 'Logged warranty claim',
    toastRmaSettled: 'Settled supplier claim',
  },
  roman: {
    localeCode: 'roman',
    shortLabel: 'Roman',
    isRtl: false,
    currencyPrefix: 'Rs.',
    navKhata: 'Customer Ledger (Khata)',
    navPurchases: 'Kharidari · AP',
    navBanking: 'Bank · Cheques',
    navMasters: 'Parties & Maal',
    navWarranty: 'Warranty & RMA',
    navAccounting: 'Accounts · GL',
    navReports: 'Reports Center',
    youWillGet: "You'll Get · Lena Hai",
    cashCollected: 'Wasooli · Cash In',
    atRiskLots: 'Shelf-Warranty Alerts',
    openRmas: 'Supplier Claims (RMA)',
    searchParties: 'Party / shop talaash karein...',
    gotPayment: 'Got Payment · Wasooli',
    newBill: 'New Bill · Udhaar',
    logClaim: 'Claim · Wapsi',
    whatsAppReminder: 'WhatsApp',
    liveKhataLink: 'Live Statement (Khata)',
    openKhataBalance: 'Open Balance (Khata)',
    settled: 'Clear · Settled',
    youWillGetShort: 'Lena hai',
    backToParties: 'Parties',
    combinedBillsTitle: 'Combined Bills & Division Hisaab',
    trancheReceiptsTitle: 'Wasooli · Tranche Receipts',
    claimsClearingTitle: 'Claims & Division Clearing',
    retryLabel: 'Dobara Koshish',
    toastTranchePosted: 'Wasooli raseed post ho gayi',
    toastInvoicePosted: 'Naya bill post ho gaya',
    toastClaimLogged: 'Warranty claim darj ho gaya',
    toastRmaSettled: 'Supplier RMA settle ho gaya',
  },
  ur: {
    localeCode: 'ur',
    shortLabel: 'اردو',
    isRtl: true,
    currencyPrefix: 'روپے',
    navKhata: 'کسٹمر لیجر (کھاتہ)',
    navPurchases: 'خریداری / سپلائرز',
    navBanking: 'بینک اور چیک',
    navMasters: 'پارٹیز اور آئٹمز',
    navWarranty: 'وارنٹی اور کلیم',
    navAccounting: 'اکاؤنٹس / لیجر',
    navReports: 'رپورٹس سینٹر',
    youWillGet: 'لینا ہے (بقایا)',
    cashCollected: 'وصول شدہ کیش',
    atRiskLots: 'شیلف وارنٹی الرٹس',
    openRmas: 'سپلائر کلیمز',
    searchParties: 'کسٹمر کھاتہ تلاش کریں...',
    gotPayment: 'وصولی (قسط)',
    newBill: 'نیا مشترکہ بل',
    logClaim: 'کلیم / واپسی',
    whatsAppReminder: 'واٹس ایپ',
    liveKhataLink: 'لائیو اسٹیٹمنٹ (کھاتہ)',
    openKhataBalance: 'کل بقایا رقم (کھاتہ)',
    settled: 'حساب کلیئر',
    youWillGetShort: 'لینا ہے',
    backToParties: 'تمام پارٹیز',
    combinedBillsTitle: 'مشترکہ بل اور ڈویژن حساب',
    trancheReceiptsTitle: 'وصولی رسیدیں',
    claimsClearingTitle: 'وارنٹی کلیم اور کلیئرنگ',
    retryLabel: 'دوبارہ کوشش کریں',
    toastTranchePosted: 'وصولی رسید پوسٹ ہو گئی',
    toastInvoicePosted: 'نیا بل پوسٹ ہو گیا',
    toastClaimLogged: 'وارنٹی کلیم درج ہو گیا',
    toastRmaSettled: 'سپلائر کلیم طے ہو گیا',
  },
};

export const LOCALE_ORDER: AppLocale[] = ['en', 'roman', 'ur'];

export function getDictionary(locale: AppLocale): LocaleDictionary {
  return DICTIONARIES[locale];
}

export function nextLocaleInCycle(current: AppLocale): AppLocale {
  const index = LOCALE_ORDER.indexOf(current);

  return LOCALE_ORDER[(index + 1) % LOCALE_ORDER.length] ?? 'en';
}
