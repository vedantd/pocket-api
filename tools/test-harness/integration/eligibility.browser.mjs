import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdir } from "node:fs/promises";
import { resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { test } from "node:test";
import { chromium } from "playwright";
import { withApi } from "../src/environment/api.mjs";
import { webOrigin, withWeb } from "../src/environment/web.mjs";
import { withWorkers } from "../src/environment/worker.mjs";
import { createPatientPolicy } from "../src/fixtures/client.mjs";

async function register(page, mailbox) {
  const email = "browser-" + randomUUID() + "@example.invalid";
  const password = "Synthetic-" + randomUUID();
  await page.goto(webOrigin);
  await page.getByRole("button", { name: "Create an account" }).click();
  await page.getByLabel("Email", { exact: true }).fill(email);
  await page.getByRole("button", { name: "Send verification code" }).click();
  await page.getByRole("heading", { name: "Verify your email" }).waitFor();
  const token = mailbox.takeTestToken(email, "registration");
  if (!token) throw new Error("Synthetic registration token missing");
  await page.getByLabel("Registration code").fill(token);
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Complete registration" }).click();
  await page.getByRole("heading", { name: "Sign in" }).waitFor();
  await page.getByLabel("Email", { exact: true }).fill(email);
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await page.getByRole("heading", { name: "Choose a clinic" }).waitFor();
}

async function request(context, path, options = {}) {
  const response = await context.request.fetch(webOrigin + path, {
    method: options.method ?? "GET",
    data: options.body,
    headers: { Origin: webOrigin, ...options.headers },
    maxRedirects: 0,
    timeout: 8000,
  });
  assert.equal(response.status(), options.expected ?? 200);
  return response;
}

async function assertButtonContrast(button) {
  await button.waitFor();
  const ratio = () =>
    button.evaluate(async (element) => {
      await Promise.all(
        element.getAnimations().map((animation) => animation.finished),
      );
      const style = getComputedStyle(element);
      const luminance = (color) => {
        const rgb = color
          .match(/[0-9.]+/g)
          .slice(0, 3)
          .map(Number);
        const linear = rgb.map((channel) => {
          const s = channel / 255;
          return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
        });
        return linear[0] * 0.2126 + linear[1] * 0.7152 + linear[2] * 0.0722;
      };
      const a = luminance(style.color);
      const b = luminance(style.backgroundColor);
      return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
    });
  assert.ok((await ratio()) >= 4.5, "Primary action text contrast");
  await button.hover();
  assert.ok((await ratio()) >= 4.5, "Primary action hover text contrast");
}

async function isolatedContext(browser) {
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    serviceWorkers: "block",
  });
  await context.route("**/*", (route) =>
    new URL(route.request().url()).origin === webOrigin
      ? route.continue()
      : route.abort(),
  );
  context.setDefaultTimeout(10000);
  return context;
}

