"use client";

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { isAxiosError } from "axios";
import api from "@/lib/api";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { toast } from "sonner";

type Level = "city" | "subcity" | "woreda";
type Location = { city_id: number | null; subcity_id: number | null; woreda_id: number | null };
type Agent = Location & { id: number; name: string; email: string };
type Window = Location & { id: number; name: string; title?: string; city_title?: string; subcity_title?: string; woreda_title?: string; administrative_level?: string; availability?: string[] | { levels?: string[] } };
type Assignment = Location & { id: number; agent_id: number; window_id: number; assignment_level: Level };
type Place = { id: number; name: string };
type Locations = { cities: Place[]; subcities: (Place & { city_id: number })[]; woredas: (Place & { subcity_id: number })[]; levels: Level[] };
type Board = { agents: Agent[]; windows: Window[]; assignments: Assignment[]; locations: Locations };
const fields = ["city_id", "subcity_id", "woreda_id"] as const;
const labels: Record<Level, string> = { city: "City", subcity: "Subcity", woreda: "Woreda" };
const sameLocation = (a: Location, b: Location) => fields.every(key => a[key] === b[key]);

function errorMessage(error: unknown): string {
  if (isAxiosError<{ message?: string; errors?: Record<string, string[]> }>(error)) {
    const data = error.response?.data;
    return data?.errors ? Object.values(data.errors).flat().join(" ") : data?.message || error.message;
  }
  return error instanceof Error ? error.message : "Unable to save assignment.";
}

function LocationSelect({ label, value, options, disabled, onChange }: {
  label: string; value: number; options: Place[]; disabled: boolean; onChange: (id: number) => void;
}) {
  return <label className="block space-y-2 text-sm font-medium">
    <span>{label}</span>
    <select className="flex h-10 w-full rounded-md border bg-background px-3 disabled:opacity-50" value={value} disabled={disabled} onChange={e => onChange(Number(e.target.value))}>
      <option value={0}>Select {label}</option>
      {options.map(option => <option key={option.id} value={option.id}>{option.name}</option>)}
    </select>
  </label>;
}

