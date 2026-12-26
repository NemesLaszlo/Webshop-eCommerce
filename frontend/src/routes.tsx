import { POLICY_SLUGS } from '@webshop/shared'
import { createBrowserRouter } from 'react-router'
import { configQuery, policiesQuery, queryClient, sessionQuery } from './api/queries.ts'
import { AdminLayout } from './layout/AdminLayout.tsx'
import { Layout } from './layout/Layout.tsx'
import { ErrorPage, ErrorPageAlone } from './layout/ErrorPage.tsx'
import { RequireAdmin, RequireUser } from './layout/guards.tsx'
import { Loading, NotFound } from './ui/page.tsx'

/** Every address of the shop. A page is loaded when it is opened, so customers never download the pages of the admins. */
export const router = createBrowserRouter([
  {
    Component: Layout,
    ErrorBoundary: ErrorPageAlone,
    HydrateFallback: Loading,
    // The settings of the shop and who is signed in are needed on every page.
    loader: async () => {
      // Nothing waits for these links, and the shop opens without them.
      void queryClient.prefetchQuery(policiesQuery)
      await Promise.all([queryClient.ensureQueryData(configQuery), queryClient.ensureQueryData(sessionQuery)])
      return null
    },
    shouldRevalidate: () => false,
    children: [
      {
        // Around the pages, so that the header stays when one of them breaks.
        ErrorBoundary: ErrorPage,
        children: [
          { index: true, lazy: () => import('./shop/CatalogPage.tsx') },
          { path: 'products/:slug', lazy: () => import('./shop/ProductPage.tsx') },
          { path: 'cart', lazy: () => import('./shop/CartPage.tsx') },
          { path: 'payment-and-shipping', lazy: () => import('./shop/PaymentAndShippingPage.tsx') },
          // Not behind the sign-in: a deleted or blocked account does not end a contract.
          { path: 'withdraw', lazy: () => import('./orders/WithdrawPage.tsx') },
          ...POLICY_SLUGS.map((slug) => ({
            path: slug,
            lazy: async () => {
              const { PolicyPage } = await import('./shop/PolicyPage.tsx')
              return { element: <PolicyPage slug={slug} /> }
            },
          })),
          { path: 'register', lazy: () => import('./account/RegisterPage.tsx') },
          // The emails of the server lead to these five and to orders/:id.
          { path: 'register/confirm', lazy: () => import('./account/ConfirmRegistrationPage.tsx') },
          { path: 'confirm-email', lazy: () => import('./account/ConfirmEmailPage.tsx') },
          { path: 'login', lazy: () => import('./account/LoginPage.tsx') },
          { path: 'forgot-password', lazy: () => import('./account/ForgotPasswordPage.tsx') },
          { path: 'reset-password', lazy: () => import('./account/ResetPasswordPage.tsx') },
          {
            Component: RequireUser,
            children: [
              { path: 'checkout', lazy: () => import('./shop/CheckoutPage.tsx') },
              { path: 'orders', lazy: () => import('./orders/OrdersPage.tsx') },
              { path: 'orders/:id', lazy: () => import('./orders/OrderPage.tsx') },
              { path: 'account', lazy: () => import('./account/AccountPage.tsx') },
            ],
          },
          {
            path: 'admin',
            Component: RequireAdmin,
            children: [
              {
                Component: AdminLayout,
                children: [
                  { index: true, lazy: () => import('./admin/OverviewPage.tsx') },
                  { path: 'orders', lazy: () => import('./admin/AdminOrdersPage.tsx') },
                  { path: 'orders/:id', lazy: () => import('./admin/AdminOrderPage.tsx') },
                  { path: 'products', lazy: () => import('./admin/AdminProductsPage.tsx') },
                  { path: 'products/new', lazy: () => import('./admin/NewProductPage.tsx') },
                  { path: 'products/:id', lazy: () => import('./admin/EditProductPage.tsx') },
                  { path: 'users', lazy: () => import('./admin/UsersPage.tsx') },
                  { path: 'pages', lazy: () => import('./admin/PagesPage.tsx') },
                  { path: 'pages/:slug', lazy: () => import('./admin/EditPagePage.tsx') },
                ],
              },
            ],
          },
          { path: '*', Component: NotFound },
        ],
      },
    ],
  },
])
