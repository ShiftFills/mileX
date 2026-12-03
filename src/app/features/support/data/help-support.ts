import { APP_ROUTES } from '@core/constants/app-routes';

// The Help & Support screen's content: the FAQ, topics and contact details are static (no API serves them); the
// support request form sends to api/support (SupportService), with the limits below.

/** The three support areas (the topic cards and the FAQ's topic filter). */
export type SupportCategoryId = 'orders' | 'payments' | 'account';

/** The screen's line icons (24×24 paths, drawn by the page). */
export type SupportIcon = 'orders' | 'payments' | 'account' | 'address' | 'mail' | 'phone' | 'clock';

export interface SupportCategory {
  id: SupportCategoryId;
  title: string;
  description: string;
  icon: SupportIcon;
}

export interface SupportFaq {
  id: string;
  category: SupportCategoryId;
  /** The question's subject within its area (e.g. "Delivery"), shown beside the question. */
  topic: string;
  question: string;
  /** The answer, one paragraph per entry. */
  answer: readonly string[];
  /** More words the search should find this question by. */
  keywords?: readonly string[];
  /** A MileX screen that helps with this question. */
  link?: { label: string; route: string };
  /** Listed on its topic card. */
  popular?: boolean;
}

export interface SupportContactOption {
  id: string;
  label: string;
  value: string;
  /** mailto: / tel: link, if the value can be acted on. */
  href?: string;
  detail: string;
  icon: SupportIcon;
}

export const SUPPORT_CATEGORIES: readonly SupportCategory[] = [
  {
    id: 'orders',
    title: 'Order Support',
    description: 'Order status, delivery, cancellations and returns.',
    icon: 'orders',
  },
  {
    id: 'payments',
    title: 'Payment Support',
    description: 'Payment methods, failed payments and refunds.',
    icon: 'payments',
  },
  {
    id: 'account',
    title: 'Account Support',
    description: 'Signing in, your profile and saved addresses.',
    icon: 'account',
  },
];

const MY_ORDERS = { label: 'Go to My Orders', route: APP_ROUTES.orders };