test("CC-BROWSER-001: real registration, result semantics and tenant separation", async () => {
  if (
    process.env.CI !== "true" ||
    process.env.CLEARCHECK_BROWSER !== "disposable-ci-only"
  ) {
    throw new Error("Browser harness requires disposable CI");
  }
  await withApi(
    async (api) => {
      await withWeb(async () => {
        const browser = await chromium.launch({ headless: true });
        try {
          const owner = await isolatedContext(browser);
          const outsider = await isolatedContext(browser);
          const page = await owner.newPage();
          const otherPage = await outsider.newPage();
          let pageErrors = 0;
          page.on("pageerror", () => {
            pageErrors++;
          });
          otherPage.on("pageerror", () => {
            pageErrors++;
          });
          const screenshotDir = resolve(
            "test-results",
            "workspace-screenshots",
          );
          await mkdir(screenshotDir, { recursive: true });
          await page.goto(webOrigin);
          await page.getByRole("heading", { name: "Sign in" }).waitFor();
          await page.screenshot({
            path: resolve(screenshotDir, "sign-in.png"),
          });
          await register(page, api.mailbox);
          await page.screenshot({
            path: resolve(screenshotDir, "clinic-entry.png"),
          });
          await page.getByRole("button", { name: "Account security" }).click();
          await page
            .getByRole("heading", { name: "Sign-in methods" })
            .waitFor();
          await page
            .getByRole("region", { name: "Active sessions" })
            .getByText("Current session")
            .waitFor();
          await page.screenshot({
            path: resolve(screenshotDir, "account-security.png"),
          });
          await page.getByRole("button", { name: "Back to clinics" }).click();
          await page.getByLabel("Clinic name").fill("Synthetic browser clinic");
          await page.getByLabel("Synthetic NPI").fill("1234567893");
          await page.getByRole("button", { name: "Create clinic" }).click();
          await page
            .getByRole("heading", { name: "Verifications", exact: true })
            .waitFor();
          const clinics = await (
            await request(owner, "/v1/organizations")
          ).json();
          assert.equal(clinics.length, 1);
          const base = "/v1/organizations/" + clinics[0].id;
          const client = {
            request: (path, options) => request(owner, path, options),
          };
          const checks = [];
          for (const member of ["TEST-ACTIVE", "TEST-UNCERTAIN"]) {
            const { patient, policy } = await createPatientPolicy(
              client,
              base,
              member,
            );
            const submitted = await request(owner, base + "/verifications", {
              method: "POST",
              expected: 202,
              headers: { "Idempotency-Key": randomUUID() },
              body: {
                kind: "BENEFITS",
                priority: "NORMAL",
                patientId: patient.id,
                policyId: policy.id,
                serviceDate: "2026-12-05",
                serviceType: "PT",
              },
            });
            checks.push((await submitted.json()).id);
          }
          await withWorkers(api.database, 1, async (assertAlive) => {
            const deadline = performance.now() + 45000;
            while (performance.now() < deadline) {
              assertAlive();
              const details = await Promise.all(
                checks.map(async (id) =>
                  (await request(owner, base + "/verifications/" + id)).json(),
                ),
              );
              if (
                details[0].executionState === "COMPLETED" &&
                details[1].executionState === "NEEDS_REVIEW"
              )
                return;
              await delay(500);
            }
            throw new Error("Browser fixture results did not settle");
          });
          await page
            .getByRole("button", { name: "Refresh", exact: true })
            .click();
          const active = page.getByRole("button", {
            name: /Benefits check.*Active coverage/,
          });
          const uncertain = page.getByRole("button", {
            name: /Benefits check.*Needs review/,
          });
          await active.click();
          const detail = page.getByRole("region", {
            name: "Verification detail",
          });
          await detail.getByText("COPAY", { exact: true }).waitFor();
          await detail.getByRole("button", { name: "Close result" }).click();
          await uncertain.click();
          await detail
            .getByText("No normalized coverage evidence available.")
            .waitFor();
          await detail.getByText("Benefits unavailable.").waitFor();
          assert.equal(
            await detail.getByText("Active coverage", { exact: true }).count(),
            0,
          );
          await detail.getByRole("button", { name: "Close result" }).click();

          const searchBy = page.getByRole("combobox", { name: "Search by" });
          await searchBy.focus();
          await searchBy.press("Enter");
          await page
            .getByRole("option", { name: "Patient name", exact: true })
            .waitFor();
          await page.screenshot({
            path: resolve(screenshotDir, "select-open.png"),
          });
          await page.keyboard.press("Escape");
          assert.equal(await page.getByRole("listbox").count(), 0);
          assert.equal(
            await searchBy.evaluate((node) => node === document.activeElement),
            true,
          );
          await searchBy.press("Enter");
          // Radix moves focus into its portal after the menu is positioned.
          // Wait for that handoff before sending navigation keys.
          await page
            .locator('[role="option"]:focus')
            .filter({ hasText: "Patient name" })
            .waitFor();
          await page.keyboard.press("ArrowDown");
          await page
            .locator('[role="option"]:focus')
            .filter({ hasText: "Member ID" })
            .waitFor();
          await page.keyboard.press("Enter");
          await page.waitForFunction(
            () =>
              document.querySelector('input[name="searchBy"]')?.value ===
              "MEMBER_ID",
          );
          assert.equal(
            await page.locator('input[name="searchBy"]').inputValue(),
            "MEMBER_ID",
          );
          await searchBy.click();
          await page
            .getByRole("option", { name: "Patient name", exact: true })
            .click();
          assert.equal(
            await page.locator('input[name="searchBy"]').inputValue(),
            "PATIENT_NAME",
          );
          const kind = page.getByRole("combobox", {
            name: "Type",
            exact: true,
          });
          await kind.click();
          await page
            .getByRole("option", { name: "Coverage", exact: true })
            .click();
          await page.getByRole("button", { name: "Apply filters" }).click();
          await page
            .getByRole("heading", { name: "No matching verifications" })
            .waitFor();
          await page.screenshot({
            path: resolve(screenshotDir, "worklist-empty.png"),
          });
          await kind.click();
          await page
            .getByRole("option", { name: "All checks", exact: true })
            .click();
          await page.getByRole("button", { name: "Apply filters" }).click();
          await active.waitFor();

          await page.screenshot({
            path: resolve(screenshotDir, "desktop.png"),
          });
          for (const [nav, heading] of [
            ["Patients", "Patient directory"],
            ["Appointments", "Scheduled visits"],
            ["Team", "Clinic members"],
            ["Audit history", "Activity log"],
          ]) {
            if (nav === "Team") {
              await page
                .getByRole("button", { name: "Settings", exact: true })
                .click();
            }
            await page.getByRole("button", { name: nav, exact: true }).click();
            await page
              .getByRole("heading", { name: heading, exact: true })
              .waitFor();
          }
          await page.goBack();
          await page.getByRole("heading", { name: "Clinic members" }).waitFor();
          await page
            .getByRole("button", { name: "Invite member", exact: true })
            .click();
          const invite = page.getByRole("dialog", {
            name: "Invite team member",
          });
          await invite.getByLabel("Email").fill("discarded@example.invalid");
          await invite
            .getByRole("button", { name: "Cancel", exact: true })
            .click();
          assert.equal(await page.getByRole("dialog").count(), 0);
          await page
            .getByRole("button", { name: "Invite member", exact: true })
            .click();
          await invite
            .getByLabel("Email")
            .fill("staff-" + randomUUID() + "@example.invalid");
          const inviteRole = invite.getByRole("combobox", {
            name: "Role",
            exact: true,
          });
          await inviteRole.click();
          await invite
            .getByRole("option", { name: "Staff", exact: true })
            .waitFor();
          await page.screenshot({
            path: resolve(screenshotDir, "team-role-open.png"),
          });
          await page.keyboard.press("Escape");
          await inviteRole.waitFor();
          await page.waitForFunction(
            () => document.activeElement?.getAttribute("aria-label") === "Role",
          );
          assert.equal(await invite.getByRole("listbox").count(), 0);
          await inviteRole.click();
          await invite
            .getByRole("option", { name: "Staff", exact: true })
            .click();
          assert.equal(
            await invite.locator('input[name="role"]').inputValue(),
            "staff",
          );
          await page.screenshot({
            path: resolve(screenshotDir, "team-invite.png"),
          });
          await invite.getByRole("button", { name: "Send invitation" }).click();
          await page.getByText(/Invitation sent\. Retrieve the code/).waitFor();
          assert.equal(await page.getByRole("dialog").count(), 0);
          assert.equal(
            await page.getByRole("button", { name: "Send invitation" }).count(),
            0,
          );
          await page.reload();
          await page.getByRole("heading", { name: "Clinic members" }).waitFor();
          await page.goForward();
          await page.getByRole("heading", { name: "Activity log" }).waitFor();
          await page.getByRole("button", { name: "Collapse sidebar" }).click();
          await page.getByRole("button", { name: "Expand sidebar" }).click();
          await page
            .getByRole("button", { name: "Patients", exact: true })
            .click();
          await page
            .getByRole("button", { name: "Add patient", exact: true })
            .click();
          const editor = page.getByRole("dialog", { name: "Add patient" });
          await editor.getByLabel("First name").fill("Jordan");
          await editor.getByLabel("Last name").fill("Sample");
          await editor.getByLabel("Date of birth").fill("1980-01-01");
          await page.screenshot({
            path: resolve(screenshotDir, "patient-create.png"),
          });
          await editor
            .getByRole("button", { name: "Save and continue" })
            .click();
          const insurance = page.getByRole("dialog", { name: "Add insurance" });
          await insurance.waitFor();
          assert.equal(await editor.count(), 0);
          const payerSelect = insurance.getByRole("combobox", {
            name: "Insurance payer",
          });
          await payerSelect.click();
          await insurance
            .getByRole("option", { name: "Other synthetic payer" })
            .click();
          await insurance.getByLabel("Payer ID", { exact: true }).waitFor();
          await payerSelect.click();
          await insurance
            .getByRole("option", { name: "UnitedHealthcare (Stedi sandbox)" })
            .click();
          assert.equal(
            await insurance.getByLabel("Payer ID", { exact: true }).count(),
            0,
          );
          await insurance
            .getByLabel("Member ID", { exact: true })
            .fill("UHC202649");
          await insurance
            .getByRole("combobox", {
              name: "Patient relationship to policyholder",
            })
            .click();
          await insurance.getByRole("option", { name: "Child" }).click();
          await insurance
            .getByLabel("Policyholder first name")
            .fill("Synthetic");
          await insurance
            .getByLabel("Policyholder last name")
            .fill("Subscriber");
          await insurance
            .getByLabel("Policyholder date of birth")
            .fill("1970-01-01");
          await page.screenshot({
            path: resolve(screenshotDir, "insurance-intake.png"),
          });
          await insurance
            .getByRole("button", { name: "Cancel", exact: true })
            .click();
          await page.getByText("No insurance policies yet").waitFor();
          await page.getByRole("button", { name: "Skip for now" }).click();
          await page.getByRole("button", { name: "Visits and checks" }).click();
          await page
            .getByRole("heading", { name: "Insurance required" })
            .waitFor();
          assert.equal(
            await page
              .getByRole("button", { name: "New verification" })
              .count(),
            0,
          );
          await page.getByRole("button", { name: "Manage insurance" }).click();
          await page
            .getByRole("button", { name: "Add insurance", exact: true })
            .click();
          await payerSelect.click();
          await insurance
            .getByRole("option", { name: "Mock payer (local demo)" })
            .click();
          const memberSelect = insurance.getByRole("combobox", {
            name: "Member ID",
            exact: true,
          });
          await memberSelect.click();
          await insurance
            .getByRole("option", { name: "TEST-INACTIVE" })
            .click();
          assert.equal(
            await insurance.locator('input[name="memberId"]').inputValue(),
            "TEST-INACTIVE",
          );
          await memberSelect.click();
          await insurance.getByRole("option", { name: "TEST-ACTIVE" }).click();
          await insurance
            .getByRole("button", { name: "Save insurance" })
            .click();
          await page.getByText("Insurance saved.", { exact: true }).waitFor();
          await page
            .getByRole("button", { name: "Continue to verification" })
            .click();
          await page
            .getByRole("button", { name: "New verification", exact: true })
            .waitFor();
          assert.equal(await page.getByRole("dialog").count(), 0);
          await assertButtonContrast(
            page.getByRole("button", { name: "New verification", exact: true }),
          );
          await page
            .getByRole("button", { name: "Schedule appointment", exact: true })
            .click();
          const patientBooking = page.getByRole("dialog", {
            name: "Schedule a visit",
          });
          await patientBooking.waitFor();
          await patientBooking
            .getByRole("button", { name: "Close dialog" })
            .click();
          assert.equal(await page.getByRole("dialog").count(), 0);
          await page.screenshot({
            path: resolve(screenshotDir, "patient-actions.png"),
          });
          await page
            .getByRole("button", { name: "Verification history" })
            .click();
          await page.getByText("No verifications for this patient.").waitFor();
          assert.equal(
            await page.getByRole("button", { name: "Save changes" }).count(),
            0,
          );
          await page
            .getByRole("button", { name: "Overview", exact: true })
            .click();
          await page
            .getByRole("heading", { name: "Patient information" })
            .waitFor();
          await page
            .getByText("Recorded policies, not verified coverage.")
            .waitFor();
          await page.getByText("On file", { exact: true }).waitFor();
          await page.screenshot({
            path: resolve(screenshotDir, "patient-profile.png"),
          });

          await page.getByRole("button", { name: "Edit patient" }).click();
          const edit = page.getByRole("dialog", { name: "Edit patient" });
          await edit.getByLabel("First name").fill("Discarded");
          await edit
            .getByRole("button", { name: "Cancel", exact: true })
            .click();
          await page.getByRole("heading", { name: "Jordan Sample" }).waitFor();
          assert.equal(await page.getByRole("dialog").count(), 0);

          await page.getByRole("button", { name: "Edit patient" }).click();
          await edit.getByLabel("First name").fill("Jordan Updated");
          await edit.getByRole("button", { name: "Save changes" }).click();
          await page.getByText("Patient details updated.").waitFor();
          await page
            .getByRole("heading", { name: "Jordan Updated Sample" })
            .waitFor();
          assert.equal(
            await page.getByRole("button", { name: "Save changes" }).count(),
            0,
          );

          await page.getByRole("button", { name: "Back to patients" }).click();
          await page.getByLabel("Patient name").fill("Jordan");
          await page
            .getByRole("button", { name: "Search", exact: true })
            .click();
          await page
            .getByRole("button", { name: "Open Jordan Updated Sample" })
            .click();
          await page.getByRole("button", { name: "Edit patient" }).click();
          const patientPage = await (
            await request(owner, base + "/patients")
          ).json();
          const record = patientPage.patients.find(
            (item) => item.firstName === "Jordan Updated",
          );
          assert.ok(record);
          await request(owner, base + "/patients/" + record.id + "/correct", {
            method: "POST",
            body: {
              firstName: "Jordan Latest",
              lastName: record.lastName,
              dateOfBirth: record.dateOfBirth,
              revision: record.revision,
            },
          });
          await edit.getByLabel("First name").fill("Local edit");
          await edit.getByRole("button", { name: "Save changes" }).click();
          await edit.getByRole("alert").waitFor();
          assert.equal(
            await edit.getByLabel("First name").inputValue(),
            "Local edit",
          );
          await edit.getByRole("button", { name: "Reload record" }).click();
          await page
            .getByRole("heading", { name: "Jordan Latest Sample" })
            .waitFor();
          const patientUrl = new URL(page.url());
          assert.equal(patientUrl.searchParams.get("record"), record.id);
          assert.ok(!patientUrl.href.includes("Jordan"));
          await page.goBack();
          await page
            .getByRole("heading", { name: "Patient directory" })
            .waitFor();
          await page.goForward();
          await page
            .getByRole("heading", { name: "Jordan Latest Sample" })
            .waitFor();
          await page.getByRole("button", { name: "Back to patients" }).click();
          assert.equal(
            await page.getByLabel("Patient name").inputValue(),
            "Jordan",
          );
          await page
            .getByRole("button", { name: "Open Jordan Latest Sample" })
            .waitFor();

          await page
            .getByRole("navigation", { name: "Workspace", exact: true })
            .getByRole("button", { name: "All checks", exact: true })
            .click();
          await searchBy.click();
          await page
            .getByRole("option", { name: "Member ID", exact: true })
            .click();
          await page
            .getByRole("textbox", { name: "Search", exact: true })
            .fill("NO-MATCH");
          await kind.click();
          await page
            .getByRole("option", { name: "Coverage", exact: true })
            .click();
          await page.getByRole("button", { name: "Apply filters" }).click();
          await page
            .getByRole("heading", { name: "No matching verifications" })
            .waitFor();
          await page.getByRole("button", { name: "Clear filters" }).click();
          await active.waitFor();
          await assertButtonContrast(
            page.getByRole("button", { name: "New check", exact: true }),
          );
          await page
            .getByRole("button", { name: "New check", exact: true })
            .click();
          const newCheck = page.getByRole("dialog", {
            name: "New verification",
          });
          await newCheck.getByLabel("Patient name").fill("Jordan Latest");
          await newCheck.getByRole("button", { name: "Find patient" }).click();
          await newCheck
            .getByRole("button", { name: /Jordan Latest Sample/ })
            .click();
          const checkKind = newCheck.getByRole("combobox", {
            name: "Check type",
          });
          await checkKind.click();
          await newCheck.getByRole("option", { name: "Benefits" }).click();
          assert.equal(
            await newCheck.locator('input[name="kind"]').inputValue(),
            "BENEFITS",
          );
          await checkKind.click();
          await newCheck.getByRole("option", { name: "Coverage" }).click();
          await newCheck.getByLabel("Service date").fill("2026-12-05");
          await page.screenshot({
            path: resolve(screenshotDir, "new-check.png"),
          });
          await newCheck.getByRole("button", { name: "Submit check" }).click();
          await page
            .getByRole("region", { name: "Verification detail" })
            .waitFor();
          assert.equal(await page.getByRole("dialog").count(), 0);
          assert.equal(
            await page.locator('input[name="searchBy"]').inputValue(),
            "PATIENT_NAME",
          );
          assert.equal(
            await page.locator('input[name="kind"]').inputValue(),
            "ALL",
          );
          assert.equal(
            await page
              .getByRole("textbox", { name: "Search", exact: true })
              .inputValue(),
            "",
          );
          const resultUrl = new URL(page.url());
          assert.match(
            resultUrl.searchParams.get("record") ?? "",
            /^[0-9a-f-]{36}$/,
          );
          await page.reload();
          await page
            .getByRole("region", { name: "Verification detail" })
            .waitFor();
          await page.getByRole("button", { name: "Close result" }).click();
          await page
            .getByRole("navigation", { name: "Verification status" })
            .getByRole("button", { name: "Queued", exact: true })
            .click();
          await page
            .getByRole("button", { name: /Jordan Latest Sample.*Queued/ })
            .waitFor();

          await page
            .getByRole("navigation", { name: "Workspace", exact: true })
            .getByRole("button", { name: "Patients", exact: true })
            .click();
          await page
            .getByRole("button", { name: "Open Jordan Latest Sample" })
            .click();
          await page
            .getByRole("button", { name: "Verification history", exact: true })
            .click();
          const history = page.getByRole("region", {
            name: "Patient verification history",
          });
          const historyRows = history.getByRole("row");
          await history.getByRole("button", { name: "Coverage" }).waitFor();
          assert.equal(await historyRows.count(), 2);
          await history.getByText("Queued", { exact: true }).waitFor();
          await page.screenshot({
            path: resolve(screenshotDir, "patient-history.png"),
          });
          await history.getByRole("button", { name: "Coverage" }).click();
          await history
            .getByRole("region", { name: "Verification detail" })
            .waitFor();
          await history.getByRole("button", { name: "Close result" }).click();

          await page
            .getByRole("navigation", { name: "Workspace", exact: true })
            .getByRole("button", { name: "Appointments", exact: true })
            .click();
          await page
            .getByRole("button", { name: "New appointment", exact: true })
            .click();
          const booking = page.getByRole("dialog", {
            name: "New appointment",
          });
          await booking.getByLabel("Patient name").fill("Jordan Latest");
          await booking.getByRole("button", { name: "Find patient" }).click();
          await booking
            .getByRole("button", { name: /Jordan Latest Sample/ })
            .click();
          const service = booking.getByRole("combobox", {
            name: "Appointment service",
          });
          await service.click();
          await booking
            .getByRole("option", { name: "Occupational therapy" })
            .click();
          assert.equal(
            await booking.locator('input[name="serviceType"]').inputValue(),
            "OT",
          );
          await service.click();
          await booking
            .getByRole("option", { name: "Physical therapy" })
            .click();
          const zone = booking.getByRole("combobox", {
            name: "Clinic time zone",
          });
          await zone.click();
          await booking
            .getByRole("option", { name: "America/Chicago" })
            .click();
          assert.equal(
            await booking.locator('input[name="timeZone"]').inputValue(),
            "America/Chicago",
          );
          await zone.click();
          await booking
            .getByRole("option", { name: "America/New_York" })
            .click();
          await booking
            .getByLabel("Appointment date and time (clinic local)")
            .fill("2026-12-05T09:30");
          await page.screenshot({
            path: resolve(screenshotDir, "appointment-create.png"),
          });
          await booking
            .getByRole("button", { name: "Schedule appointment" })
            .click();
          await page.getByText(/Appointment scheduled:/).waitFor();
          const visits = page.getByRole("region", { name: "Appointment list" });
          const row = visits.getByRole("row").filter({
            hasText: "Jordan Latest Sample",
          });
          await row.waitFor();
          assert.equal(await page.getByRole("dialog").count(), 0);
          await row.getByRole("button").click();
          const visit = page.getByRole("region", {
            name: "Appointment detail",
          });
          await visit.getByRole("button", { name: "Reschedule" }).click();
          await visit
            .getByLabel("Appointment date and time (clinic local)")
            .fill("2026-12-05T10:30");
          await visit
            .getByRole("button", { name: "Save new schedule" })
            .click();
          await page.getByText("Appointment rescheduled.").waitFor();
          await visit.getByRole("heading", { name: /10:30 AM/ }).waitFor();
          const appointmentUrl = new URL(page.url());
          assert.match(
            appointmentUrl.searchParams.get("record") ?? "",
            /^[0-9a-f-]{36}$/,
          );
          await page.reload();
          await visit.getByRole("heading", { name: /10:30 AM/ }).waitFor();
          assert.equal(
            await visit
              .getByRole("button", { name: "Save new schedule" })
              .count(),
            0,
          );
          await page.screenshot({
            path: resolve(screenshotDir, "appointment-detail.png"),
          });
          await visit
            .getByRole("button", { name: "Cancel appointment" })
            .click();
          await visit
            .getByRole("button", { name: "Confirm cancellation" })
            .click();
          await page.getByText("Appointment cancelled.").waitFor();
          await visit.getByText("Cancelled", { exact: true }).waitFor();
          await visit
            .getByRole("button", { name: "Close appointment" })
            .click();
          await page.getByLabel("Visit date").fill("2026-12-06");
          await page.getByText("No visits on this date.").waitFor();

          await page
            .getByRole("navigation", { name: "Workspace", exact: true })
            .getByRole("button", { name: "Today", exact: true })
            .click();
          await page.getByRole("region", { name: "Needs attention" }).waitFor();
          await page
            .getByRole("region", { name: "Clinic verification totals" })
            .waitFor();
          await page
            .getByRole("region", { name: "Schedule preview" })
            .waitFor();
          await page.screenshot({
            path: resolve(screenshotDir, "today.png"),
          });

          await page.setViewportSize({ width: 390, height: 844 });
          await page
            .getByRole("navigation", { name: "Workspace", exact: true })
            .getByRole("button", { name: "All checks", exact: true })
            .click();
          await page
            .getByRole("heading", { name: "Verification worklist" })
            .waitFor();
          const fits = await page.evaluate(
            () => document.documentElement.scrollWidth <= window.innerWidth + 1,
          );
          assert.ok(fits, "Mobile workspace must not overflow the viewport");
          await page.screenshot({ path: resolve(screenshotDir, "mobile.png") });

          await register(otherPage, api.mailbox);
          const otherClinics = await (
            await request(outsider, "/v1/organizations")
          ).json();
          assert.equal(otherClinics.length, 0);
          await request(outsider, base + "/verifications/" + checks[0], {
            expected: 403,
          });
          await request(outsider, base + "/audit", { expected: 403 });
          await page.getByRole("button", { name: "Sign out" }).click();
          await page.getByRole("heading", { name: "Sign in" }).waitFor();
          await request(owner, "/v1/auth/me", { expected: 401 });
          assert.equal(pageErrors, 0, "Browser must not emit uncaught errors");
        } finally {
          await browser.close();
        }
      });
    },
    { appOrigin: webOrigin, port: 3001 },
  );
});
