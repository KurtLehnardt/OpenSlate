import type { Page } from '@playwright/test'

export class LoginPage {
  constructor(private page: Page) {}

  // --- Locators ---
  get emailInput() { return this.page.getByLabel('Email') }
  get passwordInput() { return this.page.getByLabel('Password') }
  get signInButton() { return this.page.getByRole('button', { name: 'Sign In' }) }
  get signUpLink() { return this.page.getByRole('link', { name: 'Sign up' }) }
  get errorMessage() { return this.page.locator('.text-destructive') }
  get heading() { return this.page.getByText('Welcome to OpenSlate') }

  // --- Actions ---
  async goto() {
    await this.page.goto('/login')
  }

  async login(email: string, password: string) {
    await this.emailInput.fill(email)
    await this.passwordInput.fill(password)
    await this.signInButton.click()
  }

  async navigateToSignup() {
    await this.signUpLink.click()
  }
}
