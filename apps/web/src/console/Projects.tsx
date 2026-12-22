import { useEffect, useState } from "react";
import { api, type Opportunity, type Project } from "../api";
import { useTown } from "../store";
import { signText } from "./Money";

/**
 * Phase 8 groundwork: ideas worth checking, and projects with a budget and a
 * stop rule. An idea becomes a project only with the owner's approval; the
 * Town pauses a project by itself when its stop rule is hit, and only the
 * owner resumes or kills it. Estimates are labelled as estimates.
 */

const OPP_STATUS: Record<Opportunity["status"], string> = { idea: "Idea", researching: "Being researched", validating: "Testing demand", approved: "Became a project", parked: "Parked", dropped: "Dropped" };
const PROJECT_STATUS: Record<Project["status"], string> = { proposed: "Waiting for your approval", active: "Running", paused: "Paused", completed: "Done", killed: "Stopped for good", archived: "Archived" };
const eur = (n: number | string | null) => (n === null ? "–" : `€${Number(n).toFixed(2)}`);
const lines = (s: string) => s.split("\n").map((x) => x.trim()).filter(Boolean);
const num = (s: string) => (s.trim() === "" ? null : Number(s.replace(",", ".")));
type Plan = { opp: Opportunity | null; editing: string | null; name: string; departmentId: string; targetProblem: string; validationMilestone: string; successMetrics: string; risks: string; killCriteria: string; killBy: string; maxSpendEur: string; monthlyBudgetEur: string };
const RUNNING = ["proposed", "ready", "assigned", "in_progress", "review", "blocked"];

