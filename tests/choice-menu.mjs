// Exercise the public trigger and listbox behavior; value lookup disambiguates identical labels.
export async function pickChoice(page, trigger, value) {
  const label = await trigger.getAttribute("aria-label");
  await trigger.click();
  const menu = page.getByRole("listbox", { name: label, exact: true });
  if ("label" in value)
    await menu.getByRole("option", { name: value.label, exact: true }).click();
  else {
    const escaped = JSON.stringify(value.key);
    await menu.locator(`[data-choice-value=${escaped}]`).click();
  }
  await menu.waitFor({ state: "hidden" });
}