export const SUPPORT_FAQS: readonly SupportFaq[] = [
  // ---- Order Support ----
  {
    id: 'order-status',
    category: 'orders',
    topic: 'Orders',
    question: 'How do I check the status of my order?',
    answer: [
      'Sign in and open My Orders. Each order shows its current status.',
      'Select an order to open Order Details, with its items, payment and delivery address.',
    ],
    keywords: ['where is my order', 'order details', 'history'],
    link: MY_ORDERS,
    popular: true,
  },
  {
    id: 'order-invoice',
    category: 'orders',
    topic: 'Orders',
    question: 'Where can I find the invoice for my order?',
    answer: [
      'In My Orders, choose Track Order on the order. When the invoice is ready, an Invoice PDF link appears on the Shipment Tracking page.',
    ],
    keywords: ['bill', 'receipt', 'gst', 'download'],
    link: MY_ORDERS,
  },
  {
    id: 'delivery-tracking',
    category: 'orders',
    topic: 'Delivery',
    question: 'How do I track my shipment?',
    answer: [
      'In My Orders, choose Track Order on the order. Shipment Tracking shows each step of the delivery once the order has been dispatched.',
    ],
    keywords: ['track order', 'shipping', 'courier', 'where is my order', 'delivery status'],
    link: MY_ORDERS,
    popular: true,
  },
  {
    id: 'delivery-address',
    category: 'orders',
    topic: 'Delivery',
    question: 'Can I change the delivery address of an order?',
    answer: [
      'You choose the delivery address at checkout, and you can add and edit saved addresses in My Addresses.',
      'To change the address of an order you have already placed, raise a support request with the order number before the order is dispatched.',
    ],
    keywords: ['change address', 'wrong address', 'shipping address'],
    link: { label: 'Go to My Addresses', route: APP_ROUTES.addresses },
  },
  {
    id: 'delivery-not-received',
    category: 'orders',
    topic: 'Delivery',
    question: "My order shows as delivered, but I haven't received it.",
    answer: [
      "Check with family members, neighbours or your building's reception first.",
      "If you still can't find it, raise a support request with your order number and we'll look into it.",
    ],
    keywords: ['missing', 'not received', 'lost package'],
  },
  {
    id: 'cancel-order',
    category: 'orders',
    topic: 'Cancellations',
    question: 'How do I cancel an order?',
    answer: [
      'In My Orders, choose Track Order on the order and then Cancel / Return. Pick the item, tell us the reason and confirm.',
    ],
    keywords: ['cancel order', 'cancellation'],
    link: MY_ORDERS,
    popular: true,
  },
  {
    id: 'cancel-refund',
    category: 'orders',
    topic: 'Cancellations',
    question: 'Will I get a refund for a cancelled order?',
    answer: [
      'If you paid online, the refund starts once the cancellation is confirmed. You can follow it from Refund status next to the item in Order Details.',
      'Cash on Delivery orders have nothing to refund.',
    ],
    keywords: ['cancel refund', 'money back'],
  },
  {
    id: 'return-item',
    category: 'orders',
    topic: 'Returns',
    question: 'How do I return an item?',
    answer: [
      'After your order is delivered, open its Shipment Tracking page from My Orders and choose Cancel / Return.',
      'Select the item and the reason, and choose a refund or a replacement where the item allows it.',
    ],
    keywords: ['return', 'replacement', 'exchange', 'damaged', 'wrong item'],
    link: MY_ORDERS,
  },
  {
    id: 'refund-status',
    category: 'orders',
    topic: 'Returns',
    question: 'How do I check my refund status?',
    answer: [
      'Open the order in My Orders and select Refund status next to the item.',
      'The Refund page shows the amount, the refund reference and each step of the refund.',
    ],
    keywords: ['refund status', 'money back', 'refund progress'],
    link: MY_ORDERS,
  },

  // ---- Payment Support ----
  {
    id: 'payment-methods',
    category: 'payments',
    topic: 'Payment methods',
    question: 'Which payment methods can I use?',
    answer: [
      'The payment methods available for your order are shown on the Payment step of checkout.',
      'With Cash on Delivery, you pay when your order arrives.',
    ],
    keywords: ['cod', 'cash on delivery', 'upi', 'card', 'net banking', 'wallet'],
    popular: true,
  },
  {
    id: 'payment-deducted',
    category: 'payments',
    topic: 'Failed payments',
    question: 'My payment failed, but money was deducted from my account.',
    answer: [
      'Amounts taken for a failed payment are usually returned by your bank automatically.',
      "If the amount hasn't come back, raise a support request with your order number and the transaction reference from your bank.",
    ],
    keywords: ['payment failed', 'debited', 'charged', 'transaction', 'money deducted'],
    popular: true,
  },
  {
    id: 'payment-failed',
    category: 'payments',
    topic: 'Failed payments',
    question: 'Why did my payment fail?',
    answer: [
      'A payment can fail because of a network problem, incorrect details or a limit set by your bank.',
      'Check your details and try again, or choose another payment method at checkout.',
    ],
    keywords: ['payment failed', 'declined', 'error', 'unsuccessful'],
  },
  {
    id: 'refund-when',
    category: 'payments',
    topic: 'Refunds',
    question: 'When will I receive my refund?',
    answer: [
      'Refunds go back to your original payment method once the return or cancellation is approved.',
      'The Refund page shows where your refund is and the date it was credited.',
    ],
    keywords: ['refund time', 'refund status', 'credited', 'money back'],
    popular: true,
  },
  {
    id: 'refund-statement',
    category: 'payments',
    topic: 'Refunds',
    question: 'Can I download a refund statement?',
    answer: ['Yes. On the Refund page, choose Download Refund Statement to save a PDF with the refund details.'],
    keywords: ['refund pdf', 'statement', 'download'],
  },

  // ---- Account Support ----
  {
    id: 'account-sign-in',
    category: 'account',
    topic: 'Sign in',
    question: 'How do I create an account or sign in?',
    answer: ['Choose Login at the top of any page. New to MileX? Choose Register to create your account.'],
    keywords: ['login', 'register', 'sign up', 'new account'],
    link: { label: 'Go to Login', route: APP_ROUTES.login },
    popular: true,
  },
  {
    id: 'account-cannot-sign-in',
    category: 'account',
    topic: 'Sign in',
    question: "I can't sign in to my account.",
    answer: [
      'Check your username and password, including capital letters.',
      "If you still can't sign in, email or call us (see Contact Support) and we'll help you get back into your account.",
    ],
    keywords: ['forgot password', 'reset password', 'locked', 'login problem', 'cannot login'],
    popular: true,
  },
  {
    id: 'account-profile',
    category: 'account',
    topic: 'Profile',
    question: 'How do I update my profile details?',
    answer: [
      'Go to My Account, open My Profile and choose Edit Profile.',
      'Your password is saved together with your profile, so enter it to save your changes.',
    ],
    keywords: ['edit profile', 'name', 'email', 'mobile number', 'phone'],
    link: { label: 'Go to My Profile', route: `${APP_ROUTES.account}/profile` },
    popular: true,
  },
  {
    id: 'account-addresses',
    category: 'account',
    topic: 'Profile',
    question: 'How do I add or change a saved address?',
    answer: ['Go to My Account and open My Addresses to add, edit or remove your delivery addresses.'],
    keywords: ['address', 'change address', 'delivery address'],
    link: { label: 'Go to My Addresses', route: APP_ROUTES.addresses },
  },
  {
    id: 'account-sell',
    category: 'account',
    topic: 'Selling',
    question: 'How do I start selling on MileX?',
    answer: [
      'Choose Sell on MileX at the top of the page to register your business and send your documents for verification.',
    ],
    keywords: ['seller', 'sell', 'business', 'vendor'],
    link: { label: 'Go to Sell on MileX', route: APP_ROUTES.sell },
  },
];

