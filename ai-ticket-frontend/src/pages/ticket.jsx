import { useCallback, useEffect, useState } from "react";
import { useParams, Link, useNavigate } from "react-router-dom";
import ReactMarkdown from "react-markdown";
import { api, errorMessage, getUser } from "../lib/api";

const getPriorityBadgeColor = (prio) => {
  switch (prio) {
    case "high": return "badge-error";
    case "medium": return "badge-warning";
    default: return "badge-info";
  }
};

export default function TicketDetailsPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const user = getUser();
  const [ticket, setTicket] = useState(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [resolution, setResolution] = useState("");
  const [staff, setStaff] = useState([]);
  const [newAssignee, setNewAssignee] = useState("");

  const fetchTicket = useCallback(
    async (silent = false) => {
      try {
        const { ok, data } = await api(`/tickets/${id}`);
        if (ok) {
          setTicket(data.ticket);
        } else if (!silent) {
          alert(errorMessage(data, "Failed to fetch ticket"));
        }
      } catch (err) {
        console.error(err);
        if (!silent) alert("Something went wrong loading details");
      } finally {
        setLoading(false);
      }
    },
    [id]
  );

  useEffect(() => {
    fetchTicket();
  }, [fetchTicket]);

  const isStaff = user?.role === "moderator" || user?.role === "admin";
  const finished = ["RESOLVED", "CLOSED"].includes(ticket?.status);
  const canReassign = isStaff && !!ticket && !finished;

  const processing =
    !!ticket &&
    !finished &&
    (ticket.aiStatus === "PENDING" || (ticket.aiStatus === "COMPLETED" && !ticket.assignedTo));

  useEffect(() => {
    if (!processing) return;
    let attempts = 0;
    const timer = setInterval(() => {
      attempts += 1;
      if (attempts > 20) {
        clearInterval(timer);
        return;
      }
      fetchTicket(true);
    }, 3000);
    return () => clearInterval(timer);
  }, [processing, fetchTicket]);

  const fetchStaff = useCallback(async () => {
    try {
      const { ok, data } = await api("/auth/staff");
      if (ok) setStaff(data);
    } catch (err) {
      console.error("Failed to load staff list", err);
    }
  }, []);

  useEffect(() => {
    if (canReassign) fetchStaff();
  }, [canReassign, fetchStaff]);

  const submitResolution = async (e) => {
    e.preventDefault();
    setBusy(true);
    try {
      const { ok, data } = await api(`/tickets/${id}/resolve`, { method: "POST", body: { resolution } });

      if (ok) {
        setTicket((prev) => ({ ...prev, ...data.ticket }));
        setResolution("");
      } else {
        alert(errorMessage(data, "Failed to submit the resolution"));
      }
    } catch (err) {
      console.error(err);
      alert("Something went wrong submitting the resolution");
    } finally {
      setBusy(false);
    }
  };

  const reassign = async () => {
    if (!newAssignee) return;
    setBusy(true);
    try {
      const { ok, data } = await api(`/tickets/${id}/reassign`, { method: "POST", body: { assignedTo: newAssignee } });

      if (!ok) {
        alert(errorMessage(data, "Failed to reassign the ticket"));
        return;
      }

      setNewAssignee("");

      if (user?.role === "moderator") {
        alert(`Ticket handed over to ${data.ticket.assignedTo.name || data.ticket.assignedTo.email}`);
        navigate("/");
        return;
      }

      setTicket((prev) => ({ ...prev, assignedTo: data.ticket.assignedTo }));
      fetchStaff();
    } catch (err) {
      console.error(err);
      alert("Something went wrong reassigning the ticket");
    } finally {
      setBusy(false);
    }
  };

  if (loading) return <div className="text-center mt-20 loading loading-dots loading-lg text-primary block mx-auto"></div>;
  if (!ticket) return <div className="text-center mt-10 text-error">Incident not located in current cluster matrix.</div>;

  const canResolve = isStaff && !finished;
  const solver = ticket.resolvedBy?.name || ticket.resolvedBy?.email;
  const assigneeOptions = staff.filter((member) => member._id !== ticket.assignedTo?._id);

  return (
    <div className="max-w-4xl mx-auto space-y-6">
      <Link to="/" className="btn btn-ghost btn-sm gap-2">Go Back</Link>

      <div className="card bg-base-100 border border-base-200 shadow-xl p-6 space-y-6">
        <div>
          <span className="text-xs uppercase tracking-widest text-primary font-black">Current Ticket</span>
          <h1 className="text-2xl font-black tracking-tight mt-1">{ticket.title}</h1>
        </div>

        <div className="bg-base-200 p-4 rounded-xl text-sm font-mono border border-base-100 whitespace-pre-wrap">
          {ticket.description}
        </div>

        <div className="grid sm:grid-cols-3 gap-4 border-y border-base-200 py-4 text-sm">
          <div>
            <strong>Status Flag:</strong>
            <span className="badge badge-neutral uppercase tracking-wider font-bold ml-2">{ticket.status}</span>
          </div>
          <div>
            <strong>Priority Level:</strong>
            <span className={`badge uppercase font-black ml-2 ${getPriorityBadgeColor(ticket.priority)}`}>
              {ticket.priority || "Triage In Progress"}
            </span>
          </div>

          <div>
            <strong>Assigned To:</strong>
            <span className="text-info font-medium ml-2">
              {ticket.assignedTo ? (
                ticket.assignedTo.name || ticket.assignedTo.email
              ) : (
                <span className="text-gray-500 animate-pulse font-normal">Assigning Agent...</span>
              )}
            </span>
          </div>
        </div>

        {ticket.relatedSkills?.length > 0 && (
          <div>
            <h4 className="font-bold text-xs uppercase text-gray-400 tracking-wider mb-2">Related Skills</h4>
            <div className="flex flex-wrap gap-1.5">
              {ticket.relatedSkills.map((skill, index) => (
                <span key={index} className="badge badge-outline text-xs text-primary font-semibold px-3 py-1">{skill}</span>
              ))}
            </div>
          </div>
        )}

        {ticket.helpfulNotes && (
          <div className="space-y-2 border-t pt-4 border-base-200">
            <h3 className="font-black text-sm uppercase text-accent tracking-widest"> Resolution Summary From Gemini</h3>
            <div className="prose max-w-none bg-base-200 p-5 rounded-xl border border-base-100 text-sm leading-relaxed text-base-content shadow-inner">
              <ReactMarkdown>{ticket.helpfulNotes}</ReactMarkdown>
            </div>
          </div>
        )}

        {ticket.resolution && (
          <div className="space-y-2 border-t pt-4 border-base-200">
            <h3 className="font-black text-sm uppercase text-success tracking-widest">Final Resolution - Ticket Solved</h3>
            <div className="bg-base-200 p-5 rounded-xl border border-base-100 text-sm leading-relaxed whitespace-pre-wrap">
              {ticket.resolution}
            </div>
            <p className="text-xs text-gray-500">
              Solved by {solver || "support staff"}
              {ticket.resolvedAt ? ` on ${new Date(ticket.resolvedAt).toLocaleString()}` : ""}
            </p>
          </div>
        )}

        {canReassign && (
          <div className="space-y-3 border-t pt-4 border-base-200">
            <h3 className="font-black text-sm uppercase text-accent tracking-widest">Reassign Ticket</h3>
            <div className="flex flex-col sm:flex-row gap-2">
              <select
                className="select select-bordered select-sm w-full sm:w-80"
                value={newAssignee}
                onChange={(e) => setNewAssignee(e.target.value)}
              >
                <option value="">Select a moderator or admin</option>
                {assigneeOptions.map((member) => (
                  <option key={member._id} value={member._id}>
                    {member.name || member.email} ({member.role}, {member.openTickets} open)
                  </option>
                ))}
              </select>
              <button className="btn btn-neutral btn-sm" type="button" onClick={reassign} disabled={!newAssignee || busy}>
                Reassign
              </button>
            </div>
          </div>
        )}

        {canResolve && (
          <form onSubmit={submitResolution} className="space-y-3 border-t pt-4 border-base-200">
            <h3 className="font-black text-sm uppercase text-accent tracking-widest">Submit Resolution</h3>
            <textarea
              className="textarea textarea-bordered w-full h-28"
              placeholder="Explain the root cause and the fix you applied"
              value={resolution}
              onChange={(e) => setResolution(e.target.value)}
              minLength={10}
              required
            />
            <button className="btn btn-primary w-full sm:w-auto" type="submit" disabled={busy}>
              {busy ? "Submitting..." : "Submit & Mark as Solved"}
            </button>
          </form>
        )}
      </div>
    </div>
  );
}