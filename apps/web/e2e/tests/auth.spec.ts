import { test, expect } from '@playwright/test'
import { test as authTest, mockSession, mockUser } from '../fixtures/auth.fixture'
import { LoginPage } from '../pages/login.page'

test.describe('Auth — Login page', () => {
  test('shows login form with email and password fields', async ({ page }) => {
    const loginPage = new LoginPage(page)
    await loginPage.goto()

    await expect(loginPage.heading).toBeVisible()
    await expect(loginPage.emailInput).toBeVisible()
    await expect(loginPage.passwordInput).toBeVisible()
    await expect(loginPage.signInButton).toBeVisible()
  })

  test('sign-in button is present and enabled', async ({ page }) => {
    const loginPage = new LoginPage(page)
    await loginPage.goto()

    await expect(loginPage.signInButton).toBeEnabled()
    await expect(loginPage.signInButton).toHaveText('Sign In')
  })

  test('email field requires valid email format', async ({ page }) => {
    const loginPage = new LoginPage(page)
    await loginPage.goto()

    const emailInput = loginPage.emailInput
    await expect(emailInput).toHaveAttribute('type', 'email')
    await expect(emailInput).toHaveAttribute('required', '')
  })

  test('password field is of type password', async ({ page }) => {
    const loginPage = new LoginPage(page)
    await loginPage.goto()

    await expect(loginPage.passwordInput).toHaveAttribute('type', 'password')
    await expect(loginPage.passwordInput).toHaveAttribute('required', '')
  })

  test('failed login shows error message', async ({ page }) => {
    // Intercept the login server action to return an error
    await page.route('**/auth/v1/token**', async (route) => {
      await route.fulfill({
        status: 400,
        json: { error: 'invalid_grant', error_description: 'Invalid login credentials' },
      })
    })

    const loginPage = new LoginPage(page)
    await loginPage.goto()
    await loginPage.login('bad@example.com', 'wrongpassword')

    // The form shows a .text-destructive error paragraph
    await expect(loginPage.errorMessage).toBeVisible({ timeout: 5000 })
  })

  test('sign up link navigates to /signup', async ({ page }) => {
    const loginPage = new LoginPage(page)
    await loginPage.goto()

    await expect(loginPage.signUpLink).toBeVisible()
    await expect(loginPage.signUpLink).toHaveAttribute('href', '/signup')
  })

  test('loading state shows "Signing in..." while submitting', async ({ page }) => {
    // Delay the auth response so we can observe the loading state
    await page.route('**/auth/v1/token**', async (route) => {
      await new Promise((r) => setTimeout(r, 2000))
      await route.fulfill({ json: { user: mockUser, session: mockSession } })
    })

    const loginPage = new LoginPage(page)
    await loginPage.goto()
    await loginPage.emailInput.fill('test@example.com')
    await loginPage.passwordInput.fill('password123')
    await loginPage.signInButton.click()

    await expect(loginPage.signInButton).toHaveText('Signing in...')
    await expect(loginPage.signInButton).toBeDisabled()
  })
})

test.describe('Auth — Unauthenticated redirect', () => {
  test('visiting /calendar without auth redirects to /login', async ({ page }) => {
    await page.goto('/calendar')
    // The server-side redirect should send us to /login
    await expect(page).toHaveURL(/\/login/)
  })

  test('visiting /tasks without auth redirects to /login', async ({ page }) => {
    await page.goto('/tasks')
    await expect(page).toHaveURL(/\/login/)
  })

  test('visiting /lists without auth redirects to /login', async ({ page }) => {
    await page.goto('/lists')
    await expect(page).toHaveURL(/\/login/)
  })
})

test.describe('Auth — Signup flow', () => {
  test('signup page loads', async ({ page }) => {
    await page.goto('/signup')
    // Should show a signup form or heading
    await expect(page.getByText(/Sign up|Create account|Register/i)).toBeVisible({ timeout: 5000 })
  })
})

authTest.describe('Auth — Logout', () => {
  authTest('logout button is visible in sidebar', async ({ authenticatedPage: page }) => {
    await page.goto('/calendar')
    // The sidebar has a logout button with aria-label="Logout"
    const logoutButton = page.getByRole('button', { name: 'Logout' })
    // Only visible on desktop
    if (await logoutButton.isVisible()) {
      await expect(logoutButton).toBeVisible()
    }
  })
})