export function ProjectsPanel() {
  const departments = useTown((s) => s.departments);
  const setError = useTown((s) => s.setError);
  const [opps, setOpps] = useState<Opportunity[] | null>(null);
  const [projects, setProjects] = useState<Project[] | null>(null);
  const [idea, setIdea] = useState({ title: "", problem: "", customer: "" });
  const [plan, setPlan] = useState<Plan | null>(null);
  const [busy, setBusy] = useState(false);
  const load = () => Promise.all([api.opportunities(), api.projects()]).then(([o, p]) => { setOpps(o); setProjects(p); }, () => undefined);
  useEffect(() => { void load(); }, []);
  if (!opps || !projects) return null;

  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    try { await fn(); await load(); } catch (e) { setError((e as Error).message.replace(/_/g, " ")); } finally { setBusy(false); }
  };
  const editPlan = (p: Project) => setPlan({
    opp: null, editing: p.id, name: p.name, departmentId: p.department_id, targetProblem: p.target_problem, validationMilestone: p.validation_milestone,
    successMetrics: p.success_metrics.join("\n"), risks: p.risk_register.join("\n"), killCriteria: p.kill_criteria, killBy: p.kill_by ?? "",
    maxSpendEur: p.max_spend_eur === null ? "" : String(Number(p.max_spend_eur)), monthlyBudgetEur: p.monthly_budget_eur === null ? "" : String(Number(p.monthly_budget_eur)),
  });
  const startPlan = (o: Opportunity | null) => setPlan({
    opp: o, editing: null, name: o?.title ?? "", departmentId: o?.department_id ?? departments[0]?.id ?? "", targetProblem: o?.problem ?? "",
    validationMilestone: "", successMetrics: "", risks: (o?.risks ?? []).join("\n"), killCriteria: "", killBy: "", maxSpendEur: "", monthlyBudgetEur: "",
  });

  return (
    <section className="projects" aria-label="Projects and ideas">
      <h2>Projects and ideas</h2>
      <p className="muted">Ideas are checked by Research before they cost anything. A project spends only after you approve it, only inside its own monthly budget, and pauses itself when its stop rule is hit. The Town also suggests its own ideas at Townhalls, tests the best one, and turns it into a project for you to approve or drops it with the reason. An approved project gets its next step by itself. When a project earns or loses real money, the Town suggests a higher or lower budget; you decide. Cost and upside figures on ideas are estimates, not results.</p>

      <h3>Projects</h3>
      {projects.length ? (
        <table>
          <thead><tr><th>Project</th><th>Status</th><th>Spent (total / this month)</th><th>Earned</th><th>Result</th><th>Stop rule</th><th>Tasks</th><th /></tr></thead>
          <tbody>
            {projects.map((p) => (
              <tr key={p.id}>
                <td><strong>{p.name}</strong><br /><span className="muted">{p.department_name}. Proves itself when: {p.validation_milestone || "not set yet"}</span></td>
                <td>{PROJECT_STATUS[p.status]}{p.validated_at ? ", proven" : ""}{p.status_note ? <><br /><span className="muted">{p.status_note}</span></> : null}</td>
                <td className="num">{eur(p.spend.totalEur)} / {eur(p.spend.monthEur)} <span className="muted">of {eur(p.monthly_budget_eur)} a month</span></td>
                <td className="num">{eur(p.money.earnedEur)}</td>
                <td className={`num ${p.money.netEur > 0 ? "pos" : p.money.netEur < 0 ? "neg" : ""}`}>{signText(p.money.netEur)}</td>
                <td>{p.validated_at ? "" : `Proven by ${p.kill_by ?? "–"}, `}at most {eur(p.max_spend_eur)} in total{p.stopRule ? <><br /><span className="error">Hit: {p.stopRule}</span></> : null}</td>
                <td className="num">{p.openTasks} open, {p.doneTasks} done</td>
                <td>
                  {p.status === "proposed" ? <button className="ok" disabled={busy || p.missing.length > 0} title={p.missing.length ? "The plan isn't complete yet" : undefined} onClick={() => run(() => api.projectAction(p.id, "approve"))}>Approve</button> : null}
                  {p.status === "proposed" ? <button disabled={busy} onClick={() => editPlan(p)}>Edit plan</button> : null}
                  {p.status === "proposed" && p.missing.length && !(p.researchStatus && RUNNING.includes(p.researchStatus)) ? <button disabled={busy} onClick={() => run(() => api.researchProject(p.id))}>Ask Research to fill the rest</button> : null}
                  {p.reinvest ? (
                    <div className="card">
                      <p>{p.reinvest.why} {p.reinvest.kind === "raise" ? "Put part of the profit back in?" : "Spend less on it?"}{p.reinvest.maxSpendEur > Number(p.max_spend_eur) ? <span className="muted"> Its total spend limit goes up to {eur(p.reinvest.maxSpendEur)} too.</span> : null}</p>
                      <button className="ok" disabled={busy} onClick={() => run(() => api.answerReinvest(p.id, { accept: true, monthlyBudgetEur: p.reinvest!.to }))}>{p.reinvest.kind === "raise" ? "Raise" : "Lower"} to {eur(p.reinvest.to)} a month</button>
                      <button disabled={busy} onClick={() => run(() => api.answerReinvest(p.id, { accept: false }))}>Not now</button>
                    </div>
                  ) : null}
                  {p.status === "active" ? <button disabled={busy} onClick={() => { const reason = prompt("Why pause it?"); if (reason) void run(() => api.projectAction(p.id, "pause", { reason })); }}>Pause</button> : null}
                  {p.status === "paused" ? <button disabled={busy} onClick={() => { const killBy = p.stopRule || p.status_note.startsWith("Stop rule") ? prompt("New deadline to prove it (YYYY-MM-DD), or leave empty", "") : ""; void run(() => api.projectAction(p.id, "resume", killBy ? { killBy } : {})); }}>Resume</button> : null}
                  {["active", "paused"].includes(p.status) && !p.validated_at ? <button disabled={busy} onClick={() => { const note = prompt("What proves it works? (the numbers)"); if (note) void run(() => api.projectAction(p.id, "validate", { note })); }}>Mark proven</button> : null}
                  {["proposed", "active", "paused"].includes(p.status) ? <button className="danger" disabled={busy} onClick={() => { const reason = prompt("Stop this project for good? Why?"); if (reason) void run(() => api.projectAction(p.id, "kill", { reason })); }}>Stop for good</button> : null}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : <p className="muted">No projects yet.</p>}

      <h3>Ideas</h3>
      {opps.length ? (
        <ul className="opps">
          {opps.map((o) => (
            <li key={o.id}>
              <strong>{o.title}</strong> <span className="muted">({o.created_by?.startsWith("agent:") ? "the Town's own idea, " : ""}{OPP_STATUS[o.status]}, {o.confidence} confidence{o.expected_cost_eur ? `, estimated cost ${eur(o.expected_cost_eur)}` : ""})</span>
              {o.problem ? <div className="muted">Problem: {o.problem}{o.customer ? ` For: ${o.customer}` : ""}</div> : null}
              {o.decision_note ? <div className="muted">{o.decision_note}</div> : null}
              {o.evidence.length ? <div className="muted">Evidence: {o.evidence.length} note{o.evidence.length === 1 ? "" : "s"}</div> : null}
              {o.status === "validating" && !o.project_id && o.research_status && ["approved", "completed"].includes(o.research_status) ? <div className="muted">Research is done. Next: make it a project; Research fills in whatever you leave empty.</div> : null}
              {!["approved", "dropped"].includes(o.status) ? (
                <div className="row">
                  {o.project_id ? <span className="muted">It is a project now: approve or stop it above.</span> : o.status !== "researching" ? <button disabled={busy} onClick={() => run(() => api.researchOpportunity(o.id))}>Ask Research to check it</button> : <span className="muted">Research task: {o.research_status ?? "…"}</span>}
                  {!o.project_id ? <button disabled={busy} onClick={() => startPlan(o)}>Make it a project</button> : null}
                  {o.status !== "parked" && !o.project_id ? <button disabled={busy} onClick={() => run(() => api.updateOpportunity(o.id, { status: "parked" }))}>Park</button> : null}
                  {!o.project_id ? <button disabled={busy} onClick={() => run(() => api.updateOpportunity(o.id, { status: "dropped" }))}>Drop</button> : null}
                </div>
              ) : null}
            </li>
          ))}
        </ul>
      ) : <p className="muted">No ideas yet.</p>}

      <div className="row">
        <input aria-label="Idea title" placeholder="New idea" value={idea.title} onChange={(e) => setIdea({ ...idea, title: e.target.value })} />
        <input aria-label="Idea problem" placeholder="What problem does it solve?" value={idea.problem} onChange={(e) => setIdea({ ...idea, problem: e.target.value })} />
        <input aria-label="Idea customer" placeholder="For whom?" value={idea.customer} onChange={(e) => setIdea({ ...idea, customer: e.target.value })} />
        <button disabled={busy || idea.title.trim().length < 3} onClick={() => run(async () => { await api.addOpportunity(idea); setIdea({ title: "", problem: "", customer: "" }); })}>Add idea</button>
        <button disabled={busy} onClick={() => startPlan(null)}>New project</button>
      </div>

      {plan ? (
        <form className="card" aria-label={plan.editing ? "Edit project" : "New project"} onSubmit={(e) => {
          e.preventDefault();
          const fields = {
            name: plan.name, departmentId: plan.departmentId || null, targetProblem: plan.targetProblem, validationMilestone: plan.validationMilestone,
            successMetrics: lines(plan.successMetrics), risks: lines(plan.risks), killCriteria: plan.killCriteria,
            killBy: plan.killBy || null, maxSpendEur: num(plan.maxSpendEur), monthlyBudgetEur: num(plan.monthlyBudgetEur),
          };
          void run(async () => {
            if (plan.editing) await api.editProject(plan.editing, fields);
            else await api.addProject({ ...fields, opportunityId: plan.opp?.id ?? null, ownerName: "owner" });
            setPlan(null);
          });
        }}>
          <strong>{plan.editing ? `Edit "${plan.name}"` : `New project${plan.opp ? ` from "${plan.opp.title}"` : ""}`}</strong>
          <p className="muted">{plan.editing
            ? "Change anything before you approve it. Empty fields can go back to Research."
            : "Only the name is needed. Anything you leave empty, the Researcher fills in (one research task, usually under $0.75 of model spend), building on the idea's research. It still waits for your approval before it can spend anything."}</p>
          <label>Name <input value={plan.name} onChange={(e) => setPlan({ ...plan, name: e.target.value })} /></label>
          <label>Department <select value={plan.departmentId} onChange={(e) => setPlan({ ...plan, departmentId: e.target.value })}>{departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</select></label>
          <label>Problem and who has it <textarea value={plan.targetProblem} onChange={(e) => setPlan({ ...plan, targetProblem: e.target.value })} /></label>
          <label>It proves itself when (a number) <input value={plan.validationMilestone} onChange={(e) => setPlan({ ...plan, validationMilestone: e.target.value })} /></label>
          <label>Measured by (one per line) <textarea value={plan.successMetrics} onChange={(e) => setPlan({ ...plan, successMetrics: e.target.value })} /></label>
          <label>Risks (one per line) <textarea value={plan.risks} onChange={(e) => setPlan({ ...plan, risks: e.target.value })} /></label>
          <label>Stop it when <input value={plan.killCriteria} onChange={(e) => setPlan({ ...plan, killCriteria: e.target.value })} /></label>
          <label>Proven by (date) <input type="date" value={plan.killBy} onChange={(e) => setPlan({ ...plan, killBy: e.target.value })} /></label>
          <label>Spend at most, in total (€) <input inputMode="decimal" value={plan.maxSpendEur} onChange={(e) => setPlan({ ...plan, maxSpendEur: e.target.value })} /></label>
          <label>Monthly budget (€) <input inputMode="decimal" value={plan.monthlyBudgetEur} onChange={(e) => setPlan({ ...plan, monthlyBudgetEur: e.target.value })} /></label>
          <div className="row"><button className="ok" type="submit" disabled={busy || plan.name.trim().length < 3}>{plan.editing ? "Save" : "Propose project"}</button><button type="button" onClick={() => setPlan(null)}>Cancel</button></div>
        </form>
      ) : null}
    </section>
  );
}
