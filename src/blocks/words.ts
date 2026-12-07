/**
 * The few words the site itself says to a visitor, in English, as data
 * (ADR 0001 d3, ADR 0021): labels the author did not write. Another language
 * is a language pack (`languages/<code>.json`) whose keys are these under
 * `site.`. A site in a language no pack is given for says them in English.
 */
import { applyPack, type Catalog, type LanguagePack } from '../core/language.ts';

export const en = {
  mainMenu: 'Main',
  menu: 'Menu',
  menuClose: 'Close the menu',
  popupClose: 'Close',
  footerMenu: 'Footer',
  notFound: 'Page not found',
  newer: 'Newer posts',
  older: 'Older posts',
  pages: 'Pages',
  pageNumber: 'Page {n}',
  readMore: 'Read more',
  backToTop: 'Back to top',
  readingTime: '{n} min read',
  contents: 'Contents',
  previousEntry: 'Previous',
  nextEntry: 'Next',
  share: 'Share',
  shareEmail: 'Email',
  home: 'Home',
  breadcrumbs: 'Where you are',
  noPosts: 'Nothing has been posted yet.',
  feed: 'Feed',
  formName: 'Name',
  formEmail: 'Email',
  formMessage: 'Message',
  formTitle: 'Contact',
  formConsent: 'I agree that what I write here is kept to answer me, and deleted after that.',
  formSend: 'Send',
  formSent: 'Thank you. Your message was sent; we will answer soon.',
  formFailed: 'The message could not be sent. Check each field and try again, or write to us by email.',
  formChoose: 'Choose…',
  formNext: 'Next',
  formBack: 'Back',
  formStep: 'Step {n} of {total}',
  formFiles: 'Up to {count} file(s), 10 MB each.',
  formTooMany: 'Choose at most {count} file(s).',
  formTooLarge: 'Each file may be at most 10 MB.',
  whoSigned: 'Visitors signed in',
  whoGuests: 'Visitors not signed in',
  whoMembers: 'Members',
  whoLanguage: 'Only in',
  whoFrom: 'from',
  whoUntil: 'until',
  formMissing: 'This form is no longer there. Choose another in the block\'s settings.',
  blockSent: 'Thank you. It was sent.',
  blockFailed: 'It could not be sent. Check each field and try again.',
  blockMissing: 'The extension that adds this block is not installed or is off. Choose another block in its settings, or turn the extension on.',
  languages: 'Languages',
  schemeDark: 'Dark colours',
  schemeLight: 'Light colours',
  comments: 'Comments',
  commentWrite: 'Leave a comment',
  comment: 'Comment',
  commentSend: 'Send the comment',
  commentSent: 'Thank you. Your comment is shown here once it is approved.',
  commentFailed: 'The comment was not sent. Check each field and try again.',
  locked: 'This page is protected',
  lockedHint: 'Give its password to see it.',
  lockedPassword: 'Password',
  lockedOpen: 'Open the page',
  lockedWrong: 'That is not its password.',
  lockedStatic: 'This page is protected by a password and cannot be opened here.',
  previewNote: 'A preview of a draft: it is not published yet.',
  search: 'Search',
  searchNone: 'Nothing on this site matches “{query}”.',
  searchFound: 'Pages that match “{query}”',
  yes: 'Yes',
  no: 'No',
  by: 'by {name}',
  commentConsent: 'Show my name and comment on this page once approved. My email is kept only to reach me about it and is never shown.',
  // A visitor's account (ADR 0064 d1), and the messages it sends (d5).
  shopProducts: 'Products',
  shopProduct: 'Product',
  shopBuy: 'Add to cart',
  shopQuantity: 'Quantity',
  shopChoose: 'Choose',
  shopInStock: 'In stock',
  shopOutOfStock: 'Out of stock',
  shopWas: 'Was',
  shopFrom: 'From {price}',
  shopVat: 'VAT included',
  shopSale: 'Sale',
  shopSoldOut: 'Sold out',
  zoomOpen: 'Open the picture whole',
  zoomClose: 'Close the picture',
  // The cart, checkout and an order (ADR 0065 d4–d7).
  cart: 'Your cart',
  /** The Call button in the header on a phone (ADR 0118 d2). */
  call: 'Call us',
  cartEmpty: 'Your cart is empty.',
  cartBack: 'Back to the shop',
  cartProduct: 'Product',
  cartPrice: 'Price',
  cartLineTotal: 'Total',
  cartRemove: 'Remove',
  cartUpdate: 'Update the cart',
  cartGone: 'No longer for sale: it is not counted.',
  cartFewer: 'Only {count} left: the quantity was lowered.',
  cartAdded: 'Added to your cart.',
  cartUpdated: 'Your cart is updated.',
  cartNotAdded: 'It could not be added: choose a variant in stock and try again.',
  cartSubtotal: 'Subtotal',
  cartShipping: 'Delivery',
  cartShippingFree: 'free',
  cartTotal: 'Total',
  cartVatOf: 'of which VAT {rate}%',
  cartNoVat: 'Prices without VAT: the seller does not charge it.',
  cartCoupon: 'Coupon',
  cartCouponApply: 'Apply',
  cartCouponRemove: 'Remove the coupon',
  cartCouponOff: 'Coupon {code}',
  cartCouponAdded: 'The coupon is applied.',
  cartCouponBad: 'There is no such coupon, or it has ended.',
  cartCouponUsed: 'This coupon has been used as many times as it may be.',
  cartCouponMinimum: 'The coupon {code} is taken from {sum} of products.',
  cartCouponGone: 'The coupon {code} can no longer be used: it was taken off.',
  cartCheckout: 'Place the order',
  cartToCheckout: 'Go to checkout',
  checkout: 'Checkout',
  checkoutContact: 'Your details',
  checkoutName: 'Name',
  checkoutEmail: 'Email',
  checkoutPhone: 'Phone',
  checkoutAddress: 'Delivery address',
  checkoutStreet: 'Street and number',
  checkoutTown: 'Town',
  checkoutCounty: 'County',
  checkoutPostcode: 'Postcode',
  checkoutCompany: 'I am buying as a company',
  checkoutCompanyName: 'Company name',
  checkoutTaxCode: 'Tax code',
  checkoutRegistration: 'Registration number',
  checkoutShipping: 'Delivery',
  checkoutPickup: 'Picked up at {address}',
  checkoutPayment: 'Payment',
  checkoutTransfer: 'Bank transfer',
  checkoutTransferHint: 'The account to pay into is in the order and in its email.',
  checkoutCod: 'Cash on delivery',
  checkoutNote: 'A note for the seller',
  checkoutTerms: 'I have read and agree to the terms of sale.',
  checkoutTermsLink: 'The terms of sale',
  checkoutInvalid: 'Check the fields marked and try again.',
  checkoutChanged: 'Something in your cart changed: check it and place the order again.',
  checkoutNoStock: 'Not enough is left of “{name}”: your cart was updated.',
  checkoutSignIn: 'Sign in to buy from this site.',
  checkoutClosed: 'This shop takes no orders now: no way to pay or to deliver is set yet.',
  order: 'Order {number}',
  orderPlaced: 'Thank you! Your order is placed; a message with it is on its way to you.',
  orderState: 'State',
  orderDate: 'Placed on',
  orderPay: 'How to pay',
  orderPayTransfer: 'Pay {total} by bank transfer into account {iban} ({bank}), held by {holder}, with “{reference}” as the payment’s details.',
  orderPayCod: 'You pay {total} when the order is delivered.',
  orderPayChoose: 'Choose how you pay {total}.',
  orderPayWith: 'Pay {total} with {method}.',
  orderPayNow: 'Pay now',
  orderPayFailed: 'The payment could not be started. Try again in a moment, or choose another way to pay by writing to us.',
  orderPaying: 'Thank you. The payment is confirmed in a moment: this page says so once it is.',
  orderFiles: 'Documents',
  orderTracking: 'Tracking number: {tracking}',
  orderGone: 'There is no such order.',
  orderBuyer: 'Delivered to',
  orderCompany: 'Invoice to',
  orderNote: 'Your note',
  orderStates: 'Waiting for payment|Paid|Being prepared|Sent|Completed|Cancelled|Refunded',
  myOrders: 'Your orders',
  myOrdersNone: 'You have placed no order yet.',
  accountSectionEmpty: 'Nothing here yet.',
  exampleProduct: 'An example product',
  exampleProductOther: 'Another product',
  exampleBuyer: 'Ana Popescu',
  exampleStreet: '1 Example Street',
  exampleTown: 'Bucharest',
  exampleShipping: 'Courier',
  account: 'Your account',
  accountSignIn: 'Sign in',
  accountSignUp: 'Make an account',
  accountName: 'Name',
  accountEmail: 'Email',
  accountPassword: 'Password',
  accountPasswordHint: 'At least 10 characters.',
  accountNewPassword: 'New password',
  accountCurrentPassword: 'Your password',
  accountConsent: 'I agree that this site keeps my name and email for my account, and nothing else.',
  accountPrivacy: 'How this site keeps what it knows about you',
  accountMake: 'Make the account',
  accountForgot: 'Forgot your password?',
  accountForgotHint: 'Give the address of your account, and a link to choose a new password is sent to it.',
  accountForgotSend: 'Send the link',
  accountForgotSent: 'If an account has that address, a link to choose a new password is on its way. It lasts a day.',
  accountCheckMail: 'Almost done: a link was sent to {email}. Open it within a day to confirm your address.',
  accountConfirm: 'Confirm your address',
  accountConfirmHint: 'One click, and your address is confirmed.',
  accountConfirmButton: 'Confirm',
  accountConfirmed: 'Your address is confirmed. Welcome!',
  accountLinkGone: 'This link has been used or has run out.',
  accountWrong: 'That address and password do not match.',
  accountTooMany: 'Too many tries. Wait a quarter of an hour and try again.',
  accountNotConfirmed: 'Confirm your address first: the link was sent to it again.',
  accountClosed: 'This site does not make new accounts.',
  accountInviteOnly: 'Accounts on this site are made by invitation.',
  accountNoAccount: 'No account yet?',
  accountHaveAccount: 'Already have an account?',
  accountHello: 'Hello, {name}',
  accountSave: 'Save',
  accountSaved: 'Saved.',
  accountEmailSent: 'A link was sent to {email}; your address changes once it is opened.',
  accountPasswordChanged: 'Your password is changed.',
  accountChangePassword: 'Change the password',
  accountDownload: 'Download my data',
  accountDelete: 'Delete my account',
  accountDeleteHint: 'Your account and what it keeps are deleted at once. This cannot be undone.',
  accountDeleted: 'Your account is deleted.',
  accountSignOut: 'Sign out',
  accountSignedOut: 'You are signed out.',
  accountChoosePassword: 'Choose a new password',
  accountJoin: 'Make your account',
  accountJoinHint: 'You were invited. Choose your name and a password.',
  accountInvalid: 'Check each field and try again.',
  accountShortPassword: 'A password has at least 10 characters.',
  accountNoMail: 'This site cannot send email yet; ask its owner for help.',
  accountLevels: 'Your member levels',
  accountNoLevels: 'You are not a member of any level yet.',
  myAccount: 'My account',
  // A page for visitors signed in, or for members (ADR 0064 d4).
  members: 'This page is for members',
  membersSignIn: 'Sign in to see it.',
  membersSigned: 'This page is for those with an account on this site. Sign in to see it.',
  membersLevel: 'Your account does not hold the level this page is for.',
  membersAccess: 'Your account does not have access to this page yet.',
  visitorPartHint: 'Shown here to a visitor signed in, with what is theirs.',
  testEmpty: 'Write the questions in the panel on the right: each with its answers, one on a line, a right one starting with *.',
  membersClosed: 'This page cannot be opened now.',
  membersStatic: 'This page is for members and cannot be opened here.',
  mailConfirmSubject: 'Confirm your address for {site}',
  mailConfirmText: 'Hello {name},\n\nTo finish making your account on {site}, open this link within a day:\n\n{link}\n\nIf you did not ask for an account, ignore this message: nothing is kept after a week.',
  mailResetSubject: 'A new password for {site}',
  mailResetText: 'Hello {name},\n\nA new password was asked for your account on {site}. To choose one, open this link within a day:\n\n{link}\n\nIf it was not you, ignore this message: your password stays as it is.',
  mailWelcomeSubject: 'Welcome to {site}',
  mailWelcomeText: 'Hello {name},\n\nYour account on {site} is ready. You can sign in at any time here:\n\n{link}',
  mailInviteSubject: 'An invitation to {site}',
  mailInviteText: 'Hello,\n\nYou are invited to make an account on {site}. To choose your name and password, open this link within a day:\n\n{link}',
  mailDeletedSubject: 'Your account on {site} is deleted',
  mailDeletedText: 'Hello {name},\n\nYour account on {site} and what it kept are deleted. Thank you for having been with us.',
  mailNewBrowserSubject: 'A new sign-in to {site}',
  mailNewBrowserText: 'Hello {name},\n\nSomeone signed in to the admin of {site} as you, from a browser you had not used there before:\n\n{browser}, from the address {address}, on {when} (UTC).\n\nIf it was you, there is nothing to do.\n\nIf it was not you, open Me in the admin, choose "Sign out everywhere else" under Where you are signed in, then choose a new password:\n\n{link}',
  mailBackupFailedSubject: 'A backup of {site} failed',
  mailBackupFailedText: 'Hello {name},\n\nThe backup {site} makes by itself on {when} (UTC) did not go as it should:\n\n{what}\n\nOpen Tools → Backups in the admin to see the backups kept and to try again with Back up now:\n\n{link}',
  mailOrderReceivedSubject: 'Your order {number} on {site}',
  mailOrderReceivedText: 'Hello {name},\n\nThank you for your order. Here it is:\n\n{order}\n\nYou can see it at any time here:\n\n{link}',
  mailOrderPaidSubject: 'Order {number} is paid',
  mailOrderPaidText: 'Hello {name},\n\nWe have your payment of {total} for order {number}. It is being prepared.\n\n{link}',
  mailOrderSentSubject: 'Order {number} is on its way',
  mailOrderSentText: 'Hello {name},\n\nYour order {number} was sent. Its tracking number: {tracking}\n\n{link}',
  mailOrderCancelledSubject: 'Order {number} is cancelled',
  mailOrderCancelledText: 'Hello {name},\n\nYour order {number} on {site} is cancelled. If you paid for it, the money is sent back to you.\n\n{link}',
  mailOrderNewSubject: 'A new order: {number}, {total}',
  shopRenewsMonth: 'Renews every month',
  shopRenewsMonths: 'Renews every {months} months',
  mailOrderRenewSubject: 'Time to renew: order {number} on {site}',
  mailOrderRenewText: 'Hello {name},\n\nWhat you bought on {site} renews. Your new order {number}, {total}, waits for payment:\n\n{order}\n\nPay it here:\n\n{link}',
  slidePrevious: 'Previous',
  slideNext: 'Next',
  countdownUntil: 'Until {date}',
  countdownDays: 'days',
  countdownHours: 'hours',
  countdownMinutes: 'minutes',
  mailOrderNewText: 'A new order was placed on {site}, from {name}:\n\n{order}\n\nIt is in the admin, under Orders.',
};

