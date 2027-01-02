import { z } from 'zod'
import { idParams, pageOf, pageQuery } from './common.ts'
import {
  adminUserDTO, changePasswordDTO, confirmEmailDTO, confirmRegistrationDTO, deleteAccountDTO, emailLinkDTO, loginDTO, profileDTO, queryUsersDTO, readEmailLinkDTO,
  registerDTO, requestPasswordResetDTO, resetPasswordDTO, sessionDTO, updateProfileDTO, updateUserDTO,
} from './dtos/accounts.ts'
import {
  adjustStockDTO, adminProductDTO, categoryDTO, createProductDTO, imageDTO, ownReviewDTO, productDTO, productSummaryDTO, queryAdminProductsDTO, queryProductsDTO,
  reviewDTO, saveReviewDTO, startUploadDTO, updateProductDTO, uploadDTO,
} from './dtos/catalog.ts'
import {
  adminOrderDTO, adminOrderSummaryDTO, closeWithdrawalDTO, createOrderDTO, orderDTO, orderSummaryDTO, queryAdminOrdersDTO, queryOrdersDTO, quoteCartDTO,
  quoteDTO, shipOrderDTO, withdrawByNumberDTO, withdrawOrderDTO,
} from './dtos/orders.ts'
import { overviewDTO } from './dtos/overview.ts'
import { adminPaymentDTO, paymentDTO, refundOrderDTO, settleRefundDTO } from './dtos/payments.ts'
import { adminPolicyDTO, adminPolicySummaryDTO, policyDTO, policyParams, policySummaryDTO, publishPolicyDTO, queryPolicyDTO } from './dtos/policies.ts'
import { shopConfigDTO } from './dtos/shop.ts'
import { defineEndpoint } from './endpoint.ts'

const slugParams = z.object({ slug: z.string().max(120) })

/**
 * Every endpoint that takes and returns JSON. Pictures (`/api/images`), the parts of an upload and the webhook of Stripe
 * (`/api/webhooks/stripe`) are not JSON and have their own routers in the server.
 */
