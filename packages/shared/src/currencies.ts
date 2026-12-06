export interface CurrencyInfo {
  code: string;
  name: string;
  symbol: string;
  minorDigits: number;
}

/* ISO-4217 148-currency catalog matching Octal multi-currency parity */
const RAW_CURRENCIES: ReadonlyArray<readonly [string, string, string, number]> = [
  ['PKR', 'Pakistani Rupee', 'Rs', 2], ['USD', 'US Dollar', '$', 2], ['EUR', 'Euro', '€', 2],
  ['GBP', 'British Pound', '£', 2], ['AED', 'UAE Dirham', 'د.إ', 2], ['SAR', 'Saudi Riyal', '﷼', 2],
  ['CNY', 'Chinese Yuan', '¥', 2], ['JPY', 'Japanese Yen', '¥', 0], ['AUD', 'Australian Dollar', 'A$', 2],
  ['CAD', 'Canadian Dollar', 'C$', 2], ['CHF', 'Swiss Franc', 'CHF', 2], ['HKD', 'Hong Kong Dollar', 'HK$', 2],
  ['SGD', 'Singapore Dollar', 'S$', 2], ['NZD', 'New Zealand Dollar', 'NZ$', 2], ['SEK', 'Swedish Krona', 'kr', 2],
  ['NOK', 'Norwegian Krone', 'kr', 2], ['DKK', 'Danish Krone', 'kr', 2], ['INR', 'Indian Rupee', '₹', 2],
  ['BDT', 'Bangladeshi Taka', '৳', 2], ['LKR', 'Sri Lankan Rupee', 'Rs', 2], ['NPR', 'Nepalese Rupee', 'Rs', 2],
  ['AFN', 'Afghan Afghani', '؋', 2], ['IRR', 'Iranian Rial', '﷼', 2], ['IQD', 'Iraqi Dinar', 'ع.د', 3],
  ['KWD', 'Kuwaiti Dinar', 'د.ك', 3], ['BHD', 'Bahraini Dinar', '.د.ب', 3], ['OMR', 'Omani Rial', '﷼', 3],
  ['QAR', 'Qatari Riyal', '﷼', 2], ['JOD', 'Jordanian Dinar', 'د.ا', 3], ['LBP', 'Lebanese Pound', 'ل.ل', 2],
  ['EGP', 'Egyptian Pound', '£', 2], ['TRY', 'Turkish Lira', '₺', 2], ['MYR', 'Malaysian Ringgit', 'RM', 2],
  ['IDR', 'Indonesian Rupiah', 'Rp', 2], ['THB', 'Thai Baht', '฿', 2], ['VND', 'Vietnamese Dong', '₫', 0],
  ['PHP', 'Philippine Peso', '₱', 2], ['KRW', 'South Korean Won', '₩', 0], ['TWD', 'New Taiwan Dollar', 'NT$', 2],
  ['ZAR', 'South African Rand', 'R', 2], ['NGN', 'Nigerian Naira', '₦', 2], ['KES', 'Kenyan Shilling', 'KSh', 2],
  ['GHS', 'Ghanaian Cedi', '₵', 2], ['TZS', 'Tanzanian Shilling', 'TSh', 2], ['UGX', 'Ugandan Shilling', 'USh', 0],
  ['ETB', 'Ethiopian Birr', 'Br', 2], ['MAD', 'Moroccan Dirham', 'MAD', 2], ['TND', 'Tunisian Dinar', 'د.ت', 3],
  ['DZD', 'Algerian Dinar', 'د.ج', 2], ['LYD', 'Libyan Dinar', 'ل.د', 3], ['SDG', 'Sudanese Pound', 'ج.س', 2],
  ['XOF', 'West African CFA', 'CFA', 0], ['XAF', 'Central African CFA', 'FCFA', 0], ['MUR', 'Mauritian Rupee', 'Rs', 2],
  ['BWP', 'Botswana Pula', 'P', 2], ['NAD', 'Namibian Dollar', '$', 2], ['ZMW', 'Zambian Kwacha', 'ZK', 2],
  ['MZN', 'Mozambican Metical', 'MT', 2], ['AOA', 'Angolan Kwanza', 'Kz', 2], ['RWF', 'Rwandan Franc', 'FRw', 0],
  ['PLN', 'Polish Zloty', 'zł', 2], ['CZK', 'Czech Koruna', 'Kč', 2], ['HUF', 'Hungarian Forint', 'Ft', 2],
  ['RON', 'Romanian Leu', 'lei', 2], ['BGN', 'Bulgarian Lev', 'лв', 2], ['RSD', 'Serbian Dinar', 'дин', 2],
  ['UAH', 'Ukrainian Hryvnia', '₴', 2], ['RUB', 'Russian Ruble', '₽', 2], ['BYN', 'Belarusian Ruble', 'Br', 2],
  ['KZT', 'Kazakhstani Tenge', '₸', 2], ['UZS', 'Uzbekistani Som', 'soʻm', 2], ['AZN', 'Azerbaijani Manat', '₼', 2],
  ['GEL', 'Georgian Lari', '₾', 2], ['AMD', 'Armenian Dram', '֏', 2], ['KGS', 'Kyrgyzstani Som', 'с', 2],
  ['TJS', 'Tajikistani Somoni', 'SM', 2], ['TMT', 'Turkmenistani Manat', 'm', 2], ['MNT', 'Mongolian Tugrik', '₮', 2],
  ['ISK', 'Icelandic Krona', 'kr', 0], ['ALL', 'Albanian Lek', 'L', 2], ['BAM', 'Bosnia-Herzegovina Mark', 'KM', 2],
  ['MKD', 'Macedonian Denar', 'ден', 2], ['MDL', 'Moldovan Leu', 'L', 2], ['MXN', 'Mexican Peso', '$', 2],
  ['BRL', 'Brazilian Real', 'R$', 2], ['ARS', 'Argentine Peso', '$', 2], ['CLP', 'Chilean Peso', '$', 0],
  ['COP', 'Colombian Peso', '$', 2], ['PEN', 'Peruvian Sol', 'S/', 2], ['UYU', 'Uruguayan Peso', '$U', 2],
  ['PYG', 'Paraguayan Guarani', '₲', 0], ['BOB', 'Bolivian Boliviano', 'Bs', 2], ['VES', 'Venezuelan Bolivar', 'Bs', 2],
  ['CRC', 'Costa Rican Colon', '₡', 2], ['GTQ', 'Guatemalan Quetzal', 'Q', 2], ['HNL', 'Honduran Lempira', 'L', 2],
  ['NIO', 'Nicaraguan Cordoba', 'C$', 2], ['PAB', 'Panamanian Balboa', 'B/.', 2], ['DOP', 'Dominican Peso', 'RD$', 2],
  ['JMD', 'Jamaican Dollar', 'J$', 2], ['TTD', 'Trinidad Dollar', 'TT$', 2], ['BBD', 'Barbadian Dollar', 'Bds$', 2],
  ['BSD', 'Bahamian Dollar', 'B$', 2], ['BZD', 'Belize Dollar', 'BZ$', 2], ['XCD', 'East Caribbean Dollar', 'EC$', 2],
  ['HTG', 'Haitian Gourde', 'G', 2], ['SRD', 'Surinamese Dollar', '$', 2], ['GYD', 'Guyanese Dollar', '$', 2],
  ['AWG', 'Aruban Florin', 'ƒ', 2], ['ANG', 'Netherlands Antillean Guilder', 'ƒ', 2], ['BMD', 'Bermudian Dollar', '$', 2],
  ['KYD', 'Cayman Islands Dollar', '$', 2], ['FJD', 'Fijian Dollar', 'FJ$', 2], ['PGK', 'Papua New Guinean Kina', 'K', 2],
  ['SBD', 'Solomon Islands Dollar', 'SI$', 2], ['VUV', 'Vanuatu Vatu', 'VT', 0], ['WST', 'Samoan Tala', 'WS$', 2],
  ['TOP', 'Tongan Paanga', 'T$', 2], ['XPF', 'CFP Franc', '₣', 0], ['MMK', 'Myanmar Kyat', 'K', 2],
  ['KHR', 'Cambodian Riel', '៛', 2], ['LAK', 'Lao Kip', '₭', 2], ['BND', 'Brunei Dollar', 'B$', 2],
  ['MOP', 'Macanese Pataca', 'MOP$', 2], ['MVR', 'Maldivian Rufiyaa', 'Rf', 2], ['BTN', 'Bhutanese Ngultrum', 'Nu', 2],
  ['YER', 'Yemeni Rial', '﷼', 2], ['SYP', 'Syrian Pound', '£', 2], ['ILS', 'Israeli New Shekel', '₪', 2],
  ['DJF', 'Djiboutian Franc', 'Fdj', 0], ['ERN', 'Eritrean Nakfa', 'Nfk', 2], ['SOS', 'Somali Shilling', 'Sh', 2],
  ['SSP', 'South Sudanese Pound', '£', 2], ['BIF', 'Burundian Franc', 'FBu', 0], ['CDF', 'Congolese Franc', 'FC', 2],
  ['GMD', 'Gambian Dalasi', 'D', 2], ['GNF', 'Guinean Franc', 'FG', 0], ['LRD', 'Liberian Dollar', '$', 2],
  ['LSL', 'Lesotho Loti', 'L', 2], ['MGA', 'Malagasy Ariary', 'Ar', 2], ['MWK', 'Malawian Kwacha', 'MK', 2],
  ['MRU', 'Mauritanian Ouguiya', 'UM', 2], ['SCR', 'Seychellois Rupee', '₨', 2], ['SLL', 'Sierra Leonean Leone', 'Le', 2],
  ['SZL', 'Swazi Lilangeni', 'E', 2], ['CVE', 'Cape Verdean Escudo', '$', 2], ['KMF', 'Comorian Franc', 'CF', 0],
  ['STN', 'Sao Tome Dobra', 'Db', 2],
];

export const CURRENCIES_148: CurrencyInfo[] = RAW_CURRENCIES.map(([code, name, symbol, minorDigits]) => ({
  code,
  name,
  symbol,
  minorDigits,
}));

export const VALID_CURRENCY_CODES = new Set(CURRENCIES_148.map((c) => c.code));
export const CURRENCY_BY_CODE = new Map(CURRENCIES_148.map((c) => [c.code, c]));