/** Quick searches under the Help Center search (each finds at least one question). */
export const SUPPORT_POPULAR_SEARCHES: readonly string[] = [
  'Track order',
  'Cancel order',
  'Refund status',
  'Payment failed',
  'Change address',
];

// SAMPLE contact details: placeholders until MileX's real support email, phone number and hours are confirmed.
export const SUPPORT_CONTACT_OPTIONS: readonly SupportContactOption[] = [
  {
    id: 'email',
    label: 'Email us',
    value: 'support@example.com',
    href: 'mailto:support@example.com',
    detail: 'We reply within 24 hours.',
    icon: 'mail',
  },
  {
    id: 'phone',
    label: 'Call us',
    value: '1800 000 0000',
    href: 'tel:18000000000',
    detail: 'Toll-free, during support hours.',
    icon: 'phone',
  },
  {
    id: 'hours',
    label: 'Support hours',
    value: 'Mon – Sat, 9:00 AM – 9:00 PM',
    detail: 'Closed on public holidays.',
    icon: 'clock',
  },
];

/** MileX screens customers can sort many things out on themselves. */
export const SUPPORT_QUICK_LINKS: readonly { label: string; route: string; icon: SupportIcon }[] = [
  { label: 'My Orders', route: APP_ROUTES.orders, icon: 'orders' },
  { label: 'My Addresses', route: APP_ROUTES.addresses, icon: 'address' },
  { label: 'My Profile', route: `${APP_ROUTES.account}/profile`, icon: 'account' },
];

/**
 * The support request form's limits. One attachment: the API's ATTACHMENT holds one file key. 5 MB, as the other
 * MileX uploads (product, category, brand and banner images).
 */
export const SUPPORT_REQUEST_LIMITS = {
  subjectMin: 5,
  subjectMax: 100,
  descriptionMin: 20,
  descriptionMax: 1000,
  orderNumberMax: 30,
  attachmentMaxBytes: 5 * 1024 * 1024,
} as const;

/** Files that can be attached: JPG, PNG or PDF (as seller documents). */
export const SUPPORT_ATTACHMENT_TYPES = ['image/jpeg', 'image/png', 'application/pdf'] as const;
export const SUPPORT_ATTACHMENT_EXTENSIONS = ['.jpg', '.jpeg', '.png', '.pdf'] as const;