export const api = {
  shop: {
    config: defineEndpoint({
      method: 'get', path: '/api/config', access: 'public', summary: 'The settings of the shop that the pages need',
      response: shopConfigDTO,
    }),
  },

  pages: {
    list: defineEndpoint({
      method: 'get', path: '/api/pages', access: 'public', summary: 'The pages of the shop that have a text, such as its terms',
      response: z.array(policySummaryDTO),
    }),
    get: defineEndpoint({
      method: 'get', path: '/api/pages/:slug', access: 'public', summary: 'The text of a page. Terms and Returns also in the older version that an order names',
      params: policyParams, query: queryPolicyDTO, response: policyDTO, errors: ['page.not_found'],
    }),
  },

  account: {
    session: defineEndpoint({
      method: 'get', path: '/api/account/session', access: 'public', summary: 'Who is signed in',
      response: sessionDTO,
    }),
    register: defineEndpoint({
      method: 'post', path: '/api/account/register', access: 'public', summary: 'Sends a link to make an account. Answers the same when the address has one',
      body: registerDTO, errors: ['generic.too_many_requests'],
    }),
    readEmailLink: defineEndpoint({
      method: 'post', path: '/api/account/email-link', access: 'public', summary: 'Whether a link from an email still works, and for which address. It stays valid',
      body: readEmailLinkDTO, response: emailLinkDTO, errors: ['account.email_link_invalid', 'generic.too_many_requests'],
    }),
    confirmRegistration: defineEndpoint({
      method: 'post', path: '/api/account/register/confirm', access: 'public', summary: 'Creates an account with the link and signs in',
      body: confirmRegistrationDTO, response: profileDTO, errors: ['account.email_link_invalid', 'generic.too_many_requests'],
    }),
    login: defineEndpoint({
      method: 'post', path: '/api/account/login', access: 'public', summary: 'Signs in',
      body: loginDTO, response: profileDTO, errors: ['account.invalid_credentials', 'account.blocked', 'generic.too_many_requests'],
    }),
    logout: defineEndpoint({ method: 'post', path: '/api/account/logout', access: 'public', summary: 'Signs out on this device' }),
    updateProfile: defineEndpoint({
      method: 'put', path: '/api/account/profile', access: 'customer', summary: 'Changes the name. A new email address gets a link, and the old one stays until it is confirmed',
      body: updateProfileDTO, response: profileDTO, errors: ['account.wrong_password', 'generic.too_many_requests'],
    }),
    confirmEmail: defineEndpoint({
      method: 'post', path: '/api/account/email/confirm', access: 'public', summary: 'Changes the email address with the link and the password of the account',
      body: confirmEmailDTO, errors: ['account.email_link_invalid', 'account.wrong_password', 'generic.too_many_requests'],
    }),
    changePassword: defineEndpoint({
      method: 'put', path: '/api/account/password', access: 'customer', summary: 'Changes the password and signs out all other devices',
      body: changePasswordDTO, errors: ['account.wrong_password', 'generic.too_many_requests'],
    }),
    requestPasswordReset: defineEndpoint({
      method: 'post', path: '/api/account/password-reset', access: 'public', summary: 'Sends a link to set a new password. Answers the same for an unknown address',
      body: requestPasswordResetDTO, errors: ['generic.too_many_requests'],
    }),
    resetPassword: defineEndpoint({
      method: 'post', path: '/api/account/password-reset/confirm', access: 'public', summary: 'Sets a new password with the link and signs out everywhere',
      body: resetPasswordDTO, errors: ['account.reset_link_invalid', 'generic.too_many_requests'],
    }),
    delete: defineEndpoint({
      method: 'post', path: '/api/account/delete', access: 'customer', summary: 'Deletes the account. Orders stay, as bookkeeping needs them',
      body: deleteAccountDTO, errors: ['account.wrong_password', 'account.last_admin', 'payment.in_progress', 'payment.unavailable', 'generic.too_many_requests'],
    }),
  },

  catalog: {
    products: defineEndpoint({
      method: 'get', path: '/api/products', access: 'public', summary: 'Searches the products that are for sale',
      query: queryProductsDTO, response: pageOf(productSummaryDTO),
    }),
    product: defineEndpoint({
      method: 'get', path: '/api/products/:slug', access: 'public', summary: 'One product',
      params: slugParams, response: productDTO, errors: ['product.not_found'],
    }),
    categories: defineEndpoint({
      method: 'get', path: '/api/categories', access: 'public', summary: 'The categories with a product for sale',
      response: z.array(categoryDTO),
    }),
    reviews: defineEndpoint({
      method: 'get', path: '/api/products/:id/reviews', access: 'public', summary: 'The reviews of a product, the newest first',
      params: idParams, query: z.object(pageQuery), response: pageOf(reviewDTO), errors: ['product.not_found'],
    }),
    ownReview: defineEndpoint({
      method: 'get', path: '/api/products/:id/reviews/own', access: 'customer', summary: 'The review of the signed-in customer, and whether they may write one',
      params: idParams, response: ownReviewDTO, errors: ['product.not_found'],
    }),
    saveReview: defineEndpoint({
      method: 'put', path: '/api/products/:id/reviews/own', access: 'customer', summary: 'Writes or changes the review of the signed-in customer',
      params: idParams, body: saveReviewDTO, response: reviewDTO, errors: ['product.not_found', 'review.purchase_needed'],
    }),
  },

  orders: {
    quote: defineEndpoint({
      method: 'post', path: '/api/cart/quote', access: 'public', summary: 'Prices and availability of a cart',
      body: quoteCartDTO, response: quoteDTO,
    }),
    create: defineEndpoint({
      method: 'post', path: '/api/orders', access: 'customer', summary: 'Places an order and holds the goods until it is paid',
      body: createOrderDTO, response: orderDTO,
      errors: [
        'product.not_available', 'product.insufficient_stock', 'order.total_changed', 'order.checkout_reused', 'order.country_not_served',
        'order.too_many_unpaid', 'generic.too_many_requests',
        'order.policies_changed',
      ],
    }),
    list: defineEndpoint({
      method: 'get', path: '/api/orders', access: 'customer', summary: 'The orders of the signed-in customer, the newest first',
      query: queryOrdersDTO, response: pageOf(orderSummaryDTO),
    }),
    get: defineEndpoint({
      method: 'get', path: '/api/orders/:id', access: 'customer', summary: 'One order of the signed-in customer',
      params: idParams, response: orderDTO, errors: ['order.not_found'],
    }),
    startPayment: defineEndpoint({
      method: 'post', path: '/api/orders/:id/payment', access: 'customer', summary: 'Opens the payment of an order at Stripe, or returns the open one',
      params: idParams, response: paymentDTO,
      errors: [
        'order.not_found', 'order.wrong_status', 'payment.in_progress', 'payment.amount_too_small', 'payment.unavailable', 'generic.too_many_requests',
      ],
    }),
    refreshPayment: defineEndpoint({
      method: 'post', path: '/api/orders/:id/payment/refresh', access: 'customer', summary: 'Asks Stripe for the state of the payment, for the way back from the payment form',
      params: idParams, response: orderDTO, errors: ['order.not_found', 'payment.unavailable', 'generic.too_many_requests'],
    }),
    cancel: defineEndpoint({
      method: 'post', path: '/api/orders/:id/cancel', access: 'customer', summary: 'Cancels an order that is not paid',
      params: idParams, response: orderDTO,
      errors: ['order.not_found', 'order.wrong_status', 'payment.in_progress', 'payment.unavailable', 'generic.too_many_requests'],
    }),
    withdraw: defineEndpoint({
      method: 'post', path: '/api/orders/:id/withdrawal', access: 'customer',
      summary: 'Takes the statement that the customer withdraws from an order or from some of its products, and confirms it by email. It moves no money',
      params: idParams, body: withdrawOrderDTO, response: orderDTO, errors: ['order.not_found', 'order.wrong_status', 'generic.too_many_requests'],
    }),
    withdrawByNumber: defineEndpoint({
      method: 'post', path: '/api/withdrawals', access: 'public',
      summary: 'The same without a sign-in, for a whole order. Answers the same when there is no such order',
      body: withdrawByNumberDTO, errors: ['generic.too_many_requests'],
    }),
  },

  admin: {
    pages: defineEndpoint({
      method: 'get', path: '/api/admin/pages', access: 'admin', summary: 'All pages that an admin can write, the empty ones too',
      response: z.array(adminPolicySummaryDTO),
    }),
    page: defineEndpoint({
      method: 'get', path: '/api/admin/pages/:slug', access: 'admin', summary: 'The newest text of a page. Version 0 with an empty text when there was never one',
      params: policyParams, response: adminPolicyDTO,
    }),
    publishPage: defineEndpoint({
      method: 'put', path: '/api/admin/pages/:slug', access: 'admin', summary: 'Publishes a new version of a page. An empty text takes the page away. The same text again changes nothing',
      params: policyParams, body: publishPolicyDTO, response: adminPolicyDTO, errors: ['page.changed_meanwhile'],
    }),
    overview: defineEndpoint({
      method: 'get', path: '/api/admin/overview', access: 'admin', summary: 'Revenue, orders to ship or to look after, and products that run out',
      response: overviewDTO,
    }),
    products: defineEndpoint({
      method: 'get', path: '/api/admin/products', access: 'admin', summary: 'All products, the inactive ones too',
      query: queryAdminProductsDTO, response: pageOf(adminProductDTO),
    }),
    product: defineEndpoint({
      method: 'get', path: '/api/admin/products/:id', access: 'admin', summary: 'One product with everything that can be edited',
      params: idParams, response: adminProductDTO, errors: ['product.not_found'],
    }),
    createProduct: defineEndpoint({
      method: 'post', path: '/api/admin/products', access: 'admin', summary: 'Adds a product',
      body: createProductDTO, response: adminProductDTO, errors: ['product.slug_taken', 'image.not_found'],
    }),
    updateProduct: defineEndpoint({
      method: 'put', path: '/api/admin/products/:id', access: 'admin', summary: 'Changes a product. Orders keep the name and the price they were made with',
      params: idParams, body: updateProductDTO, response: adminProductDTO,
      errors: ['product.not_found', 'product.slug_taken', 'product.changed_meanwhile', 'image.not_found'],
    }),
    adjustStock: defineEndpoint({
      method: 'post', path: '/api/admin/products/:id/stock', access: 'admin', summary: 'Adds to the stock or takes from it',
      params: idParams, body: adjustStockDTO, response: adminProductDTO, errors: ['product.not_found', 'product.insufficient_stock'],
    }),
    startUpload: defineEndpoint({
      method: 'post', path: '/api/admin/images/uploads', access: 'admin',
      summary: 'Starts the upload of a picture in parts. Each part is then sent as it is, with PUT, to /api/admin/images/uploads/{id}/parts/{index}',
      body: startUploadDTO, response: uploadDTO, errors: ['image.too_large'],
    }),
    finishUpload: defineEndpoint({
      method: 'post', path: '/api/admin/images/uploads/:id/finish', access: 'admin', summary: 'Makes a picture of the parts. Again, it returns the same one',
      params: idParams, response: imageDTO, errors: ['upload.not_found', 'upload.incomplete', 'image.not_readable'],
    }),
    reviews: defineEndpoint({
      method: 'get', path: '/api/admin/products/:id/reviews', access: 'admin', summary: 'The reviews of a product, also of an inactive one, the newest first',
      params: idParams, query: z.object(pageQuery), response: pageOf(reviewDTO), errors: ['product.not_found'],
    }),
    deleteReview: defineEndpoint({
      method: 'delete', path: '/api/admin/reviews/:id', access: 'admin', summary: 'Removes a review',
      params: idParams, errors: ['review.not_found'],
    }),
    orders: defineEndpoint({
      method: 'get', path: '/api/admin/orders', access: 'admin', summary: 'All orders, the newest first',
      query: queryAdminOrdersDTO, response: pageOf(adminOrderSummaryDTO),
    }),
    order: defineEndpoint({
      method: 'get', path: '/api/admin/orders/:id', access: 'admin', summary: 'One order with its customer, its refunds and its history',
      params: idParams, response: adminOrderDTO, errors: ['order.not_found'],
    }),
    orderPayment: defineEndpoint({
      method: 'get', path: '/api/admin/orders/:id/payment', access: 'admin',
      summary: 'The payment of an order, read from Stripe: what was charged and paid back, the fee, the risk and the receipt',
      params: idParams, response: adminPaymentDTO, errors: ['order.not_found', 'payment.unavailable', 'generic.too_many_requests'],
    }),
    shipOrder: defineEndpoint({
      method: 'post', path: '/api/admin/orders/:id/ship', access: 'admin', summary: 'Marks a paid order as shipped and tells the customer',
      params: idParams, body: shipOrderDTO, response: adminOrderDTO, errors: ['order.not_found', 'order.wrong_status'],
    }),
    deliverOrder: defineEndpoint({
      method: 'post', path: '/api/admin/orders/:id/deliver', access: 'admin', summary: 'Marks a shipped order as delivered',
      params: idParams, response: adminOrderDTO, errors: ['order.not_found', 'order.wrong_status'],
    }),
    refundOrder: defineEndpoint({
      method: 'post', path: '/api/admin/orders/:id/refunds', access: 'admin', summary: 'Pays back a part of an order or all of it. Also of a canceled order that has a refund, when that one failed',
      params: idParams, body: refundOrderDTO, response: adminOrderDTO, errors: ['order.not_found', 'order.wrong_status', 'refund.too_high', 'refund.disputed'],
    }),
    settleRefund: defineEndpoint({
      method: 'post', path: '/api/admin/orders/:id/refunds/outside', access: 'admin',
      summary: 'Records that owed money is paid back another way than through Stripe, and tells the customer. It moves no money',
      params: idParams, body: settleRefundDTO, response: adminOrderDTO,
      errors: ['order.not_found', 'order.wrong_status', 'refund.too_high', 'refund.disputed', 'payment.unavailable'],
    }),
    closeWithdrawal: defineEndpoint({
      method: 'post', path: '/api/admin/orders/:id/withdrawal/close', access: 'admin',
      summary: 'Closes the withdrawal of a customer, when nothing more will be paid back for it. The customer gets no email, and can withdraw again',
      params: idParams, body: closeWithdrawalDTO, response: adminOrderDTO, errors: ['order.not_found', 'order.wrong_status'],
    }),
    users: defineEndpoint({
      method: 'get', path: '/api/admin/users', access: 'admin', summary: 'The accounts, the newest first',
      query: queryUsersDTO, response: pageOf(adminUserDTO),
    }),
    updateUser: defineEndpoint({
      method: 'put', path: '/api/admin/users/:id', access: 'admin', summary: 'Changes the role of an account, or blocks it and signs it out. What is not sent stays as it is',
      params: idParams, body: updateUserDTO, response: adminUserDTO, errors: ['generic.not_found', 'account.last_admin'],
    }),
  },
} as const
