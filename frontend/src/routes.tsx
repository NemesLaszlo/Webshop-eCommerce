import { POLICY_SLUGS } from '@webshop/shared'
import { createBrowserRouter } from 'react-router'
import { configQuery, policiesQuery, queryClient, sessionQuery } from './api/queries.ts'
import { AdminLayout } from './layout/AdminLayout.tsx'
import { ErrorPage, ErrorPageAlone } from './layout/ErrorPage.tsx'
import { RequireAdmin, RequireUser } from './layout/guards.tsx'
import { Layout } from './layout/Layout.tsx'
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
          { index: true, lazy: () => import('./shop/pages/CatalogPage.tsx') },
          { path: 'products/:slug', lazy: () => import('./shop/pages/ProductPage.tsx') },
          { path: 'cart', lazy: () => import('./shop/pages/CartPage.tsx') },
          { path: 'payment-and-shipping', lazy: () => import('./shop/pages/PaymentAndShippingPage.tsx') },
          // Not behind the sign-in: a deleted or blocked account does not end a contract.
          { path: 'withdraw', lazy: () => import('./orders/pages/WithdrawPage.tsx') },
          ...POLICY_SLUGS.map((slug) => ({
            path: slug,
            lazy: async () => {
              const { PolicyPage } = await import('./shop/pages/PolicyPage.tsx')
              return { element: <PolicyPage slug={slug} /> }
            },
          })),
          { path: 'register', lazy: () => import('./accounts/pages/RegisterPage.tsx') },
          // The emails of the server lead to these five and to orders/:id.
          { path: 'register/confirm', lazy: () => import('./accounts/pages/ConfirmRegistrationPage.tsx') },
          { path: 'confirm-email', lazy: () => import('./accounts/pages/ConfirmEmailPage.tsx') },
          { path: 'login', lazy: () => import('./accounts/pages/LoginPage.tsx') },
          { path: 'forgot-password', lazy: () => import('./accounts/pages/ForgotPasswordPage.tsx') },
          { path: 'reset-password', lazy: () => import('./accounts/pages/ResetPasswordPage.tsx') },
          {
            Component: RequireUser,
            children: [
              { path: 'checkout', lazy: () => import('./shop/pages/CheckoutPage.tsx') },
              { path: 'orders', lazy: () => import('./orders/pages/OrdersPage.tsx') },
              { path: 'orders/:id', lazy: () => import('./orders/pages/OrderPage.tsx') },
              { path: 'account', lazy: () => import('./accounts/pages/AccountPage.tsx') },
            ],
          },
          {
            path: 'admin',
            Component: RequireAdmin,
            children: [
              {
                Component: AdminLayout,
                children: [
                  { index: true, lazy: () => import('./admin/overview/OverviewPage.tsx') },
                  { path: 'orders', lazy: () => import('./admin/orders/pages/AdminOrdersPage.tsx') },
                  { path: 'orders/:id', lazy: () => import('./admin/orders/pages/AdminOrderPage.tsx') },
                  { path: 'products', lazy: () => import('./admin/products/pages/AdminProductsPage.tsx') },
                  { path: 'products/new', lazy: () => import('./admin/products/pages/NewProductPage.tsx') },
                  { path: 'products/:id', lazy: () => import('./admin/products/pages/EditProductPage.tsx') },
                  { path: 'users', lazy: () => import('./admin/users/UsersPage.tsx') },
                  { path: 'pages', lazy: () => import('./admin/policies/pages/PagesPage.tsx') },
                  { path: 'pages/:slug', lazy: () => import('./admin/policies/pages/EditPagePage.tsx') },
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
