"use client";

import { useRef, useState } from "react";
import { Plus, UserCheck, X } from "lucide-react";
import { useRouter } from "next/navigation";
import { Button, Field, Input, Select } from "@/components/ui";
import { createSalesRepAction, updateSalesRepAction } from "@/lib/actions";

type SupplierOption = {
  id: string;
  name: string;
};

type RepData = {
  id: string;
  name: string;
  phone: string | null;
  notes: string | null;
  supplierId: string;
};

export function SalesRepDialog({
  suppliers,
  repToEdit,
  defaultSupplierId,
  trigger
}: {
  suppliers: SupplierOption[];
  repToEdit?: RepData;
  defaultSupplierId?: string;
  trigger?: React.ReactNode;
}) {
  const router = useRouter();
  const formRef = useRef<HTMLFormElement>(null);
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const [supplierId, setSupplierId] = useState(repToEdit?.supplierId ?? defaultSupplierId ?? "");

  const handleOpen = () => {
    setSupplierId(repToEdit?.supplierId ?? defaultSupplierId ?? "");
    setError("");
    setOpen(true);
  };

  async function handleSubmit(formData: FormData) {
    if (saving) return;
    setSaving(true);
    setError("");

    try {
      if (repToEdit) {
        formData.set("id", repToEdit.id);
        await updateSalesRepAction(formData);
      } else {
        await createSalesRepAction(formData);
      }

      formRef.current?.reset();
      setOpen(false);
      router.refresh();
    } catch (submitError) {
      setError(submitError instanceof Error ? submitError.message : "Unable to save sales rep.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
      {trigger ? (
        <span onClick={handleOpen} className="inline-flex cursor-pointer">
          {trigger}
        </span>
      ) : (
        <Button type="button" onClick={handleOpen}>
          <Plus size={16} />
          Add sales rep
        </Button>
      )}

      {open ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <div className="max-h-[92vh] w-full max-w-lg overflow-y-auto rounded-lg border border-line bg-white p-5 shadow-2xl">
            <div className="mb-4 flex items-center justify-between gap-3 border-b border-line pb-3">
              <div className="flex items-center gap-2">
                <div className="flex h-9 w-9 items-center justify-center rounded-md bg-emerald-50 text-emerald-800">
                  <UserCheck size={18} />
                </div>
                <div>
                  <h2 className="text-lg font-semibold text-ink">
                    {repToEdit ? `Edit Sales Rep: ${repToEdit.name}` : "Add Sales Rep"}
                  </h2>
                  <p className="text-xs text-muted">
                    Register a sales representative under a supplier company.
                  </p>
                </div>
              </div>
              <Button
                type="button"
                variant="secondary"
                className="h-9 w-9 px-0"
                onClick={() => setOpen(false)}
                aria-label="Close"
              >
                <X size={16} />
              </Button>
            </div>

            <form ref={formRef} action={handleSubmit} className="grid gap-4">
              <div className="grid gap-3">
                <Field label="Supplier *">
                  <Select
                    name="supplierId"
                    value={supplierId}
                    onChange={(e) => setSupplierId(e.target.value)}
                    required
                  >
                    <option value="">Select supplier</option>
                    {suppliers.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </Select>
                </Field>

                <Field label="Rep Name *">
                  <Input
                    name="name"
                    defaultValue={repToEdit?.name ?? ""}
                    placeholder="e.g. Suresh Kumar"
                    required
                    autoFocus
                  />
                </Field>

                <Field label="Phone Number (Optional)">
                  <Input
                    name="phone"
                    type="tel"
                    defaultValue={repToEdit?.phone ?? ""}
                    placeholder="e.g. 077 123 4567"
                  />
                </Field>

                <Field label="Notes / Remarks (Optional)">
                  <Input
                    name="notes"
                    defaultValue={repToEdit?.notes ?? ""}
                    placeholder="e.g. Ice cream range"
                  />
                </Field>
              </div>

              {error ? (
                <div className="rounded-md bg-red-50 p-3 text-sm text-red-700">{error}</div>
              ) : null}

              <div className="flex justify-end gap-2 border-t border-line pt-3">
                <Button
                  type="button"
                  variant="secondary"
                  onClick={() => setOpen(false)}
                  disabled={saving}
                >
                  Cancel
                </Button>
                <Button type="submit" disabled={saving}>
                  {saving ? "Saving..." : repToEdit ? "Update rep" : "Save rep"}
                </Button>
              </div>
            </form>
          </div>
        </div>
      ) : null}
    </>
  );
}