/** Where a page's other languages reach the header (ADR 0024): set by whatever draws the page. */
export const ALTERNATES = 'uhlaka-alternates';

export type Words = typeof en;

/** The site's words of every language a pack was given for, by language code. */
const WORDS = new Map<string, Words>();

/** Takes the site words of these packs; a later pack of the same language replaces the earlier one. */
export function useSitePacks(packs: LanguagePack[]): void {
  for (const pack of packs) WORDS.set(pack.language, (applyPack({ site: en } as unknown as Catalog, pack) as unknown as { site: Words }).site);
}

export const wordsFor = (language: string): Words => WORDS.get(language) ?? WORDS.get(language.split('-')[0] ?? '') ?? en;

/** Each language's way of writing a day: made once, since making one costs more than writing a thousand dates (ADR 0099 d6). */
const DATE_FORMATS = new Map<string, Intl.DateTimeFormat | null>();

/** The names of a carousel's arrows, as CSS strings its stylesheet reads (ADR 0107 d2). */
export const slideNames = (language: string): string => {
  const words = wordsFor(language);
  return `--slide-previous:${JSON.stringify(words.slidePrevious)};--slide-next:${JSON.stringify(words.slideNext)}`;
};

/** A moment, written the way the site's language writes a day and an hour, in the zone it was chosen in (ADR 0107 d2). */
export function momentText(at: string, zone: string, language: string): string {
  try {
    return new Intl.DateTimeFormat(language, { dateStyle: 'long', timeStyle: 'short', timeZone: zone }).format(new Date(at));
  } catch {
    return at;
  }
}

/** A post's day, written the way the site's language writes dates. */
export function dateText(date: string, language: string): string {
  let format = DATE_FORMATS.get(language);
  if (format === undefined) {
    try {
      format = new Intl.DateTimeFormat(language, { dateStyle: 'long', timeZone: 'UTC' });
    } catch {
      format = null;
    }
    DATE_FORMATS.set(language, format);
  }
  try {
    return format ? format.format(new Date(`${date}T00:00:00Z`)) : date;
  } catch {
    return date;
  }
}
