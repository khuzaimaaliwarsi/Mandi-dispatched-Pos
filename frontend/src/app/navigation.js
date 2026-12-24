export const LEDGER_ROLES = [
  { slug: 'supplier', label: 'Supplier', internalType: 'Supplier' },
  { slug: 'broker', label: 'Broker', internalType: 'Broker' },
  { slug: 'labour', label: 'Labour', internalType: 'Labour' },
  { slug: 'selector', label: 'Selector', internalType: 'Selector' },
  { slug: 'transporter', label: 'Transporter', internalType: 'Transporter' },
  { slug: 'direct-vendor', label: 'Direct Vendor', internalType: 'Direct Vendor' },
  { slug: 'other', label: 'Other', internalType: 'Other' },
  { slug: 'rd', label: 'RD', internalType: 'Receiver' },
  { slug: 'bardana-supplier', label: 'Bardana Supplier', internalType: 'Bardana Vendor' },
  { slug: 'bardana-client', label: 'Bardana Client', internalType: 'Bardana Customer' },
];

export const NAV_TREE = [
  {
    id: 'dashboard',
    label: 'Home',
    path: '/',
    icon: 'fi-rr-apps',
  },
  {
    id: 'business-trips',
    label: 'Business Trips',
    icon: 'fi-rr-truck-side',
    children: [
      { id: 'trip-new', label: 'Add Trip', path: '/trips/new' },
      { id: 'trips', label: 'Registered Trips', path: '/trips' },
    ],
  },
  {
    id: 'bardana',
    label: 'Bardana Management',
    icon: 'fi-rr-box-open',
    children: [
      { id: 'bardana-inventory', label: 'Bardana Inventory', path: '/bardana/inventory' },
      { id: 'bardana-purchases', label: 'Stock Purchase', path: '/bardana/purchases' },
      { id: 'bardana-movements', label: 'Stock Out / Return History', path: '/bardana/movements' },
      { id: 'bardana-trip-issues', label: 'Trip Issue / Return', path: '/bardana/trip-issues' },
      { id: 'bardana-pos', label: 'POS & Sales', path: '/bardana/pos' },
    ],
  },
  {
    id: 'ledgers',
    label: 'Ledgers',
    icon: 'fi-rr-book-alt',
    children: [
      { id: 'all-ledgers', label: 'All Party Ledgers', path: '/ledgers' },
      { id: 'store-ledger', label: 'Store Ledger', path: '/ledgers/stores' },
      ...LEDGER_ROLES.map((role) => ({
        id: `ledger-${role.slug}`,
        label: `${role.label} Ledger`,
        path: `/ledgers/type/${role.slug}`,
      })),
    ],
  },
  {
    id: 'finance',
    label: 'Accounts & Finance',
    icon: 'fi-rr-bank',
    children: [
      { id: 'coa', label: 'Chart of Accounts', path: '/finance/chart-of-accounts' },
      { id: 'cash-bank', label: 'Cash & Bank Accounts', path: '/finance/cash-bank' },
      { id: 'cash-book', label: 'Cash Book', path: '/finance/cash-book' },
      { id: 'journals', label: 'Journal Voucher', path: '/finance/journals' },
      { id: 'trial-balance', label: 'Trial Balance', path: '/finance/trial-balance' },
      { id: 'balance-sheet', label: 'Balance Sheet', path: '/finance/balance-sheet' },
    ],
  },
  {
    id: 'expenses',
    label: 'Expense Management',
    path: '/expenses',
    icon: 'fi-rr-receipt',
  },
  {
    id: 'reports',
    label: 'Reports',
    icon: 'fi-rr-chart-histogram',
    children: [
      { id: 'report-income-expense', label: 'Income & Expense', path: '/reports/income-expense' },
      { id: 'report-detailed-income', label: 'Detailed Income', path: '/reports/detailed-income' },
      {
        id: 'report-detailed-expenses',
        label: 'Detailed Expenses',
        path: '/reports/detailed-expenses',
      },
      {
        id: 'report-operating-pl',
        label: 'Operating Profit & Loss',
        path: '/reports/operating-pl',
      },
      { id: 'report-general-ledger', label: 'General Ledger', path: '/reports/general-ledger' },
      {
        id: 'report-bardana-stock',
        label: 'Bardana Stock Report',
        path: '/reports/bardana-stock',
      },
      { id: 'report-trips', label: 'Trip Report', path: '/reports/trips' },
      { id: 'report-refunds', label: 'Refund / Void Report', path: '/reports/refunds' },
    ],
  },
  {
    id: 'settings',
    label: 'Settings',
    path: '/settings',
    icon: 'fi-rr-settings',
  },
];

export const FLAT_NAV_ITEMS = NAV_TREE.flatMap((node) => {
  if (!node.children) {
    return [
      { id: node.id, label: node.label, path: node.path, group: 'Workspace', icon: node.icon },
    ];
  }
  return node.children.map((child) => ({
    id: child.id,
    label: child.label,
    path: child.path,
    group: node.label,
    icon: node.icon,
  }));
});

export function getBreadcrumbForPath(pathname) {
  const direct = FLAT_NAV_ITEMS.find((item) => item.path === pathname);
  if (direct) {
    return direct.group === 'Workspace' ? direct.label : `${direct.group} / ${direct.label}`;
  }
  if (pathname.startsWith('/trips/') && pathname.endsWith('/saafi-bikri')) {
    const id = pathname.split('/')[2] || 'Trip';
    return `Business Trips / ${id} / Saafi Bikri`;
  }
  if (pathname.startsWith('/trips/') && pathname.endsWith('/edit')) {
    const id = pathname.split('/')[2] || 'Trip';
    return `Business Trips / ${id} / Edit Trip`;
  }
  if (pathname.startsWith('/trips/')) {
    const id = pathname.split('/')[2] || 'Trip';
    return `Business Trips / ${id}`;
  }
  if (pathname.startsWith('/bardana/invoices/')) {
    const id = pathname.split('/')[3] || 'Invoice';
    return `Bardana Management / Invoice ${id}`;
  }
  if (pathname.startsWith('/ledgers/party/')) {
    return 'Ledgers / Party Statement';
  }
  if (pathname.startsWith('/finance/cash-bank/')) {
    return 'Accounts & Finance / Account Statement';
  }
  if (pathname.startsWith('/documents/')) {
    return 'Documents / Print Preview';
  }
  return 'Workspace';
}