export default function AgentWindowAssignmentPage() {
  const [chosenLevel, setLevel] = useState<Level | null>(null);
  const [chosenCity, setCity] = useState(0);
  const [chosenSubcity, setSubcity] = useState(0);
  const [chosenWoreda, setWoreda] = useState(0);
  const [agentId, setAgentId] = useState(0);
  const [selected, setSelected] = useState<number[]>([]);
  const [busy, setBusy] = useState(false);
  const query = useQuery({
    queryKey: ["agent-window-assignment", "board"],
    queryFn: async ({ signal }) => {
      const response = await api.get<{ data: Board }>("/agent-window-assignment/board", { signal });
      if (!response.data.data.locations) throw new Error("Location data is unavailable. Update the backend first.");
      return response.data.data;
    },
    staleTime: 0,
    retry: false,
  });
  const board = query.data;
  const locations = board?.locations;
  const levels = locations?.levels ?? [];
  const level = chosenLevel && levels.includes(chosenLevel) ? chosenLevel : levels[0] ?? "city";
  const cities = locations?.cities ?? [];
  const cityId = cities.some(c => c.id === chosenCity) ? chosenCity : cities.length === 1 ? cities[0].id : 0;
  const subcities = (locations?.subcities ?? []).filter(s => s.city_id === cityId);
  const subcityId = level === "city" ? 0 : subcities.some(s => s.id === chosenSubcity) ? chosenSubcity : subcities.length === 1 ? subcities[0].id : 0;
  const woredas = (locations?.woredas ?? []).filter(w => w.subcity_id === subcityId);
  const woredaId = level !== "woreda" ? 0 : woredas.some(w => w.id === chosenWoreda) ? chosenWoreda : woredas.length === 1 ? woredas[0].id : 0;
  const location: Location = { city_id: cityId || null, subcity_id: subcityId || null, woreda_id: woredaId || null };
  const ready = !!cityId && (level === "city" || !!subcityId) && (level !== "woreda" || !!woredaId);
  const agents = ready ? (board?.agents ?? []).filter(a => sameLocation(a, location)) : [];
  const agent = agents.find(a => a.id === agentId);
  const windows = agent ? (board?.windows ?? []).filter(w => {
    const available = Array.isArray(w.availability) ? w.availability : w.availability?.levels ?? [];
    return (available.includes(level) || w.administrative_level === level) && fields.every(key => w[key] == null || w[key] === location[key]);
  }) : [];
  const assigned = new Set((board?.assignments ?? []).filter(a => a.agent_id === agent?.id && a.assignment_level === level && sameLocation(a, location)).map(a => a.window_id));
  const availableIds = windows.filter(w => !assigned.has(w.id)).map(w => w.id);
  const selectedIds = selected.filter(id => availableIds.includes(id));
  const disabled = busy || query.isFetching || query.isError;
  const resetAgent = () => { setAgentId(0); setSelected([]); };

  async function change(ids: number[], remove = false) {
    if (!agent || disabled || !ids.length) return;
    setBusy(true);
    const failed: number[] = [];
    let firstError = "";
    try {
      for (const windowId of ids) {
        const payload = { agent_id: agent.id, window_id: windowId, level, ...location };
        try {
          if (remove) await api.delete("/agent-window-assignment/unassign", { data: payload });
          else await api.post("/agent-window-assignment/assign", payload);
        } catch (error) {
          failed.push(windowId);
          if (!firstError) firstError = errorMessage(error);
        }
      }
      setSelected(previous => previous.filter(id => !ids.includes(id) || failed.includes(id)));
      const count = ids.length - failed.length;
      if (count) toast.success(`${count} window(s) ${remove ? "removed" : "assigned"}.`);
      if (failed.length) toast.error(`${failed.length} window(s) could not be ${remove ? "removed" : "assigned"}. ${firstError}`);
      const refreshed = await query.refetch();
      if (refreshed.isError) toast.error("Unable to refresh assignments. Retry before making further changes.");
    } finally { setBusy(false); }
  }

  return <div className="mx-auto max-w-5xl space-y-6 p-4 md:p-8">
    <div><h1 className="text-2xl font-semibold">Agent Window Assignment</h1><p className="text-sm text-muted-foreground">Assign multiple windows to an Agent within the same authorized administrative location.</p></div>
    <Card><CardContent className="space-y-5 pt-6">
      {query.isError && <div role="alert" className="space-y-2 text-sm text-destructive"><p>{errorMessage(query.error)}</p><Button variant="outline" disabled={busy || query.isFetching} onClick={() => void query.refetch()}>Retry</Button></div>}
      <div className="grid gap-4 md:grid-cols-2">
        <label className="block space-y-2 text-sm font-medium"><span>Administrative level</span>
          <select className="flex h-10 w-full rounded-md border bg-background px-3" value={level} disabled={disabled || !levels.length} onChange={e => { setLevel(e.target.value as Level); setSubcity(0); setWoreda(0); resetAgent(); }}>
            {levels.map(l => <option key={l} value={l}>{labels[l]}</option>)}
          </select>
        </label>
        <LocationSelect label="City" value={cityId} options={cities} disabled={disabled} onChange={id => { setCity(id); setSubcity(0); setWoreda(0); resetAgent(); }} />
        {level !== "city" && <LocationSelect label="Subcity" value={subcityId} options={subcities} disabled={disabled || !cityId} onChange={id => { setSubcity(id); setWoreda(0); resetAgent(); }} />}
        {level === "woreda" && <LocationSelect label="Woreda" value={woredaId} options={woredas} disabled={disabled || !subcityId} onChange={id => { setWoreda(id); resetAgent(); }} />}
        <LocationSelect label="Agent" value={agent?.id ?? 0} options={agents.map(a => ({ id: a.id, name: `${a.name} (${a.email})` }))} disabled={disabled || !ready} onChange={id => { setAgentId(id); setSelected([]); }} />
      </div>
      {query.isPending ? <p role="status">Loading assignments…</p> : query.isError ? null : !ready ? <p className="text-sm text-muted-foreground">Select the administrative location.</p> : !agents.length ? <p className="text-sm text-muted-foreground">No active agents registered at this location and level.</p> : !agent ? <p className="text-sm text-muted-foreground">Select an Agent to manage their windows.</p> : !windows.length ? <p className="text-sm text-muted-foreground">No eligible windows at this administrative level and location.</p> :
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3 border-t pt-4">
            <div><h2 className="font-semibold">Windows</h2><p className="text-sm text-muted-foreground">{windows.length - availableIds.length} assigned · {availableIds.length} available</p></div>
            <label className="flex items-center gap-2 text-sm"><Checkbox checked={availableIds.length > 0 && selectedIds.length === availableIds.length ? true : selectedIds.length ? "indeterminate" : false} disabled={disabled || !availableIds.length} onCheckedChange={checked => setSelected(checked === true ? availableIds : [])} />Select all available</label>
          </div>
          {windows.map(w => {
            const isAssigned = assigned.has(w.id);
            const title = w[`${level}_title` as const] || w.title;
            return <div key={w.id} className="flex flex-wrap items-center justify-between gap-3 rounded-md border p-3">
              <div className="flex min-w-0 flex-1 items-center gap-3">
                <Checkbox aria-label={`Select ${w.name}`} checked={isAssigned || selectedIds.includes(w.id)} disabled={disabled || isAssigned} onCheckedChange={checked => setSelected(previous => checked === true ? [...new Set([...previous, w.id])] : previous.filter(id => id !== w.id))} />
                <div className="min-w-0"><p className="break-words font-medium">{w.name}</p>{title && <p className="text-sm text-muted-foreground">{title}</p>}<p className="text-xs text-muted-foreground">{isAssigned ? "Assigned" : "Available"}</p></div>
              </div>
              <Button disabled={disabled} variant={isAssigned ? "outline" : "default"} onClick={() => void change([w.id], isAssigned)}>{isAssigned ? "Remove" : "Assign"}</Button>
            </div>;
          })}
          <Button className="w-full sm:w-auto" disabled={disabled || !selectedIds.length} onClick={() => void change(selectedIds)}>{busy ? "Saving…" : `Assign Selected Windows (${selectedIds.length})`}</Button>
        </div>}
    </CardContent></Card>
  </div>;
}
